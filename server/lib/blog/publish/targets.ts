/**
 * Where the blog is published: a GitHub Pages branch or a Netlify site, each with the access token it needs. The token is
 * kept encrypted and only ever read back here, to call the host; the browser sees whether there is one, never the token.
 * Deleting a target deletes its token and its history.
 */
import { randomUUID } from 'crypto';
import db from '../../db.js';
import { decrypt, encrypt } from '../../crypto/secretBox.js';

export const TARGET_KINDS = ['github', 'netlify'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export interface GithubConfig { owner: string; repo: string; branch: string }
export interface NetlifyConfig { siteId: string }

export type TargetConfig = GithubConfig | NetlifyConfig;

export interface BlogTarget {
  id: string;
  kind: TargetKind;
  name: string;
  config: TargetConfig;
  hasToken: boolean;
  createdAt: string;
  updatedAt: string;
}

interface Row { id: string; kind: string; name: string; configJson: string; tokenSealed: string; createdAt: string; updatedAt: string }

const stmts = {
  list: db.prepare<[], Row>('SELECT * FROM blogTargets ORDER BY createdAt ASC'),
  get: db.prepare<[string], Row>('SELECT * FROM blogTargets WHERE id = ?'),
  insert: db.prepare('INSERT INTO blogTargets (id, kind, name, configJson, tokenSealed, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  update: db.prepare('UPDATE blogTargets SET name = ?, configJson = ?, tokenSealed = ?, updatedAt = ? WHERE id = ?'),
  delete: db.prepare('DELETE FROM blogTargets WHERE id = ?'),
};

const isKind = (v: string): v is TargetKind => TARGET_KINDS.some(k => k === v);

function cleanConfig(kind: TargetKind, raw: Record<string, unknown>): TargetConfig {
  const str = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string).trim() : '');
  if (kind === 'github') return { owner: str('owner'), repo: str('repo'), branch: str('branch') || 'gh-pages' };
  return { siteId: str('siteId') };
}

function view(row: Row): BlogTarget {
  const kind = isKind(row.kind) ? row.kind : 'github';
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(row.configJson) as Record<string, unknown>; } catch { raw = {}; }
  return { id: row.id, kind, name: row.name, config: cleanConfig(kind, raw), hasToken: !!row.tokenSealed, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

export function listTargets(): BlogTarget[] {
  return stmts.list.all().map(view);
}

export function getTarget(id: string): BlogTarget | null {
  const row = stmts.get.get(id);
  return row ? view(row) : null;
}

/** The target's token, for the host's API only. */
export function targetToken(id: string): string | null {
  const row = stmts.get.get(id);
  if (!row?.tokenSealed) return null;
  try { return decrypt(row.tokenSealed); } catch { return null; }
}

export function createTarget(input: { kind: TargetKind; name: string; config: Record<string, unknown>; token: string }): BlogTarget {
  const id = randomUUID();
  const now = new Date().toISOString();
  const config = cleanConfig(input.kind, input.config);
  stmts.insert.run(id, input.kind, input.name.trim().slice(0, 80), JSON.stringify(config), input.token ? encrypt(input.token.trim()) : '', now, now);
  return getTarget(id)!;
}

/** `token`: a new token; absent, the old one stays. */
export function updateTarget(id: string, input: { name?: string; config?: Record<string, unknown>; token?: string }): BlogTarget | null {
  const row = stmts.get.get(id);
  if (!row) return null;
  const now = view(row);
  const config = input.config ? cleanConfig(now.kind, { ...now.config, ...input.config }) : now.config;
  const sealed = input.token !== undefined ? (input.token.trim() ? encrypt(input.token.trim()) : '') : row.tokenSealed;
  stmts.update.run(input.name !== undefined ? input.name.trim().slice(0, 80) : row.name, JSON.stringify(config), sealed, new Date().toISOString(), id);
  return getTarget(id);
}

export function deleteTarget(id: string): boolean {
  return stmts.delete.run(id).changes > 0;
}

/** Where the published blog can be seen, as far as the target's settings tell. */
export function targetUrl(target: BlogTarget): string | null {
  if (target.kind === 'github') {
    const c = target.config as GithubConfig;
    if (!c.owner || !c.repo) return null;
    const owner = c.owner.toLowerCase();
    return c.repo.toLowerCase() === `${owner}.github.io` ? `https://${owner}.github.io/` : `https://${owner}.github.io/${c.repo}/`;
  }
  return null;
}
