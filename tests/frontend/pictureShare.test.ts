// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  SHARE_LAYOUTS, SHARE_SIZES, coverCrop, shareGeometry, wrapFacts,
  type Box, type Dim, type ShareGeometry, type ShareLayout, type ShareSize, type ShareText,
} from '../../src/lib/pictureShareLayout';
import {
  DEFAULT_SHARE_OPTIONS, buildShareCard, isOriginalFile, parseShareOptions, readShareOptions, saveShareOptions, shareCardText, shareFileName,
  type ShareFact, type ShareOptions,
} from '../../src/lib/pictureShareCard';
import { withDpi } from '../../src/lib/pictureShareRender';
import { factsOfFile, shareSubtitle } from '../../src/lib/pictureShareFacts';

interface GoldenCase {
  layout: ShareLayout; size: ShareSize; source: Dim; text: ShareText; focus: { x: number; y: number }; geometry: ShareGeometry; crop: Box;
}
const golden: GoldenCase[] = JSON.parse(readFileSync('tests/fixtures/picture-share/geometry.golden.json', 'utf8'));

const labels: Record<ShareFact, string> = {
  integration: 'Integration', frames: 'Frames', filter: 'Filter', telescope: 'Telescope', date: 'Date', place: 'Place', author: 'By',
};
const words = { title: ' Orion Nebula ', subtitle: 'M42', facts: { integration: '4h 12m', place: 'Back yard' } };
const inPlace = (kind: string, place: string) => `${kind} in ${place}`;

describe('share layouts', () => {
  it('match the numbers the Mac app is checked against', () => {
    expect(golden).toHaveLength(SHARE_LAYOUTS.length * SHARE_SIZES.length * 9);
    for (const c of golden) {
      const g = shareGeometry(c.layout, c.size, c.source, c.text);
      const crop = coverCrop(c.source, g.picture, c.focus);
      const flat = (o: { geometry: ShareGeometry; crop: Box }) => [
        ...Object.values(o.geometry.canvas), o.geometry.unit, ...Object.values(o.geometry.picture), ...Object.values(o.geometry.text),
        o.geometry.fadeTop ?? -1, o.geometry.columns, ...Object.values(o.crop),
      ];
      const want = flat(c);
      flat({ geometry: g, crop }).forEach((n, i) => expect(n, `${c.layout} ${c.size} ${i}`).toBeCloseTo(want[i], 2));
    }
  });

  it('never crop a picture shared at its full size', () => {
    const source = { width: 1080, height: 1920 };
    for (const layout of SHARE_LAYOUTS) {
      const g = shareGeometry(layout, 'original', source, { hasTitle: true, hasSubtitle: true, factLines: 1, factCount: 4 });
      expect(coverCrop(source, g.picture, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, ...source });
    }
  });

  it('break the facts only between facts', () => {
    expect(wrapFacts(['4h 12m', '1,512 × 10 s', 'Dual band', 'Seestar S50'], l => l.length <= 24, 2))
      .toEqual(['4h 12m · 1,512 × 10 s', 'Dual band · Seestar S50']);
  });
});

describe('share choices', () => {
  beforeEach(() => localStorage.clear());

  it('never keep the place switched on', () => {
    saveShareOptions({ ...DEFAULT_SHARE_OPTIONS, shown: ['date', 'place'], author: 'Ada' });
    expect(readShareOptions()).toMatchObject({ shown: ['date'], author: 'Ada' });
    expect(parseShareOptions(JSON.stringify({ shown: ['place', 'date'] })).shown).toEqual(['date']);
  });

  it('fall back to the defaults for anything unreadable', () => {
    for (const raw of [null, '{', '3', '"x"', '{"size":"poster","layouts":{"post":"zine"},"shown":7}']) {
      expect(parseShareOptions(raw)).toMatchObject({ size: 'post', layouts: {}, shown: DEFAULT_SHARE_OPTIONS.shown });
    }
  });
});

describe('a shared picture', () => {
  const options = (over: Partial<ShareOptions> = {}): ShareOptions => ({ ...DEFAULT_SHARE_OPTIONS, ...over });

  it('names the place only when it is switched on', () => {
    expect(shareCardText(buildShareCard(words, options(), labels))).toBe('Orion Nebula\nM42\n\nIntegration: 4h 12m');
    expect(shareCardText(buildShareCard(words, options({ shown: ['place'] }), labels))).toContain('Place: Back yard');
  });

  it('is the untouched file only when it is clean and at full size', () => {
    expect(isOriginalFile(buildShareCard(words, options({ size: 'original' }), labels))).toBe(true);
    expect(isOriginalFile(buildShareCard(words, options({ layouts: { post: 'clean' } }), labels))).toBe(false);
  });

  it('gets a file name every system takes', () => {
    const card = buildShareCard({ ...words, title: 'M42: "core" / wide' }, options(), labels);
    expect(shareFileName(card, 'x.tif', 'Caption')).toBe('M42- -core- - wide Caption.jpg');
    expect(shareFileName(buildShareCard({ ...words, title: '' }, options(), labels), 'final.tif', 'Caption')).toBe('final Caption.jpg');
  });

  it('says what the telescope recorded, and only for a stack', () => {
    expect(factsOfFile({ fileType: 'stacked', frameCount: 228, exposure: '30.0s', filter: 'LP' })).toEqual({ frames: '228 × 30 s', integration: '1h 54m', filter: 'LP' });
    expect(factsOfFile({ fileType: 'sub', frameCount: null, exposure: '30.0s', filter: 'LP' })).toEqual({});
  });

  it('describes the object without repeating its name', () => {
    expect(shareSubtitle({ name: 'Orion Nebula', catalogId: 'M42', type: 'Emission Nebula', constellation: 'Orion' }, inPlace)).toBe('M42 · Emission nebula in Orion');
    expect(shareSubtitle({ name: 'M 42', catalogId: 'M42', type: 'Unknown', constellation: '' }, inPlace)).toBe('');
  });

  it('carries the print resolution', () => {
    const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    const out = withDpi(jfif, 300);
    expect([...out.slice(13, 18)]).toEqual([1, 1, 44, 1, 44]);
    expect(withDpi(new Uint8Array([1, 2, 3]), 300)).toEqual(new Uint8Array([1, 2, 3]));
  });
});
