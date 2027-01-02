import zlib from 'zlib';
import { Request, Response, NextFunction } from 'express';
import { log } from '../lib/logger.js';

/**
 * Standard API response envelope.
 * All JSON responses are wrapped in: { ok, data, meta?, error? }
 *
 * Native clients (iOS/macOS) can rely on this consistent shape
 * for Codable/Decodable structs.
 */
export interface ApiResponse<T = unknown> {
  ok: boolean;
  data: T | null;
  meta?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
    [detail: string]: unknown;
  };
}

/**
 * Wraps res.json to automatically apply the API envelope.
 * Call res.json(data) as normal — the middleware transforms it.
 * To send an error, use res.apiError() instead.
 */
/** Bodies smaller than this are sent as they are: gzip saves nothing worth its time on them. */
const GZIP_MIN_CHARS = 32 * 1024;

export function apiEnvelope(req: Request, res: Response, next: NextFunction) {
  const plainJson = res.json.bind(res);
  const acceptsGzip = /\bgzip\b/i.test(String(req.headers?.['accept-encoding'] ?? ''));

  /**
   * Send an enveloped body, gzipped when it is large. File lists repeat one long path three times per file (a night
   * of 500 sub-frames is 700 KB of JSON, about 60 KB gzipped), and nothing in front of a native install compresses
   * for us. Fastest level, on this thread: a few milliseconds, less than the stringify beside it, and it cannot queue
   * behind thumbnail renders the way the asynchronous call would. `res.send` still sets the ETag and answers 304.
   */
  const originalJson = (body: unknown): Response => {
    if (!acceptsGzip || req.method === 'HEAD' || res.getHeader('Content-Encoding')) return plainJson(body);
    const text = JSON.stringify(body);
    // JSON.stringify returns undefined for a bare `undefined`; let Express deal with the odd cases.
    if (typeof text !== 'string' || text.length < GZIP_MIN_CHARS) return plainJson(body);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.vary('Accept-Encoding');
    return res.send(zlib.gzipSync(text, { level: zlib.constants.Z_BEST_SPEED }));
  };

  /**
   * Every API error passes through here, so a route that answers 5xx without logging still leaves a line.
   * 502 to 504 are the telescope or another service not answering, which a polled page repeats for hours.
   */
  const logServerError = (code: string, message: string) => {
    if (res.statusCode < 500 || res.locals?.errorLogged) return;
    const level = res.statusCode >= 502 && res.statusCode <= 504 ? 'warn' : 'error';
    log[level]({ status: res.statusCode, code, method: req.method, path: `${req.baseUrl ?? ''}${req.path}`, message }, 'api_error');
  };

  // Attach helper for success responses with meta
  res.apiSuccess = function (data: unknown, meta?: Record<string, unknown>) {
    return originalJson({ ok: true, data, meta: meta || undefined });
  };

  // Attach helper for error responses
  // `details` adds machine-readable fields next to code and message (for
  // example `maxSize` on a 413), so a client need not parse the message.
  res.apiError = function (statusCode: number, code: string, message: string, details?: Record<string, unknown>) {
    res.status(statusCode);
    logServerError(code, message);
    return originalJson({ ok: false, data: null, error: { ...details, code, message } });
  };

  // Type guard: narrows `unknown` to `Record<string, unknown>` so we can safely
  // read properties without casts. `in` requires an object operand, so the
  // guard is the proof the compiler needs.
  function isRecord(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === 'object';
  }

  // Override res.json so existing route handlers get automatic wrapping.
  // Express types `res.json` as `Send<any, this>`; a function taking an
  // optional body and returning the bound original's Response satisfies it
  // directly, so no assertion is needed.
  res.json = function (body?: unknown) {
    // If already wrapped (has 'ok' field), pass through
    if (isRecord(body) && 'ok' in body) {
      if (body.ok === false && isRecord(body.error)) logServerError(String(body.error.code), String(body.error.message));
      return originalJson(body);
    }

    // If this is an error response (status >= 400), wrap as error
    if (res.statusCode >= 400) {
      const message = isRecord(body) && 'error' in body
        ? String(body.error)
        : 'An error occurred';
      logServerError(getErrorCode(res.statusCode), message);
      return originalJson({
        ok: false,
        data: null,
        error: {
          code: getErrorCode(res.statusCode),
          message,
        },
      });
    }

    // Wrap success responses
    return originalJson({ ok: true, data: body });
  };

  next();
}

function getErrorCode(status: number): string {
  switch (status) {
    case 400: return 'BAD_REQUEST';
    case 401: return 'UNAUTHORIZED';
    case 403: return 'FORBIDDEN';
    case 404: return 'NOT_FOUND';
    case 409: return 'CONFLICT';
    case 422: return 'VALIDATION_ERROR';
    case 429: return 'RATE_LIMITED';
    case 500: return 'INTERNAL_ERROR';
    case 502: return 'BAD_GATEWAY';
    case 503: return 'SERVICE_UNAVAILABLE';
    default: return 'ERROR';
  }
}

// Extend Express types
declare global {
  namespace Express {
    interface Response {
      apiSuccess: (data: unknown, meta?: Record<string, unknown>) => Response;
      apiError: (statusCode: number, code: string, message: string, details?: Record<string, unknown>) => Response;
    }
  }
}
