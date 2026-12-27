import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-userprefs-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import {
  getWatermarkPresets, setWatermarkPresets, getLastSeenVersion, setLastSeenVersion,
  getSupportAskSeenAt, setSupportAskSeen, getUiSettings, patchUiSettings,
  getControlIntroSeenAt, setControlIntroSeen,
  UiSettingsLimitError, UiSettingsPatchSchema, MAX_UI_SETTINGS_KEYS,
  WatermarkPresetsBodySchema, type WatermarkPreset,
} from '../../server/lib/userPreferences';
import { isSupportAskDue } from '../../server/lib/supportAsk';
import { createOidcUser, registerUser } from '../../server/lib/auth';
import { getAppVersion } from '../../server/lib/appVersion';

const preset = (id: string, over: Partial<WatermarkPreset> = {}): WatermarkPreset => ({
  id, name: `Preset ${id}`, text: '© Me', fontSize: 24, fontFamily: 'sans-serif', color: '#ffffff',
  bold: false, italic: false, opacity: 0.6, align: 'right', angle: 0, ...over,
});

beforeEach(() => {
  db.prepare('DELETE FROM userPreferences').run();
});

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('watermark presets', () => {
  it('is empty for a user who never saved any', () => {
    expect(getWatermarkPresets('nobody')).toEqual([]);
  });

  it('round-trips and replaces the previous value', () => {
    setWatermarkPresets('u1', [preset('a'), preset('b')]);
    expect(getWatermarkPresets('u1').map(p => p.id)).toEqual(['a', 'b']);
    setWatermarkPresets('u1', [preset('c', { bold: true, align: 'left' })]);
    expect(getWatermarkPresets('u1')).toEqual([preset('c', { bold: true, align: 'left' })]);
  });

  it('keeps users separate', () => {
    setWatermarkPresets('u1', [preset('a')]);
    setWatermarkPresets('u2', [preset('b')]);
    expect(getWatermarkPresets('u1').map(p => p.id)).toEqual(['a']);
    expect(getWatermarkPresets('u2').map(p => p.id)).toEqual(['b']);
  });

  it('drops stored entries that no longer match the schema', () => {
    db.prepare('INSERT INTO userPreferences (userId, watermarkPresets) VALUES (?, ?)')
      .run('u1', JSON.stringify([preset('ok'), { id: 'bad' }, 'junk', null, preset('wrong-align', { align: 'middle' as never })]));
    expect(getWatermarkPresets('u1').map(p => p.id)).toEqual(['ok']);
  });

  it('returns an empty list when the stored JSON is not an array', () => {
    db.prepare('INSERT INTO userPreferences (userId, watermarkPresets) VALUES (?, ?)').run('u1', '{"a":1}');
    expect(getWatermarkPresets('u1')).toEqual([]);
  });

  /**
   * The read path DROPS anything that fails the schema. A required geometry
   * field would therefore delete every preset saved before the watermarks
   * feature on the next read. This row is spelled out as the pre-feature JSON
   * rather than built by the factory so the guard survives a factory change.
   */
  it('returns a preset stored before the geometry fields existed', () => {
    const legacy = {
      id: 'old', name: 'Bottom right', text: '© 2024 Me', fontSize: 36,
      fontFamily: 'Arial, sans-serif', color: '#ffffff', bold: false, italic: false,
      opacity: 70, align: 'right', angle: 0,
    };
    db.prepare('INSERT INTO userPreferences (userId, watermarkPresets) VALUES (?, ?)')
      .run('u1', JSON.stringify([legacy]));
    expect(getWatermarkPresets('u1')).toEqual([legacy]);
  });

  it('round-trips the geometry the image editor saves', () => {
    const saved = preset('geo', { name: 'Corner', sizePct: 0.035, x: 0.97, y: 0.94, opacity: 70 });
    setWatermarkPresets('u1', [saved]);
    expect(getWatermarkPresets('u1')).toEqual([saved]);
  });

  it('saving presets leaves lastSeenVersion alone, and the reverse', () => {
    setLastSeenVersion('u1', '2.1.0');
    setWatermarkPresets('u1', [preset('a')]);
    expect(getLastSeenVersion('u1')).toBe('2.1.0');
    setLastSeenVersion('u1', '2.1.2');
    expect(getWatermarkPresets('u1').map(p => p.id)).toEqual(['a']);
  });
});

describe('WatermarkPresetsBodySchema', () => {
  // The editor stores opacity on the 0–100 scale; the read fixture above uses
  // the old fractional value, which the write schema still accepts as a number.
  const input = (over: Partial<WatermarkPreset> = {}): WatermarkPreset =>
    preset('a', { name: 'Mark A', opacity: 70, ...over });

  it('accepts a pre-geometry payload from an older client', () => {
    expect(WatermarkPresetsBodySchema.safeParse([input()]).success).toBe(true);
  });

  it('accepts a payload with geometry', () => {
    const parsed = WatermarkPresetsBodySchema.safeParse([input({ sizePct: 0.05, x: 0.2, y: 0.8 })]);
    expect(parsed.success).toBe(true);
  });

  it('refuses geometry the renderer could not draw sensibly', () => {
    for (const over of [
      { sizePct: 0 },
      { sizePct: 1.5 },
      { x: -0.01 },
      { y: 1.01 },
      { angle: 100 },
      { opacity: -1 },
      { color: 'white' },
      { name: 'x'.repeat(41) },
      { name: '   ' },
      { text: '' },
      { text: 'x'.repeat(2001) },
    ]) {
      expect(WatermarkPresetsBodySchema.safeParse([input(over as Partial<WatermarkPreset>)]).success, JSON.stringify(over)).toBe(false);
    }
  });

  it('refuses duplicate names, case-insensitively, and duplicate ids', () => {
    expect(WatermarkPresetsBodySchema.safeParse([
      input({ id: 'a', name: 'Corner' }),
      input({ id: 'b', name: '  corner ' }),
    ]).success).toBe(false);
    expect(WatermarkPresetsBodySchema.safeParse([
      input({ id: 'a', name: 'Corner  mark' }),
      input({ id: 'b', name: 'corner mark' }),
    ]).success).toBe(false);
    expect(WatermarkPresetsBodySchema.safeParse([
      input({ id: 'same', name: 'One' }),
      input({ id: 'same', name: 'Two' }),
    ]).success).toBe(false);
  });

  it('refuses more than 50 presets', () => {
    const many = Array.from({ length: 51 }, (_, i) => input({ id: `p${i}`, name: `Mark ${i}` }));
    expect(WatermarkPresetsBodySchema.safeParse(many).success).toBe(false);
  });
});

describe('lastSeenVersion', () => {
  it('is null until the user acknowledges a version', () => {
    expect(getLastSeenVersion('u1')).toBeNull();
  });

  it('stores, updates, and is idempotent', () => {
    setLastSeenVersion('u1', '2.1.1');
    setLastSeenVersion('u1', '2.1.1');
    expect(getLastSeenVersion('u1')).toBe('2.1.1');
    setLastSeenVersion('u1', '2.1.2');
    expect(getLastSeenVersion('u1')).toBe('2.1.2');
    expect(db.prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM userPreferences WHERE userId = ?').get('u1')!.c).toBe(1);
  });
});

describe('support ask (supportAskSeenAt)', () => {
  it('is null until the user has seen it', () => {
    expect(getSupportAskSeenAt('u1')).toBeNull();
  });

  it('stores the instant, and the first dismissal keeps its date', () => {
    const first = setSupportAskSeen('u1', new Date('2026-11-02T23:31:00Z'));
    expect(first).toBe('2026-11-02T23:31:00.000Z');
    expect(setSupportAskSeen('u1', new Date('2026-12-25T10:00:00Z'))).toBe(first);
    expect(getSupportAskSeenAt('u1')).toBe(first);
  });

  it('is per user and does not disturb the same row\'s lastSeenVersion', () => {
    setLastSeenVersion('u1', '2.2.0');
    setSupportAskSeen('u1');
    expect(getLastSeenVersion('u1')).toBe('2.2.0');
    expect(getSupportAskSeenAt('u2')).toBeNull();
    setSupportAskSeen('u2');
    expect(getSupportAskSeenAt('u2')).not.toBeNull();
    expect(db.prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM userPreferences WHERE userId = ?').get('u1')!.c).toBe(1);
  });
});

describe('support ask, when it is due', () => {
  const now = new Date('2026-12-22T20:00:00Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const addUser = (id: string, createdAt: string) =>
    db.prepare("INSERT INTO users (id, username, email, passwordHash, displayName, createdAt, role) VALUES (?, ?, '', 'x', ?, ?, 'admin')").run(id, id, id, createdAt);
  const addNights = (count: number) => {
    for (const objectId of ['M31', 'M42']) {
      db.prepare("INSERT INTO libraryObjects (objectId, folderName, lastImport) VALUES (?, ?, '2026-12-01')").run(objectId, objectId);
      for (let n = 1; n <= count; n++) {
        db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run(objectId, `2026-12-${String(n).padStart(2, '0')}`);
      }
    }
  };
  beforeEach(() => {
    db.prepare('DELETE FROM users').run();
    db.prepare('DELETE FROM librarySessions').run();
    db.prepare('DELETE FROM libraryObjects').run();
  });

  it('waits for both two weeks and ten different nights', () => {
    addUser('new', daysAgo(13));
    addUser('settled', daysAgo(14));
    addNights(9); // two objects a night are still nine nights
    expect(isSupportAskDue('settled', now)).toBe(false);
    db.prepare("INSERT INTO librarySessions (objectId, date) VALUES ('M31', '2026-12-10')").run();
    expect(isSupportAskDue('settled', now)).toBe(true);
    expect(isSupportAskDue('new', now)).toBe(false);
  });

  it('is never due again once seen, nor without an account', () => {
    addUser('u1', daysAgo(400));
    addNights(12);
    setSupportAskSeen('u1');
    expect(isSupportAskDue('u1', now)).toBe(false);
    expect(isSupportAskDue('default', now)).toBe(false);
  });
});

describe('a new account', () => {
  it('starts with the running version read, so What\'s New waits for the first update', async () => {
    const { user } = await registerUser('newcomer', 'password123');
    expect(getLastSeenVersion(user.id)).toBe(getAppVersion());
    const sso = createOidcUser({ preferredUsername: 'sso-newcomer' }, 'viewer');
    expect(getLastSeenVersion(sso.id)).toBe(getAppVersion());
    expect(getAppVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('Control intro (controlIntroSeenAt)', () => {
  it('is null until seen, then the first dismissal keeps its date, per user', () => {
    expect(getControlIntroSeenAt('u1')).toBeNull();
    const first = setControlIntroSeen('u1', new Date('2026-11-27T23:31:00Z'));
    expect(first).toBe('2026-11-27T23:31:00.000Z');
    expect(setControlIntroSeen('u1', new Date('2026-12-25T10:00:00Z'))).toBe(first);
    expect(getControlIntroSeenAt('u2')).toBeNull();
  });

  it('does not disturb the same row\'s other preferences', () => {
    setSupportAskSeen('u1', new Date('2026-11-02T00:00:00Z'));
    setControlIntroSeen('u1');
    expect(getSupportAskSeenAt('u1')).toBe('2026-11-02T00:00:00.000Z');
  });
});

describe('web UI settings (uiSettings)', () => {
  it('is empty for a user who never saved any', () => {
    expect(getUiSettings('nobody')).toEqual({});
  });

  it('merges a patch: sets and replaces keys, null removes, unsent keys are kept', () => {
    expect(patchUiSettings('u1', { 'nebulis-theme': 'space', 'catalogs.observableOnly': '1' }))
      .toEqual({ 'nebulis-theme': 'space', 'catalogs.observableOnly': '1' });
    expect(patchUiSettings('u1', { 'nebulis-theme': 'night', 'catalogs.observableOnly': null, nebulis_media_tile_size: '240' }))
      .toEqual({ 'nebulis-theme': 'night', nebulis_media_tile_size: '240' });
    expect(getUiSettings('u1')).toEqual({ 'nebulis-theme': 'night', nebulis_media_tile_size: '240' });
  });

  it('is per user and leaves the other columns of the row alone', () => {
    setLastSeenVersion('u1', '2.2.3');
    patchUiSettings('u1', { 'nebulis-theme': 'light' });
    expect(getLastSeenVersion('u1')).toBe('2.2.3');
    expect(getUiSettings('u2')).toEqual({});
    setLastSeenVersion('u1', '2.2.4');
    expect(getUiSettings('u1')).toEqual({ 'nebulis-theme': 'light' });
  });

  it('reads a corrupt or non-object row as empty and drops non-string values', () => {
    db.prepare('INSERT INTO userPreferences (userId, uiSettings) VALUES (?, ?)').run('bad', '{not json');
    expect(getUiSettings('bad')).toEqual({});
    db.prepare('INSERT INTO userPreferences (userId, uiSettings) VALUES (?, ?)').run('arr', '["a"]');
    expect(getUiSettings('arr')).toEqual({});
    db.prepare('INSERT INTO userPreferences (userId, uiSettings) VALUES (?, ?)').run('mix', JSON.stringify({ a: 'x', b: 2, c: null }));
    expect(getUiSettings('mix')).toEqual({ a: 'x' });
  });

  it('refuses a patch that would store more than the key limit, and keeps the previous value', () => {
    const many = Object.fromEntries(Array.from({ length: MAX_UI_SETTINGS_KEYS }, (_, i) => [`k${i}`, 'v']));
    patchUiSettings('u1', many);
    expect(() => patchUiSettings('u1', { extra: 'v' })).toThrow(UiSettingsLimitError);
    expect(Object.keys(getUiSettings('u1'))).toHaveLength(MAX_UI_SETTINGS_KEYS);
  });

  it('validates the PATCH body', () => {
    expect(UiSettingsPatchSchema.safeParse({ 'nebulis-theme': 'dark', 'x.y': null }).success).toBe(true);
    expect(UiSettingsPatchSchema.safeParse({}).success).toBe(false);
    expect(UiSettingsPatchSchema.safeParse({ 'bad key': 'v' }).success).toBe(false);
    expect(UiSettingsPatchSchema.safeParse({ k: 1 }).success).toBe(false);
    expect(UiSettingsPatchSchema.safeParse({ k: 'x'.repeat(20_001) }).success).toBe(false);
    expect(UiSettingsPatchSchema.safeParse(['a']).success).toBe(false);
  });
});
