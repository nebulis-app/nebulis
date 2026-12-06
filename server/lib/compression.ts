/**
 * Response compression for everything this server sends.
 *
 * The browser is usually on the same LAN as the server (or on the telescope's
 * own Wi-Fi), and the machine serving is a NAS or a mini PC, so the transfer is
 * the slow part and the CPU is not. Measured on the production build
 * (`scripts/perf-audit.mjs`, 2026-12-06, first visit): the app ships 3.31 MiB of
 * JavaScript and CSS, gzip takes that to 1.00 MiB, and on a 1.6 Mbps link the
 * LCP falls from 19.1 s to 7.2 s.
 *
 * gzip rather than brotli on purpose: zlib's gzip runs at hundreds of MB/s,
 * while brotli at a level low enough to be cheap saves only a little more, and
 * both run on the machine that is also serving thumbnails and talking to the
 * telescope. 0.73 MiB (brotli 11) against 1.00 MiB (gzip 6) is not worth that.
 *
 * The `compression` default filter is `compressible(content-type)`, which
 * already skips JPEG, WebP, woff2 and video. Do not add types to it: compressing
 * an already-compressed format spends CPU to make the body larger.
 */
import compression from 'compression';
import type { RequestHandler } from 'express';

export const compressResponses: RequestHandler = compression({
  /**
   * Below this many bytes the response header and the CPU cost more than the
   * saved bytes, and small JSON (health, one setting) is most of the traffic the
   * app makes.
   */
  threshold: 1024,
  /**
   * zlib's default. Level 9 saves a few percent more for several times the CPU,
   * on a device that is also serving pictures.
   */
  level: 6,
});
