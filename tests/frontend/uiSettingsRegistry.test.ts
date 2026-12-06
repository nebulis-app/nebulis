import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { UI_SETTINGS, UI_SETTING_PATTERNS, uiSettingScope } from '../../src/lib/uiSettingsRegistry';

// The registry is the one list of what the web app stores and whether it follows the user. These checks keep it
// honest: every key can be stored by the server, no key is declared twice, and no entry outlives the code that used it.
// That every write goes through it is held by the compiler (setUiSetting takes only a registered key) and by ESLint
// (no direct localStorage writes in src).

const SERVER_KEY = /^[A-Za-z0-9_.:-]{1,120}$/; // UiSettingKeySchema in server/lib/userPreferences.ts

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe('UI settings registry', () => {
  it('declares every key with a scope the server can store', () => {
    for (const [key, scope] of Object.entries(UI_SETTINGS)) {
      expect(key, key).toMatch(SERVER_KEY);
      expect(['user', 'device']).toContain(scope);
    }
  });

  it('declares no listed key a second time through a pattern', () => {
    for (const key of Object.keys(UI_SETTINGS)) {
      expect(UI_SETTING_PATTERNS.filter(p => p.pattern.test(key)), key).toEqual([]);
    }
  });

  it('resolves pattern keys and refuses unknown ones', () => {
    expect(uiSettingScope('nebulis-backup-hero-collapsed')).toBe('device');
    expect(uiSettingScope('nebulis_migration_seen_2026-11-01T10:00:00.000Z')).toBe('user');
    expect(uiSettingScope('nebulis_control_plan_seen_3f2a')).toBe('device');
    expect(uiSettingScope('nebulis_auth_token')).toBeNull();
    expect(uiSettingScope('toString')).toBeNull();
  });

  it('lists no key the app no longer uses', () => {
    const root = path.resolve(__dirname, '../../src');
    const registry = path.join(root, 'lib', 'uiSettingsRegistry.ts');
    const code = sourceFiles(root).filter(f => f !== registry).map(f => fs.readFileSync(f, 'utf8')).join('\n');
    const unused = Object.keys(UI_SETTINGS).filter(key => !code.includes(`'${key}'`));
    expect(unused).toEqual([]);
  });
});
