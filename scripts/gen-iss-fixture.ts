/**
 * Writes the shared fixture for the Mac's own ISS predictions: a real ISS orbit (the one the Skyfield fixtures use), the
 * positions SGP4 gives for it, the Moon's, and the passes and transits `server/lib/iss` finds for a few sites and dates.
 *
 * The Mac computes the same things itself when no server is there (NebulisDesktop/Services/IssSgp4.swift, IssMoon.swift,
 * IssPredict.swift: ports of satellite.js and server/lib/iss). The two agree only if something checks them against the same input,
 * so this writes tests/fixtures/iss/local-parity.json AND the Mac project's Tests/Fixtures/Iss/local-parity.json in one run;
 * `tests/backend/issLocalFixture.test.ts` and the Mac `IssLocalParityTests` both assert against it.
 *
 * Run after any change to server/lib/iss that is meant to change an answer, and change the Swift copy in the same piece of work:
 *
 *   DATA_DIR=$(mktemp -d) LOGS_DIR=$(mktemp -d) npx tsx scripts/gen-iss-fixture.ts
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as satellite from 'satellite.js';
import { PassCalculator } from '../server/lib/iss/passes.js';
import { TransitFinder } from '../server/lib/iss/transits.js';
import { moonPosition } from '../server/lib/iss/moon.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ISS_FIXTURE_PATH = path.join(HERE, '..', 'tests', 'fixtures', 'iss', 'local-parity.json');
const MAC_PATH = path.join(HERE, '..', '..', 'nebulis-apple', 'NebulisDesktop', 'Tests', 'Fixtures', 'Iss', 'local-parity.json');

export const LINE1 = '1 25544U 98067A   26329.91216986  .00004667  00000+0  90971-4 0  9996';
export const LINE2 = '2 25544  51.6316 219.7524 0007469  65.5575 294.6192 15.49587810596824';

const PASS_CASES = [
  { name: 'Paris', latitude: 48.85, longitude: 2.35, from: '2026-11-26T00:00:00Z', days: 3 },
  { name: 'Prairie View, OK', latitude: 36.1, longitude: -97.9, from: '2026-11-27T00:00:00Z', days: 3 },
  { name: 'Southern hemisphere', latitude: -33.87, longitude: 151.21, from: '2026-11-28T00:00:00Z', days: 2 },
];
const TRANSIT_CASES = [
  { name: 'Spain, near the Skyfield transit', latitude: 37.95, longitude: 0.55, from: '2026-12-01T00:00:00Z', days: 3, radiusKm: 50 },
  { name: 'Paris, wide radius', latitude: 48.85, longitude: 2.35, from: '2026-11-26T00:00:00Z', days: 7, radiusKm: 100 },
];
const SAMPLE_TIMES = ['2026-11-26T00:00:00Z', '2026-11-26T12:34:56.789Z', '2026-11-28T03:00:00Z', '2026-12-02T10:24:56Z', '2026-12-05T23:59:59Z'];
const MOON_TIMES = ['2026-11-26T00:00:00Z', '2026-12-02T10:24:56Z', '2027-03-15T06:00:00Z'];

export function buildFixture() {
  const satrec = satellite.twoline2satrec(LINE1, LINE2);
  const positions = SAMPLE_TIMES.map(t => {
    const pv = satellite.propagate(satrec, new Date(t));
    return { t, position: (pv as { position: { x: number; y: number; z: number } }).position };
  });
  return {
    line1: LINE1,
    line2: LINE2,
    positions,
    moon: MOON_TIMES.map(t => { const m = moonPosition(new Date(t)); return { t, x: m.x, y: m.y, z: m.z, distanceKm: m.distanceKm }; }),
    passes: PASS_CASES.map(c => ({
      ...c,
      expected: new PassCalculator(LINE1, LINE2, { latitude: c.latitude, longitude: c.longitude })
        .passes(new Date(c.from), new Date(Date.parse(c.from) + c.days * 86_400_000)),
    })),
    transits: TRANSIT_CASES.map(c => {
      const finder = new TransitFinder(LINE1, LINE2, { lat: c.latitude, lon: c.longitude });
      const from = new Date(c.from);
      const to = new Date(Date.parse(c.from) + c.days * 86_400_000);
      return {
        ...c,
        expected: [...finder.find('moon', from, to, c.radiusKm), ...finder.find('sun', from, to, c.radiusKm)]
          .sort((a, b) => Date.parse(a.time) - Date.parse(b.time)),
      };
    }),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = `${JSON.stringify(buildFixture(), null, 1)}\n`;
  for (const target of [ISS_FIXTURE_PATH, MAC_PATH]) {
    if (target === MAC_PATH && !fs.existsSync(path.dirname(path.dirname(path.dirname(MAC_PATH))))) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    console.log(`wrote ${path.relative(process.cwd(), target)}`);
  }
}
