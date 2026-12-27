/**
 * The outside programs processing can use, found on the computer running Nebulis: by environment variable, then the path
 * saved in Settings, then the usual places, then PATH. A program counts as found only when it starts and names a version.
 * Nebulis never downloads or bundles them.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { getSolverStatus } from '../annotate/astap.js';
import { starColorLookupEnabled } from './gaia.js';
import { getArchiveConfig } from '../archive/archiveConfig.js';
import { remappedPathFor } from '../driveBindingState.js';
import db from '../db.js';
import { getLibraryDir } from '../libraryPath.js';
import { DATA_DIR } from '../paths.js';

export type ToolId = 'graxpert' | 'starnet';

export interface ToolStatus {
  id: ToolId;
  found: boolean;
  version: string | null;
  path: string | null;
  /** Where the path came from. */
  source: 'environment' | 'saved' | 'installed' | null;
  savedPath: string | null;
}

const TOOLS: Record<ToolId, { env: string; name: RegExp; versionArgs: string[]; places: () => string[]; commands: string[] }> = {
  graxpert: {
    env: 'GRAXPERT_PATH',
    // Only release-style suffixes, so a picture or data file called graxpert-something is not a match.
    name: /^graxpert([-_](v?\d+(\.\d+)*|linux|windows|win(32|64)?|macos|x86_64|x64|amd64|arm64))*(\.exe|\.appimage)?$/i,
    versionArgs: ['-v'],
    places: () => [
      '/Applications/GraXpert.app/Contents/MacOS/GraXpert',
      ...(process.env.ProgramFiles ? [path.join(process.env.ProgramFiles, 'GraXpert', 'GraXpert.exe')] : []),
      '/opt/graxpert/GraXpert',
    ],
    commands: ['graxpert', 'GraXpert'],
  },
  starnet: {
    env: 'STARNET_PATH',
    name: /^starnet(2|v2|\+\+)?(\.exe)?$/i,
    versionArgs: ['--version'],
    places: () => ['/usr/local/bin/starnet2', '/opt/starnet/starnet2'],
    commands: ['starnet2', 'starnet++'],
  },
};

const stmts = {
  get: db.prepare<[string], { path: string }>('SELECT path FROM processingTools WHERE tool = ?'),
  set: db.prepare('INSERT INTO processingTools (tool, path) VALUES (?, ?) ON CONFLICT(tool) DO UPDATE SET path = excluded.path'),
  clear: db.prepare('DELETE FROM processingTools WHERE tool = ?'),
};

export class ToolPathError extends Error {}

/** UNC and device paths. Looking at one can already send Windows credentials to another computer. */
const isNetworkPath = (file: string): boolean => /^[\\/]{2}/.test(file);

/** Every folder whose contents arrive through Nebulis or that it reads pictures from. */
function pictureFolders(): string[] {
  const sources = db.prepare<[], { rootPath: string }>('SELECT rootPath FROM librarySources').all().map(s => s.rootPath);
  const drives = db.prepare<[], { id: string; localPath: string }>('SELECT id, localPath FROM telescopeTransports').all()
    .flatMap(t => [t.localPath, remappedPathFor(t.id)]);
  const profiles = db.prepare<[], { localPath: string }>('SELECT localPath FROM telescopeProfiles').all().map(t => t.localPath);
  return [DATA_DIR, getLibraryDir(), getArchiveConfig().path, ...sources, ...drives, ...profiles]
    .filter((dir): dir is string => !!dir);
}

/** A folder as the file system knows it, so another spelling of the same folder (letter case, a link) still matches. */
function identity(dir: string): string {
  const { dev, ino } = fs.statSync(dir, { bigint: true });
  return `${dev}:${ino}`;
}

function isInPictureFolder(file: string): boolean {
  // A folder that cannot be read (an unplugged drive) cannot hold a file that was just found.
  const denied = new Set(pictureFolders().flatMap(dir => { try { return [identity(dir)]; } catch { return []; } }));
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (denied.has(identity(dir))) return true;
    if (dir === path.dirname(dir)) return false;
  }
}

/**
 * A saved path is something the server will run, so it has to be the program it says it is (also after links are followed)
 * and must not be a file anyone could have put there through Nebulis.
 */
export function checkToolPath(id: ToolId, file: string): string {
  const { name } = TOOLS[id];
  if (isNetworkPath(file)) throw new ToolPathError('The program has to be on the computer running Nebulis, not a network share');
  if (!path.isAbsolute(file)) throw new ToolPathError('Give the full path to the program');
  let real: string;
  try {
    // The native form also turns a mapped Windows drive into the network path behind it.
    real = fs.realpathSync.native(file);
    if (!fs.statSync(real).isFile()) throw new Error('not a file');
  } catch {
    throw new ToolPathError('There is no program at that path on the computer running Nebulis');
  }
  if (isNetworkPath(real)) throw new ToolPathError('The program has to be on the computer running Nebulis, not a network share');
  if (!name.test(path.basename(file)) || !name.test(path.basename(real))) throw new ToolPathError('That file is not named like this program');
  if (isInPictureFolder(real)) throw new ToolPathError('The program cannot be inside a folder Nebulis stores or imports pictures in');
  return path.resolve(file);
}

async function versionOf(id: ToolId, file: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await promisify(execFile)(file, TOOLS[id].versionArgs, { timeout: 60_000, windowsHide: true });
    return /version:?\s*v?(\d+(\.\d+)+)/i.exec(`${stdout}\n${stderr}`)?.[1] ?? null;
  } catch {
    return null;
  }
}

function candidates(id: ToolId): { file: string; source: NonNullable<ToolStatus['source']> }[] {
  const tool = TOOLS[id];
  const env = process.env[tool.env]?.trim();
  const saved = stmts.get.get(id)?.path;
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const onPath = (process.env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute)
    .flatMap(dir => tool.commands.map(c => path.join(dir, c + suffix)));
  return [
    ...(env ? [{ file: env, source: 'environment' as const }] : []),
    ...(saved ? [{ file: saved, source: 'saved' as const }] : []),
    ...[...tool.places(), ...onPath].map(file => ({ file, source: 'installed' as const })),
  ];
}

/** Asking a program for its version takes seconds, so an answer is kept until it is asked for again. */
const found = new Map<ToolId, Promise<ToolStatus>>();

async function detect(id: ToolId): Promise<ToolStatus> {
  const savedPath = stmts.get.get(id)?.path ?? null;
  for (const { file, source } of candidates(id)) {
    if (!fs.existsSync(file)) continue;
    // A saved path is checked again each time: what is at it can have changed.
    if (source === 'saved') { try { checkToolPath(id, file); } catch { continue; } }
    const version = await versionOf(id, file);
    if (version) return { id, found: true, version, path: file, source, savedPath };
  }
  return { id, found: false, version: null, path: null, source: null, savedPath };
}

export function toolStatus(id: ToolId): Promise<ToolStatus> {
  let status = found.get(id);
  if (!status) { status = detect(id); found.set(id, status); }
  return status;
}

export function forgetTools(): void { found.clear(); }

export async function listTools(): Promise<{ tools: ToolStatus[]; solverReady: boolean; starColorLookup: boolean }> {
  return { tools: await Promise.all([toolStatus('graxpert'), toolStatus('starnet')]), solverReady: getSolverStatus().ready, starColorLookup: starColorLookupEnabled() };
}

export function saveToolPath(id: ToolId, file: string | null): void {
  if (file) stmts.set.run(id, checkToolPath(id, file));
  else stmts.clear.run(id);
  found.delete(id);
}
