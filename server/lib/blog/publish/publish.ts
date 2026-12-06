/**
 * Publishing the blog to its targets: what will change, the publish itself (in the background, one at a time per
 * target), its history, and putting an earlier version back. Nothing goes out while the privacy check has findings left.
 */
import { randomUUID } from 'crypto';
import db from '../../db.js';
import { buildSite } from '../build.js';
import { checkSite } from '../privacy.js';
import { listPosts } from '../posts.js';
import { localManifest, PublishError, type Plan, type PublishErrorCode } from './common.js';
import { githubPlan, githubPublish, githubRestore } from './github.js';
import { netlifyPlan, netlifyPublish, netlifyRestore } from './netlify.js';
import { getTarget, targetToken, targetUrl, type BlogTarget, type GithubConfig, type NetlifyConfig } from './targets.js';

export interface PostChanges { added: string[]; updated: string[]; removed: string[] }

export interface PlanView extends Plan {
  /** Posts by title (or address, for one no longer on the blog). */
  posts: PostChanges;
}

export type PublishStatus = 'running' | 'done' | 'failed';

export interface Publish {
  id: string;
  targetId: string;
  kind: 'publish' | 'republish';
  status: PublishStatus;
  startedAt: string;
  finishedAt: string | null;
  summary: Partial<PlanView> & { restoredFrom?: string };
  error: string | null;
  errorCode: PublishErrorCode | null;
  /** The host's reference for this version (a commit, a deploy): it can be put back. */
  remoteRef: string | null;
  url: string | null;
}

interface Row { id: string; targetId: string; kind: string; status: string; startedAt: string; finishedAt: string | null; summaryJson: string; error: string | null; errorCode: string | null; remoteRef: string | null; url: string | null }

const stmts = {
  insert: db.prepare('INSERT INTO blogPublishes (id, targetId, kind, status, startedAt, summaryJson) VALUES (?, ?, ?, \'running\', ?, ?)'),
  finish: db.prepare('UPDATE blogPublishes SET status = ?, finishedAt = ?, summaryJson = ?, error = ?, errorCode = ?, remoteRef = ?, url = ? WHERE id = ?'),
  get: db.prepare<[string], Row>('SELECT * FROM blogPublishes WHERE id = ?'),
  list: db.prepare<[string, number], Row>('SELECT * FROM blogPublishes WHERE targetId = ? ORDER BY startedAt DESC, rowid DESC LIMIT ?'),
  running: db.prepare<[string], { id: string }>("SELECT id FROM blogPublishes WHERE targetId = ? AND status = 'running'"),
};

// A publish the server stopped in the middle of did not finish: the host still has what it had before.
db.prepare("UPDATE blogPublishes SET status = 'failed', finishedAt = startedAt, error = 'Nebulis stopped during the publish', errorCode = 'host' WHERE status = 'running'").run();

function view(row: Row): Publish {
  let summary: Publish['summary'] = {};
  try { summary = JSON.parse(row.summaryJson) as Publish['summary']; } catch { summary = {}; }
  return {
    id: row.id, targetId: row.targetId, kind: row.kind === 'republish' ? 'republish' : 'publish',
    status: row.status === 'done' || row.status === 'failed' ? row.status : 'running',
    startedAt: row.startedAt, finishedAt: row.finishedAt, summary, error: row.error,
    errorCode: (row.errorCode as PublishErrorCode | null) ?? null, remoteRef: row.remoteRef, url: row.url,
  };
}

export function listPublishes(targetId: string, limit = 50): Publish[] {
  return stmts.list.all(targetId, limit).map(view);
}

export function getPublish(id: string): Publish | null {
  const row = stmts.get.get(id);
  return row ? view(row) : null;
}

function postChanges(plan: Plan): PostChanges {
  const titles = new Map(listPosts().map(p => [p.slug, p.title]));
  const slugs = (paths: string[]) => paths.map(p => /^posts\/([^/]+)\/index\.html$/.exec(p)?.[1]).filter((s): s is string => !!s);
  const name = (slug: string) => titles.get(slug) ?? slug;
  return { added: slugs(plan.added).map(name), updated: slugs(plan.updated).map(name), removed: slugs(plan.removed).map(name) };
}

function tokenOf(target: BlogTarget): string {
  const token = targetToken(target.id);
  if (!token) throw new PublishError('token', 'This target has no token: add one in its settings');
  return token;
}

/** Built and checked: the files to send. */
async function readySite() {
  await buildSite();
  const check = await checkSite();
  if (check.blocking > 0) throw new PublishError('privacy', `${check.blocking} privacy finding(s) to fix or accept on the Blog page first`);
  return localManifest();
}

/** What a publish would change, without changing anything. */
export async function planPublish(target: BlogTarget): Promise<PlanView> {
  const token = tokenOf(target);
  const local = await readySite();
  const plan = target.kind === 'github'
    ? await githubPlan(target.config as GithubConfig, token, local)
    : await netlifyPlan(target.config as NetlifyConfig, token, local);
  return { ...plan, posts: postChanges(plan) };
}

function begin(target: BlogTarget, kind: Publish['kind'], summary: Publish['summary'] = {}): string {
  if (stmts.running.get(target.id)) throw new PublishError('busy', 'A publish to this target is already running');
  const id = randomUUID();
  stmts.insert.run(id, target.id, kind, new Date().toISOString(), JSON.stringify(summary));
  return id;
}

function end(id: string, outcome: { summary: Publish['summary']; remoteRef?: string | null; url?: string | null } | { error: unknown; summary?: Publish['summary'] }): void {
  const now = new Date().toISOString();
  if ('error' in outcome) {
    const e = outcome.error;
    const code: PublishErrorCode = e instanceof PublishError ? e.code : 'host';
    const message = e instanceof Error ? e.message : String(e);
    stmts.finish.run('failed', now, JSON.stringify(outcome.summary ?? {}), message, code, null, null, id);
  } else {
    stmts.finish.run('done', now, JSON.stringify(outcome.summary), null, null, outcome.remoteRef ?? null, outcome.url ?? null, id);
  }
}

const messageOf = (at: Date) => `Publish the blog from Nebulis, ${at.toISOString()}`;

/**
 * Starts a publish and answers at once with its record; the publish goes on in the background. `done` resolves when it
 * has finished (for tests and the caller that wants to wait).
 */
export async function startPublish(target: BlogTarget): Promise<{ publish: Publish; done: Promise<void> }> {
  const token = tokenOf(target);
  const local = await readySite();
  const id = begin(target, 'publish');
  const done = (async () => {
    try {
      const message = messageOf(new Date());
      if (target.kind === 'github') {
        const r = await githubPublish(target.config as GithubConfig, token, local, message);
        end(id, { summary: { ...r.plan, posts: postChanges(r.plan) }, remoteRef: r.commit, url: targetUrl(target) });
      } else {
        const r = await netlifyPublish(target.config as NetlifyConfig, token, local, message);
        end(id, { summary: { ...r.plan, posts: postChanges(r.plan) }, remoteRef: r.deployId, url: r.url });
      }
    } catch (err) {
      end(id, { error: err });
    }
  })();
  return { publish: getPublish(id)!, done };
}

/** Puts the version an earlier publish sent back live. */
export async function startRepublish(target: BlogTarget, from: Publish): Promise<{ publish: Publish; done: Promise<void> }> {
  if (from.targetId !== target.id || from.status !== 'done' || !from.remoteRef) {
    throw new PublishError('conflict', 'Only a finished publish of this target can be put back');
  }
  const token = tokenOf(target);
  const summary = { restoredFrom: from.startedAt };
  const id = begin(target, 'republish', summary);
  const done = (async () => {
    try {
      if (target.kind === 'github') {
        const commit = await githubRestore(target.config as GithubConfig, token, from.remoteRef!, `Put back the blog as published ${from.startedAt}`);
        end(id, { summary, remoteRef: commit, url: targetUrl(target) });
      } else {
        const r = await netlifyRestore(target.config as NetlifyConfig, token, from.remoteRef!);
        end(id, { summary, remoteRef: r.deployId, url: r.url });
      }
    } catch (err) {
      end(id, { error: err, summary });
    }
  })();
  return { publish: getPublish(id)!, done };
}

export { getTarget };
