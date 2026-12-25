/**
 * Writes the shared frame-analysis fixtures: a few small synthetic FITS files, `expected.json` (the metrics the server's
 * analyzer reads from them) and `verdicts.json` (ranked sets of metrics with the verdicts the server gives them).
 *
 * The macOS app has its own port of the analyzer and the ranking (NebulisDesktop/Services/Imaging/{FrameAnalyzer,
 * FrameField,FrameRanking}.swift). The two agree only if something checks them against the same inputs, so this script
 * writes the files to this repo's tests/fixtures/frame-analysis/ AND straight into the Mac project's
 * Tests/Fixtures/FrameAnalysis/ (no manual copy), and both test suites assert against them. `expected.json` records each
 * file's sha256 so a copy that drifts is caught as a different file, not as a mysterious number.
 *
 * Run after any change to server/lib/frameAnalysis/{measure,field,ranking}.ts that is meant to change a measurement or
 * a verdict, and bump FRAME_METRICS_VERSION in the same change (and `FrameAnalyzer.version` in the Mac app):
 *
 *   npx tsx scripts/gen-frame-analysis-fixtures.ts
 *
 * See the frame analysis notes.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { precessFromJ2000 } from '../server/lib/precession.js';
import { FRAME_METRICS_VERSION, measureFrame, type FrameMetrics, type TargetSpec } from '../server/lib/frameAnalysis/measure.js';
import { rankFrames, rankNight, type NightFrame } from '../server/lib/frameAnalysis/ranking.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'tests', 'fixtures', 'frame-analysis');
/** The Mac project's copy, written by the same run. Absent when nebulis-apple is not checked out beside nebulis-web. */
const MAC_OUT = path.join(HERE, '..', '..', 'nebulis-apple', 'NebulisDesktop', 'Tests', 'Fixtures', 'FrameAnalysis');

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

interface Spec {
  name: string;
  w: number;
  h: number;
  seed: number;
  stars: number;
  sigmaX?: number;
  sigmaY?: number;
  streak?: boolean;
  bayer?: string;
  ra?: number;
  dec?: number;
  /** Extra header cards: numbers as they are, strings quoted. */
  header?: Record<string, number | string>;
  /** A broad glow standing in for a nebula or galaxy. */
  blob?: { x: number; y: number; sigma: number; amp: number };
  /** Dark tiles over part of the view, the way a roof looks: the share of light they take. */
  roof?: number;
  /** Smooth darkening toward the corners, the way a lens does it: the share of light lost at the corner. */
  vignette?: number;
  /** A round shadow: the sky inside a disc is dimmed by `dim` (0.05 is 5 %). */
  shadow?: { x: number; y: number; radius: number; dim: number };
  /** The object the analyzer is asked to find in this frame. */
  target?: TargetSpec;
}

/** A 2.4 arcsecond-per-pixel TAN solution centered on the frame, the way a plate solver writes it. */
const WCS = { CRVAL1: 83.82, CRVAL2: -5.39, CRPIX1: 200.5, CRPIX2: 150.5, CD1_1: -0.000666667, CD1_2: 0, CD2_1: 0, CD2_2: 0.000666667 };

const SPECS: Spec[] = [
  { name: 'clean.fits', w: 320, h: 240, seed: 11, stars: 70 },
  { name: 'trailed.fits', w: 320, h: 240, seed: 12, stars: 70, sigmaX: 3.4, sigmaY: 1.4 },
  { name: 'streak.fits', w: 320, h: 240, seed: 13, stars: 70, streak: true },
  { name: 'sparse.fits', w: 320, h: 240, seed: 14, stars: 9 },
  { name: 'bayer-pointed.fits', w: 400, h: 300, seed: 15, stars: 90, bayer: 'RGGB', ra: 83.82, dec: -5.39 },
  // A dew ring: a round shadow on plain sky, over the middle of the frame.
  { name: 'shadow.fits', w: 400, h: 300, seed: 16, stars: 70, shadow: { x: 140, y: 120, radius: 30, dim: 0.05 } },
  // Something standing in the view, and a lens that darkens just as much but smoothly.
  { name: 'roof.fits', w: 480, h: 360, seed: 22, stars: 60, roof: 0.25 },
  { name: 'vignette.fits', w: 480, h: 360, seed: 23, stars: 60, vignette: 0.5 },
  // A plate-solved frame with a glow standing in for the object, 30 pixels off the frame's center.
  {
    name: 'target-solved.fits', w: 400, h: 300, seed: 17, stars: 70,
    header: { ...WCS, INSTRUME: 'Seestar S50' },
    blob: { x: 230.4, y: 150.5, sigma: 28, amp: 160 },
    target: { ra: 83.82 - 0.02, dec: -5.39, radiusArcmin: 3 },
  },
  // No plate solution: only the pointing, a focal length and a pixel size. The object is at the pointing, so it is taken to be at the center.
  {
    name: 'target-pointed.fits', w: 400, h: 300, seed: 18, stars: 70, ra: 83.82, dec: -5.39,
    header: { FOCALLEN: 250, XPIXSZ: 2.9, TELESCOP: 'Seestar S50' },
    blob: { x: 200, y: 150, sigma: 28, amp: 160 },
    target: { ra: 83.82, dec: -5.39, radiusArcmin: 3 },
  },
  // A Seestar's pointing is in coordinates of the date, the catalog's object in J2000: about 24 arcminutes apart in 2026, far more than
  // the allowed offset. Placed only because the object is also looked for where it sits on the frame's own date.
  {
    name: 'target-pointed-of-date.fits', w: 400, h: 300, seed: 19, stars: 70, ...pointingOfDate(83.82, -5.39, '2026-11-17T04:11:39'),
    header: { FOCALLEN: 250, XPIXSZ: 2.9, TELESCOP: 'Seestar S50', 'DATE-OBS': '2026-11-17T04:11:39.378190' },
    blob: { x: 200, y: 150, sigma: 28, amp: 160 },
    target: { ra: 83.82, dec: -5.39, radiusArcmin: 3 },
  },
  // The pointing written as text (Telescope.live's ACP): sexagesimal RA and DEC strings, hours and degrees.
  {
    name: 'target-pointed-text.fits', w: 400, h: 300, seed: 20, stars: 70,
    header: { FOCALLEN: 250, XPIXSZ: 2.9, RA: '05 35 16.80', DEC: '-05 23 24.0' },
    blob: { x: 200, y: 150, sigma: 28, amp: 160 },
    target: { ra: 83.82, dec: -5.39, radiusArcmin: 3 },
  },
  // No RA or DEC at all, only OBJCTRA (hours) and OBJCTDEC.
  {
    name: 'target-pointed-objctra.fits', w: 400, h: 300, seed: 21, stars: 70,
    header: { FOCALLEN: 250, XPIXSZ: 2.9, OBJCTRA: '5 35 16.80', OBJCTDEC: '-5 23 24.0' },
    blob: { x: 200, y: 150, sigma: 28, amp: 160 },
    target: { ra: 83.82, dec: -5.39, radiusArcmin: 3 },
  },
];

/** The header pointing (degrees) of a telescope that writes coordinates of the date, for an object at J2000. */
function pointingOfDate(ra: number, dec: number, utc: string): { ra: number; dec: number } {
  const p = precessFromJ2000({ ra: ra / 15, dec }, new Date(`${utc}Z`));
  return { ra: Math.round(p.ra * 15 * 1e6) / 1e6, dec: Math.round(p.dec * 1e6) / 1e6 };
}

function pixels(spec: Spec): Int16Array {
  const { w, h } = spec;
  const rand = rng(spec.seed);
  const data = new Float32Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = 1000 + (rand() + rand() + rand() - 1.5) * 12;
  const sx = spec.sigmaX ?? 1.6, sy = spec.sigmaY ?? 1.6;
  for (let k = 0; k < spec.stars; k++) {
    const cx = 20 + rand() * (w - 40), cy = 20 + rand() * (h - 40);
    const amp = 300 + rand() * 4000;
    for (let y = Math.floor(cy - 8); y <= Math.ceil(cy + 8); y++) {
      for (let x = Math.floor(cx - 8); x <= Math.ceil(cx + 8); x++) {
        const dx = x - cx, dy = y - cy;
        data[y * w + x] += amp * Math.exp(-(dx * dx) / (2 * sx * sx) - (dy * dy) / (2 * sy * sy));
      }
    }
  }
  if (spec.shadow) {
    const { x: sx0, y: sy0, radius, dim } = spec.shadow;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - sx0) ** 2 + (y - sy0) ** 2 <= radius * radius) data[y * w + x] -= (data[y * w + x] - 0) * dim;
  }
  if (spec.roof) {
    // The lower right half, in rows of tiles.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x / w + y / h > 1) data[y * w + x] *= 1 - spec.roof * (Math.floor((x + y) / 64) % 2 === 0 ? 1 : 0.4);
  }
  if (spec.vignette) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] *= 1 - spec.vignette * (((x - w / 2) ** 2 + (y - h / 2) ** 2) / (w * w / 4 + h * h / 4));
  }
  if (spec.blob) {
    const { x: bx, y: by, sigma, amp } = spec.blob;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] += amp * Math.exp(-((x - bx) ** 2 + (y - by) ** 2) / (2 * sigma * sigma));
  }
  if (spec.streak) {
    for (let x = 0; x < w; x++) {
      const y = Math.round(h * 0.2 + x * 0.5);
      for (let d = -1; d <= 1; d++) if (y + d >= 0 && y + d < h) data[(y + d) * w + x] += 90;
    }
  }
  // Unsigned 16-bit: stored = value - 32768 with BZERO = 32768.
  return Int16Array.from(data, v => Math.round(v) - 32768);
}

function fits(spec: Spec): Buffer {
  const cards: string[] = [
    'SIMPLE  =                    T',
    'BITPIX  =                   16',
    'NAXIS   =                    2',
    `NAXIS1  = ${String(spec.w).padStart(20)}`,
    `NAXIS2  = ${String(spec.h).padStart(20)}`,
    'BZERO   =                32768',
    'BSCALE  =                    1',
  ];
  if (spec.bayer) cards.push(`BAYERPAT= '${spec.bayer}'`.padEnd(30));
  for (const [k, v] of Object.entries(spec.header ?? {})) {
    cards.push(typeof v === 'string' ? `${k.padEnd(8)}= '${v}'` : `${k.padEnd(8)}= ${String(v).padStart(20)}`);
  }
  if (spec.ra !== undefined) cards.push(`RA      = ${String(spec.ra).padStart(20)}`);
  if (spec.dec !== undefined) cards.push(`DEC     = ${String(spec.dec).padStart(20)}`);
  cards.push('END');
  const header = Buffer.from(cards.map(c => c.padEnd(80)).join('').padEnd(Math.ceil((cards.length * 80) / 2880) * 2880), 'ascii');
  const px = pixels(spec);
  const data = Buffer.alloc(Math.ceil((px.length * 2) / 2880) * 2880);
  for (let i = 0; i < px.length; i++) data.writeInt16BE(px[i], i * 2);
  return Buffer.concat([header, data]);
}

function metric(o: Partial<FrameMetrics> = {}): FrameMetrics {
  return {
    width: 480, height: 360, starCount: 700, fwhm: 3.2, elongation: 1.08, orientation: null, background: 1200, noise: 14,
    gradient: 0.02, roughness: 0.01, peakSNR: 40, signal: 52000, streak: null, saturatedFraction: 0, target: null, spots: [],
    rig: { camera: 'S50', focal: 250, scale: 2.4 }, ra: null, dec: null, ...o,
  };
}

/** A night's frames: every figure moves a little from frame to frame, like a real night. */
function night(seed: number, count: number, o: Partial<FrameMetrics> = {}, drift: (i: number) => Partial<FrameMetrics> = () => ({})): FrameMetrics[] {
  const rand = rng(seed);
  const jitter = (v: number, share: number): number => Math.round(v * (1 + (rand() - 0.5) * 2 * share) * 1000) / 1000;
  return Array.from({ length: count }, (_, i) => {
    const base = { ...metric(o), ...drift(i) };
    return {
      ...base,
      starCount: Math.round(jitter(base.starCount, 0.05)),
      fwhm: base.fwhm === null ? null : jitter(base.fwhm, 0.04),
      elongation: base.elongation === null ? null : jitter(base.elongation, 0.03),
      noise: jitter(base.noise, 0.04),
      background: jitter(base.background, 0.01),
      signal: base.signal === null ? null : jitter(base.signal, 0.04),
    };
  });
}

interface VerdictSet { name: string; metrics: FrameMetrics[]; history: FrameMetrics[] }

function verdictSets(): VerdictSet[] {
  const spotA = { x: 50, y: 60, diameter: 48, depth: 5.2 };
  const spotB = { x: 220, y: 150, diameter: 56, depth: 6.1 };
  const clear = night(101, 14);
  const trouble = [
    ...night(102, 10),
    ...night(103, 1, { starCount: 210, signal: 14000, background: 1500 }),
    ...night(104, 1, { elongation: 1.9, orientation: 20 }),
    ...night(105, 1, { starCount: 2, fwhm: null, elongation: null, signal: null, peakSNR: null }),
    ...night(106, 1, { fwhm: 5.4 }),
    ...night(107, 1, { noise: 26 }),
    ...night(108, 1, { streak: { angle: 33, strength: 0.4 } }),
    ...night(109, 1, { elongation: 1.35 }),
  ];
  const hazy = night(110, 14, {}, i => ({ starCount: Math.round(700 - i * 28), signal: 52000 - i * 2300 }));
  const mosaic = [
    ...night(111, 12, { starCount: 800, ra: 83.8, dec: -5.4 }, i => ({ ra: 83.8 + (i % 3) * 0.1, dec: -5.4 + (i % 4) * 0.08 })),
    ...night(112, 12, { starCount: 300, signal: 21000, ra: 87.4, dec: -5.4 }, i => ({ ra: 87.4 + (i % 3) * 0.1, dec: -5.4 + (i % 4) * 0.08 })),
    ...night(113, 1, { starCount: 520 }),
  ];
  const spots = night(114, 12, {}, i => ({ spots: i < 8 ? [spotA] : i < 11 ? [spotA, spotB] : [] }));
  const spotsHistory = night(115, 30, {}, () => ({ spots: [spotA] }));
  const tonight = night(116, 10, { signal: 31000, target: { x: 240, y: 180, radius: 90, signal: 40, snr: 3.2 } });
  const history = night(117, 40, { target: { x: 240, y: 180, radius: 90, signal: 90, snr: 8.5 }, noise: 13 });
  const dim = night(118, 12, { signal: 52000, noise: 14, spots: [] }, i => (i >= 10 ? { signal: 14000, noise: 22 } : {}));
  const roof = { gradient: 0.28, roughness: 0.15 };
  const roofLastTwo = night(121, 14, {}, i => (i >= 12 ? roof : {}));
  const roofAllNight = night(122, 14, roof);
  const noSignal = night(119, 12, { signal: null, peakSNR: null }, i => (i === 11 ? { starCount: 250 } : {}));
  return [
    { name: 'clear-night', metrics: clear, history: [] },
    { name: 'one-of-each-problem', metrics: trouble, history: [] },
    { name: 'hazy-night', metrics: hazy, history: [] },
    { name: 'mosaic-two-fields', metrics: mosaic, history: [] },
    { name: 'spots-within-the-night', metrics: spots, history: [] },
    { name: 'spots-against-other-nights', metrics: spots, history: spotsHistory },
    { name: 'faint-against-other-nights', metrics: tonight, history },
    { name: 'dim-last-two', metrics: dim, history: [] },
    { name: 'no-flux-measured', metrics: noSignal, history: [] },
    { name: 'fewer-than-five-frames', metrics: night(120, 3), history: [] },
    { name: 'blocked-last-two', metrics: roofLastTwo, history: [] },
    { name: 'blocked-all-night', metrics: roofAllNight, history: [] },
    { name: 'blocked-all-night-against-other-nights', metrics: roofAllNight, history },
    { name: 'bright-nebula-every-night', metrics: roofAllNight, history: night(123, 20, roof) },
    { name: 'blocked-single-frame', metrics: night(124, 1, roof), history: [] },
    { name: 'uneven-but-smooth', metrics: night(125, 12, { gradient: 0.35, roughness: 0.01 }), history: [] },
    { name: 'blocked-pointed-elsewhere', metrics: [...night(126, 12, { ra: 83.8, dec: -5.4 }), ...night(127, 2, { ra: 87.4, dec: -5.4, ...roof })], history: [] },
    { name: 'too-little-history', metrics: tonight, history: history.slice(0, 9) },
  ];
}

const tagged = (metrics: FrameMetrics[], filter: string | null, exposure: string | null): NightFrame[] => metrics.map(m => ({ filter, exposure, metrics: m }));

interface NightSet { name: string; frames: NightFrame[]; other: NightFrame[]; deleted?: NightFrame[] }

/** Whole nights: frames of different filters, exposures and telescopes are ranked each against its own kind. */
function nightSets(): NightSet[] {
  const s50 = { camera: 'Seestar S50', focal: 250, scale: 2.4 };
  const s30 = { camera: 'Seestar S30', focal: 150, scale: 4.0 };
  return [
    {
      name: 'two-filters-in-one-night',
      frames: [
        ...tagged(night(201, 10, { rig: s50 }), 'IRCUT', '10.0s'),
        ...tagged(night(202, 10, { rig: s50, starCount: 450, signal: 21000, noise: 11 }), 'LP', '10.0s'),
      ],
      other: [],
    },
    {
      name: 'two-exposures-in-one-night',
      frames: [
        ...tagged(night(203, 8, { rig: s50 }), 'IRCUT', '10.0s'),
        ...tagged(night(204, 8, { rig: s50, signal: 150000, background: 1900, noise: 22, starCount: 1100 }), 'IRCUT', '30.0s'),
      ],
      other: [],
    },
    {
      name: 'two-telescopes-and-a-bad-frame',
      frames: [
        ...tagged(night(205, 8, { rig: s50 }), 'IRCUT', '10.0s'),
        ...tagged(night(206, 8, { rig: s30, width: 960, height: 540, starCount: 300, signal: 9000 }), 'IRCUT', '10.0s'),
        ...tagged(night(207, 1, { rig: s50, starCount: 190, signal: 12000 }), 'IRCUT', '10.0s'),
      ],
      other: [],
    },
    {
      name: 'focal-lengths-within-five-percent-are-one-train',
      frames: [
        ...tagged(night(208, 6, { rig: { camera: 'Rig', focal: 250, scale: 2.4 } }), 'L', '60s'),
        ...tagged(night(209, 6, { rig: { camera: 'Rig', focal: 255, scale: 2.35 } }), 'L', '60s'),
        ...tagged(night(210, 1, { rig: { camera: 'Rig', focal: 255, scale: 2.35 }, signal: 14000, starCount: 180 }), 'L', '60s'),
      ],
      other: [],
    },
    {
      // Ten good frames and one just above the clouds line stay; the eight cloudy ones were deleted. The deleted ones still
      // count in the yardsticks, so the frame near the line keeps the grade it had (nebulis-app/nebulis#186).
      name: 'deleted-frames-still-count',
      frames: tagged(night(215, 11, { rig: s50 }, i => ({ signal: [4600, 4900, 5200, 5500, 5800, 6100, 6400, 6700, 7000, 7300, 4430][i] })), 'IRCUT', '10.0s'),
      other: [],
      deleted: tagged(night(216, 8, { rig: s50, signal: 1500 }), 'IRCUT', '10.0s'),
    },
    {
      name: 'other-nights-help-only-their-own-filter',
      frames: [
        ...tagged(night(211, 10, { rig: s50, signal: 31000 }), 'IRCUT', '10.0s'),
        ...tagged(night(212, 10, { rig: s50, signal: 21000, starCount: 450 }), 'LP', '10.0s'),
      ],
      other: [
        ...tagged(night(213, 40, { rig: s50 }), 'IRCUT', '10.0s'),
        ...tagged(night(214, 40, { rig: s50, signal: 21000, starCount: 450 }), 'LP', '30.0s'),
      ],
    },
  ];
}

const files: Record<string, { sha256: string; target?: TargetSpec; metrics: FrameMetrics }> = {};
const outDirs = [OUT, ...(fs.existsSync(path.dirname(MAC_OUT)) ? [MAC_OUT] : [])];
for (const dir of outDirs) fs.mkdirSync(dir, { recursive: true });
for (const spec of SPECS) {
  const buf = fits(spec);
  files[spec.name] = {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    ...(spec.target ? { target: spec.target } : {}),
    metrics: measureFrame(buf, spec.target ?? null),
  };
  for (const dir of outDirs) fs.writeFileSync(path.join(dir, spec.name), buf);
}
const sets = verdictSets().map(set => {
  const ranked = rankFrames(set.metrics, set.history);
  return { ...set, verdicts: ranked.verdicts, reference: ranked.reference };
});
const nights = nightSets().map(set => {
  const ranked = rankNight(set.frames, set.other, set.deleted ?? []);
  return { ...set, verdicts: ranked.verdicts, reference: ranked.reference };
});
for (const dir of outDirs) {
  fs.writeFileSync(path.join(dir, 'expected.json'), JSON.stringify({ version: FRAME_METRICS_VERSION, files }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'verdicts.json'), JSON.stringify({ version: FRAME_METRICS_VERSION, sets, nights }, null, 2) + '\n');
}
console.log(`wrote ${SPECS.length} fixtures, expected.json and verdicts.json (${sets.length} sets, ${nights.length} nights) to ${outDirs.length} folder(s) (analyzer version ${FRAME_METRICS_VERSION})`);
if (outDirs.length === 1) console.log('nebulis-apple is not checked out beside this repo: the Mac copy was NOT written');
