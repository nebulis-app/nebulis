import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import sharp from '../../server/lib/sharp-optional';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { getById } from '../../server/lib/dsoCatalog';
import { approximateWcs, skyToPixel } from '../../server/lib/annotate/wcs';
import { findSlideFocus } from '../../server/lib/library/slideFocus';

const DIR = 'M31/slide-focus-test';
const created: string[] = [];

/** Put a picture in the library, with its row. */
async function addPicture(name: string, image: ReturnType<typeof sharp>, objectId = 'M31'): Promise<{ rel: string; abs: string }> {
  const rel = `${DIR}/${name}`;
  const abs = path.join(getLibraryDir(), rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  await image.jpeg({ quality: 95 }).toFile(abs);
  db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt) VALUES (?, ?, ?, ?, 'stacked', ?)`)
    .run(objectId, rel, name, name, '2026-10-01T00:00:00Z');
  created.push(rel);
  return { rel, abs };
}

const flat = (width: number, height: number, background = '#222') =>
  sharp({ create: { width, height, channels: 3, background } });

/** A square black frame with a soft faint disc and, optionally, small bright stars. */
function sky(disc: { cx: number; cy: number; r: number; value: number }, stars = true) {
  const dots = stars
    ? [[800, 100], [900, 200], [750, 300], [850, 850], [600, 150], [120, 90], [500, 500], [950, 600]]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.5" fill="#fff"/>`).join('')
    : '';
  const v = disc.value;
  return sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect width="1000" height="1000" fill="#000"/>`
    + `<circle cx="${disc.cx}" cy="${disc.cy}" r="${disc.r}" fill="rgb(${v},${v},${v})"/>${dots}</svg>`,
  ));
}

function storeSolution(rel: string, abs: string, wcs: ReturnType<typeof approximateWcs>) {
  db.prepare(`INSERT INTO fileWcs (relPath, mtimeMs, source, wcsJson, solvedAt) VALUES (?, ?, 'astap', ?, 'x')`)
    .run(rel, fs.statSync(abs).mtimeMs, JSON.stringify(wcs));
}

afterEach(() => {
  for (const rel of created.splice(0)) {
    db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(rel);
    db.prepare('DELETE FROM fileWcs WHERE relPath = ?').run(rel);
  }
  fs.rmSync(path.join(getLibraryDir(), DIR), { recursive: true, force: true });
});

describe('slideshow focus point', () => {
  const m31 = getById('M31')!;
  const solution = (raOffsetDeg: number) =>
    approximateWcs({ raDeg: m31.ra * 15 + raOffsetDeg, decDeg: m31.dec, width: 2000, height: 1500, longSideDeg: 2 });

  it('uses the plate solve and catalog position', async () => {
    const { rel, abs } = await addPicture('solved.jpg', flat(2000, 1500));
    const wcs = solution(0.2);
    storeSolution(rel, abs, wcs);
    const focus = await findSlideFocus(rel);
    const expected = skyToPixel(wcs, m31.ra * 15, m31.dec)!;
    expect(focus?.source).toBe('solve');
    expect(focus!.x).toBeCloseTo(expected.x / 2000, 2);
    expect(focus!.y).toBeCloseTo(expected.y / 1500, 2);
    expect(focus!.size).toBeCloseTo(m31.majorAxisArcmin! / 60 / 2, 2);
  });

  it('ignores a solve that puts the object outside the picture', async () => {
    const { rel, abs } = await addPicture('outside.jpg', flat(2000, 1500));
    storeSolution(rel, abs, solution(10));
    expect(await findSlideFocus(rel)).toBeNull();
  });

  it('finds the nebula, not the brighter stars', async () => {
    const { rel } = await addPicture('nebula.jpg', sky({ cx: 300, cy: 700, r: 120, value: 90 }));
    const focus = await findSlideFocus(rel);
    expect(focus?.source).toBe('image');
    expect(Math.abs(focus!.x - 0.3)).toBeLessThan(0.03);
    expect(Math.abs(focus!.y - 0.7)).toBeLessThan(0.03);
    expect(focus!.size).toBeGreaterThan(0.15);
    expect(focus!.size).toBeLessThan(0.35);
  });

  // Sizes from the real library: a small planetary nebula or planet covers about 0.2% of the frame.
  it('finds a small bright object, like a planetary nebula', async () => {
    const { rel } = await addPicture('small.jpg', sky({ cx: 400, cy: 600, r: 26, value: 90 }));
    const focus = await findSlideFocus(rel);
    expect(Math.abs(focus!.x - 0.4)).toBeLessThan(0.03);
    expect(Math.abs(focus!.y - 0.6)).toBeLessThan(0.03);
  });

  // A glow only a few levels above the sky reads as a black patch once zoomed in.
  it('returns null for a glow too faint to see', async () => {
    const { rel } = await addPicture('faint.jpg', sky({ cx: 300, cy: 700, r: 120, value: 14 }, false));
    expect(await findSlideFocus(rel)).toBeNull();
  });

  it('returns null for a blank sky', async () => {
    const pixels = Buffer.alloc(400 * 400);
    for (let i = 0; i < pixels.length; i++) pixels[i] = 12 + (i * 7919) % 4;
    const { rel } = await addPicture('blank.jpg', sharp(pixels, { raw: { width: 400, height: 400, channels: 1 } }));
    expect(await findSlideFocus(rel)).toBeNull();
  });

  it('uses the image check for the Moon', async () => {
    const { rel } = await addPicture('moon.jpg', sky({ cx: 500, cy: 500, r: 200, value: 235 }, false), 'lunar_photo');
    const focus = await findSlideFocus(rel);
    expect(focus?.source).toBe('image');
    expect(focus!.x).toBeCloseTo(0.5, 1);
  });

  it('follows EXIF orientation', async () => {
    const upright = await sky({ cx: 300, cy: 700, r: 120, value: 90 }).png().toBuffer();
    // Orientation 6 is shown turned a quarter clockwise, so store it turned the other way.
    const stored = sharp(upright).rotate(270).withMetadata({ orientation: 6 });
    const { rel } = await addPicture('turned.jpg', stored);
    const focus = await findSlideFocus(rel);
    expect(Math.abs(focus!.x - 0.3)).toBeLessThan(0.03);
    expect(Math.abs(focus!.y - 0.7)).toBeLessThan(0.03);
  });

  it('works a picture out once, even when asked twice at the same time', async () => {
    const { rel } = await addPicture('once.jpg', sky({ cx: 300, cy: 700, r: 120, value: 90 }));
    const [first, second] = await Promise.all([findSlideFocus(rel), findSlideFocus(rel)]);
    expect(second).toBe(first);
    expect(await findSlideFocus(rel)).toBe(first);
  });

  it('picks up a solve made after the first answer', async () => {
    const { rel, abs } = await addPicture('later.jpg', flat(2000, 1500));
    expect(await findSlideFocus(rel)).toBeNull();
    storeSolution(rel, abs, solution(0.2));
    expect((await findSlideFocus(rel))?.source).toBe('solve');
  });

  it('rejects what it must not read', async () => {
    await expect(findSlideFocus('../outside.jpg')).rejects.toMatchObject({ status: 404 });
    await expect(findSlideFocus(`${DIR}/a.fit`)).rejects.toMatchObject({ status: 415 });
    await expect(findSlideFocus(`${DIR}/a.mp4`)).rejects.toMatchObject({ status: 415 });
  });
});
