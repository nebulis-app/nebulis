#!/usr/bin/env node
/**
 * Local security gate: what CI's audit step and Trivy workflow check, run before a release.
 *
 *   npm run security:scan                 audit the npm packages, build the Docker image, scan it
 *   npm run security:scan -- --image=REF  scan an image that already exists instead of building one
 *   npm run security:scan -- --skip-image package audits only (no Docker needed)
 *
 * Each folder in workers/ with its own lockfile is audited too, dev dependencies included, since
 * the build tools are all they have. A checkout without that folder skips this.
 *
 * Fails (exit 1) on a HIGH or CRITICAL finding that has a fix. Findings with no fix yet are
 * printed but never fail the run. A finding that was looked at and accepted goes in
 * .trivyignore (one CVE id per line, with a comment saying why).
 *
 * Trivy runs from its own container, so nothing is installed; it needs only Docker. The image
 * reaches it through the Docker socket, so it scans exactly what was built here.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDockerRunning } from './lib/ensure-docker.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Pinned like the Dockerfile's base images: a moved tag cannot change what runs. Raise it
// by hand now and then; the vulnerability database it scans against is fetched fresh.
const TRIVY_IMAGE = process.env.TRIVY_IMAGE || 'aquasec/trivy:0.77.0';
const SCAN_TAG = 'nebulis:scan';
const GATE_SEVERITY = 'CRITICAL,HIGH';

const args = process.argv.slice(2);
const flag = name => args.find(a => a === `--${name}` || a.startsWith(`--${name}=`));
const skipImage = Boolean(flag('skip-image'));
const imageRef = flag('image')?.split('=')[1];

function run(cmd, cmdArgs, cwd = ROOT) {
  console.log(`\n▶ ${cmd} ${cmdArgs.join(' ')}${cwd === ROOT ? '' : `  (in ${path.relative(ROOT, cwd)})`}`);
  return spawnSync(cmd, cmdArgs, { stdio: 'inherit', cwd }).status ?? 1;
}

function fail(message) {
  console.error(`\n✗ Security scan failed: ${message}`);
  process.exit(1);
}

// 1. npm packages: the same command CI runs.
if (run('pnpm', ['audit', '--prod', '--audit-level', 'high']) !== 0) {
  fail('pnpm audit found a high or critical vulnerability in the production dependencies.');
}

// The workers are separate npm packages that pnpm audit does not see.
const workersDir = path.join(ROOT, 'workers');
const workers = fs.existsSync(workersDir)
  ? fs.readdirSync(workersDir).filter(name => fs.existsSync(path.join(workersDir, name, 'package-lock.json')))
  : [];
for (const name of workers) {
  if (run('npm', ['audit', '--audit-level=high'], path.join(workersDir, name)) !== 0) {
    fail(`npm audit did not pass for workers/${name} (see its output above).`);
  }
}
if (skipImage) {
  console.log('\n✓ Package audits clean. Image scan skipped (--skip-image).');
  process.exit(0);
}

// 2. The image: Debian packages and the binaries in it, which npm audit never sees.
await ensureDockerRunning();
let target = imageRef;
if (!target) {
  target = SCAN_TAG;
  if (run('docker', ['build', '--pull', '--build-arg', `APT_REFRESH=${new Date().toISOString()}`, '-f', 'docker/Dockerfile', '-t', SCAN_TAG, '.']) !== 0) {
    fail('the Docker image did not build.');
  }
}

const cacheDir = path.join(os.homedir(), '.cache', 'trivy');
fs.mkdirSync(cacheDir, { recursive: true });
const ignoreFile = path.join(ROOT, '.trivyignore');
const hasIgnoreFile = fs.existsSync(ignoreFile);
const trivyArgs = [
  'run', '--rm',
  '-v', '/var/run/docker.sock:/var/run/docker.sock',
  '-v', `${cacheDir}:/root/.cache/`,
  ...(hasIgnoreFile ? ['-v', `${ignoreFile}:/.trivyignore:ro`] : []),
  TRIVY_IMAGE, 'image', '--scanners', 'vuln',
  ...(hasIgnoreFile ? ['--ignorefile', '/.trivyignore'] : []),
];

// All HIGH and CRITICAL findings for reading, unfixed ones included; never fails the run.
run('docker', [...trivyArgs, '--severity', GATE_SEVERITY, '--format', 'table', '--quiet', target]);

// The gate: only findings that already have a fix.
// Exit code 3 means findings; any other failure is Trivy or Docker itself, not a verdict.
const GATE_FOUND = 3;
const gate = run('docker', [...trivyArgs, '--severity', GATE_SEVERITY, '--ignore-unfixed', '--exit-code', String(GATE_FOUND), '--format', 'table', '--quiet', target]);
if (gate !== 0 && gate !== GATE_FOUND) fail('Trivy could not scan the image (see its error above).');
if (gate === GATE_FOUND) {
  fail(`${target} has a HIGH or CRITICAL finding with a fix available. Update the package or the base image, or add the CVE to .trivyignore with a reason.`);
}
console.log(`\n✓ Security scan clean: no fixable ${GATE_SEVERITY.toLowerCase().replace(',', ' or ')} findings in the packages or in ${target}.`);
