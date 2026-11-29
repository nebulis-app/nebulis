/**
 * Windows SMB implementation — uses UNC paths via Node.js fs (no smbclient required).
 *
 * On Windows, SMB shares are accessible as \\hostname\shareName\... natively.
 * For guest/no-auth shares (which the Seestar uses), this works out of the box.
 * For password-protected shares, net use mounts the credential once at startup.
 */
import fs from 'fs/promises';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  type SmbEntry,
  type SmbProfile,
  parseShareName,
  withSmbGuards,
  copyMountedFile,
  readFilePrefix,
} from './smb.shared.js';
import type { TelescopeProfile } from './telescopes.js';

const execFileAsync = promisify(execFile);

type Settings = SmbProfile;
type ProfileArg = Partial<Pick<TelescopeProfile, 'hostname' | 'shareName' | 'username' | 'password'>> | null | undefined;

/** `\\host\share` — the share root only, which is what `net use` authenticates
 *  against. Any folder inside the share is appended by toUncPath instead. */
function uncRoot(settings: Settings): string {
  const { share } = parseShareName(settings.shareName);
  return `\\\\${settings.hostname}\\${share}`;
}

function toUncPath(settings: Settings, smbPath: string): string {
  const { subpath } = parseShareName(settings.shareName);
  // Normalize the root before comparing. It used to be interpolated raw, so a
  // share field containing a forward slash produced a root with `/` while
  // `joined` came back normalized to `\` — the prefix check then failed and
  // reported "Path traversal detected" for a path that was legal and inside
  // the share. parseShareName now keeps separators out of `share` entirely,
  // but normalizing here means the guard compares like with like regardless.
  const root = path.win32.normalize(uncRoot(settings));
  const rel = path.win32.join(
    subpath.replace(/\//g, '\\'),
    smbPath.replace(/\//g, '\\'),
  );
  const joined = path.win32.normalize(path.win32.join(root, rel));
  // Defense in depth: even with sanitizePath/validatePathNoTraversal upstream,
  // assert the resulting UNC path is rooted inside the configured share.
  // path.win32.normalize collapses ".." segments, so a sneaky input that
  // bypasses upstream guards would otherwise escape `\\host\share`.
  if (!joined.toLowerCase().startsWith(root.toLowerCase())) {
    throw new Error('Path traversal detected');
  }
  return joined;
}

async function mountIfNeeded(settings: Settings): Promise<void> {
  if (settings.password) {
    await execFileAsync('net', [
      'use', uncRoot(settings),
      settings.password,
      `/user:${settings.username}`,
      '/persistent:no',
    ]).catch(() => {}); // ignore — already mounted or guest share
  }
}

export async function smbListDir(smbPath: string, profile?: ProfileArg): Promise<SmbEntry[]> {
  return withSmbGuards(smbPath, profile, async (settings) => {
  await mountIfNeeded(settings);
  const uncPath = toUncPath(settings, smbPath);

  try {
    const dirents = await fs.readdir(uncPath, { withFileTypes: true });
    const entries = await Promise.all(
      dirents
        .filter(e => e.name !== '.' && e.name !== '..')
        .map(async (e): Promise<SmbEntry> => {
          const stat = await fs.stat(path.win32.join(uncPath, e.name)).catch(() => null);
          return {
            name: e.name,
            type: e.isDirectory() ? 'dir' : 'file',
            size: stat?.size,
            mtime: stat?.mtime.toISOString(),
          };
        })
    );
    return entries;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`SMB connection failed: ${message}`);
  }
  });
}

export async function smbGetFile(smbPath: string, maxBytes?: number, profile?: ProfileArg): Promise<Buffer> {
  return withSmbGuards(smbPath, profile, async (settings) => {
  await mountIfNeeded(settings);
  const uncPath = toUncPath(settings, smbPath);

  try {
    return maxBytes ? await readFilePrefix(uncPath, maxBytes) : await fs.readFile(uncPath);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`Failed to get file: ${message}`);
  }
  });
}

/** Copy a file from the share straight to `destPath`, without reading it into memory. */
// The size only matters to the smbclient backend (it sizes a timeout); the signature is shared so the dispatcher calls every backend alike.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function smbCopyFileTo(smbPath: string, destPath: string, profile?: ProfileArg, _expectedBytes?: number): Promise<void> {
  return withSmbGuards(smbPath, profile, async (settings) => {
  await mountIfNeeded(settings);
  const uncPath = toUncPath(settings, smbPath);

  try {
    await copyMountedFile(uncPath, destPath);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`Failed to copy file: ${message}`);
  }
  });
}

export async function smbPutFile(smbPath: string, data: Buffer, profile?: ProfileArg): Promise<void> {
  return withSmbGuards(smbPath, profile, async (settings) => {
  await mountIfNeeded(settings);
  const uncPath = toUncPath(settings, smbPath);

  try {
    await fs.writeFile(uncPath, data);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`Failed to write file: ${message}`);
  }
  });
}

export async function smbDelete(smbPath: string, profile?: ProfileArg): Promise<void> {
  return withSmbGuards(smbPath, profile, async (settings) => {
  await mountIfNeeded(settings);
  const uncPath = toUncPath(settings, smbPath);

  try {
    await fs.unlink(uncPath);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`Failed to delete file: ${message}`);
  }
  }, { requireInsideBasePath: true });
}

/** Removes an empty folder. Never recursive: a folder that still holds anything fails. */
export async function smbRemoveDir(smbPath: string, profile?: ProfileArg): Promise<void> {
  return withSmbGuards(smbPath, profile, async (settings) => {
  await mountIfNeeded(settings);
  const uncPath = toUncPath(settings, smbPath);

  try {
    await fs.rmdir(uncPath);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`Failed to remove folder: ${message}`);
  }
  }, { requireInsideBasePath: true });
}
