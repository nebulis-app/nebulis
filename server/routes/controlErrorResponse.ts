/**
 * The one mapping from a telescope failure to an HTTP answer.
 *
 * Two routes used to carry their own copy and had drifted: a timeout was
 * `TELESCOPE_TIMEOUT` on one and `TELESCOPE_UNREACHABLE` on the other, and one
 * copy did not know `ControlError` at all. The library's own error types decide
 * the status and code here; only the fallback for an unexpected error is the
 * caller's.
 */
import type { Response } from 'express';
import { ControlError } from '../lib/seestar/controlTypes.js';
import { ScopeLinkError } from '../lib/seestar/scopeLink.js';
import { log } from '../lib/logger.js';

export interface ControlErrorFallback {
  /** Prefix for the unexpected-error log line, e.g. 'seestar-control'. */
  tag: string;
  code: string;
  message: string;
}

export function sendControlError(res: Response, err: unknown, fallback: ControlErrorFallback): void {
  if (err instanceof ControlError) {
    res.apiError(err.status, err.code, err.message);
    return;
  }
  if (err instanceof ScopeLinkError) {
    switch (err.kind) {
      case 'released': res.apiError(409, 'DISCONNECTED', err.message); return;
      case 'no-key': res.apiError(409, 'NO_CONNECTION_KEY', err.message); return;
      case 'rejected-key': res.apiError(409, 'CONNECTION_KEY_REJECTED', err.message); return;
      case 'command': res.apiError(409, 'DEVICE_ERROR', err.message); return;
      case 'timeout': res.apiError(504, 'TELESCOPE_TIMEOUT', err.message); return;
      default: res.apiError(502, 'TELESCOPE_UNREACHABLE', err.message); return;
    }
  }
  log.error({ err }, `[${fallback.tag}] unexpected failure`);
  res.apiError(500, fallback.code, fallback.message);
}
