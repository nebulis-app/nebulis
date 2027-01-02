import { existsSync, globSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The files a Dockerfile copies from the build context that are not under `root`. Any one of them fails the image
 * build, which for the public repo is only seen on GitHub, after the release is out.
 */
export function missingCopySources(dockerfile, root) {
  return dockerfile.replace(/\\\r?\n/g, ' ').split('\n').flatMap(line => {
    const words = line.trim().split(/\s+/);
    if (words[0] !== 'COPY' || words.some(w => w.startsWith('--from='))) return [];
    const sources = words.slice(1).filter(w => !w.startsWith('--')).slice(0, -1);
    return sources.filter(src => (/[*?[]/.test(src) ? globSync(src, { cwd: root }).length === 0 : !existsSync(resolve(root, src))));
  });
}
