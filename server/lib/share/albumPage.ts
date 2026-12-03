/**
 * The HTML of a shared gallery (an album share): the album's title and description, then a grid of its images, each
 * opening its own page (sharePage.ts) under the same link. Same rules as an image page: one self-contained document,
 * no script, inline styles, every value through `escapeHtml`, built only from `AlbumPageData`.
 */
import { escapeHtml } from '../escapeHtml.js';
import { shareFontFaces } from './shareFonts.js';
import { SHARE_LANG_NAMES, shareWords } from './shareI18n.js';
import { SHARE_LANGS, type ShareLang } from './shareConstants.js';
import { SHARE_STYLE, formatDuration } from './sharePage.js';

export interface AlbumPageItem {
  title: string;
  /** "Crescent Nebula · NGC6888". */
  subtitle: string;
  integrationSec: number | null;
  /** Filter names as the page shows them ("H (Askar D1)"). */
  filters: string[];
  thumbUrl: string;
  pageUrl: string;
  width: number | null;
  height: number | null;
}

export interface AlbumPageData {
  title: string;
  description: string;
  note: string;
  items: AlbumPageItem[];
}

export interface AlbumPageLinks {
  cardUrl: string | null;
  pageUrl: string | null;
  fontBase: string | null;
  languages: boolean;
}

const e = escapeHtml;

const GALLERY_STYLE = `
.ghead{margin:8px 0 20px}
.ghead p{max-width:72ch}
.gcount{margin:8px 0 0;font-size:12px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--s400)}
.ggrid{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(280px,1fr))}
.gcard{display:block;text-decoration:none;color:inherit;border:1px solid var(--s800);border-radius:16px;overflow:hidden;background:var(--s900);transition:border-color .15s,transform .15s}
.gcard:hover{border-color:var(--s500);transform:translateY(-2px)}
.gcard .ph{aspect-ratio:3/2;background:#000;display:flex;align-items:center;justify-content:center;overflow:hidden}
.gcard img{width:100%;height:100%;object-fit:cover;display:block}
.gcard .tx{padding:12px 14px}
.gcard .tt{margin:0;font:600 16px/1.25 "Space Grotesk",Inter,sans-serif;color:#fff}
.gcard .st{margin:4px 0 0;font-size:13px;color:var(--s400)}
.gcard .mt{margin:8px 0 0;font-size:12px;color:var(--s300)}
`;

export function renderAlbumPage(d: AlbumPageData, links: AlbumPageLinks, lang: ShareLang = 'en'): string {
  const w = shareWords(lang);
  const num = (n: number) => n.toLocaleString(w.locale);
  const total = d.items.reduce((s, i) => s + (i.integrationSec ?? 0), 0);
  const summary = [w.imageCount(d.items.length, num), total > 0 ? formatDuration(total) : null].filter(Boolean).join(' · ');
  const langMenu = links.languages
    ? `<details class="lang"><summary aria-label="${e(w.language)}">${e(SHARE_LANG_NAMES[lang])}</summary><ul>${SHARE_LANGS.map(l =>
      `<li><a href="?lang=${l}" lang="${l}"${l === lang ? ' aria-current="true"' : ''}>${e(SHARE_LANG_NAMES[l])}</a></li>`).join('')}</ul></details>`
    : '';
  const cards = d.items.map(i => `<a class="gcard" href="${e(i.pageUrl)}"><div class="ph"><img src="${e(i.thumbUrl)}" alt="${e(i.title)}" loading="lazy"${
    i.width && i.height ? ` width="${i.width}" height="${i.height}"` : ''}></div><div class="tx"><p class="tt">${e(i.title)}</p>${
    i.subtitle ? `<p class="st">${e(i.subtitle)}</p>` : ''}${
    i.integrationSec || i.filters.length > 0 ? `<p class="mt">${e([i.integrationSec ? formatDuration(i.integrationSec) : null, i.filters.join(', ') || null].filter(Boolean).join(' · '))}</p>` : ''
  }</div></a>`).join('\n');

  const og = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Nebulis">`,
    `<meta property="og:title" content="${e(d.title)}">`,
    `<meta property="og:description" content="${e(d.description || summary)}">`,
    links.cardUrl ? `<meta property="og:image" content="${e(links.cardUrl)}">` : '',
    links.pageUrl ? `<meta property="og:url" content="${e(links.pageUrl)}">` : '',
    `<meta name="twitter:card" content="summary_large_image">`,
  ].filter(Boolean).join('\n');

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#0a0e17">
<title>${e(d.title)}</title>
<meta name="description" content="${e(d.description || summary)}">
${og}
<style>${links.fontBase ? shareFontFaces(links.fontBase) : ''}${SHARE_STYLE}${GALLERY_STYLE}</style>
</head>
<body>
<header class="bar"><div class="in"><span class="brand">Neb<span>ulis</span></span><div class="tools"><span class="tag">${e(w.sharedGallery)}</span>${langMenu}</div></div></header>
<main>
<section class="ghead">
<h1>${e(d.title)}</h1>
${d.description ? `<p class="sub">${e(d.description)}</p>` : ''}
${d.note ? `<p class="note">${e(d.note)}</p>` : ''}
<p class="gcount">${e(summary)}</p>
</section>
<div class="ggrid">
${cards}
</div>
</main>
<footer>${e(w.sharedFrom)} <span class="brand">Neb<span>ulis</span></span></footer>
</body>
</html>
`;
}
