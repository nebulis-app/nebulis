/**
 * Publishing to a GitHub Pages branch through GitHub's Git data API: no git on the server, no clone. The branch holds
 * the site at its root. A publish sends the files whose bytes changed, makes one commit, and moves the branch last, so a
 * publish that fails halfway leaves the live site as it was. Putting an earlier version back is a new commit with that
 * version's files.
 *
 * The token needs Contents: read and write on that repository only (a fine-grained token).
 */
import { call, describeBytes, diff, errorText, hostError, PublishError, readLocal, type LocalFile, type Plan } from './common.js';
import type { GithubConfig } from './targets.js';

const API = 'https://api.github.com';
const HOST = 'GitHub';

/** Pages would run Jekyll on the site otherwise, and drop files and folders whose name starts with an underscore. */
export const NOJEKYLL = '.nojekyll';

interface Head { commit: string; tree: string }

function client(config: GithubConfig, token: string) {
  const base = `${API}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Nebulis',
  };
  async function req<T>(method: string, path: string, body?: unknown, ok404 = false): Promise<T | null> {
    const res = await call(HOST, `${base}${path}`, {
      method,
      headers: body !== undefined ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (ok404 && res.status === 404) return null;
    if (!res.ok) throw hostError(HOST, res.status, await errorText(res));
    return (await res.json()) as T;
  }
  return { req };
}

function branchPath(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

async function head(gh: ReturnType<typeof client>, branch: string): Promise<Head | null> {
  // The repository must exist and be visible to the token: its own 404 says so plainly.
  await gh.req('GET', '');
  const ref = await gh.req<{ object: { sha: string } }>('GET', `/git/ref/heads/${branchPath(branch)}`, undefined, true);
  if (!ref) return null;
  const commit = await gh.req<{ tree: { sha: string } }>('GET', `/git/commits/${ref.object.sha}`);
  return { commit: ref.object.sha, tree: commit!.tree.sha };
}

async function remoteFiles(gh: ReturnType<typeof client>, tree: string): Promise<Map<string, string>> {
  const res = await gh.req<{ tree: { path: string; type: string; sha: string }[]; truncated: boolean }>('GET', `/git/trees/${tree}?recursive=1`);
  if (res!.truncated) throw new PublishError('host', 'The branch holds too many files for GitHub to list: publish to a new branch');
  return new Map(res!.tree.filter(e => e.type === 'blob').map(e => [e.path, e.sha]));
}

/** The site with what Pages needs beside it. */
function withPagesFiles(local: LocalFile[]): LocalFile[] {
  return local.some(f => f.path === NOJEKYLL) ? local : [...local, describeBytes(NOJEKYLL, Buffer.alloc(0), null)];
}

export async function githubPlan(config: GithubConfig, token: string, local: LocalFile[]): Promise<Plan> {
  const gh = client(config, token);
  const at = await head(gh, config.branch);
  const remote = at ? await remoteFiles(gh, at.tree) : new Map<string, string>();
  return diff(withPagesFiles(local), remote, f => f.gitSha);
}

export interface GithubResult { plan: Plan; commit: string }

export async function githubPublish(config: GithubConfig, token: string, local: LocalFile[], message: string): Promise<GithubResult> {
  const gh = client(config, token);
  const at = await head(gh, config.branch);
  const remote = at ? await remoteFiles(gh, at.tree) : new Map<string, string>();
  const files = withPagesFiles(local);
  const plan = diff(files, remote, f => f.gitSha);
  if (at && plan.added.length + plan.updated.length + plan.removed.length === 0) return { plan, commit: at.commit };

  const byPath = new Map(files.map(f => [f.path, f]));
  const entries: { path: string; mode: '100644'; type: 'blob'; sha: string | null }[] = [];
  for (const p of [...plan.added, ...plan.updated]) {
    const f = byPath.get(p)!;
    const blob = await gh.req<{ sha: string }>('POST', '/git/blobs', { content: readLocal(f).toString('base64'), encoding: 'base64' });
    entries.push({ path: p, mode: '100644', type: 'blob', sha: blob!.sha });
  }
  for (const p of plan.removed) entries.push({ path: p, mode: '100644', type: 'blob', sha: null });

  // The first publish starts the branch with the site alone: no base tree, no parent.
  const tree = await gh.req<{ sha: string }>('POST', '/git/trees', at ? { base_tree: at.tree, tree: entries } : { tree: entries.filter(e => e.sha) });
  const commit = await gh.req<{ sha: string }>('POST', '/git/commits', { message, tree: tree!.sha, parents: at ? [at.commit] : [] });
  await moveBranch(gh, config.branch, commit!.sha, !at);
  return { plan, commit: commit!.sha };
}

async function moveBranch(gh: ReturnType<typeof client>, branch: string, sha: string, create: boolean): Promise<void> {
  if (create) await gh.req('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha });
  // Not forced: if someone else moved the branch meanwhile, GitHub refuses and nothing is lost.
  else await gh.req('PATCH', `/git/refs/heads/${branchPath(branch)}`, { sha, force: false });
}

/** Puts an earlier published version back, as a new commit with its files. */
export async function githubRestore(config: GithubConfig, token: string, commitSha: string, message: string): Promise<string> {
  const gh = client(config, token);
  const at = await head(gh, config.branch);
  const old = await gh.req<{ tree: { sha: string } }>('GET', `/git/commits/${commitSha}`);
  const commit = await gh.req<{ sha: string }>('POST', '/git/commits', { message, tree: old!.tree.sha, parents: at ? [at.commit] : [] });
  await moveBranch(gh, config.branch, commit!.sha, !at);
  return commit!.sha;
}
