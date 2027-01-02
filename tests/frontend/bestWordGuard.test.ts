/**
 * "Best" is a promise: a screen that calls a target best, suggested or worth shooting must get its order from the one
 * ranking (server/lib/best). Every English string that uses one of those words is sorted into one of four kinds in
 * tests/fixtures/best-words.json, so a new one cannot slip in unnoticed.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const WORDS = /\b(best|suggested|worth (shooting|imaging))\b/i;
const KINDS = ['target', 'time', 'weather', 'other'];

const found: string[] = [];
const dir = path.join(process.cwd(), 'src/locales/en');
for (const file of fs.readdirSync(dir)) {
  const walk = (value: unknown, at: string[]) => {
    if (typeof value === 'string') {
      if (WORDS.test(value)) found.push(`${file.replace('.json', '')}:${at.join('.')}`);
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, [...at, k]);
    }
  };
  walk(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')), []);
}
const listed = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/best-words.json'), 'utf8')) as Record<string, string>;

describe('every "best" on screen is accounted for', () => {
  it('lists each one as target, time, weather or other', () => {
    const missing = found.filter(key => !KINDS.includes(listed[key] ?? ''));
    expect(missing, `Add each to tests/fixtures/best-words.json:
  "target"   it calls an object or an order of objects best: the order must come from server/lib/best
  "time"     it calls a night or a time best for an object
  "weather"  it is about the sky or the forecast
  "other"    nothing to do with what to shoot or when`).toEqual([]);
  });

  it('lists nothing that is gone', () => {
    expect(Object.keys(listed).filter(key => !found.includes(key))).toEqual([]);
  });
});
