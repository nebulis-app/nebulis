import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Regression guard for the i18n migration (issue #6). Parses every source
 * file that calls `useTranslation(...)`, extracts every `t('key...')` and
 * `<Trans i18nKey="key" ns="...">` reference in it, and confirms each one
 * resolves against the real `src/locales/en/<namespace>.json` file —
 * plural-suffix aware (`foo_one`/`foo_other`/... count as `foo` resolving).
 *
 * This exists because a missing or wrongly-nested key fails silently at
 * runtime: react-i18next falls back to rendering the raw key string instead
 * of throwing, so nothing in `tsc -b`, `eslint`, or the component test suite
 * catches it. During this migration a batch of `Edit` calls anchored on
 * non-unique JSON text once nested five new top-level key groups a level too
 * deep — every consuming `t()` call still "worked" (silently returned the
 * key name), and only a manual content diff caught it. This test is exactly
 * the check that would have caught it automatically, every time, in CI.
 */

const SRC_ROOT = path.join(__dirname, '..', '..', 'src');
const LOCALES_DIR = path.join(__dirname, '..', '..', 'src', 'locales', 'en');

const PLURAL_SUFFIXES = ['_one', '_other', '_zero', '_two', '_few', '_many'];

function loadNamespace(ns: string): unknown {
  const file = path.join(LOCALES_DIR, `${ns}.json`);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

const namespaceCache = new Map<string, unknown>();
function getNamespace(ns: string): unknown {
  if (!namespaceCache.has(ns)) namespaceCache.set(ns, loadNamespace(ns));
  return namespaceCache.get(ns);
}

/** Resolves a dotted key path against a namespace's JSON, treating a final
 *  segment as resolved if `<segment>_one`/`_other`/etc. exists instead (an
 *  i18next plural key group has no bare `<segment>` entry of its own). */
function resolves(ns: string, key: string): boolean {
  const root = getNamespace(ns);
  if (root === null) return false;
  const parts = key.split('.');
  let cur: unknown = root;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (cur !== null && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
      continue;
    }
    if (i === parts.length - 1 && cur !== null && typeof cur === 'object') {
      const obj = cur as Record<string, unknown>;
      if (PLURAL_SUFFIXES.some(suf => `${part}${suf}` in obj)) return true;
    }
    return false;
  }
  return true;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      out.push(full);
    }
  }
  return out;
}

interface Reference {
  file: string;
  ns: string;
  key: string;
}

function extractReferences(file: string, content: string): Reference[] {
  const refs: Reference[] = [];

  // useTranslation('ns') or useTranslation(['ns1', 'ns2']) — first namespace
  // named is the default one t() resolves against absent an { ns } override.
  const nsMatch = content.match(/useTranslation\(\s*\[?\s*['"]([a-zA-Z0-9_]+)['"]/);
  if (!nsMatch) return refs;
  const defaultNs = nsMatch[1];

  // t('key.path' [, { ...opts incl. optional ns: '...' }])
  const tCallRe = /\bt\(\s*['"]([a-zA-Z0-9_.]+)['"]\s*(?:,\s*\{([^}]*)\})?\s*\)/g;
  for (const m of content.matchAll(tCallRe)) {
    const key = m[1];
    const opts = m[2] ?? '';
    const nsOverride = opts.match(/ns:\s*['"]([a-zA-Z0-9_]+)['"]/);
    refs.push({ file, ns: nsOverride ? nsOverride[1] : defaultNs, key });
  }

  // t(a ? 'one.key' : b ? 'other.key' : 'third.key'): every branch is a key. The
  // pattern above wants a quote right after the bracket, so it sees none of them.
  const ternaryRe = /\bt\(\s*([\w$.!]+(?:\s*&&\s*[\w$.!]+)*\s*\?\s*['"][^()]*?)(?:,\s*\{([^}]*)\})?\s*\)/g;
  for (const m of content.matchAll(ternaryRe)) {
    const nsOverride = (m[2] ?? '').match(/ns:\s*['"]([a-zA-Z0-9_]+)['"]/);
    for (const branch of m[1].matchAll(/[?:]\s*['"]([a-zA-Z0-9_.]+)['"]/g)) {
      refs.push({ file, ns: nsOverride ? nsOverride[1] : defaultNs, key: branch[1] });
    }
  }

  // <Trans i18nKey="key.path" ... ns="namespace" ... /> (ns may appear before
  // or after i18nKey, or be absent — absent means the default namespace).
  const transRe = /<Trans\b[^>]*?\/?>/gs;
  for (const tag of content.matchAll(transRe)) {
    const tagText = tag[0];
    const keyMatch = tagText.match(/i18nKey=["']([a-zA-Z0-9_.]+)["']/);
    if (!keyMatch) continue;
    const nsMatchInTag = tagText.match(/\bns=["']([a-zA-Z0-9_]+)["']/);
    refs.push({ file, ns: nsMatchInTag ? nsMatchInTag[1] : defaultNs, key: keyMatch[1] });
  }

  // A local wrapper under a fixed prefix, e.g. `const p = (key) => t(\`scope.polar.${key}\`)`.
  // Its literal calls are not `t(...)` calls, so the patterns above miss them: that is how
  // `trends.battery` and `scope.polar.lastSeen` reached a page as raw key paths.
  const helpers: Array<{ name: string; prefix: string; ns: string; at: number }> = [];
  const helperRe = /const\s+([A-Za-z_$][\w$]*)\s*=\s*\([^)]*\)\s*=>\s*t\(\s*`([^`$]*)\$\{\s*key\s*\}`([^`]*)`([^;]*)/g;
  for (const m of content.matchAll(helperRe)) {
    const nsOverride = (m[4] ?? '').match(/ns:\s*['"]([a-zA-Z0-9_]+)['"]/);
    helpers.push({ name: m[1], prefix: m[2], ns: nsOverride ? nsOverride[1] : defaultNs, at: m.index ?? 0 });
  }
  for (const helper of helpers) {
    const callRe = new RegExp(`\\b${helper.name.replace(/[$]/g, '\\$&')}\\(\\s*(['"])([a-zA-Z0-9_.]+)\\1`, 'g');
    for (const call of content.matchAll(callRe)) {
      if ((call.index ?? 0) < helper.at) continue;
      // A wrapper of the same name defined later in the file owns this call instead.
      if (helpers.some(other => other.name === helper.name && other.at > helper.at && other.at < (call.index ?? 0))) continue;
      refs.push({ file, ns: helper.ns, key: helper.prefix + call[2] });
    }
  }

  return refs;
}

/** Every namespace shipped in en, for a key whose namespace the source does not say. */
function namespaceNames(): string[] {
  return fs.readdirSync(LOCALES_DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
}

/** Property values like `labelKey: 'a.b'` or `cacheKey: 'a.b'` name a translation in some namespace. */
function extractKeyProperties(content: string): string[] {
  return [...content.matchAll(/\b[A-Za-z_$][\w$]*Key\s*:\s*['"]([a-zA-Z0-9_.:-]+)['"]/g)]
    .map(m => m[1])
    .filter(key => key.includes('.'));
}

/** Literal keys passed to libText() (src/lib/libText.ts), which reads the `lib` group of common.json. */
function extractLibTextKeys(content: string): string[] {
  return [...content.matchAll(/\blibText\(\s*['"]([a-zA-Z0-9_.]+)['"]/g)].map(m => `lib.${m[1]}`);
}

/** Dates and numbers formatted in the browser's language instead of the one chosen in Nebulis. */
const BROWSER_LOCALE = /\.toLocale(?:Date|Time)?String\(\s*(?:\)|\[\]|undefined)/;

describe('i18n key resolution', () => {
  const files = walk(SRC_ROOT);
  const allRefs = files.flatMap(file => extractReferences(file, fs.readFileSync(file, 'utf-8')));

  it('found at least one file using useTranslation (sanity check the walk itself works)', () => {
    expect(allRefs.length).toBeGreaterThan(0);
  });

  it('every t()/Trans key referenced in a migrated file resolves in the matching en/*.json namespace', () => {
    const missing = allRefs.filter(ref => !resolves(ref.ns, ref.key));
    const report = missing
      .map(m => `  ${path.relative(SRC_ROOT, m.file)}: [${m.ns}] ${m.key}`)
      .join('\n');
    expect(missing, `Unresolved i18n keys:\n${report}`).toHaveLength(0);
  });

  it('every libText() key resolves in common.json', () => {
    const keys = files.flatMap(file => extractLibTextKeys(fs.readFileSync(file, 'utf-8')));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter(key => !resolves('common', key))).toEqual([]);
  });

  it('dates and numbers go through formatLocale.ts, not the browser\'s own language', () => {
    const hits = files.filter(file => BROWSER_LOCALE.test(fs.readFileSync(file, 'utf-8')));
    expect(hits.map(file => path.relative(SRC_ROOT, file))).toEqual([]);
  });

  it('every key named by a *Key property resolves in some namespace', () => {
    const namespaces = namespaceNames();
    const missing = files.flatMap(file => extractKeyProperties(fs.readFileSync(file, 'utf-8'))
      .filter(key => !namespaces.some(ns => resolves(ns, key)))
      .map(key => ({ file, key })));
    const report = missing
      .map(m => `  ${path.relative(SRC_ROOT, m.file)}: ${m.key}`)
      .join('\n');
    expect(missing, `Unresolved i18n key properties:\n${report}`).toHaveLength(0);
  });
});
