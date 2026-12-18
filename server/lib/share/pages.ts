import { timeZoneOrLocal } from '../timezone.js';
import type { ShareAlbumManifest, ShareImageManifest } from './manifest.js';

export interface PageContext {
  /** The public address, e.g. https://photos.example.com. Only link previews need it whole. */
  origin: string;
  /** The path part of that address ('' at the root). Links on the page start here. */
  base: string;
  token: string;
  /** 'en', or the owner's language. */
  lang: string;
  expiresAt?: number;
  /** The observing site's zone. */
  timeZone?: string;
}

const LANG_NAMES: Record<string, string> = {
  en: 'English',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  nl: 'Nederlands',
};

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function langPath(ctx: PageContext): string {
  return ctx.lang === 'en' ? '' : `/${ctx.lang}`;
}

function galleryPath(ctx: PageContext): string {
  return `${ctx.base}/s/${ctx.token}${langPath(ctx)}`;
}

function imagePath(ctx: PageContext, place: number, file = 'image.jpg'): string {
  return `${ctx.base}/s/${ctx.token}/i/${place}/${file}`;
}

/** A path on this page as a full address, for the tags a chat app reads. */
function absolute(ctx: PageContext, path: string): string {
  return `${ctx.origin}${path.slice(ctx.base.length)}`;
}

function formatDate(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function expiry(ctx: PageContext): string {
  if (!ctx.expiresAt) return '';
  // The owner's observing site sets the zone, never UTC or the server's own.
  const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: timeZoneOrLocal(ctx.timeZone) }).format(new Date(ctx.expiresAt));
  return `<p class="expiry">This link expires on ${esc(date)}.</p>`;
}

function languageMenu(manifest: ShareAlbumManifest, ctx: PageContext): string {
  if (manifest.lang === 'en') return '';
  const english = `${ctx.base}/s/${ctx.token}`;
  const local = `${ctx.base}/s/${ctx.token}/${manifest.lang}`;
  return `<nav class="langs" aria-label="Language">
    <a href="${esc(english)}" hreflang="en"${ctx.lang === 'en' ? ' aria-current="page"' : ''}>${esc(LANG_NAMES.en)}</a>
    <a href="${esc(local)}" hreflang="${esc(manifest.lang)}"${ctx.lang === manifest.lang ? ' aria-current="page"' : ''}>${esc(LANG_NAMES[manifest.lang] ?? manifest.lang)}</a>
  </nav>`;
}

function pixel(manifest: ShareAlbumManifest, ctx: PageContext): string {
  return manifest.countViews
    ? `<img class="pixel" src="${esc(ctx.base)}/s/v/${esc(ctx.token)}" width="1" height="1" alt="">`
    : '';
}

const WORDMARK = '<span class="word">Neb<b>ulis</b></span>';

function documentPage(
  manifest: ShareAlbumManifest,
  ctx: PageContext,
  kind: string,
  title: string,
  description: string,
  image: string,
  url: string,
  body: string,
): string {
  return `<!DOCTYPE html>
<html lang="${esc(ctx.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} | Nebulis</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Nebulis">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${esc(absolute(ctx, image))}">
<meta property="og:url" content="${esc(absolute(ctx, url))}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${esc(absolute(ctx, url))}">
<link rel="stylesheet" href="${esc(ctx.base)}/s/_app/app.css">
<script src="${esc(ctx.base)}/s/_app/app.js" defer></script>
</head>
<body>
<header class="bar">
  <a class="brand" href="https://nebulis.app">${WORDMARK}</a>
  <div class="bar-end"><span class="pill">${esc(kind)}</span>${languageMenu(manifest, ctx)}</div>
</header>
<main>
${body}
</main>
<footer>
  <p>Shared from <a href="https://nebulis.app">${WORDMARK}</a></p>
  <div class="fine">
    ${expiry(ctx)}
  </div>
  ${pixel(manifest, ctx)}
</footer>
</body>
</html>`;
}

const objectName = (image: ShareImageManifest) => image.objectName || image.designation;

/** "Cocoon Nebula · IC5146", without saying either twice or repeating the title. */
function objectLine(image: ShareImageManifest): string {
  const name = objectName(image);
  const parts = [name === image.title ? '' : name, name === image.designation ? '' : image.designation];
  const line = parts.filter(Boolean).join(' · ');
  return line || image.objectType;
}

function stats(image: ShareImageManifest): string {
  const items: [string, string][] = [
    ['Captured', image.capturedOn ? formatDate(image.capturedOn) : ''],
    ['Integration', image.integrationSeconds > 0 ? formatDuration(image.integrationSeconds) : ''],
    ['Frames', image.frameCount > 0 ? image.frameCount.toLocaleString('en-US') : ''],
    ['Filter', image.filter ?? ''],
  ];
  return definitions('stats', items);
}

function definitions(className: string, items: [string, string][]): string {
  const rows = items.filter(([, value]) => value)
    .map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`);
  return rows.length > 0 ? `<dl class="${className}">${rows.join('')}</dl>` : '';
}

function rigBlock(images: ShareImageManifest[]): string {
  const rigs = new Set<string>();
  for (const { rig } of images) {
    if (!rig) continue;
    rigs.add([rig.telescope, rig.camera, rig.filters.join(', '), rig.mount].filter(Boolean).join(' · '));
  }
  return rigs.size > 0 ? `<h3>Equipment</h3>${[...rigs].map(rig => `<p>${esc(rig)}</p>`).join('')}` : '';
}

/** What is known about one object, with the gear that shot the given pictures of it. */
function objectCard(images: ShareImageManifest[]): string {
  const [image] = images;
  const about = images.find(i => i.about)?.about;
  const name = objectName(image);
  const facts = definitions('facts', [
    ['Type', image.objectType],
    ['Constellation', about?.constellation ?? ''],
    ['Distance', about?.distanceLy ? `${Math.round(about.distanceLy).toLocaleString('en-US')} light-years` : ''],
    ['Right ascension', about?.ra ?? ''],
    ['Declination', about?.dec ?? ''],
  ]);
  return `<article class="object">
    <h2>${esc(name)}${name === image.designation ? '' : ` <span>${esc(image.designation)}</span>`}</h2>
    ${about?.description ? `<p>${esc(about.description)}</p>` : ''}
    ${facts}
    ${rigBlock(images)}
  </article>`;
}

function objectCards(images: ShareImageManifest[]): string {
  const byObject = new Map<string, ShareImageManifest[]>();
  for (const image of images) byObject.set(image.designation, [...(byObject.get(image.designation) ?? []), image]);
  return `<section class="objects" aria-label="About what is shown">${[...byObject.values()].map(objectCard).join('')}</section>`;
}

export function renderGallery(manifest: ShareAlbumManifest, ctx: PageContext): string {
  const url = galleryPath(ctx);
  const cover = `${ctx.base}/s/${ctx.token}/card.jpg`;
  const count = manifest.images.length === 1 ? '1 image' : `${manifest.images.length} images`;
  const description = manifest.description || `${count} shared with Nebulis`;
  const total = manifest.totalIntegrationSeconds ? ` · ${formatDuration(manifest.totalIntegrationSeconds)}` : '';
  const tiles = manifest.images.map((image, index) => {
    const place = index + 1;
    const figures = [
      image.integrationSeconds > 0 ? formatDuration(image.integrationSeconds) : '',
      image.filter ?? '',
    ].filter(Boolean).join(' · ');
    return `<a class="tile" href="${esc(url)}/i/${place}">
      <img src="${esc(imagePath(ctx, place, 'thumb.jpg'))}" alt="${esc(image.title)}" loading="${index < 4 ? 'eager' : 'lazy'}">
      <span class="tile-title">${esc(image.title)}</span>
      <span class="tile-object">${esc(objectLine(image))}</span>
      <span class="tile-meta">${esc([formatDate(image.capturedOn), figures].filter(Boolean).join(' · '))}</span>
    </a>`;
  }).join('\n');
  const body = `<h1>${esc(manifest.title)}</h1>
    ${manifest.description ? `<p class="lede">${esc(manifest.description)}</p>` : ''}
    <p class="summary">${esc(count + total)}</p>
    <div class="grid">${tiles}</div>
    ${objectCards(manifest.images)}`;
  return documentPage(manifest, ctx, 'Shared gallery', manifest.title, description, cover, url, body);
}

export function renderImagePage(manifest: ShareAlbumManifest, ctx: PageContext, place: number): string {
  const index = place - 1;
  const image = manifest.images[index];
  if (!image) return renderGallery(manifest, ctx);
  const url = `${galleryPath(ctx)}/i/${place}`;
  const step = (to: number, rel: 'prev' | 'next', label: string) => (to >= 1 && to <= manifest.images.length
    ? `<a class="pill" rel="${rel}" href="${esc(galleryPath(ctx))}/i/${to}">${label}</a>`
    : `<span class="pill off">${label}</span>`);
  const full = manifest.fullSize ? `<p><a class="pill" href="${esc(imagePath(ctx, place, 'full.jpg'))}" download>Download the full-size picture</a></p>` : '';
  const line = objectLine(image);
  const body = `<nav class="walk">
      <a class="pill" href="${esc(galleryPath(ctx))}">&larr; All images &middot; ${esc(manifest.title)}</a>
      <span class="count">${place} of ${manifest.images.length}</span>
      ${step(place - 1, 'prev', 'Previous')}
      ${step(place + 1, 'next', 'Next')}
    </nav>
    <figure class="picture"><img src="${esc(imagePath(ctx, place))}" alt="${esc(image.title)}" data-full="${esc(imagePath(ctx, place))}"></figure>
    <h1>${esc(image.title)}</h1>
    ${line ? `<p class="lede">${esc(line)}</p>` : ''}
    ${stats(image)}
    ${full}
    <section class="objects">${objectCard([image])}</section>`;
  return documentPage(manifest, ctx, 'Shared image', image.title, line, imagePath(ctx, place, 'card.jpg'), url, body);
}
