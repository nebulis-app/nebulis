/**
 * Library — stream one already-resolved file to an HTTP client.
 *
 * These are a file's own bytes, which can say where it was taken, so the routes
 * need a login and the answer is cached only by the client that asked (never by
 * a proxy in front of the server). They used to read the whole file into a Buffer first,
 * once synchronously, so a request for a large file cost its full size in
 * memory (or stalled the event loop) per concurrent caller. This streams from
 * disk with `res.sendFile` instead: constant memory, Range support, ETag and
 * Last-Modified for free.
 *
 * The caller is responsible for turning a client-supplied path into `abs` via
 * `resolveLibraryFile` (fileResolver.ts), which is the containment check.
 */
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import type { Request, Response } from 'express';
import { fixedHeaderOf, type FitsHeaderFix } from '../fitsHeaderFix.js';
import { statLibraryFileForServe, TimeoutError } from '../libraryPath.js';
import { errnoCode } from '../errors.js';
import { log } from '../logger.js';

export interface ServeOptions {
  contentType: string;
  /** Full Content-Disposition header value, or omit to send none. */
  contentDisposition?: string;
  cacheControl?: string;
}

/**
 * Sends `abs`, or answers 404 (missing / not a regular file) or 503 with
 * Retry-After (a network library that is slow right now, which is transient).
 */
export async function sendLibraryFile(res: Response, abs: string, opts: ServeOptions, req?: Request, fix?: FitsHeaderFix | null): Promise<void> {
  let size = 0;
  let header: Buffer | null = null;
  try {
    const stat = await statLibraryFileForServe(abs);
    size = stat.size;
    if (!stat.isFile()) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    // Read before any response header is set, so a wedged share is the same 503 as a slow stat.
    if (req && fix) header = await fixedHeaderOf(abs, fix);
  } catch (err) {
    if (err instanceof TimeoutError) {
      log.warn({ path: abs }, 'library_file_busy');
      res.status(503).set('Retry-After', '2').type('text/plain').send('Library is busy, retry shortly');
    } else {
      res.status(404).type('text/plain').send('Not found');
    }
    return;
  }

  res.set('Content-Type', opts.contentType);
  res.set('Cache-Control', opts.cacheControl ?? 'private, max-age=3600');
  if (opts.contentDisposition) res.set('Content-Disposition', opts.contentDisposition);

  if (req && header) {
    await sendWithHeader(req, res, abs, size, header);
    return;
  }

  await new Promise<void>(resolve => {
    // dotfiles: 'allow' because `abs` is already contained and vetted by the
    // caller. With an absolute path and no `root`, 'deny' would reject any
    // library that merely lives under a dot-directory (~/.local/...), which the
    // old buffered reads served fine. Hidden files INSIDE the library are
    // filtered by isRealFile before a path gets here.
    res.sendFile(path.resolve(abs), { acceptRanges: true, dotfiles: 'allow' }, err => {
      // A dropped connection mid-stream is not worth a response or a log line.
      if (err && !res.headersSent) {
        const status = errnoCode(err) === 'ENOENT' ? 404 : 500;
        res.status(status).type('text/plain').send(status === 404 ? 'Not found' : 'Could not read file');
      }
      resolve();
    });
  });
}

/**
 * `abs` with its first `header.length` bytes replaced by `header` (a FITS header fixed for stacking, the same size:
 * see fitsHeaderFix.ts), with the single byte range a download resumes with (`bytes=<from>-` or `bytes=<from>-<to>`).
 * `res.sendFile` cannot send bytes that are not on disk, hence this.
 */
async function sendWithHeader(req: Request, res: Response, abs: string, size: number, header: Buffer): Promise<void> {
  let start = 0;
  let end = size - 1;
  const range = req.headers.range;
  res.set('Accept-Ranges', 'bytes');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    const from = m?.[1] ? Number(m[1]) : null;
    const to = m?.[2] ? Number(m[2]) : null;
    if (m && from !== null) { start = from; if (to !== null) end = Math.min(to, size - 1); }
    else if (m && to !== null) { start = Math.max(0, size - to); }
    if (!m || (from === null && to === null) || start > end || start >= size) {
      res.status(416).set('Content-Range', `bytes */${size}`).end();
      return;
    }
    res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.set('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') { res.end(); return; }
  if (start < header.length) res.write(header.subarray(start, Math.min(end + 1, header.length)));
  if (end < header.length) { res.end(); return; }
  try {
    await pipeline(fs.createReadStream(abs, { start: Math.max(start, header.length), end }), res);
  } catch {
    // A dropped connection mid-stream is not worth a response or a log line.
  }
}
