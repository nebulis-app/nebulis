/**
 * The app's theme (Light, Dark, Space, Night) is chosen in Settings and passed down as `isDark`; it never drives
 * Tailwind's `dark:` variant, which follows the operating system instead. A `dark:` class therefore draws the wrong
 * color whenever the two disagree: the Devices list showed near-white dividers in Dark. Pick colors with `isDark`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../../src');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(tsx|ts)$/.test(entry.name) ? [full] : [];
  });
}

describe('theme colors', () => {
  it('never use the dark: variant, which follows the system instead of the chosen theme', () => {
    const offenders = sourceFiles(SRC).flatMap(file =>
      fs.readFileSync(file, 'utf8').split('\n').flatMap((line, i) =>
        /(^|[\s'"`])dark:[a-z]/.test(line) ? [`${path.relative(SRC, file)}:${i + 1}`] : []));
    expect(offenders).toEqual([]);
  });
});
