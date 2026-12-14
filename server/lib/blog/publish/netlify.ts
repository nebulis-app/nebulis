/**
 * Publishing to a Netlify site through Netlify's file-digest deploys: Nebulis sends the list of files with their SHA-1,
 * Netlify answers which ones it does not have yet, and only those are uploaded. A deploy goes live only once Netlify
 * has it whole, so a failed one leaves the live site as it was. Putting an earlier version back restores its deploy.
 *
 * The token is a personal access token; the site is named by its id (Site configuration → Site ID) or its name.
 */
import { call, diff, errorText, hostError, PublishError, readLocal, type LocalFile, type Plan } from './common.js';
import type { NetlifyConfig } from './targets.js';

const API = 'https://api.netlify.com/api/v1';
const HOST = 'Netlify';

function client(token: string) {
  const headers = { Authorization: `Bearer ${token}`, 'User-Agent': 'Nebulis' };
  async function req<T>(method: string, path: string, body?: unknown, raw?: Buffer): Promise<T> {
    const res = await call(HOST, `${API}${path}`, {
      method,
      headers: raw ? { ...headers, 'Content-Type': 'application/octet-stream' } : body !== undefined ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: raw ? new Uint8Array(raw) : body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs: raw ? 300_000 : 60_000,
    });
    if (!res.ok) throw hostError(HOST, res.status, await errorText(res));
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
  return { req };
}

const site = (config: NetlifyConfig) => `/sites/${encodeURIComponent(config.siteId)}`;

async function remoteFiles(nf: ReturnType<typeof client>, config: NetlifyConfig): Promise<Map<string, string>> {
  // The site must exist and be visible to the token; a site with no deploy yet has no files.
  await nf.req('GET', site(config));
  const files = await nf.req<{ path: string; sha: string }[]>('GET', `${site(config)}/files`).catch((err: unknown) => {
    if (err instanceof PublishError && err.code === 'not-found') return [];
    throw err;
  });
  return new Map(files.map(f => [f.path.replace(/^\//, ''), f.sha]));
}

export async function netlifyPlan(config: NetlifyConfig, token: string, local: LocalFile[]): Promise<Plan> {
  const nf = client(token);
  return diff(local, await remoteFiles(nf, config), f => f.sha1);
}

interface Deploy { id: string; state: string; required?: string[]; ssl_url?: string; url?: string; error_message?: string }

export interface NetlifyResult { plan: Plan; deployId: string; url: string | null }

export async function netlifyPublish(config: NetlifyConfig, token: string, local: LocalFile[], message: string, wait = { tries: 150, everyMs: 2000 }): Promise<NetlifyResult> {
  const nf = client(token);
  const plan = diff(local, await remoteFiles(nf, config), f => f.sha1);
  const deploy = await nf.req<Deploy>('POST', `${site(config)}/deploys`, {
    files: Object.fromEntries(local.map(f => [`/${f.path}`, f.sha1])),
    title: message,
  });
  // Netlify names what it lacks by digest: one file with those bytes is enough.
  const bySha = new Map<string, LocalFile>();
  for (const f of local) if (!bySha.has(f.sha1)) bySha.set(f.sha1, f);
  for (const sha of deploy.required ?? []) {
    const f = bySha.get(sha);
    if (!f) continue;
    const encoded = f.path.split('/').map(encodeURIComponent).join('/');
    await nf.req('PUT', `/deploys/${deploy.id}/files/${encoded}`, undefined, readLocal(f));
  }
  const done = await waitReady(nf, deploy.id, wait);
  return { plan, deployId: done.id, url: done.ssl_url ?? done.url ?? null };
}

async function waitReady(nf: ReturnType<typeof client>, id: string, wait: { tries: number; everyMs: number }): Promise<Deploy> {
  for (let i = 0; i < wait.tries; i++) {
    const d = await nf.req<Deploy>('GET', `/deploys/${id}`);
    if (d.state === 'ready') return d;
    if (d.state === 'error' || d.state === 'rejected') throw new PublishError('host', `Netlify could not finish the deploy${d.error_message ? `: ${d.error_message}` : ''}`);
    await new Promise(r => setTimeout(r, wait.everyMs));
  }
  throw new PublishError('timeout', 'Netlify had not finished the deploy after five minutes; it may still go live');
}

/** Puts an earlier deploy back live. */
export async function netlifyRestore(config: NetlifyConfig, token: string, deployId: string): Promise<{ deployId: string; url: string | null }> {
  const nf = client(token);
  const d = await nf.req<Deploy>('POST', `${site(config)}/deploys/${encodeURIComponent(deployId)}/restore`);
  return { deployId: d.id ?? deployId, url: d.ssl_url ?? d.url ?? null };
}
