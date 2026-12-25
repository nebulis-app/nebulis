/**
 * Writes the shared fixture for the 15-night ensemble outlook: one made-up Open-Meteo response, three sites with a clock, and
 * the nights the server's `computeOutlook` gives for each.
 *
 * The Mac app computes the same outlook itself when no server is there (NebulisDesktop/Services/EnsembleOutlookLocal.swift,
 * a port of server/lib/ensembleOutlook.ts). The two agree only if something checks them against the same input, so this writes
 * tests/fixtures/ensemble-outlook/outlook.json AND the Mac project's Tests/Fixtures/EnsembleOutlook/outlook.json in one run;
 * `tests/backend/ensembleOutlookFixture.test.ts` and the Mac `EnsembleOutlookParityTests` both assert against it.
 *
 * Run after any change to the scoring in server/lib/ensembleOutlook.ts that is meant to change an answer, and change the Swift
 * copy in the same piece of work:
 *
 *   DATA_DIR=$(mktemp -d) LOGS_DIR=$(mktemp -d) npx tsx scripts/gen-ensemble-outlook-fixture.ts
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { computeOutlook, parseEnsemble, DEFAULT_OUTLOOK_THRESHOLDS } from '../server/lib/ensembleOutlook.js';
import type { ImagingWindowPrefs } from '../server/lib/imagingWindow.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_PATH = path.join(HERE, '..', 'tests', 'fixtures', 'ensemble-outlook', 'outlook.json');
const MAC_PATH = path.join(HERE, '..', '..', 'nebulis-apple', 'NebulisDesktop', 'Tests', 'Fixtures', 'EnsembleOutlook', 'outlook.json');

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Deterministic Open-Meteo-shaped JSON: a cloud regime per day and model, scatter per member, GEM ending early and GFS with
 *  gaps, so the coverage rule and the nulls are exercised. */
export function buildResponse(): { hourly: Record<string, unknown> } {
  const start = Date.parse('2026-12-04T00:00:00Z');
  const hours = 16 * 24;
  const times = Array.from({ length: hours }, (_, i) => start + i * 3_600_000);
  const rand = rng(20261204);
  const hourly: Record<string, unknown> = { time: times.map(t => t / 1000) };
  const models = [['ecmwf_ifs025_ensemble', 6, 16], ['gem_global_ensemble', 4, 10], ['ncep_gefs_seamless', 4, 16]] as const;
  for (const [model, count, days] of models) {
    const regime = Array.from({ length: 16 }, () => rand() * 100);
    for (let m = 0; m < count; m++) {
      const key = m === 0 ? `cloud_cover_${model}` : `cloud_cover_member${String(m).padStart(2, '0')}_${model}`;
      hourly[key] = times.map((_, i) => {
        if (i >= days * 24) return null;
        if (model === 'ncep_gefs_seamless' && m === 2 && i % 7 === 0) return null;
        const v = regime[Math.floor(i / 24)]! + (rand() - 0.5) * 70;
        return Math.round(Math.min(100, Math.max(0, v)));
      });
    }
  }
  return { hourly };
}

export const SITES: { name: string; lat: number; lon: number; timeZone: string; window: ImagingWindowPrefs }[] = [
  { name: 'Prairie View, OK', lat: 36.1, lon: -97.9, timeZone: 'America/Chicago', window: { darkness: 'astronomical', startOffsetMin: 0, endOffsetMin: 0 } },
  { name: 'Annecy, nautical with offsets', lat: 45.9, lon: 6.13, timeZone: 'Europe/Paris', window: { darkness: 'nautical', startOffsetMin: 30, endOffsetMin: -30 } },
  { name: 'Oulu, far north', lat: 65.0, lon: 25.47, timeZone: 'Europe/Helsinki', window: { darkness: 'astronomical', startOffsetMin: 0, endOffsetMin: 0 } },
];

/** 7:30 AM in Prairie View: past the 7 AM rollover, so the first night is the one that begins this evening. */
export const NOW = '2026-12-04T13:30:00Z';

export function buildFixture() {
  const response = buildResponse();
  const data = parseEnsemble(response);
  return {
    now: NOW,
    thresholds: DEFAULT_OUTLOOK_THRESHOLDS,
    response,
    cases: SITES.map(s => ({
      ...s,
      expected: computeOutlook(data, { lat: s.lat, lon: s.lon, timeZone: s.timeZone, window: s.window }, new Date(NOW)),
    })),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = `${JSON.stringify(buildFixture(), null, 1)}\n`;
  for (const target of [FIXTURE_PATH, MAC_PATH]) {
    if (target === MAC_PATH && !fs.existsSync(path.dirname(path.dirname(path.dirname(MAC_PATH))))) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    console.log(`wrote ${path.relative(process.cwd(), target)}`);
  }
}
