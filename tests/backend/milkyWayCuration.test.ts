import { describe, it, expect, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import db from '../../server/lib/db';
import { isMilkyWayName, milkyWayPicture, MILKY_WAY_DESCRIPTION, MILKY_WAY_WIKI_URL } from '../../server/lib/milkyWayCuration';
import { getCuratedDescription } from '../../server/lib/curatedDescriptions';
import {
  installMilkyWayCuration,
  repairMilkyWayObjects,
  prefetchObjectWiki,
  getCatalogCacheEntry,
  wikiImagePath,
  resizedImagePath,
} from '../../server/lib/catalogPrefetch';

// "MilkyWay" is an article title Wikipedia redirects to the manga "Kirarin Revolution". An object with that
// name used to get the manga's description, link and cover. These tests use one exact id and delete only what
// they create.
const NAMED = 'MilkyWay';

const staleResized = resizedImagePath(NAMED, 384, 384, 'inside', 'wiki');

afterAll(() => {
  db.prepare('DELETE FROM catalogCache WHERE objectId = ?').run(NAMED);
  db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(NAMED);
  try { fs.unlinkSync(wikiImagePath(NAMED)); } catch { /* not created */ }
  // The copies written for exactly this id (the install prewarms the canonical sizes).
  const dir = path.dirname(staleResized);
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (name.startsWith('MILKYWAY_wiki_')) fs.unlinkSync(path.join(dir, name));
  }
});

describe('isMilkyWayName', () => {
  it('reads every spelling of the name', () => {
    for (const name of ['MilkyWay', 'Milky Way', 'milky_way', 'MILKYWAY', 'The Milky Way', 'Milky Way Galaxy']) {
      expect(isMilkyWayName(name), name).toBe(true);
    }
  });

  it('leaves other objects, including the wide-camera object, alone', () => {
    for (const name of ['M31', 'NGC7000', 'Seestar Milky Way', 'Milky Way Core', 'MilkyWay_sub', '']) {
      expect(isMilkyWayName(name), name).toBe(false);
    }
  });
});

describe('the bundled text and picture', () => {
  it('has a description and a link that are about the galaxy, not the manga', () => {
    expect(MILKY_WAY_DESCRIPTION).toMatch(/galaxy/i);
    expect(MILKY_WAY_DESCRIPTION).not.toMatch(/manga|kirarin/i);
    expect(MILKY_WAY_DESCRIPTION).not.toContain('—');
    expect(MILKY_WAY_WIKI_URL).toBe('https://en.wikipedia.org/wiki/Milky_Way');
  });

  it('decodes to a real, sensibly sized JPEG', async () => {
    const meta = await sharp(milkyWayPicture()).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBeGreaterThanOrEqual(1000);
    expect(meta.height).toBeGreaterThanOrEqual(600);
  });

  it('is what the curated-description layer answers for the name, whatever the spelling', () => {
    for (const name of ['MilkyWay', 'Milky Way']) {
      expect(getCuratedDescription(name)).toEqual({ extract: MILKY_WAY_DESCRIPTION, wikiUrl: MILKY_WAY_WIKI_URL });
    }
  });
});

describe('a library object', () => {
  it('has the manga text replaced on boot, and an exact match only', async () => {
    db.prepare(
      `INSERT OR REPLACE INTO libraryObjects (objectId, folderName, lastImport, objectName, description, wikiUrl) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(NAMED, NAMED, '2026-11-17T00:00:00.000Z', NAMED, 'Kirarin Revolution is a Japanese manga series by An Nakahara.', 'https://en.wikipedia.org/wiki/Kirarin_Revolution');

    expect(await repairMilkyWayObjects()).toBe(1);
    const row = db.prepare<[string], { description: string; wikiUrl: string }>('SELECT description, wikiUrl FROM libraryObjects WHERE objectId = ?').get(NAMED);
    expect(row).toEqual({ description: MILKY_WAY_DESCRIPTION, wikiUrl: MILKY_WAY_WIKI_URL });
    // Settled: nothing left to change.
    expect(await repairMilkyWayObjects()).toBe(0);
  });
});

describe('the cache', () => {
  it('replaces a cached manga article and its picture, and drops the old resized copies', async () => {
    // What a library imported before this fix holds: the manga extract, its cover and a resized copy.
    db.prepare(
      `INSERT OR REPLACE INTO catalogCache (objectId, extract, wikiUrl, source, fetchedAt, status) VALUES (?, ?, ?, 'wikipedia', ?, 'ok')`,
    ).run(NAMED, 'Kirarin Revolution is a Japanese manga series by An Nakahara.', 'https://en.wikipedia.org/wiki/Kirarin_Revolution', Date.now());
    fs.mkdirSync(path.dirname(wikiImagePath(NAMED)), { recursive: true });
    fs.mkdirSync(path.dirname(staleResized), { recursive: true });
    fs.writeFileSync(wikiImagePath(NAMED), Buffer.from('manga cover'));
    fs.writeFileSync(staleResized, Buffer.from('manga cover, resized'));

    await repairMilkyWayObjects();

    const row = getCatalogCacheEntry(NAMED);
    expect(row?.status).toBe('ok');
    expect(row?.extract).toBe(MILKY_WAY_DESCRIPTION);
    expect(row?.wikiUrl).toBe(MILKY_WAY_WIKI_URL);
    expect(fs.readFileSync(wikiImagePath(NAMED)).equals(milkyWayPicture())).toBe(true);
    // Prewarming writes a fresh copy at this size, from the new picture. The manga copy must be gone.
    expect(fs.existsSync(staleResized) ? fs.readFileSync(staleResized).toString() : '').not.toBe('manga cover, resized');
  });

  it('is settled afterwards: a second run writes nothing', async () => {
    expect(await installMilkyWayCuration(NAMED)).toBe(false);
  });

  it('a forced refetch restores the bundled picture instead of asking Wikipedia', async () => {
    fs.writeFileSync(wikiImagePath(NAMED), Buffer.from('something else'));
    expect(await prefetchObjectWiki(NAMED, undefined, true)).toBe(true);
    expect(fs.readFileSync(wikiImagePath(NAMED)).equals(milkyWayPicture())).toBe(true);
  });
});
