/**
 * Finds the Seestar app file a person has just downloaded, so they need not look for it themselves. It only works when the
 * browser runs on the server's own computer: only then is "your Downloads folder" the same folder for both.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request } from 'express';

export interface FoundAppFile { name: string; path: string; size: number; modifiedAt: number }

const APP_FILE = /seestar.*\.(apk|xapk)$/i;

export const downloadsDir = (): string => path.join(os.homedir(), 'Downloads');

/** The newest Seestar app file in the folder itself, or null, also when the folder is missing or may not be read. */
export async function findAppFile(dir = downloadsDir()): Promise<FoundAppFile | null> {
  let names: string[];
  try { names = await fs.promises.readdir(dir); } catch { return null; }
  let newest: FoundAppFile | null = null;
  for (const name of names.filter(n => APP_FILE.test(n))) {
    const file = path.join(dir, name);
    try {
      const info = await fs.promises.lstat(file);
      // A browser fills a file of its own name (.crdownload, .part) and renames it, except Firefox, which first leaves an empty one.
      if (!info.isFile() || info.size === 0) continue;
      if (!newest || info.mtimeMs > newest.modifiedAt) newest = { name, path: file, size: info.size, modifiedAt: info.mtimeMs };
    } catch { /* gone again */ }
  }
  return newest;
}

/** Whether a request came from a browser on this computer, and not through a proxy that hides who asked. */
export function isSameComputer(req: Pick<Request, 'headers' | 'socket'>): boolean {
  if (req.headers.forwarded || req.headers['x-forwarded-for']) return false;
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  if (!peer) return false;
  return Object.values(os.networkInterfaces()).some(list => list?.some(a => a.address === peer)) || /^127\./.test(peer) || peer === '::1';
}
