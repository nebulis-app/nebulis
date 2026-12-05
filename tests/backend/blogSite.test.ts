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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-blogsite-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';
import { addProcessedImage } from '../../server/lib/library/processed';
import { stmts } from '../../server/lib/library/objects';
import { createPost, updatePost } from '../../server/lib/blog/posts';
import { cleanPublicUrl, getBlogSettings, updateBlogSettings } from '../../server/lib/blog/settings';
import { buildSite, builtFiles, SITE_DIR } from '../../server/lib/blog/build';
import { rel, siteFiles } from '../../server/lib/blog/site';
import { blogRouter } from '../../server/routes/blog';
import { routeApp } from './helpers/routeApp';
import { createAlbum, getAlbum, updateAlbum } from '../../server/lib/share/albums';
import { listPosts, deletePost } from '../../server/lib/blog/posts';
import { checkSite, type CheckResult } from '../../server/lib/blog/privacy';
import { createSite } from '../../server/lib/observingSites';
import { createProfile } from '../../server/lib/telescopes';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

let picture = '';

beforeAll(async () => {
  stmts.upsertObject.run('NGC6888', 'NGC6888', 0, new Date().toISOString(), 0, null, 'NGC6888', 'Crescent Nebula', 'Emission Nebula', 'Cygnus', null, null, null, null, null);
  db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run('NGC6888', '2026-09-22');
  fs.mkdirSync(path.join(LIBRARY_DIR, 'NGC6888'), { recursive: true });
  const src = path.join(os.tmpdir(), `blogsite-src-${Date.now()}.jpg`);
  // A picture whose tags carry a position and a file name: none of it may reach the blog.
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 30, g: 20, b: 50 } } })
    .withExif({ IFD0: { ImageDescription: 'secret-site-description', Artist: 'secret-artist' } })
    .jpeg().toFile(src);
  picture = addProcessedImage('NGC6888', '2026-09-22', src, 'private-name.jpg', 'image/jpeg', 'SHO final', '').id;
  updateBlogSettings({ title: 'Night notes', subtitle: 'From the garden', lang: 'fr', about: 'Hello **there**' });
  const a = createPost({ kind: 'picture', title: 'The Crescent in SHO', processedImageId: picture, body: 'Ten hours of *Ha*.\n\n<script>alert(1)</script>', tags: ['Narrowband'] });
  updatePost(a.id, { status: 'published', publishedAt: '2026-09-25T20:00:00.000Z', fullSize: true });
  const b = createPost({ kind: 'note', title: 'New filter wheel', body: 'Seven slots.' });
  updatePost(b.id, { status: 'published', publishedAt: '2026-09-20T20:00:00.000Z' });
  createPost({ kind: 'note', title: 'A draft nobody sees', body: 'secret draft' });
});

function readAll(dir: string): Map<string, Buffer> {
  return new Map(builtFiles().map(f => [f, fs.readFileSync(path.join(dir, f))]));
}

describe('the built blog', () => {
  it('links relatively, from any depth', () => {
    expect(rel('', '')).toBe('./');
    expect(rel('', 'tags/')).toBe('tags/');
    expect(rel('posts/m31/', '')).toBe('../../');
    expect(rel('posts/m31/', 'img/a.jpg')).toBe('../../img/a.jpg');
  });

  it('keeps only http(s) public addresses, ending with a slash', () => {
    expect(cleanPublicUrl('https://example.org/blog')).toBe('https://example.org/blog/');
    expect(cleanPublicUrl('javascript:alert(1)')).toBe('');
    expect(cleanPublicUrl('ftp://x')).toBe('');
  });

  it('builds the published posts only, the same bytes every time', async () => {
    const first = await buildSite({ full: true });
    expect(first.posts).toBe(2);
    expect(first.missingPictures).toEqual([]);
    const files = builtFiles();
    expect(files).toEqual(expect.arrayContaining([
      'index.html', '404.html', 'style.css', 'robots.txt', 'about/index.html', 'tags/index.html',
      'posts/the-crescent-in-sho/index.html', 'posts/new-filter-wheel/index.html', 'tags/narrowband/index.html',
    ]));
    expect(files).not.toContain('sitemap.xml');
    const before = readAll(SITE_DIR());
    const again = await buildSite();
    expect(again.written).toBe(0);
    expect(again.removed).toBe(0);
    const after = readAll(SITE_DIR());
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [f, bytes] of before) expect(after.get(f)?.equals(bytes), f).toBe(true);
  });

  it('writes the pages in the blog\'s language, with the facts and the post escaped', () => {
    const post = fs.readFileSync(path.join(SITE_DIR(), 'posts/the-crescent-in-sho/index.html'), 'utf8');
    expect(post).toContain('<html lang="fr">');
    expect(post).toContain('Accueil');
    expect(post).toContain('Crescent Nebula');
    expect(post).toContain('<em>Ha</em>');
    expect(post).not.toContain('<script>');
    expect(post).toContain('href="../../style.css"');
    expect(post).toContain('Taille réelle');
    expect(post).toMatch(/img\/[0-9a-f]{16}-full\.jpg/);
    const home = fs.readFileSync(path.join(SITE_DIR(), 'index.html'), 'utf8');
    // Newest first.
    expect(home.indexOf('The Crescent in SHO')).toBeLessThan(home.indexOf('New filter wheel'));
  });

  it('signs every page with the years of its posts and the author, else the blog\'s name', async () => {
    const home = () => fs.readFileSync(path.join(SITE_DIR(), 'index.html'), 'utf8');
    expect(home()).toContain('<span>© 2026 Night notes</span>');
    expect(home()).not.toContain('name="author"');
    updateBlogSettings({ author: '  Jane   Doe ' });
    await buildSite();
    expect(home()).toContain('<span>© 2026 Jane Doe</span>');
    expect(home()).toContain('<meta name="author" content="Jane Doe">');
    updateBlogSettings({ author: '' });
    await buildSite();
    expect(home()).toContain('<span>© 2026 Night notes</span>');
  });

  it('leaks no draft, file name, library id or picture metadata', async () => {
    for (const [f, bytes] of readAll(SITE_DIR())) {
      const text = bytes.toString('latin1');
      expect(text, f).not.toContain('secret draft');
      expect(text, f).not.toContain('private-name');
      expect(text, f).not.toContain(picture);
      expect(text, f).not.toContain('secret-site-description');
      expect(text, f).not.toContain('secret-artist');
      if (f.endsWith('.jpg')) expect((await sharp(bytes).metadata()).exif, f).toBeUndefined();
    }
  });

  it('removes what the site no longer has, and adds a sitemap once the public address is known', async () => {
    const note = createPost({ kind: 'note', title: 'Short lived' });
    updatePost(note.id, { status: 'published' });
    await buildSite();
    expect(builtFiles()).toContain('posts/short-lived/index.html');
    updatePost(note.id, { status: 'draft' });
    updateBlogSettings({ publicUrl: 'https://example.org/blog' });
    const r = await buildSite();
    expect(r.removed).toBeGreaterThan(0);
    expect(builtFiles()).not.toContain('posts/short-lived/index.html');
    expect(fs.existsSync(path.join(SITE_DIR(), 'posts', 'short-lived'))).toBe(false);
    const sitemap = fs.readFileSync(path.join(SITE_DIR(), 'sitemap.xml'), 'utf8');
    expect(sitemap).toContain('<loc>https://example.org/blog/posts/the-crescent-in-sho/</loc>');
    expect(fs.readFileSync(path.join(SITE_DIR(), '404.html'), 'utf8')).toContain('href="https://example.org/blog/style.css"');
    updateBlogSettings({ publicUrl: '' });
  });

  it('gives share cards always, and feeds once the public address is known', async () => {
    await buildSite();
    const read = (f: string) => fs.readFileSync(path.join(SITE_DIR(), f), 'utf8');
    let post = read('posts/the-crescent-in-sho/index.html');
    expect(post).toContain('<meta property="og:title" content="The Crescent in SHO">');
    expect(post).toContain('<meta property="og:type" content="article">');
    // No absolute address yet: no picture in the card, no feed.
    expect(post).not.toContain('og:image');
    expect(post).not.toContain('feed.xml');
    expect(builtFiles()).not.toContain('feed.xml');

    updateBlogSettings({ publicUrl: 'https://example.org/blog' });
    await buildSite();
    post = read('posts/the-crescent-in-sho/index.html');
    expect(post).toMatch(/<meta property="og:image" content="https:\/\/example\.org\/blog\/img\/[0-9a-f]{16}-card\.jpg">/);
    expect(post).toContain('<meta property="og:url" content="https://example.org/blog/posts/the-crescent-in-sho/">');
    expect(post).toContain('<meta property="article:published_time" content="2026-09-25T20:00:00.000Z">');
    expect(post).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(post).toContain('<link rel="alternate" type="application/atom+xml" title="Night notes" href="../../feed.xml">');
    expect(builtFiles()).toEqual(expect.arrayContaining(['feed.xml', 'rss.xml', 'tags/narrowband/feed.xml']));

    const atom = read('feed.xml');
    expect(atom).toContain('<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="fr">');
    expect(atom).toContain('<link rel="self" type="application/atom+xml" href="https://example.org/blog/feed.xml"/>');
    expect(atom).toContain('<id>https://example.org/blog/posts/the-crescent-in-sho/</id>');
    // Full text, escaped, with the picture at an absolute address.
    expect(atom).toContain('&lt;em&gt;Ha&lt;/em&gt;');
    expect(atom).toMatch(/&lt;img src=&quot;https:\/\/example\.org\/blog\/img\/[0-9a-f]{16}-card\.jpg&quot;/);
    expect(atom).not.toContain('A draft nobody sees');
    expect(atom.indexOf('The Crescent in SHO')).toBeLessThan(atom.indexOf('New filter wheel'));
    const rss = read('rss.xml');
    expect(rss).toContain('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');
    expect(rss).toContain('<pubDate>Fri, 25 Sep 2026 20:00:00 +0000</pubDate>');
    expect(read('tags/narrowband/feed.xml')).not.toContain('New filter wheel');

    // Same posts, same feeds.
    expect((await buildSite()).written).toBe(0);
    updateBlogSettings({ publicUrl: '' });
    await buildSite();
    expect(builtFiles()).not.toContain('rss.xml');
  });

  it('shows several nights as a table, each with its Moon and weather, and a rig named once', () => {
    const settings = { ...getBlogSettings(), lang: 'en' as const };
    const post = {
      slug: 'many', kind: 'picture' as const, title: 'Many nights', publishedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
      bodyHtml: '', excerpt: '', tags: [], picture: null, pictureAlt: '', fullSize: false,
      facts: {
        object: null, integration: null, shot: [],
        nights: ['2026-09-04', '2026-09-05'],
        rig: [{ telescope: 'Elendil', model: null, optics: 'Elendil', focalLengthMm: null, camera: 'ZWO ASI585MC' }],
        moon: [{ night: '2026-09-04', illumination: 43, phase: 'Last Quarter' }, { night: '2026-09-05', illumination: 31, phase: 'Waning Crescent' }],
        weather: [{ night: '2026-09-05', temperature: 14.2, cloudCover: 38, humidity: null, windSpeed: null }],
      },
    };
    const html = siteFiles({ settings, posts: [post], series: [], aboutHtml: '', hasAvatar: false }).get('posts/many/index.html')!;
    expect(html).toContain('<caption>Nights (2)</caption>');
    expect(html).toMatch(/<time datetime="2026-09-04">[^<]+<\/time><\/th><td>43 % lit, last quarter<\/td><td><\/td>/);
    expect(html).toMatch(/<time datetime="2026-09-05">[^<]+<\/time><\/th><td>31 % lit, waning crescent<\/td><td>14 °C · clouds 38 %<\/td>/);
    expect(html).toContain('<li>Elendil · ZWO ASI585MC</li>');
  });

  it('paginates the home page', () => {
    const settings = getBlogSettings();
    const posts = Array.from({ length: 23 }, (_, i) => ({
      slug: `p${i}`, kind: 'note' as const, title: `Post ${i}`, publishedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
      bodyHtml: '', excerpt: '', tags: [], facts: { object: null, nights: [], integration: null, rig: null, moon: [], weather: [], shot: [] },
      picture: null, pictureAlt: '', fullSize: false,
    }));
    const files = siteFiles({ settings, posts, series: [], aboutHtml: '', hasAvatar: false });
    expect(files.has('page/2/index.html')).toBe(true);
    expect(files.has('page/3/index.html')).toBe(true);
    expect(files.has('page/4/index.html')).toBe(false);
    expect(files.get('page/2/index.html')).toContain('href="../../page/3/"');
    expect(files.get('page/2/index.html')).toContain('href="../../"');
  });
});

describe('blog routes', () => {
  const app = routeApp(blogRouter, '/blog');

  it('reads and changes the settings', async () => {
    const res = await request(app).patch('/blog/settings').send({ accent: '#22AA88', publicUrl: 'nope' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ accent: '#22aa88', publicUrl: '' });
    expect((await request(app).patch('/blog/settings').send({ accent: 'red' })).status).toBe(422);
    expect((await request(app).patch('/blog/settings').send({ other: 1 })).status).toBe(422);
  });

  it('takes an avatar and re-encodes it', async () => {
    const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#335' } }).png().toBuffer();
    const res = await request(app).post('/blog/settings/avatar').attach('file', png, 'me.png');
    expect(res.status).toBe(200);
    expect(res.body.data.hasAvatar).toBe(true);
    await buildSite();
    const meta = await sharp(path.join(SITE_DIR(), 'avatar.jpg')).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([256, 256, 'jpeg']);
    expect((await request(app).delete('/blog/settings/avatar')).body.data.hasAvatar).toBe(false);
  });

  it('previews the site, folders with their trailing slash, and refuses to leave it', async () => {
    await request(app).post('/blog/build').send({});
    const home = await request(app).get('/blog/preview/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('Night notes');
    const redirect = await request(app).get('/blog/preview/posts/new-filter-wheel');
    expect(redirect.status).toBe(301);
    expect(redirect.headers.location).toMatch(/\/posts\/new-filter-wheel\/$/);
    expect((await request(app).get('/blog/preview/posts/new-filter-wheel/')).status).toBe(200);
    const missing = await request(app).get('/blog/preview/nothing-here/');
    expect(missing.status).toBe(404);
    // The site's 404 links from the root; in the preview they lead back up to the preview's own root.
    expect(missing.text).toContain('href="../style.css"');
    const deep = await request(app).get('/blog/preview/posts/nothing-here/');
    expect(deep.status).toBe(404);
    expect(deep.text).toContain('href="../../style.css"');
    expect(deep.text).not.toContain('href="/style.css"');
    expect((await request(app).get('/blog/preview/nothing.html')).text).toContain('href="./style.css"');
    expect((await request(app).get('/blog/preview/..%2F..%2Fnebulis.db')).status).toBe(404);
  });

  it('sends the site as a zip', async () => {
    const res = await request(app).get('/blog/site.zip').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('zip');
    expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });

  it('is for admins only', async () => {
    expect((await request(app).get('/blog/settings').set('x-test-role', 'viewer')).status).toBe(403);
    expect((await request(app).get('/blog/preview/').set('x-test-role', 'viewer')).status).toBe(403);
  });
});

describe('series', () => {
  it('starts off the blog, then an unlisted series is only at its own address', async () => {
    const crescent = listPosts().find(p => p.slug === 'the-crescent-in-sho')!;
    const album = createAlbum({ title: 'Cygnus 2026', description: 'A *summer* in Cygnus.', imageIds: [picture], postIds: [crescent.id] });
    expect(album.blog).toBe('off');
    expect(album.blogKey).toMatch(/^[A-Za-z0-9_-]{16}$/);
    await buildSite();
    expect(builtFiles().some(f => f.startsWith('u/') || f.startsWith('series/'))).toBe(false);

    updateAlbum(album.id, { blog: 'unlisted' });
    updateBlogSettings({ publicUrl: 'https://example.org/' });
    await buildSite();
    const page = fs.readFileSync(path.join(SITE_DIR(), `u/${album.blogKey}/index.html`), 'utf8');
    expect(page).toContain('<meta name="robots" content="noindex">');
    expect(page).toContain('<em>summer</em>');
    expect(page).toContain('href="../../posts/the-crescent-in-sho/"');
    expect(page).toContain('class="gallery"');
    expect(page).not.toContain('private-name');
    // Nothing else on the site leads to it.
    for (const f of builtFiles().filter(x => !x.startsWith('u/'))) {
      expect(fs.readFileSync(path.join(SITE_DIR(), f)).toString('latin1'), f).not.toContain(album.blogKey);
    }
    expect(builtFiles()).not.toContain('series/index.html');
  });

  it('lists a listed series, keeps its address, and links it from its posts', async () => {
    const album = listAlbumsOnBlog()[0]!;
    const listed = updateAlbum(album.id, { blog: 'listed' });
    expect(listed.slug).toBe('cygnus-2026');
    expect(updateAlbum(album.id, { title: 'Renamed' }).slug).toBe('cygnus-2026');
    await buildSite();
    expect(builtFiles()).toEqual(expect.arrayContaining(['series/index.html', 'series/cygnus-2026/index.html']));
    expect(builtFiles().some(f => f.startsWith('u/'))).toBe(false);
    expect(fs.readFileSync(path.join(SITE_DIR(), 'posts/the-crescent-in-sho/index.html'), 'utf8')).toContain('href="../../series/cygnus-2026/"');
    expect(fs.readFileSync(path.join(SITE_DIR(), 'index.html'), 'utf8')).toContain('href="series/"');
    expect(fs.readFileSync(path.join(SITE_DIR(), 'sitemap.xml'), 'utf8')).toContain('https://example.org/series/cygnus-2026/');
  });

  it('drops a deleted post from its series', () => {
    const post = createPost({ kind: 'note', title: 'Gone soon' });
    const album = listAlbumsOnBlog()[0]!;
    updateAlbum(album.id, { postIds: [...album.postIds, post.id] });
    deletePost(post.id);
    expect(getAlbum(album.id)!.postIds).not.toContain(post.id);
  });
});

function listAlbumsOnBlog() {
  return db.prepare<[], { id: string }>("SELECT id FROM albums WHERE blog != 'off'").all().map(r => getAlbum(r.id)!);
}

describe('the privacy check', () => {
  const app = routeApp(blogRouter, '/blog');
  const body = 'From the Backyard at 48.8566, 2.3522, through 192.168.1.20 and nebulis-asiair.local: '
    + 'Light_M31_300s_0001.fit, saved in /home/stargazer/astro, mail me at someone@example.org.';

  it('finds what looks private, with the post it comes from, and holds the zip back', async () => {
    createSite({ name: 'Backyard', latitude: 48.85661, longitude: 2.35222 });
    createProfile({ name: 'Rig', model: 'ASIAIR Plus', hostname: 'nebulis-asiair.local' });
    const post = createPost({ kind: 'note', title: 'Where I shoot from', body });
    updatePost(post.id, { status: 'published', publishedAt: '2026-10-01T20:00:00.000Z' });
    await buildSite();
    const res = await request(app).get('/blog/check');
    expect(res.status).toBe(200);
    const check = res.body.data as CheckResult;
    const kinds = new Set(check.findings.map(f => f.kind));
    for (const kind of ['site-position', 'coordinates', 'site-name', 'address', 'device', 'path', 'file-name', 'email'] as const) {
      expect(kinds, kind).toContain(kind);
    }
    expect(check.findings.find(f => f.kind === 'address' && f.match === '192.168.1.20')?.posts).toEqual([{ id: post.id, slug: 'where-i-shoot-from', title: 'Where I shoot from' }]);
    // The pictures are re-encoded: none carries metadata, though the source had EXIF.
    expect(kinds).not.toContain('metadata');
    expect(check.blocking).toBe(check.findings.length);
    const zip = await request(app).get('/blog/site.zip');
    expect(zip.status).toBe(409);
    expect(zip.body.error.code).toBe('PRIVACY_CHECK');

    // Accepted, the same findings stop holding the zip back.
    const accepted = await request(app).post('/blog/check/accepted').send({ ids: check.findings.map(f => f.id), accepted: true });
    expect(accepted.body.data.blocking).toBe(0);
    expect((await request(app).get('/blog/site.zip')).status).toBe(200);

    // Something new is checked again.
    updatePost(post.id, { body: `${body} Also 10.0.0.7.` });
    await buildSite();
    const again = (await request(app).get('/blog/check')).body.data as CheckResult;
    expect(again.findings.filter(f => !f.accepted).map(f => f.match)).toEqual(['10.0.0.7']);

    // Fixed: the post no longer says it.
    updatePost(post.id, { body: 'From somewhere dark.' });
    await buildSite();
    const fixed = (await request(app).get('/blog/check')).body.data as CheckResult;
    expect(fixed.findings.filter(f => f.posts.some(p => p.id === post.id))).toEqual([]);
    expect(fixed.blocking).toBe(0);
    deletePost(post.id);
  });

  it('does not take a site named like the blog\'s own words for its name', async () => {
    createSite({ name: 'Home', latitude: null, longitude: null });
    const post = createPost({ kind: 'note', title: 'A quiet night', body: 'Clouds all evening.' });
    updatePost(post.id, { status: 'published', publishedAt: '2026-10-02T20:00:00.000Z' });
    await buildSite();
    const check = (await request(app).get('/blog/check')).body.data as CheckResult;
    expect(check.findings.filter(f => f.kind === 'site-name' && f.match.toLowerCase() === 'home')).toEqual([]);
    deletePost(post.id);
  });

  it('flags a picture that carries metadata', async () => {
    await buildSite();
    const file = path.join(SITE_DIR(), 'img', 'planted.jpg');
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).withExif({ IFD0: { Artist: 'someone' } }).jpeg().toFile(file);
    const check = await checkSite();
    expect(check.findings.find(f => f.kind === 'metadata')?.files).toEqual(['img/planted.jpg']);
    fs.rmSync(file);
  });

  it('takes ids only', async () => {
    expect((await request(app).post('/blog/check/accepted').send({ ids: ['../x'], accepted: true })).status).toBe(422);
  });
});
