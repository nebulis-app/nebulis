import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeCallouts, type Box, type Callout, type CalloutRing } from '../../src/lib/annotateLabels';

/**
 * The answers every app must give. The Mac/iOS and Android tests read copies of this file, so after a change here:
 * `NEBULIS_WRITE_CALLOUT_FIXTURE=1 npx vitest run tests/frontend/annotateLabels.test.ts`, then copy it to
 * `nebulis-apple/NebulisDesktop/Tests/` (AnnotationCalloutFixture.swift) and `nebulis-android/app/src/test/resources/`.
 */
const FIXTURE = path.join(__dirname, '..', 'fixtures', 'annotate-callouts.json');

interface Case {
  name: string;
  rings: CalloutRing[];
  bounds: Box;
  fontSize: number;
  minHit: number;
  keepClear: Box[];
  sides: Record<string, number>;
}
const base = { bounds: { x: 0, y: 0, w: 400, h: 700 }, fontSize: 12.5, minHit: 44, keepClear: [], sides: {} };
const ring = (id: string, x: number, y: number, r: number, w: number, twoLine = false): CalloutRing => ({ id, x, y, r, w, twoLine });

const CASES: Case[] = [
  { ...base, name: 'one object in the open', rings: [ring('a', 200, 350, 20, 80)] },
  { ...base, name: 'a small galaxy inside a larger ring (NGC4627 in the Whale)', rings: [ring('whale', 199, 360, 34, 104, true), ring('hockey', 92, 471, 19, 148, true), ring('inner', 207, 351, 8, 75)] },
  { ...base, name: 'objects along the right edge (M106)', bounds: { x: 0, y: 0, w: 363, h: 690 }, minHit: 30, rings: [ring('m106', 191.4, 345, 41.4, 50), ring('n4217', 346.6, 405, 13.2, 75), ring('n4218', 345, 101.2, 8.3, 75), ring('n4220', 325.6, 174, 8.3, 75), ring('n4248', 247, 313.6, 8.3, 75), ring('n4288', 109, 641.2, 8.3, 75)] },
  { ...base, name: 'a ring that nearly fills the picture', rings: [ring('m42', 200, 350, 168, 130, true), ring('m43', 215, 250, 15, 60)] },
  { ...base, name: 'corners of the picture', rings: [ring('tl', 6, 6, 12, 90, true), ring('br', 394, 694, 12, 90, true)] },
  { ...base, name: 'two objects in nearly the same place', rings: [ring('a', 200, 350, 14, 90), ring('b', 206, 352, 14, 90)] },
  { ...base, name: 'the viewer has a card in the way', rings: [ring('a', 100, 120, 14, 90)], keepClear: [{ x: 10, y: 50, w: 290, h: 60 }] },
  { ...base, name: 'zoomed in past the ring', rings: [ring('big', 220, 330, 900, 110, true)] },
  { ...base, name: 'a label keeps the corner it had', rings: [ring('a', 200, 350, 20, 80)], sides: { a: 1 } },
  { ...base, name: 'an export at another size', bounds: { x: 0, y: 0, w: 2160, h: 3840 }, fontSize: 48, minHit: 0, rings: [ring('whale', 1145.7, 1977.2, 192.9, 400, true), ring('inner', 1191.9, 1925.4, 46, 270)] },
];

const place = (c: Case): Callout[] => placeCallouts(c.rings, { ...c, sides: new Map(Object.entries(c.sides)) });
const round = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_, x: unknown) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)));
const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('placeCallouts', () => {
  it('gives the answers the other apps are checked against', () => {
    const now = CASES.map(c => ({ ...c, expected: round(place(c)) }));
    if (process.env.NEBULIS_WRITE_CALLOUT_FIXTURE) fs.writeFileSync(FIXTURE, `${JSON.stringify(now, null, 1)}\n`);
    expect(now).toEqual(JSON.parse(fs.readFileSync(FIXTURE, 'utf8')));
  });

  it.each(CASES)('$name: every label is on the picture, clear of the others and of the cards', c => {
    const out = place(c);
    expect(out.map(o => o.id)).toEqual(c.rings.map(r => r.id));
    for (const [i, o] of out.entries()) {
      expect(o.box.x).toBeGreaterThanOrEqual(c.bounds.x);
      expect(o.box.x + o.box.w).toBeLessThanOrEqual(c.bounds.x + c.bounds.w);
      expect(o.box.y).toBeGreaterThanOrEqual(c.bounds.y);
      expect(o.box.y + o.box.h).toBeLessThanOrEqual(c.bounds.y + c.bounds.h);
      expect(o.hit.h).toBeGreaterThanOrEqual(c.minHit);
      for (const other of [...out.slice(0, i).map(p => p.box), ...c.keepClear]) expect(hits(o.box, other)).toBe(false);
    }
  });

  it('never covers a small object with a label', () => {
    for (const c of CASES.slice(0, 3)) {
      for (const o of place(c)) for (const r of c.rings) expect(hits(o.box, { x: r.x - r.r * 0.7, y: r.y - r.r * 0.7, w: r.r * 1.4, h: r.r * 1.4 })).toBe(false);
    }
  });

  it('places a crowded field quickly enough to follow a zoom', () => {
    const many = Array.from({ length: 120 }, (_, i) => ring(`o${i}`, 20 + (i * 97) % 1160, 20 + (i * 53) % 760, 9, 80));
    const start = performance.now();
    placeCallouts(many, { bounds: { x: 0, y: 0, w: 1200, h: 800 }, fontSize: 12.5, minHit: 30 });
    // A loose ceiling: it catches a runaway placement, not a busy machine (442 ms seen under coverage).
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
