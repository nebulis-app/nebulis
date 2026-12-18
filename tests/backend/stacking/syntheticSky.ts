import fs from 'fs';
import type { BayerPattern, RowOrder } from '../../../server/lib/stacking/types.js';
import type { Similarity } from '../../../server/lib/stacking/align.js';

/** A small seeded generator (mulberry32), so a made-up sky is the same in every run. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng: () => number): number {
  return Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
}

/** How a frame sits against the sky: turned about the center, then shifted. */
export interface Pose { degrees: number; dx: number; dy: number }

export interface FrameOptions {
  /** More header cards, as a telescope would write them. */
  header?: Record<string, string | number | boolean>;
  bayer?: BayerPattern;
  exposureSec?: number;
  /** Multiplies the starlight: 0.7 for thin cloud. */
  brightness?: number;
  /** Sky level in counts. */
  sky?: number;
  noise?: number;
  trail?: { x0: number; y0: number; x1: number; y1: number; level: number };
  hotPixels?: { x: number; y: number; level: number }[];
  rowOrder?: RowOrder;
  /** Added to every pixel, after the flat. */
  dark?: (x: number, y: number) => number;
  /** What share of the light reaches a pixel. */
  flat?: (x: number, y: number) => number;
  blank?: boolean;
  noiseSeed?: number;
  /** Star width, sigma in pixels. */
  sigma?: number;
}

export const SKY = 1000;
export const NOISE = 30;

/** Stars at known places, drawn into 16-bit frames turned and shifted the way an alt-azimuth telescope's are. */
export class SyntheticSky {
  readonly width: number;
  readonly height: number;
  readonly stars: { x: number; y: number; peak: number }[] = [];
  private nextNoise = 1000;

  constructor(opts: { width: number; height: number; stars: number; seed: number }) {
    this.width = opts.width;
    this.height = opts.height;
    const rng = seeded(opts.seed);
    for (let i = 0; i < opts.stars; i++) {
      // Over a region larger than the frame, so a turned frame still has stars in its corners.
      const x = -80 + rng() * (opts.width + 160), y = -80 + rng() * (opts.height + 160);
      this.stars.push({ x, y, peak: Math.exp(Math.log(1500) + rng() * (Math.log(25000) - Math.log(1500))) });
    }
  }

  place(x: number, y: number, pose: Pose): { x: number; y: number } {
    const a = (pose.degrees * Math.PI) / 180, cx = this.width / 2, cy = this.height / 2;
    return {
      x: cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a) + pose.dx,
      y: cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a) + pose.dy,
    };
  }

  /** The exact mapping from a frame's pixels to the unturned sky. */
  trueTransform(pose: Pose): Similarity {
    const a = (pose.degrees * Math.PI) / 180, c = Math.cos(a), s = -Math.sin(a), cx = this.width / 2, cy = this.height / 2;
    const px = cx + pose.dx, py = cy + pose.dy;
    return { a: c, b: s, tx: cx - (c * px - s * py), ty: cy - (s * px + c * py) };
  }

  render(pose: Pose, opts: FrameOptions = {}): Uint16Array {
    const { width: w, height: h } = this;
    const sigma = opts.sigma ?? 1.6, light = opts.brightness ?? 1, noise = opts.noise ?? NOISE;
    const rng = seeded(opts.noiseSeed ?? this.nextNoise++);
    const image = new Float64Array(w * h).fill(opts.sky ?? SKY);
    if (!opts.blank) {
      const r = Math.ceil(sigma * 5);
      for (const star of this.stars) {
        const p = this.place(star.x, star.y, pose);
        for (let y = Math.max(0, Math.trunc(p.y) - r); y <= Math.min(h - 1, Math.trunc(p.y) + r); y++) {
          for (let x = Math.max(0, Math.trunc(p.x) - r); x <= Math.min(w - 1, Math.trunc(p.x) + r); x++) {
            image[y * w + x] += light * star.peak * Math.exp(-((x - p.x) ** 2 + (y - p.y) ** 2) / (2 * sigma * sigma));
          }
        }
      }
    }
    if (opts.trail) {
      const t = opts.trail, steps = Math.trunc(Math.hypot(t.x1 - t.x0, t.y1 - t.y0) * 2);
      for (let i = 0; i <= steps; i++) {
        const u = i / Math.max(1, steps), x = Math.round(t.x0 + (t.x1 - t.x0) * u), y = Math.round(t.y0 + (t.y1 - t.y0) * u);
        if (x >= 0 && x < w && y >= 0 && y < h) image[y * w + x] = SKY + t.level;
      }
    }
    const out = new Uint16Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const v = image[i] * (opts.flat?.(x, y) ?? 1) + (opts.dark?.(x, y) ?? 0) + noise * gaussian(rng);
        out[i] = Math.max(0, Math.min(65535, Math.round(v)));
      }
    }
    for (const p of opts.hotPixels ?? []) out[p.y * w + p.x] = Math.min(65535, out[p.y * w + p.x] + p.level);
    return out;
  }

  writeFrame(file: string, pose: Pose, opts: FrameOptions = {}): void {
    let pixels = this.render(pose, opts);
    if (opts.rowOrder === 'BOTTOM-UP') pixels = flipRows(pixels, this.width);
    writeFits16(file, this.width, this.height, pixels, {
      ...(opts.bayer ? { BAYERPAT: opts.bayer } : {}),
      ...(opts.rowOrder ? { ROWORDER: opts.rowOrder } : {}),
      EXPTIME: opts.exposureSec ?? 10,
      ...opts.header,
      'DATE-OBS': '2026-12-07T22:00:00',
      OBJECT: 'M42',
    });
  }
}

export function flipRows(pixels: Uint16Array<ArrayBuffer>, width: number): Uint16Array<ArrayBuffer> {
  const out = new Uint16Array(pixels.length), h = pixels.length / width;
  for (let y = 0; y < h; y++) out.set(pixels.subarray((h - 1 - y) * width, (h - y) * width), y * width);
  return out;
}

type HeaderValues = Record<string, string | number>;

function headerBytes(values: [string, string | number | boolean][]): Buffer {
  const cards = values.map(([key, v]) => {
    const text = typeof v === 'string' ? `'${v.padEnd(8)}'` : typeof v === 'boolean' ? (v ? 'T' : 'F').padStart(20) : String(v).padStart(20);
    return `${key.padEnd(8)}= ${text}`.padEnd(80);
  });
  cards.push('END'.padEnd(80));
  const text = cards.join('');
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), 'latin1');
}

/** Any BITPIX, for the reader's tests. */
export function writeFits(file: string, width: number, height: number, bitpix: number, values: ArrayLike<number>,
                          extra: HeaderValues = {}, planes = 1): void {
  const bpp = Math.abs(bitpix) / 8, bzero = typeof extra.BZERO === 'number' ? extra.BZERO : 0;
  const body = Buffer.alloc(Math.ceil((values.length * bpp) / 2880) * 2880);
  for (let i = 0; i < values.length; i++) {
    const v = values[i] - bzero;
    if (bitpix === 8) body.writeUInt8(v, i);
    else if (bitpix === 16) body.writeInt16BE(v, i * 2);
    else if (bitpix === 32) body.writeInt32BE(v, i * 4);
    else if (bitpix === -32) body.writeFloatBE(v, i * 4);
    else body.writeDoubleBE(v, i * 8);
  }
  const header = headerBytes([
    ['SIMPLE', true], ['BITPIX', bitpix], ['NAXIS', planes > 1 ? 3 : 2], ['NAXIS1', width], ['NAXIS2', height],
    ...(planes > 1 ? [['NAXIS3', planes] as [string, number]] : []),
    ...Object.entries(extra),
  ]);
  fs.writeFileSync(file, Buffer.concat([header, body]));
}

export function writeFits16(file: string, width: number, height: number, pixels: ArrayLike<number>, extra: HeaderValues = {}): void {
  writeFits(file, width, height, 16, pixels, { BZERO: 32768, BSCALE: 1, ...extra });
}

/** A float FITS read back whole, independent of the code under test. */
export function readFloatFits(file: string): { width: number; height: number; planes: Float32Array[]; header: Record<string, string>; dataOffset: number } {
  const buf = fs.readFileSync(file);
  const header: Record<string, string> = {};
  let offset = 0;
  for (let at = 0; ; at += 80) {
    const card = buf.toString('latin1', at, at + 80);
    if (card.startsWith('END ')) { offset = Math.ceil((at + 80) / 2880) * 2880; break; }
    if (card[8] === '=') header[card.slice(0, 8).trim()] = card.slice(10).split(' / ')[0].trim();
  }
  const width = Number(header.NAXIS1), height = Number(header.NAXIS2), count = Number(header.NAXIS3 ?? 1);
  const planes = Array.from({ length: count }, (_, p) => {
    const plane = new Float32Array(width * height);
    for (let i = 0; i < plane.length; i++) plane[i] = buf.readFloatBE(offset + (p * plane.length + i) * 4);
    return plane;
  });
  return { width, height, planes, header, dataOffset: offset };
}
