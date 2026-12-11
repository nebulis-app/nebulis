import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import sharp from 'sharp';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-blog-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { addProcessedImage } from '../../server/lib/library/processed';
import { stmts } from '../../server/lib/library/objects';
import { createEntry } from '../../server/lib/journal';
import { BlogError, createPost, getPost, slugify, updatePost, viewPost } from '../../server/lib/blog/posts';
import { moonOf, visibleFacts } from '../../server/lib/blog/facts';
import { renderMarkdown, plainText, safeHref } from '../../server/lib/blog/markdown';
import { blogRouter } from '../../server/routes/blog';
import { routeApp } from './helpers/routeApp';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

let picture = '';

beforeAll(async () => {
  stmts.upsertObject.run('NGC6888', 'NGC6888', 0, new Date().toISOString(), 0, null, 'NGC6888', 'Crescent Nebula', 'Emission Nebula', 'Cygnus', null, null, null, null, null);
  stmts.upsertObject.run('M31', 'M31', 0, new Date().toISOString(), 0, null, 'M31', 'Andromeda Galaxy', 'Galaxy', 'Andromeda', null, null, null, null, null);
  db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run('NGC6888', '2026-09-22');
  db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run('M31', '2026-09-22');
  db.prepare('UPDATE librarySessions SET temperature = 12.5, cloudCover = 5 WHERE objectId = ? AND date = ?').run('NGC6888', '2026-09-22');
  fs.mkdirSync(path.join(LIBRARY_DIR, 'NGC6888'), { recursive: true });
  const src = path.join(os.tmpdir(), `blog-src-${Date.now()}.jpg`);
  await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 30, g: 20, b: 50 } } }).jpeg().toFile(src);
  picture = addProcessedImage('NGC6888', '2026-09-22', src, 'private-name.jpg', 'image/jpeg', 'SHO final', '').id;
});

describe('blog posts', () => {
  it('makes a slug from the title, unique, fixed once published', () => {
    expect(slugify('  Le Croissant — 22 sept. 2026 ! ')).toBe('le-croissant-22-sept-2026');
    expect(slugify('***')).toBe('post');
    const a = createPost({ kind: 'note', title: 'First light' });
    const b = createPost({ kind: 'note', title: 'First light' });
    expect(a.slug).toBe('first-light');
    expect(b.slug).toBe('first-light-2');
    expect(updatePost(b.id, { slug: 'Another One' }).slug).toBe('another-one');
    const published = updatePost(b.id, { status: 'published' });
    expect(published.publishedAt).not.toBeNull();
    expect(published.firstPublishedAt).not.toBeNull();
    expect(() => updatePost(b.id, { slug: 'changed' })).toThrow(BlogError);
    // Back to draft: the address still stays.
    const draft = updatePost(b.id, { status: 'draft' });
    expect(draft.firstPublishedAt).toBe(published.firstPublishedAt);
    expect(() => updatePost(b.id, { slug: 'changed' })).toThrow(BlogError);
  });

  it('fills a picture post from the library, with automatic tags that can be switched off', () => {
    const post = createPost({ kind: 'picture', title: 'The Crescent in SHO', processedImageId: picture, tags: ['Narrowband', 'narrowband '] });
    const view = viewPost(post);
    expect(view.facts.object).toMatchObject({ id: 'NGC6888', name: 'Crescent Nebula', type: 'Emission Nebula', constellation: 'Cygnus' });
    expect(view.facts.nights).toEqual(['2026-09-22']);
    expect(view.facts.weather).toEqual([{ night: '2026-09-22', temperature: 12.5, cloudCover: 5, humidity: null, windSpeed: null }]);
    expect(view.facts.moon[0]).toMatchObject({ night: '2026-09-22' });
    expect(view.tags).toEqual(['Narrowband']);
    expect(view.autoTags).toEqual(['Crescent Nebula', 'Emission Nebula', 'Cygnus']);
    const off = viewPost(updatePost(post.id, { autoTagsOff: ['cygnus'], hiddenFacts: ['weather', 'moon'] }));
    expect(off.allTags).toEqual(['Narrowband', 'Crescent Nebula', 'Emission Nebula']);
    const shown = visibleFacts(off.facts, off.hiddenFacts);
    expect(shown.weather).toEqual([]);
    expect(shown.moon).toEqual([]);
    expect(shown.object?.name).toBe('Crescent Nebula');
    expect(view.picture?.id).toBe(picture);
  });

  it('starts a night post from the logbook and lists what was shot', () => {
    createEntry({ night: '2026-09-22', title: 'Polar alignment done twice', body: 'Wind.', kind: 'problem', at: '2026-09-22T19:40:00Z' });
    createEntry({ night: '2026-09-22', title: 'Clear from 21h', kind: 'observation', at: '2026-09-22T19:00:00Z' });
    createEntry({ night: '2026-09-21', title: 'Another night' });
    const post = createPost({ kind: 'night', title: 'A windy night', night: '2026-09-22' });
    const lines = post.body.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^- \*\*\d\d:\d\d\*\* Clear from 21h$/);
    expect(lines[1]).toMatch(/Polar alignment done twice: Wind\.$/);
    const view = viewPost(post);
    expect(view.facts.shot.map(s => s.name).sort()).toEqual(['Andromeda Galaxy', 'Crescent Nebula']);
    expect(view.autoTags).toEqual(expect.arrayContaining(['Andromeda Galaxy', 'Crescent Nebula']));
    // A body given by the user is kept as is.
    expect(createPost({ kind: 'night', title: 'Mine', night: '2026-09-22', body: 'My words' }).body).toBe('My words');
  });

  it('refuses a picture without its image and a night without a date', () => {
    expect(() => createPost({ kind: 'picture', title: 'x' })).toThrow('processed image');
    expect(() => createPost({ kind: 'picture', title: 'x', processedImageId: 'nope' })).toThrow('No such processed image');
    expect(() => createPost({ kind: 'night', title: 'x' })).toThrow('its night');
    expect(() => createPost({ kind: 'night', title: 'x', night: '22/09/2026' })).toThrow('yyyy-MM-dd');
    expect(() => createPost({ kind: 'note', title: '   ' })).toThrow('title');
  });

  it('works through the API: list drafts first, filter, search, tags, delete', async () => {
    const app = routeApp(blogRouter, '/blog');
    const created = await request(app).post('/blog/posts').send({ kind: 'note', title: 'Zodiacal light', body: 'Seen at **dawn**.', tags: ['Sky'] });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    await request(app).patch(`/blog/posts/${id}`).send({ status: 'published', publishedAt: '2026-10-01T05:00:00Z' }).expect(200);
    const draft = await request(app).post('/blog/posts').send({ kind: 'note', title: 'Draft about M31' });
    const list = await request(app).get('/blog/posts');
    expect(list.status).toBe(200);
    const statuses = (list.body.data as { status: string }[]).map(p => p.status);
    expect(statuses.indexOf('published')).toBeGreaterThan(statuses.lastIndexOf('draft'));
    expect((await request(app).get('/blog/posts?q=dawn')).body.data.map((p: { id: string }) => p.id)).toEqual([id]);
    expect((await request(app).get('/blog/posts?tag=sky')).body.data.map((p: { id: string }) => p.id)).toEqual([id]);
    expect((await request(app).get('/blog/posts?kind=picture')).body.data.every((p: { kind: string }) => p.kind === 'picture')).toBe(true);
    const tags = await request(app).get('/blog/tags');
    expect(tags.body.data).toEqual(expect.arrayContaining([{ tag: 'Sky', count: 1 }]));
    expect((await request(app).post('/blog/posts').send({ kind: 'poem', title: 'x' })).status).toBe(422);
    expect((await request(app).get('/blog/posts').set('x-test-role', 'viewer')).status).toBe(403);
    await request(app).delete(`/blog/posts/${draft.body.data.id}`).expect(200);
    expect(getPost(draft.body.data.id)).toBeNull();
    expect((await request(app).delete(`/blog/posts/${draft.body.data.id}`)).status).toBe(404);
  });
});

describe('blog Markdown', () => {
  it('shows raw HTML as text and drops unsafe links', () => {
    const html = renderMarkdown('Hi <script>alert(1)</script> [a](javascript:alert(1)) [b](https://x.org) ![c](data:image/png;base64,AA) [d](/tags/m31/)');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:');
    expect(html).toContain('<a href="https://x.org" rel="noopener nofollow">b</a>');
    expect(html).toContain('<a href="/tags/m31/">d</a>');
    expect(safeHref('JavaScript:x')).toBeNull();
    expect(safeHref('mailto:me@example.org')).toBe('mailto:me@example.org');
    expect(plainText('# Hi\n\nSome *text* & <b>more</b>', 15)).toBe('Hi Some text…');
    expect(plainText('# Hi\n\nSome *text* & <b>more</b>')).toBe('Hi Some text & <b>more</b>');
  });

  it('gives the Moon of a night', () => {
    // 2026-09-26 is a full Moon, 2026-09-11 a new Moon.
    expect(moonOf('2026-09-26').illumination).toBeGreaterThan(95);
    expect(moonOf('2026-09-11').illumination).toBeLessThan(5);
  });
});
