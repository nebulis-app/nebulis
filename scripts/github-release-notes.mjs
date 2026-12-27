#!/usr/bin/env node
/**
 * Prints the text of the GitHub release page for a version tag. Run by the `prerelease` and `release` jobs in
 * .github/workflows/docker-publish.yml:
 *
 *   node scripts/github-release-notes.mjs            the page for v<version>
 *   node scripts/github-release-notes.mjs --beta     the page for v<version>-beta
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const IMAGE = 'ghcr.io/nebulis-app/nebulis';
const DOWNLOADS = 'https://downloads.nebulis.app';

const PLATFORMS = [
  ['win-x64', 'Windows'],
  ['mac-arm64', 'Mac, Apple silicon'],
  ['mac-x64', 'Mac, Intel'],
  ['mac-arm64-legacy', 'Mac, Apple silicon, macOS 12 and 13'],
  ['mac-x64-legacy', 'Mac, Intel, macOS 12 and 13'],
];

/** The changelog section for `version`, else an "Unreleased" one, without its heading. */
export function changesFor(changelog, version) {
  const lines = changelog.split('\n');
  const isVersion = l => l.startsWith('## ') && l.slice(3).trim().split(/\s+/)[0] === version;
  let start = lines.findIndex(isVersion);
  if (start === -1) start = lines.findIndex(l => /^## Unreleased\b/.test(l));
  if (start === -1) return '';
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

/** Downloads come first: a changelog can run to 90 entries, and most people open this page for an installer. */
export function githubReleaseNotes({ changelog, version, build, manifest, beta }) {
  const parts = [];
  if (beta) parts.push(`Test build of ${version} (build ${build}). It may have bugs, so back up your data first.`);

  // Installers come from the release script, so only link the manifest when it describes this same build.
  const artifacts = manifest?.latest?.build === build ? manifest.latest.artifacts ?? {} : {};
  const files = PLATFORMS.filter(([key]) => artifacts[key]).map(([key, label]) => {
    const { url, sha256 } = artifacts[key];
    const name = url.split('/').pop();
    // `latest/` holds only the newest version, so a stable page links the copy that is kept.
    return { label, name, sha256, url: beta ? url : `${DOWNLOADS}/versions/${version}/${name}` };
  });
  const rows = files.map(f => `| ${f.label} | [${f.name}](${f.url}) |`);
  rows.push(`| Docker | \`${IMAGE}:${version}${beta ? '-beta' : ''}\` |`);
  parts.push(`## Download\n\n| For | Get |\n|---|---|\n${rows.join('\n')}`);
  if (beta) parts.push(`For Docker, \`${IMAGE}:beta\` always follows the newest build.`);
  else if (files.length) parts.push('Already on Windows or Mac? Nebulis offers this update itself when automatic updates are on.');

  const changes = changesFor(changelog, version);
  if (changes) parts.push(`## What changed\n\n${changes}`);

  const sums = files.filter(f => f.sha256).map(f => `| ${f.name} | \`${f.sha256}\` |`);
  if (sums.length) {
    parts.push(`<details><summary>Checksums (SHA-256)</summary>\n\n| File | SHA-256 |\n|---|---|\n${sums.join('\n')}\n\n</details>`);
  }
  return `${parts.join('\n\n')}\n`;
}

async function main() {
  const beta = process.argv.includes('--beta');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  let manifest = null;
  try {
    const url = `${DOWNLOADS}/app/v1/${beta ? 'beta' : 'stable'}/index.json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'cache-control': 'no-cache' } });
    if (res.ok) manifest = await res.json();
  } catch {
    // No installer links is better than no release page.
  }
  process.stdout.write(githubReleaseNotes({
    changelog: readFileSync('CHANGELOG.md', 'utf8'),
    version: pkg.version.replace(/-.*$/, ''),
    build: pkg.buildNumber,
    manifest,
    beta,
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
