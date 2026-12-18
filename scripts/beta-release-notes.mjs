#!/usr/bin/env node
/**
 * Prints the text of the GitHub pre-release for a beta tag. Run by the `prerelease` job in
 * .github/workflows/docker-publish.yml.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const IMAGE = 'ghcr.io/nebulis-app/nebulis';
const MANIFEST_URL = 'https://downloads.nebulis.app/app/v1/beta/index.json';

function unreleasedSection(changelog) {
  const lines = changelog.split('\n');
  const start = lines.findIndex(l => /^## Unreleased\b/.test(l));
  if (start === -1) return '';
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

export function betaReleaseNotes({ changelog, version, build, manifest }) {
  const parts = [
    `Test build of ${version} (build ${build}). It may have bugs, so back up your data first.`,
    `## Docker\n\n\`\`\`\n${IMAGE}:beta\n\`\`\`\n\n\`:beta\` always follows the newest build. To stay on this version use \`${IMAGE}:${version}-beta\`.`,
  ];
  // Installers come from `release:beta`, so only link the manifest when it describes this same build.
  if (manifest?.latest?.build === build) {
    const links = Object.values(manifest.latest.artifacts ?? {}).map(a => `- [${a.url.split('/').pop()}](${a.url})`);
    if (links.length) parts.push(`## Installers\n\n${links.join('\n')}`);
  }
  const changes = unreleasedSection(changelog);
  if (changes) parts.push(`## Changes\n\n${changes}`);
  return `${parts.join('\n\n')}\n`;
}

async function main() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  let manifest = null;
  try {
    const res = await fetch(MANIFEST_URL, { signal: AbortSignal.timeout(15000), headers: { 'cache-control': 'no-cache' } });
    if (res.ok) manifest = await res.json();
  } catch {
    // No installer links is better than no pre-release.
  }
  process.stdout.write(betaReleaseNotes({
    changelog: readFileSync('CHANGELOG.md', 'utf8'),
    version: pkg.version.replace(/-.*$/, ''),
    build: pkg.buildNumber,
    manifest,
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
