import { describe, it, expect, afterAll, afterEach, beforeAll, vi } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import request from 'supertest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-blogpublish-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { createPost, updatePost } from '../../server/lib/blog/posts';
import { createTarget, getTarget, listTargets } from '../../server/lib/blog/publish/targets';
import { getPublish, listPublishes, planPublish, startPublish, startRepublish } from '../../server/lib/blog/publish/publish';
import { blogRouter } from '../../server/routes/blog';
import { routeApp } from './helpers/routeApp';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const gitSha = (b: Buffer) => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const sha1 = (b: Buffer) => crypto.createHash('sha1').update(b).digest('hex');
const rnd = () => crypto.randomBytes(20).toString('hex');

/** A GitHub repository as the Git data API shows it, in memory. */
function fakeGithub() {
  const blobs = new Map<string, Buffer>();
  const trees = new Map<string, Map<string, string>>();
  const commits = new Map<string, { tree: string; parents: string[] }>();
  const refs = new Map<string, string>();
  const calls = { blobs: 0 };
  return {
    blobs, trees, commits, refs, calls,
    filesAt(branch: string) {
      const c = commits.get(refs.get(branch)!)!;
      return new Map([...trees.get(c.tree)!].map(([p, s]) => [p, blobs.get(s)!.toString('utf8')]));
    },
    async handle(method: string, url: URL, body: unknown, auth: string | null): Promise<Response> {
      if (auth !== 'Bearer good-token') return Response.json({ message: 'Bad credentials' }, { status: 401 });
      const p = url.pathname.replace('/repos/me/site', '');
      if (url.pathname.startsWith('/repos/me/other')) return Response.json({ message: 'Not Found' }, { status: 404 });
      if (method === 'GET' && p === '') return Response.json({ name: 'site' });
      let m = /^\/git\/ref\/heads\/(.+)$/.exec(p);
      if (method === 'GET' && m) {
        const sha = refs.get(decodeURIComponent(m[1]!));
        return sha ? Response.json({ object: { sha } }) : Response.json({ message: 'Not Found' }, { status: 404 });
      }
      m = /^\/git\/commits\/(\w+)$/.exec(p);
      if (method === 'GET' && m) return Response.json({ tree: { sha: commits.get(m[1]!)!.tree } });
      m = /^\/git\/trees\/(\w+)$/.exec(p);
      if (method === 'GET' && m) return Response.json({ truncated: false, tree: [...trees.get(m[1]!)!].map(([path, sha]) => ({ path, sha, type: 'blob' })) });
      const b = body as Record<string, unknown>;
      if (method === 'POST' && p === '/git/blobs') {
        calls.blobs++;
        const bytes = Buffer.from(b.content as string, 'base64');
        blobs.set(gitSha(bytes), bytes);
        return Response.json({ sha: gitSha(bytes) }, { status: 201 });
      }
      if (method === 'POST' && p === '/git/trees') {
        const next = new Map(b.base_tree ? trees.get(b.base_tree as string)! : []);
        for (const e of b.tree as { path: string; sha: string | null }[]) {
          if (e.sha) next.set(e.path, e.sha);
          else next.delete(e.path);
        }
        const sha = rnd();
        trees.set(sha, next);
        return Response.json({ sha }, { status: 201 });
      }
      if (method === 'POST' && p === '/git/commits') {
        const sha = rnd();
        commits.set(sha, { tree: b.tree as string, parents: b.parents as string[] });
        return Response.json({ sha }, { status: 201 });
      }
      if (method === 'POST' && p === '/git/refs') {
        refs.set((b.ref as string).replace('refs/heads/', ''), b.sha as string);
        return Response.json({}, { status: 201 });
      }
      m = /^\/git\/refs\/heads\/(.+)$/.exec(p);
      if (method === 'PATCH' && m) {
        const branch = decodeURIComponent(m[1]!);
        if (!refs.has(branch)) return Response.json({ message: 'Reference does not exist' }, { status: 422 });
        refs.set(branch, b.sha as string);
        return Response.json({});
      }
      return Response.json({ message: `unexpected ${method} ${p}` }, { status: 500 });
    },
  };
}

/** A Netlify site as its deploy API shows it, in memory. */
function fakeNetlify() {
  const store = new Map<string, Buffer>();
  const deploys = new Map<string, { files: Map<string, string>; state: string }>();
  let live: string | null = null;
  const calls = { uploads: 0 };
  return {
    calls, store,
    get live() { return live; },
    liveFiles() { return live ? deploys.get(live)!.files : new Map<string, string>(); },
    async handle(method: string, url: URL, body: unknown, auth: string | null, raw: Uint8Array | null): Promise<Response> {
      if (auth !== 'Bearer good-token') return Response.json({ message: 'Access Denied' }, { status: 401 });
      const p = url.pathname.replace('/api/v1', '');
      if (method === 'GET' && p === '/sites/my-site') return Response.json({ id: 'my-site' });
      if (method === 'GET' && p === '/sites/my-site/files') {
        if (!live) return Response.json({ message: 'Not Found' }, { status: 404 });
        return Response.json([...deploys.get(live)!.files].map(([path, sha]) => ({ path, sha })));
      }
      if (method === 'POST' && p === '/sites/my-site/deploys') {
        const files = new Map(Object.entries((body as { files: Record<string, string> }).files));
        const id = rnd();
        deploys.set(id, { files, state: 'uploading' });
        return Response.json({ id, state: 'uploading', required: [...new Set(files.values())].filter(s => !store.has(s)) });
      }
      let m = /^\/deploys\/(\w+)\/files\/(.+)$/.exec(p);
      if (method === 'PUT' && m) {
        calls.uploads++;
        const bytes = Buffer.from(raw!);
        store.set(sha1(bytes), bytes);
        return Response.json({});
      }
      m = /^\/deploys\/(\w+)$/.exec(p);
      if (method === 'GET' && m) {
        const d = deploys.get(m[1]!)!;
        const missing = [...d.files.values()].some(s => !store.has(s));
        if (!missing) { d.state = 'ready'; live = m[1]!; }
        return Response.json({ id: m[1], state: d.state, ssl_url: 'https://my-site.netlify.app' });
      }
      m = /^\/sites\/my-site\/deploys\/(\w+)\/restore$/.exec(p);
      if (method === 'POST' && m) { live = m[1]!; return Response.json({ id: m[1], state: 'ready', ssl_url: 'https://my-site.netlify.app' }); }
      return Response.json({ message: `unexpected ${method} ${p}` }, { status: 500 });
    },
  };
}

let github = fakeGithub();
let netlify = fakeNetlify();

beforeAll(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const raw = init?.body instanceof Uint8Array ? init.body : null;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    const method = init?.method ?? 'GET';
    if (url.host === 'api.github.com') return github.handle(method, url, body, headers.get('authorization'));
    if (url.host === 'api.netlify.com') {
      // Netlify's deploys take a moment; the test does not wait for real.
      return netlify.handle(method, url, body, headers.get('authorization'), raw);
    }
    throw new Error(`no network in tests: ${url}`);
  });
  const post = createPost({ kind: 'note', title: 'First light', body: 'A clear night.' });
  updatePost(post.id, { status: 'published', publishedAt: '2026-10-01T20:00:00.000Z' });
});

afterEach(() => {
  github = fakeGithub();
  netlify = fakeNetlify();
});

const app = routeApp(blogRouter, '/blog');

describe('publish targets', () => {
  it('keeps the token encrypted and never sends it back', async () => {
    const res = await request(app).post('/blog/targets').send({ kind: 'github', name: 'Pages', config: { owner: 'me', repo: 'site' }, token: 'good-token' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ kind: 'github', name: 'Pages', config: { owner: 'me', repo: 'site', branch: 'gh-pages' }, hasToken: true });
    expect(JSON.stringify(res.body)).not.toContain('good-token');
    expect(JSON.stringify((await request(app).get('/blog/targets')).body)).not.toContain('good-token');
    const row = db.prepare<[string], { tokenSealed: string }>('SELECT tokenSealed FROM blogTargets WHERE id = ?').get(res.body.data.id)!;
    expect(row.tokenSealed).not.toContain('good-token');
    expect(row.tokenSealed.length).toBeGreaterThan(20);

    // Removing the token, then the target, removes it from the server.
    expect((await request(app).patch(`/blog/targets/${res.body.data.id}`).send({ token: '' })).body.data.hasToken).toBe(false);
    expect((await request(app).delete(`/blog/targets/${res.body.data.id}`)).status).toBe(200);
    expect(db.prepare('SELECT COUNT(*) AS n FROM blogTargets WHERE id = ?').get(res.body.data.id)).toEqual({ n: 0 });
  });

  it('refuses a target it could not publish to', async () => {
    expect((await request(app).post('/blog/targets').send({ kind: 'github', name: 'x', config: { owner: 'me' }, token: 't' })).status).toBe(422);
    expect((await request(app).post('/blog/targets').send({ kind: 'github', name: 'x', config: { owner: 'me', repo: 'site', branch: '../x' }, token: 't' })).status).toBe(422);
    expect((await request(app).post('/blog/targets').send({ kind: 'netlify', name: 'x', config: {}, token: 't' })).status).toBe(422);
  });
});

describe('publishing to GitHub Pages', () => {
  it('shows what will change, sends it, then sends only what changed', async () => {
    const target = createTarget({ kind: 'github', name: 'Pages', config: { owner: 'me', repo: 'site', branch: 'gh-pages' }, token: 'good-token' });
    const plan = await planPublish(target);
    expect(plan.removed).toEqual([]);
    expect(plan.added).toEqual(expect.arrayContaining(['index.html', 'posts/first-light/index.html', '.nojekyll']));
    expect(plan.posts.added).toEqual(['First light']);

    const first = await startPublish(target);
    expect(first.publish.status).toBe('running');
    await first.done;
    const done = getPublish(first.publish.id)!;
    expect(done).toMatchObject({ status: 'done', url: 'https://me.github.io/site/' });
    expect(github.refs.get('gh-pages')).toBe(done.remoteRef);
    expect(github.filesAt('gh-pages').get('posts/first-light/index.html')).toContain('A clear night.');
    const sent = github.calls.blobs;
    expect(sent).toBe(plan.added.length);

    // Nothing changed: nothing sent, no new commit.
    const again = await startPublish(target);
    await again.done;
    expect(github.calls.blobs).toBe(sent);
    expect(getPublish(again.publish.id)!.summary.unchanged).toBe(plan.added.length);

    // One more post: its page and the lists that show it, nothing else.
    const post = createPost({ kind: 'note', title: 'Second night', body: 'Clouds.' });
    updatePost(post.id, { status: 'published', publishedAt: '2026-10-02T20:00:00.000Z' });
    const plan2 = await planPublish(target);
    expect(plan2.posts.added).toEqual(['Second night']);
    expect(plan2.updated).toContain('index.html');
    expect(plan2.updated).not.toContain('style.css');
    const third = await startPublish(target);
    await third.done;
    expect(github.calls.blobs - sent).toBe(plan2.added.length + plan2.updated.length);

    // A post taken off the blog: its page is removed from the branch.
    updatePost(post.id, { status: 'draft' });
    const fourth = await startPublish(target);
    await fourth.done;
    expect(getPublish(fourth.publish.id)!.summary.posts?.removed).toEqual(['Second night']);
    expect(github.filesAt('gh-pages').has('posts/second-night/index.html')).toBe(false);

    // Putting the third publish back brings the post back, as a new commit.
    const before = github.refs.get('gh-pages');
    const back = await startRepublish(target, getPublish(third.publish.id)!);
    await back.done;
    expect(getPublish(back.publish.id)!.status).toBe('done');
    expect(github.refs.get('gh-pages')).not.toBe(before);
    expect(github.commits.get(github.refs.get('gh-pages')!)!.parents).toEqual([before]);
    expect(github.filesAt('gh-pages').has('posts/second-night/index.html')).toBe(true);

    expect(listPublishes(target.id).map(p => p.kind)).toEqual(['republish', 'publish', 'publish', 'publish', 'publish']);
  });

  it('says why it failed and leaves the live site as it was', async () => {
    const good = createTarget({ kind: 'github', name: 'Pages', config: { owner: 'me', repo: 'site' }, token: 'good-token' });
    const first = await startPublish(good);
    await first.done;
    const live = github.refs.get('gh-pages');

    const revoked = createTarget({ kind: 'github', name: 'Revoked', config: { owner: 'me', repo: 'site' }, token: 'old-token' });
    const r = await startPublish(revoked);
    await r.done;
    expect(getPublish(r.publish.id)).toMatchObject({ status: 'failed', errorCode: 'token' });
    expect(github.refs.get('gh-pages')).toBe(live);

    const wrong = createTarget({ kind: 'github', name: 'Wrong', config: { owner: 'me', repo: 'other' }, token: 'good-token' });
    const res = await request(app).post(`/blog/targets/${wrong.id}/plan`);
    expect(res.status).toBe(502);
    expect(res.body.error).toMatchObject({ code: 'PUBLISH_FAILED', reason: 'not-found' });
  });

  it('answers at once and follows the publish in the history', async () => {
    const target = createTarget({ kind: 'github', name: 'Pages', config: { owner: 'me', repo: 'site' }, token: 'good-token' });
    const res = await request(app).post(`/blog/targets/${target.id}/publish`);
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(getPublish(res.body.data.id)!.status).toBe('done'));
    const history = await request(app).get(`/blog/targets/${target.id}/publishes`);
    expect(history.body.data[0]).toMatchObject({ id: res.body.data.id, status: 'done' });
  });

  it('holds everything back while the privacy check has findings', async () => {
    const target = createTarget({ kind: 'github', name: 'Pages', config: { owner: 'me', repo: 'site' }, token: 'good-token' });
    const post = createPost({ kind: 'note', title: 'Oops', body: 'The ASIAIR answers at 192.168.1.20.' });
    updatePost(post.id, { status: 'published', publishedAt: '2026-10-03T20:00:00.000Z' });
    const res = await request(app).post(`/blog/targets/${target.id}/publish`);
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('privacy');
    expect(github.refs.size).toBe(0);
    updatePost(post.id, { status: 'draft' });
  });
});

describe('publishing to Netlify', () => {
  it('uploads only what Netlify does not have, and puts an earlier deploy back', async () => {
    const target = createTarget({ kind: 'netlify', name: 'Netlify', config: { siteId: 'my-site' }, token: 'good-token' });
    expect(getTarget(target.id)!.config).toEqual({ siteId: 'my-site' });
    const first = await startPublish(target);
    await first.done;
    const done = getPublish(first.publish.id)!;
    expect(done).toMatchObject({ status: 'done', url: 'https://my-site.netlify.app' });
    expect(netlify.live).toBe(done.remoteRef);
    expect(netlify.liveFiles().has('/posts/first-light/index.html')).toBe(true);
    const uploads = netlify.calls.uploads;
    expect(uploads).toBeGreaterThan(0);

    const again = await startPublish(target);
    await again.done;
    expect(netlify.calls.uploads).toBe(uploads);
    expect(getPublish(again.publish.id)!.summary).toMatchObject({ added: [], updated: [], removed: [] });

    const back = await startRepublish(target, done);
    await back.done;
    expect(netlify.live).toBe(done.remoteRef);
    expect(listTargets().some(t => t.id === target.id)).toBe(true);
  });
});
