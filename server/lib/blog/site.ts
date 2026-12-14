/**
 * The blog's pages, from what build.ts gathers: plain HTML and one CSS file, no script. A pure function of its input,
 * so the same content gives the same files byte for byte (a publish then sends only what changed).
 *
 * Every link is relative to the page it is on, so the site works at a domain's root, under a path (a GitHub Pages
 * project site) or in the app's preview. Pages live at clean addresses: `posts/<slug>/`, `tags/<tag>/`, `page/2/`.
 */
import { SITE_WORDS, type SiteWords } from './siteI18n.js';
import { themeCss } from './theme.js';
import type { PostFacts } from './facts.js';
import type { BlogPostKind } from './posts.js';
import type { BlogSettings } from './settings.js';

export const POSTS_PER_PAGE = 10;

/** One rendered size of a picture: a file under `img/`. */
export interface SiteImageSize { file: string; width: number; height: number }

export interface SitePicture {
  /** Smallest first. */
  sizes: SiteImageSize[];
  /** The full-size render, when a post offers it. */
  full: SiteImageSize | null;
}

export interface SiteTag { name: string; slug: string }

export interface SitePost {
  slug: string;
  kind: BlogPostKind;
  title: string;
  publishedAt: string;
  updatedAt: string;
  bodyHtml: string;
  excerpt: string;
  tags: SiteTag[];
  /** Only the facts the post shows. */
  facts: PostFacts;
  picture: SitePicture | null;
  /** Describes the picture for a reader who cannot see it. */
  pictureAlt: string;
  fullSize: boolean;
}

export interface SiteSeriesPicture { picture: SitePicture; caption: string }

export interface SiteSeries {
  title: string;
  descriptionHtml: string;
  excerpt: string;
  /** `series/<slug>/` when listed, `u/<key>/` when unlisted. */
  at: string;
  listed: boolean;
  /** Slugs of its published posts, in the series' order. */
  postSlugs: string[];
  pictures: SiteSeriesPicture[];
  cover: SiteImageSize | null;
  updatedAt: string;
}

export interface SiteInput {
  settings: BlogSettings;
  /** Published posts, newest first. */
  posts: SitePost[];
  /** Series on the blog, listed or not. */
  series: SiteSeries[];
  aboutHtml: string;
  /** `avatar.jpg` is in the site. */
  hasAvatar: boolean;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ESC[c]!);

/** From a page at `from` (a folder like `posts/m31/`, or `` for the root) to `to`, relatively. */
export function rel(from: string, to: string): string {
  const depth = from.split('/').filter(Boolean).length;
  const up = '../'.repeat(depth);
  return up + to || './';
}

function formatDay(iso: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));
}

function nightDay(night: string, lang: string): string {
  return formatDay(`${night}T12:00:00Z`, lang);
}

function hoursMinutes(sec: number): string {
  const min = Math.round(sec / 60);
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
}

function srcset(from: string, pic: SitePicture): string {
  return pic.sizes.map(s => `${rel(from, s.file)} ${s.width}w`).join(', ');
}

interface PageOptions {
  /** The page's folder (`` for the root). */
  at: string;
  title: string;
  description: string;
  current?: 'home' | 'tags' | 'series' | 'about';
  noindex?: boolean;
  /** Links start from here instead of relative to `at` (the 404 page, served at any depth). */
  base?: string;
  /** The picture a link to the page shows on Mastodon, Discord… (the avatar when none). */
  image?: SiteImageSize | null;
  /** A post: its share card says so, with its date. */
  article?: { publishedAt: string; updatedAt: string; tags: string[] };
}

/** The feeds hold the newest posts only, as most blogs' do. */
export const FEED_POSTS = 20;

const OG_LOCALE: Record<string, string> = { en: 'en_US', fr: 'fr_FR', de: 'de_DE', nl: 'nl_NL', es: 'es_ES' };

/** The size made for share cards (1200 px), else the largest. */
function cardSize(pic: SitePicture | null): SiteImageSize | null {
  if (!pic || pic.sizes.length === 0) return null;
  return pic.sizes.find(x => x.file.endsWith('-card.jpg')) ?? pic.sizes[pic.sizes.length - 1]!;
}

/**
 * Open Graph and Twitter card tags. They need absolute addresses, so the picture and the address wait for the public
 * address; without it a link still gets its title and description.
 */
function shareTags(input: SiteInput, page: PageOptions, fullTitle: string): string {
  const s = input.settings;
  const u = s.publicUrl;
  const image = page.image ?? (input.hasAvatar ? { file: 'avatar.jpg', width: 256, height: 256 } : null);
  const big = !!page.image;
  const tags: [string, string][] = [
    ['og:site_name', s.title],
    ['og:title', page.title === s.title ? s.title : page.title],
    ['og:description', page.description],
    ['og:type', page.article ? 'article' : 'website'],
    ['og:locale', OG_LOCALE[s.lang] ?? 'en_US'],
  ];
  if (u) tags.push(['og:url', u + page.at]);
  if (u && image) {
    tags.push(['og:image', u + image.file], ['og:image:width', String(image.width)], ['og:image:height', String(image.height)]);
    if (page.image) tags.push(['og:image:alt', fullTitle]);
  }
  if (page.article) {
    tags.push(['article:published_time', page.article.publishedAt], ['article:modified_time', page.article.updatedAt]);
    if (s.author) tags.push(['article:author', s.author]);
    for (const t of page.article.tags) tags.push(['article:tag', t]);
  }
  const og = tags.map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`);
  og.push(`<meta name="twitter:card" content="${u && image && big ? 'summary_large_image' : 'summary'}">`);
  return og.join('\n');
}

/** "© 2024–2026 Name": from the year of the first post to the year of the last, so the same posts give the same line. */
function copyright(input: SiteInput): string {
  const years = input.posts.map(p => p.publishedAt.slice(0, 4)).filter(y => /^\d{4}$/.test(y)).sort();
  const first = years[0];
  const last = years[years.length - 1];
  const span = !first || !last ? '' : first === last ? `${first} ` : `${first}–${last} `;
  return `© ${span}${input.settings.author || input.settings.title}`;
}

function layout(input: SiteInput, w: SiteWords, page: PageOptions, main: string): string {
  const s = input.settings;
  const r = (to: string) => (page.base !== undefined ? page.base + to : rel(page.at, to));
  const fullTitle = page.title === s.title ? s.title : `${page.title} · ${s.title}`;
  const cur = (k: PageOptions['current']) => (page.current === k ? ' aria-current="page"' : '');
  const canonical = s.publicUrl ? `\n<link rel="canonical" href="${esc(s.publicUrl + page.at)}">` : '';
  // The feeds need absolute addresses: they come with the public address.
  const feeds = s.publicUrl
    ? `\n<link rel="alternate" type="application/atom+xml" title="${esc(s.title)}" href="${r('feed.xml')}">\n<link rel="alternate" type="application/rss+xml" title="${esc(s.title)}" href="${r('rss.xml')}">`
    : '';
  const share = page.base === undefined ? `\n${shareTags(input, page, fullTitle)}` : '';
  return `<!doctype html>
<html lang="${s.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(page.description)}">${page.noindex ? '\n<meta name="robots" content="noindex">' : ''}${canonical}
${s.author ? `<meta name="author" content="${esc(s.author)}">\n` : ''}<meta name="generator" content="Nebulis">${feeds}${share}
<link rel="stylesheet" href="${r('style.css')}">${input.hasAvatar ? `\n<link rel="icon" href="${r('avatar.jpg')}">` : ''}
</head>
<body>
<a class="skip" href="#main">${esc(w.skipToContent)}</a>
<header class="site"><div class="wrap">
<a class="brand" href="${r('')}">${input.hasAvatar ? `<img src="${r('avatar.jpg')}" alt="" width="44" height="44">` : ''}<span><span class="t">${esc(s.title)}</span>${s.subtitle ? `<span class="s">${esc(s.subtitle)}</span>` : ''}</span></a>
<nav class="site" aria-label="${esc(s.title)}"><a href="${r('')}"${cur('home')}>${esc(w.home)}</a><a href="${r('tags/')}"${cur('tags')}>${esc(w.tags)}</a>${input.series.some(x => x.listed) ? `<a href="${r('series/')}"${cur('series')}>${esc(w.series)}</a>` : ''}${s.about.trim() ? `<a href="${r('about/')}"${cur('about')}>${esc(w.about)}</a>` : ''}</nav>
</div></header>
<main id="main"><div class="wrap">
${main}
</div></main>
<footer class="site"><div class="wrap"><span>${esc(copyright(input))}</span><span>${s.publicUrl ? `<a href="${r('feed.xml')}">${esc(w.feed)}</a> · ` : ''}${esc(w.madeWith)}</span></div></footer>
</body>
</html>
`;
}

function tagList(at: string, tags: SiteTag[]): string {
  if (tags.length === 0) return '';
  return `<ul class="tags">${tags.map(t => `<li><a href="${rel(at, `tags/${t.slug}/`)}">${esc(t.name)}</a></li>`).join('')}</ul>`;
}

function card(at: string, post: SitePost, w: SiteWords, lang: string): string {
  const href = rel(at, `posts/${post.slug}/`);
  const pic = post.picture && post.picture.sizes.length > 0
    ? `<a class="pic" href="${href}" tabindex="-1" aria-hidden="true"><img src="${rel(at, post.picture.sizes[0]!.file)}" srcset="${srcset(at, post.picture)}" sizes="(max-width: 46rem) 100vw, 46rem" width="${post.picture.sizes[0]!.width}" height="${post.picture.sizes[0]!.height}" alt="" loading="lazy" decoding="async"></a>`
    : '';
  return `<li class="card">${pic}<div class="body">
<p class="meta">${esc(w.kind[post.kind])} · <time datetime="${post.publishedAt.slice(0, 10)}">${esc(formatDay(post.publishedAt, lang))}</time></p>
<h2><a href="${href}">${esc(post.title)}</a></h2>${post.excerpt ? `\n<p class="excerpt">${esc(post.excerpt)}</p>` : ''}
${tagList(at, post.tags)}
</div></li>`;
}

function feedPage(input: SiteInput, w: SiteWords, at: string, title: string, posts: SitePost[], heading: string, pager: { newer: string | null; older: string | null; label: string | null }, current?: PageOptions['current'], description?: string): string {
  const lang = input.settings.lang;
  const list = posts.length > 0
    ? `<ul class="feed">\n${posts.map(p => card(at, p, w, lang)).join('\n')}\n</ul>`
    : `<p>${esc(w.noPosts)}</p>`;
  const nav = pager.newer || pager.older
    ? `<nav class="pager" aria-label="${esc(pager.label ?? '')}">${pager.newer ? `<a href="${pager.newer}" rel="prev">← ${esc(w.newer)}</a>` : '<span></span>'}${pager.older ? `<a href="${pager.older}" rel="next">${esc(w.older)} →</a>` : ''}</nav>`
    : '';
  // A link to a list shows its newest picture.
  const image = cardSize(posts.find(p => p.picture)?.picture ?? null);
  return layout(input, w, { at, title, description: description ?? (input.settings.subtitle || input.settings.title), current, image }, `${heading}\n${list}\n${nav}`);
}

/** Values once each, in order: a rig named like its telescope ("Elendil · Elendil") reads once. */
function distinct(values: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const v of values) if (v && !out.some(x => x.toLowerCase() === v.toLowerCase())) out.push(v);
  return out;
}

function moonText(m: { illumination: number; phase: string }, w: SiteWords): string {
  return `${w.moonLit(m.illumination)}, ${w.moonPhase[m.phase] ?? m.phase}`;
}

function weatherText(x: { temperature: number | null; cloudCover: number | null; humidity: number | null; windSpeed: number | null }, w: SiteWords): string {
  return [
    x.temperature !== null ? `${Math.round(x.temperature)} °C` : null,
    x.cloudCover !== null ? w.clouds(Math.round(x.cloudCover)) : null,
    x.humidity !== null ? w.humidity(Math.round(x.humidity)) : null,
    x.windSpeed !== null ? `${Math.round(x.windSpeed)} km/h` : null,
  ].filter(Boolean).join(' · ');
}

function factsBlock(post: SitePost, w: SiteWords, lang: string): string {
  const f = post.facts;
  const rows: string[] = [];
  const row = (label: string, value: string) => rows.push(`<dt>${esc(label)}</dt><dd>${value}</dd>`);
  if (f.object) row(w.facts.object, esc(distinct([f.object.name, f.object.type, f.object.constellation]).join(' · ')));
  if (f.shot.length > 0) row(w.facts.shot, `<ul>${f.shot.map(s => `<li>${esc(s.name)}${s.exposureSec > 0 ? ` · ${hoursMinutes(s.exposureSec)}` : ''}</li>`).join('')}</ul>`);
  // One night: a line each. Several: a table, one row per night, so the Moon and the weather stay with their night.
  const single = f.nights.length <= 1;
  if (single && f.nights.length === 1) row(w.facts.nights, esc(nightDay(f.nights[0]!, lang)));
  if (f.integration && f.integration.frames > 0) {
    const lines = f.integration.rows.map(r => `<li>${esc(`${r.filter ?? w.facts.noFilter}${r.filterGear ? ` (${r.filterGear})` : ''}: ${r.frames} × · ${hoursMinutes(r.exposureSec)}`)}</li>`);
    lines.push(`<li><strong>${esc(`${w.facts.total} ${hoursMinutes(f.integration.exposureSec)}`)}</strong></li>`);
    row(w.facts.integration, `<ul>${lines.join('')}</ul>`);
  }
  if (f.rig && f.rig.length > 0) {
    row(w.facts.rig, `<ul>${f.rig.map(g => `<li>${esc(distinct([g.telescope, g.optics, g.camera, g.filterWheel, g.mount]).join(' · '))}</li>`).join('')}</ul>`);
  }
  if (single && f.moon.length > 0) row(w.facts.moon, esc(moonText(f.moon[0]!, w)));
  if (single && f.weather.length > 0 && weatherText(f.weather[0]!, w)) row(w.facts.weather, esc(weatherText(f.weather[0]!, w)));
  const dl = rows.length > 0 ? `<dl class="facts">\n${rows.join('\n')}\n</dl>` : '';
  if (single) return dl;

  const moonOf = new Map(f.moon.map(m => [m.night, m]));
  const weatherOf = new Map(f.weather.map(x => [x.night, x]));
  const withMoon = f.moon.length > 0;
  const withWeather = f.weather.some(x => weatherText(x, w));
  const short = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const head = `<tr><th scope="col">${esc(w.facts.night)}</th>${withMoon ? `<th scope="col">${esc(w.facts.moon)}</th>` : ''}${withWeather ? `<th scope="col">${esc(w.facts.weather)}</th>` : ''}</tr>`;
  const body = f.nights.map(n => {
    const m = moonOf.get(n);
    const x = weatherOf.get(n);
    return `<tr><th scope="row"><time datetime="${n}">${esc(short.format(new Date(`${n}T12:00:00Z`)))}</time></th>${
      withMoon ? `<td>${m ? esc(moonText(m, w)) : ''}</td>` : ''}${withWeather ? `<td>${x ? esc(weatherText(x, w)) : ''}</td>` : ''}</tr>`;
  }).join('\n');
  return `${dl}
<div class="nights"><table>
<caption>${esc(w.facts.nights)} (${f.nights.length})</caption>
<thead>${head}</thead>
<tbody>
${body}
</tbody>
</table></div>`;
}

function postPage(input: SiteInput, w: SiteWords, post: SitePost, newer: SitePost | null, older: SitePost | null): string {
  const at = `posts/${post.slug}/`;
  const lang = input.settings.lang;
  const pic = post.picture && post.picture.sizes.length > 0 ? post.picture : null;
  const biggest = pic ? pic.sizes[pic.sizes.length - 1]! : null;
  const figure = pic && biggest
    ? `<figure><img src="${rel(at, biggest.file)}" srcset="${srcset(at, pic)}" sizes="(max-width: 46rem) 100vw, 46rem" width="${biggest.width}" height="${biggest.height}" alt="${esc(post.pictureAlt)}" decoding="async">${
      post.fullSize && pic.full ? `<figcaption><a href="${rel(at, pic.full.file)}">${esc(w.fullSize)} (${pic.full.width} × ${pic.full.height})</a></figcaption>` : ''}</figure>`
    : '';
  const around = newer || older
    ? `<nav class="around" aria-label="${esc(post.title)}">${older ? `<a class="prev" href="${rel(at, `posts/${older.slug}/`)}" rel="prev"><small>${esc(w.previousPost)}</small>${esc(older.title)}</a>` : ''}${newer ? `<a class="next" href="${rel(at, `posts/${newer.slug}/`)}" rel="next"><small>${esc(w.nextPost)}</small>${esc(newer.title)}</a>` : ''}</nav>`
    : '';
  // Only listed series: an unlisted one is never linked from the site.
  const inSeries = input.series.filter(x => x.listed && x.postSlugs.includes(post.slug));
  const seriesLine = inSeries.length > 0
    ? `\n<p class="meta in-series">${esc(w.inSeries)} ${inSeries.map(x => `<a href="${rel(at, x.at)}">${esc(x.title)}</a>`).join(', ')}</p>`
    : '';
  const main = `<article class="post">
<p class="meta">${esc(w.kind[post.kind])} · <time datetime="${post.publishedAt.slice(0, 10)}">${esc(formatDay(post.publishedAt, lang))}</time></p>
<h1>${esc(post.title)}</h1>
${figure}
<div class="prose">
${post.bodyHtml}
</div>
${factsBlock(post, w, lang)}
${tagList(at, post.tags)}${seriesLine}
</article>
${around}`;
  return layout(input, w, {
    at, title: post.title, description: post.excerpt || input.settings.subtitle || input.settings.title,
    image: cardSize(post.picture), article: { publishedAt: post.publishedAt, updatedAt: post.updatedAt, tags: post.tags.map(t => t.name) },
  }, main);
}

function seriesPage(input: SiteInput, w: SiteWords, series: SiteSeries): string {
  const at = series.at;
  const lang = input.settings.lang;
  const bySlug = new Map(input.posts.map(p => [p.slug, p]));
  const posts = series.postSlugs.map(slug => bySlug.get(slug)).filter((p): p is SitePost => !!p);
  const list = posts.length > 0 ? `<ul class="feed">\n${posts.map(p => card(at, p, w, lang)).join('\n')}\n</ul>` : '';
  const gallery = series.pictures.length > 0
    ? `<ul class="gallery">\n${series.pictures.map(({ picture, caption }) => {
      const big = picture.full ?? picture.sizes[picture.sizes.length - 1]!;
      const first = picture.sizes[0]!;
      return `<li><figure><a href="${rel(at, big.file)}"><img src="${rel(at, first.file)}" srcset="${srcset(at, picture)}" sizes="(max-width: 46rem) 100vw, 23rem" width="${first.width}" height="${first.height}" alt="${esc(caption)}" loading="lazy" decoding="async"></a><figcaption>${esc(caption)}</figcaption></figure></li>`;
    }).join('\n')}\n</ul>`
    : '';
  const main = `<h1>${esc(series.title)}</h1>
<p class="meta">${esc(w.series)}</p>${series.descriptionHtml ? `\n<div class="prose">\n${series.descriptionHtml}\n</div>` : ''}
${list}
${gallery}`;
  const image = cardSize(series.pictures[0]?.picture ?? null) ?? series.cover;
  return layout(input, w, { at, title: series.title, description: series.excerpt || series.title, current: series.listed ? 'series' : undefined, noindex: !series.listed, image }, main);
}

function seriesCard(at: string, series: SiteSeries): string {
  const href = rel(at, series.at);
  const pic = series.cover
    ? `<a class="pic" href="${href}" tabindex="-1" aria-hidden="true"><img src="${rel(at, series.cover.file)}" width="${series.cover.width}" height="${series.cover.height}" alt="" loading="lazy" decoding="async"></a>`
    : '';
  return `<li class="card">${pic}<div class="body">
<h2><a href="${href}">${esc(series.title)}</a></h2>${series.excerpt ? `\n<p class="excerpt">${esc(series.excerpt)}</p>` : ''}
</div></li>`;
}

/** Every text file of the site, by path. Pictures, fonts and the avatar are added by build.ts. */
export function siteFiles(input: SiteInput): Map<string, string> {
  const w = SITE_WORDS[input.settings.lang];
  const s = input.settings;
  const files = new Map<string, string>();
  const posts = input.posts;

  // Home, paginated: index.html, page/2/index.html…
  const pages = Math.max(1, Math.ceil(posts.length / POSTS_PER_PAGE));
  for (let n = 1; n <= pages; n++) {
    const at = n === 1 ? '' : `page/${n}/`;
    const slice = posts.slice((n - 1) * POSTS_PER_PAGE, n * POSTS_PER_PAGE);
    const newer = n === 1 ? null : rel(at, n === 2 ? '' : `page/${n - 1}/`);
    const older = n < pages ? rel(at, `page/${n + 1}/`) : null;
    const heading = n === 1 ? `<h1>${esc(s.title)}</h1>` : `<h1>${esc(w.page(n, pages))}</h1>`;
    files.set(`${at}index.html`, feedPage(input, w, at, n === 1 ? s.title : w.page(n, pages), slice, heading, { newer, older, label: w.page(n, pages) }, n === 1 ? 'home' : undefined));
  }

  // Posts.
  posts.forEach((post, i) => {
    files.set(`posts/${post.slug}/index.html`, postPage(input, w, post, posts[i - 1] ?? null, posts[i + 1] ?? null));
  });

  // Tags: one page each, and the list of all.
  const byTag = new Map<string, { tag: SiteTag; posts: SitePost[] }>();
  for (const post of posts) {
    for (const tag of post.tags) {
      const entry = byTag.get(tag.slug) ?? { tag, posts: [] };
      entry.posts.push(post);
      byTag.set(tag.slug, entry);
    }
  }
  const tags = [...byTag.values()].sort((a, b) => a.tag.name.localeCompare(b.tag.name, s.lang));
  for (const { tag, posts: tagged } of tags) {
    const at = `tags/${tag.slug}/`;
    files.set(`${at}index.html`, feedPage(input, w, at, w.taggedWith(tag.name), tagged, `<h1>${esc(w.taggedWith(tag.name))}</h1>\n<p class="meta">${esc(w.postsCount(tagged.length))}</p>`, { newer: null, older: null, label: null }, 'tags'));
  }
  files.set('tags/index.html', layout(input, w, { at: 'tags/', title: w.allTags, description: w.allTags, current: 'tags' },
    `<h1>${esc(w.allTags)}</h1>\n<ul class="taglist tags">${tags.map(({ tag, posts: tagged }) => `<li><a href="${rel('tags/', `tags/${tag.slug}/`)}">${esc(tag.name)} (${tagged.length})</a></li>`).join('')}</ul>`));

  // Series: each at its address; the listed ones on the series page.
  for (const series of input.series) files.set(`${series.at}index.html`, seriesPage(input, w, series));
  const listed = input.series.filter(x => x.listed);
  if (listed.length > 0) {
    files.set('series/index.html', layout(input, w, { at: 'series/', title: w.series, description: w.series, current: 'series' },
      `<h1>${esc(w.series)}</h1>\n<ul class="feed">\n${listed.map(x => seriesCard('series/', x)).join('\n')}\n</ul>`));
  }

  // About.
  if (s.about.trim()) {
    files.set('about/index.html', layout(input, w, { at: 'about/', title: w.about, description: s.subtitle || s.title, current: 'about' },
      `<h1>${esc(w.about)}</h1>\n<div class="prose">\n${input.aboutHtml}\n</div>`));
  }

  // Not found: hosts serve 404.html at any depth, so its links start from the root.
  // Not found: hosts serve 404.html at any depth, so its links start from the public address (or the domain's root).
  const base = s.publicUrl || '/';
  files.set('404.html', layout(input, w, { at: '', base, title: w.notFound, description: w.notFoundText, noindex: true },
    `<h1>${esc(w.notFound)}</h1>\n<p>${esc(w.notFoundText)}</p>\n<p><a href="${esc(base)}">${esc(w.backHome)}</a></p>`));

  files.set('style.css', themeCss(s.accent));

  // Feeds: Atom and RSS of the newest posts, and an Atom feed per tag. Absolute addresses, so with the public address only.
  if (s.publicUrl) {
    const newest = posts.slice(0, FEED_POSTS);
    files.set('feed.xml', atomFeed(input, newest, '', s.title));
    files.set('rss.xml', rssFeed(input, newest));
    for (const { tag, posts: tagged } of tags) {
      files.set(`tags/${tag.slug}/feed.xml`, atomFeed(input, tagged.slice(0, FEED_POSTS), `tags/${tag.slug}/`, `${w.taggedWith(tag.name)} · ${s.title}`));
    }
  }

  // Search engines: a sitemap needs absolute addresses, so it waits for the public address.
  if (s.publicUrl) {
    // Unlisted series stay out: they are only for whoever has their address.
    const urls = ['', ...posts.map(p => `posts/${p.slug}/`), 'tags/', ...tags.map(t => `tags/${t.tag.slug}/`),
      ...(listed.length > 0 ? ['series/', ...listed.map(x => x.at)] : []), ...(s.about.trim() ? ['about/'] : [])];
    const lastmod = (u: string) => (posts.find(p => `posts/${p.slug}/` === u)?.updatedAt ?? listed.find(x => x.at === u)?.updatedAt)?.slice(0, 10);
    files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `<url><loc>${esc(s.publicUrl + u)}</loc>${lastmod(u) ? `<lastmod>${lastmod(u)}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`);
    files.set('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${s.publicUrl}sitemap.xml\n`);
  } else {
    files.set('robots.txt', 'User-agent: *\nAllow: /\n');
  }
  return files;
}

/** A post as feed readers show it: its picture, then its text, with addresses made absolute. */
function feedContent(input: SiteInput, post: SitePost): string {
  const u = input.settings.publicUrl;
  const pic = cardSize(post.picture);
  const at = `posts/${post.slug}/`;
  // The post's own links are relative to its page; a reader shows them away from it.
  const body = post.bodyHtml.replace(/(href|src)="(?![a-z][a-z0-9+.-]*:|\/\/|#)([^"]*)"/gi, (_m, attr: string, ref: string) => `${attr}="${new URL(ref, u + at).toString()}"`);
  return `${pic ? `<p><img src="${u}${pic.file}" width="${pic.width}" height="${pic.height}" alt="${esc(post.pictureAlt)}"></p>\n` : ''}${body}`;
}

/** The latest change among the posts, so the same posts give the same feed. */
function lastUpdate(posts: SitePost[]): string {
  return posts.reduce((max, p) => (p.updatedAt > max ? p.updatedAt : max), posts[0]?.publishedAt ?? '1970-01-01T00:00:00.000Z');
}

function atomFeed(input: SiteInput, posts: SitePost[], at: string, title: string): string {
  const s = input.settings;
  const u = s.publicUrl;
  const entries = posts.map(p => `<entry>
<title>${esc(p.title)}</title>
<link rel="alternate" type="text/html" href="${esc(`${u}posts/${p.slug}/`)}"/>
<id>${esc(`${u}posts/${p.slug}/`)}</id>
<published>${p.publishedAt}</published>
<updated>${p.updatedAt > p.publishedAt ? p.updatedAt : p.publishedAt}</updated>
${p.tags.map(t => `<category term="${esc(t.name)}"/>`).join('\n')}${p.tags.length > 0 ? '\n' : ''}${p.excerpt ? `<summary>${esc(p.excerpt)}</summary>\n` : ''}<content type="html">${esc(feedContent(input, p))}</content>
</entry>`);
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${s.lang}">
<title>${esc(title)}</title>${s.subtitle ? `\n<subtitle>${esc(s.subtitle)}</subtitle>` : ''}
<link rel="self" type="application/atom+xml" href="${esc(`${u}${at}feed.xml`)}"/>
<link rel="alternate" type="text/html" href="${esc(u + at)}"/>
<id>${esc(`${u}${at}feed.xml`)}</id>
<updated>${lastUpdate(posts)}</updated>
<author><name>${esc(s.author || s.title)}</name></author>
<generator>Nebulis</generator>${input.hasAvatar ? `\n<icon>${esc(`${u}avatar.jpg`)}</icon>` : ''}
<rights>${esc(copyright(input))}</rights>
${entries.join('\n')}
</feed>
`;
}

/** RFC 822 dates, as RSS wants them. */
function rfc822(iso: string): string {
  return new Date(iso).toUTCString().replace('GMT', '+0000');
}

function rssFeed(input: SiteInput, posts: SitePost[]): string {
  const s = input.settings;
  const u = s.publicUrl;
  const items = posts.map(p => `<item>
<title>${esc(p.title)}</title>
<link>${esc(`${u}posts/${p.slug}/`)}</link>
<guid isPermaLink="true">${esc(`${u}posts/${p.slug}/`)}</guid>
<pubDate>${rfc822(p.publishedAt)}</pubDate>
${p.tags.map(t => `<category>${esc(t.name)}</category>`).join('\n')}${p.tags.length > 0 ? '\n' : ''}<description>${esc(feedContent(input, p))}</description>
</item>`);
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${esc(s.title)}</title>
<link>${esc(u)}</link>
<description>${esc(s.subtitle || s.title)}</description>
<language>${s.lang}</language>
<copyright>${esc(copyright(input))}</copyright>
<generator>Nebulis</generator>
<lastBuildDate>${rfc822(lastUpdate(posts))}</lastBuildDate>
<atom:link href="${esc(`${u}rss.xml`)}" rel="self" type="application/rss+xml"/>${input.hasAvatar ? `\n<image><url>${esc(`${u}avatar.jpg`)}</url><title>${esc(s.title)}</title><link>${esc(u)}</link></image>` : ''}
${items.join('\n')}
</channel>
</rss>
`;
}
