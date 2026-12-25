import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isRecord } from './typeGuards.js';

// The running app's version, from the package.json that ships with it. The same candidates as meta.ts: the source tree in
// development, and the stub one level above the bundled server in native builds.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_CANDIDATES = [
  path.resolve(HERE, '..', '..', 'package.json'),
  path.resolve(HERE, '..', 'package.json'),
  path.resolve(HERE, 'package.json'),
  path.resolve(path.dirname(process.execPath), 'package.json'),
];

let cachedAppVersion: string | null = null;

/** The running version, or '0.0.0' when no package.json can be read. */
export function getAppVersion(): string {
  if (cachedAppVersion !== null) return cachedAppVersion;
  for (const pkgPath of PKG_CANDIDATES) {
    try {
      if (!fs.existsSync(pkgPath)) continue;
      const pkg: unknown = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (isRecord(pkg) && typeof pkg.version === 'string') {
        cachedAppVersion = pkg.version;
        return cachedAppVersion;
      }
    } catch {
      // try the next candidate
    }
  }
  cachedAppVersion = '0.0.0';
  return cachedAppVersion;
}
