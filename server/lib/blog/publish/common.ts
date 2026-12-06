/**
 * What every host needs: the built site as a list of files with their hashes, the difference with what the host has, and
 * errors that say why a publish failed in words the user can act on.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { builtFiles, SITE_DIR } from '../build.js';

export interface LocalFile {
  /** Relative to the site, with forward slashes. */
  path: string;
  size: number;
  /** SHA-1 of the bytes (Netlify's digest). */
  sha1: string;
  /** The Git blob id of the bytes. */
  gitSha: string;
  abs: string | null;
  /** For files the host needs that the site does not hold on disk. */
  bytes?: Buffer;
}

export function describeBytes(rel: string, bytes: Buffer, abs: string | null): LocalFile {
  return {
    path: rel,
    size: bytes.length,
    sha1: crypto.createHash('sha1').update(bytes).digest('hex'),
    gitSha: crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'),
    abs,
    bytes: abs ? undefined : bytes,
  };
}

/** The built site, file by file. */
export function localManifest(): LocalFile[] {
  const dir = SITE_DIR();
  return builtFiles().map(rel => {
    const abs = path.join(dir, rel);
    return describeBytes(rel, fs.readFileSync(abs), abs);
  });
}

export function readLocal(file: LocalFile): Buffer {
  return file.bytes ?? fs.readFileSync(file.abs!);
}

export interface Plan {
  added: string[];
  updated: string[];
  removed: string[];
  unchanged: number;
  /** Bytes to send. */
  bytes: number;
  files: number;
}

/** Local files against the host's (path → hash in the same scheme). */
export function diff(local: LocalFile[], remote: Map<string, string>, hashOf: (f: LocalFile) => string): Plan {
  const plan: Plan = { added: [], updated: [], removed: [], unchanged: 0, bytes: 0, files: local.length };
  const seen = new Set<string>();
  for (const f of local) {
    seen.add(f.path);
    const there = remote.get(f.path);
    if (there === undefined) { plan.added.push(f.path); plan.bytes += f.size; }
    else if (there !== hashOf(f)) { plan.updated.push(f.path); plan.bytes += f.size; }
    else plan.unchanged++;
  }
  for (const p of remote.keys()) if (!seen.has(p)) plan.removed.push(p);
  plan.added.sort(); plan.updated.sort(); plan.removed.sort();
  return plan;
}

export const ERROR_CODES = ['token', 'rights', 'not-found', 'quota', 'empty-repo', 'conflict', 'network', 'host', 'timeout', 'privacy', 'busy'] as const;
export type PublishErrorCode = (typeof ERROR_CODES)[number];

/** A publish that failed, with a reason the user can act on; the live site is left as it was. */
export class PublishError extends Error {
  constructor(public code: PublishErrorCode, message: string) {
    super(message);
    this.name = 'PublishError';
  }
}

/** A host's HTTP answer, as a PublishError. */
export function hostError(host: string, status: number, detail: string): PublishError {
  const said = detail ? `: ${detail.slice(0, 300)}` : '';
  if (status === 401) return new PublishError('token', `${host} refused the token (expired, revoked or mistyped)${said}`);
  if (status === 403 && /rate limit|quota|abuse/i.test(detail)) return new PublishError('quota', `${host} asks to slow down: try again later${said}`);
  if (status === 403) return new PublishError('rights', `The token has no right to do this on ${host}${said}`);
  if (status === 404) return new PublishError('not-found', `${host} does not know this repository or site, or the token cannot see it${said}`);
  if (status === 409 && /empty/i.test(detail)) return new PublishError('empty-repo', `The repository is empty: add a first file (a README) on GitHub, then publish again${said}`);
  if (status === 409 || status === 422) return new PublishError('conflict', `${host} refused the change${said}`);
  if (status === 429) return new PublishError('quota', `${host} asks to slow down: try again later${said}`);
  return new PublishError('host', `${host} answered ${status}${said}`);
}

/** fetch with a time limit; a network failure becomes a PublishError. */
export async function call(host: string, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 60_000) });
  } catch (err) {
    const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new PublishError(timeout ? 'timeout' : 'network', timeout ? `${host} did not answer in time` : `${host} could not be reached`);
  }
}

/** The answer's error text, from a JSON `message` or the plain body. */
export async function errorText(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text) as { message?: unknown; error?: unknown };
    if (typeof body.message === 'string') return body.message;
    if (typeof body.error === 'string') return body.error;
  } catch { /* not JSON */ }
  return text.trim();
}
