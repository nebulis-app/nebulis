#!/usr/bin/env node
/**
 * First-visit payload budget.
 *
 * A browser cannot paint any route until it has every file `index.html` points
 * at: the entry chunk, its `modulepreload`s and the stylesheet. On 2026-12-06
 * that was 3,475,997 B (1.00 MiB gzip) because all five languages shipped to
 * everyone, and nothing noticed. There was no test on payload size, so the
 * regression was found by an audit months later rather than by CI
 * (the web performance audit).
 *
 * Measured gzip, not raw: the server sends gzip
 * (server/lib/compression.ts), so gzip is what a first visit actually costs.
 *
 *   npm run build && npm run check:web-payload
 *   WEB_PAYLOAD_BUDGET_MIB=0.45 npm run check:web-payload
 *
 * Exit codes: 0 within budget, 1 over budget, 2 no build to measure.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const MIB = 1024 * 1024;
/** Current build is 0.37 MiB. Headroom for a real feature, not for another language bundle. */
export const DEFAULT_BUDGET_MIB = 0.5;

/**
 * The hashed files the shell depends on, in the order index.html names them.
 * Deduplicated: a chunk can be both the entry and a preload.
 */
export function initialPayloadFiles(distDir) {
  const htmlPath = path.join(distDir, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const urls = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
  return [...new Set(urls)].map(url => path.join(distDir, url.replace(/^\//, '')));
}

/** Raw and gzip bytes for each file, plus the totals the budget is compared against. */
export function measurePayload(files) {
  const measured = files.map(file => {
    const bytes = fs.readFileSync(file);
    return {
      file,
      raw: bytes.length,
      gzip: zlib.gzipSync(bytes, { level: 9 }).length,
    };
  });
  return {
    files: measured,
    raw: measured.reduce((sum, f) => sum + f.raw, 0),
    gzip: measured.reduce((sum, f) => sum + f.gzip, 0),
  };
}

export function budgetResult(result, budgetBytes) {
  return {
    ok: result.gzip <= budgetBytes,
    over: Math.max(0, result.gzip - budgetBytes),
  };
}

const mib = bytes => (bytes / MIB).toFixed(2);

function main() {
  const args = process.argv.slice(2);
  const distFlag = args.indexOf('--dist');
  const distDir = path.resolve(distFlag >= 0 ? args[distFlag + 1] : 'releases/web');
  const budgetMiB = Number(
    process.env.WEB_PAYLOAD_BUDGET_MIB ??
    (args.includes('--budget') ? args[args.indexOf('--budget') + 1] : DEFAULT_BUDGET_MIB),
  );

  if (!Number.isFinite(budgetMiB) || budgetMiB <= 0) {
    console.error(`Invalid budget: ${budgetMiB}`);
    process.exit(2);
  }
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    console.error(`No build at ${distDir}. Run "npm run build" first.`);
    process.exit(2);
  }

  const result = measurePayload(initialPayloadFiles(distDir));
  const budgetBytes = Math.round(budgetMiB * MIB);
  const { ok, over } = budgetResult(result, budgetBytes);

  console.log(`First-visit payload: ${result.files.length} files`);
  console.log(`  gzip ${mib(result.gzip)} MiB of ${budgetMiB.toFixed(2)} MiB budget (raw ${mib(result.raw)} MiB)`);
  console.log('  Largest:');
  for (const f of [...result.files].sort((a, b) => b.gzip - a.gzip).slice(0, 5)) {
    console.log(`    ${mib(f.gzip)} MiB  ${path.relative(distDir, f.file)}`);
  }

  if (!ok) {
    console.error(`Over budget by ${mib(over)} MiB. Split the chunk, or move it behind a dynamic import.`);
    process.exit(1);
  }
  console.log('  Within budget.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
