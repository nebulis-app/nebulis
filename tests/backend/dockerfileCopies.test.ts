import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { missingCopySources } from '../../scripts/lib/dockerfile-copies.mjs';

const ROOT = path.resolve(__dirname, '../..');

describe('Dockerfile COPY sources', () => {
  it('names every source that is not there', () => {
    const dockerfile = [
      'COPY package.json LICENSE ./',
      'COPY scripts/no-such-folder/ ./scripts/',
      'COPY --chown=node:node scripts/no-such-*.mjs ./scripts/',
      'COPY --from=web /app/dist ./dist',
      'COPY package.json \\',
      '  no-such-file.json ./',
    ].join('\n');
    expect(missingCopySources(dockerfile, ROOT)).toEqual(['scripts/no-such-folder/', 'scripts/no-such-*.mjs', 'no-such-file.json']);
  });

  it('finds every source of the real Dockerfile', () => {
    expect(missingCopySources(readFileSync(path.join(ROOT, 'docker/Dockerfile'), 'utf8'), ROOT)).toEqual([]);
  });
});
