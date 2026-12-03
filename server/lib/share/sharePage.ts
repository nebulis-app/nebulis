/**
 * The HTML of one image's page under a link (the gallery itself is albumPage.ts): one self-contained document, no script, inline styles only, so it renders the same
 * served at `/s/<token>` and opened from a static export with no server. Built only from `SharePageData`, every value
 * through `escapeHtml`, in the visitor's language when Nebulis speaks it (shareI18n.ts). It looks like the app: the
 * same dark theme, wordmark and fonts.
 */
import { escapeHtml } from '../escapeHtml.js';
import type { SharePageData } from './shareData.js';
import { shareFontFaces } from './shareFonts.js';
import { SHARE_LANG_NAMES, shareWords, type ShareWords } from './shareI18n.js';
import { SHARE_LANGS, type ShareLang } from './shareConstants.js';

export interface SharePageLinks {
  /** The picture shown, and the one offered for download ("full" share) or null. */
  imageUrl: string;
  downloadUrl: string | null;
  /** An absolute URL for link previews, or null in a static export where none is known. */
  cardUrl: string | null;
  pageUrl: string | null;
  /** Where the font files are, relative to the page (`_fonts/` served, `fonts/` in a static export), or null for none. */
  fontBase: string | null;
  /** Whether the page offers its other languages (`?lang=`): served pages do, a static export has only one. */
  languages: boolean;
  /** For an image of a shared gallery: the way back to it, and to the images before and after. */
  gallery?: { title: string; url: string; prevUrl: string | null; nextUrl: string | null; position: number; count: number };
}

const e = escapeHtml;

export function formatDuration(sec: number): string {
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest}m`;
  return rest === 0 ? `${h}h` : `${h}h ${rest}m`;
}

export function formatRa(deg: number): string {
  const totalSec = Math.round((((deg % 360) + 360) % 360) / 15 * 3600);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export function formatDec(deg: number): string {
  const sign = deg < 0 ? '−' : '+';
  const total = Math.round(Math.abs(deg) * 3600);
  const d = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${sign}${String(d).padStart(2, '0')}° ${String(m).padStart(2, '0')}′ ${String(s).padStart(2, '0')}″`;
}

function formatAngle(deg: number): string {
  return deg >= 1 ? `${deg.toFixed(2)}°` : `${(deg * 60).toFixed(1)}′`;
}

/** The one-line summary links preview with: "9h 4m · L, R, G, B · Elendil". */
export function shareSummary(d: SharePageData): string {
  const parts: string[] = [];
  if (d.acquisition && d.acquisition.exposureSec > 0) parts.push(formatDuration(d.acquisition.exposureSec));
  if (d.acquisition) {
    const filters = d.acquisition.rows.map(r => r.filter).filter((f): f is string => !!f);
    if (filters.length > 0) parts.push(filters.join(', '));
  }
  if (d.gear && d.gear.length > 0) parts.push(d.gear.map(g => g.telescope).join(', '));
  if (parts.length === 0) parts.push(d.object.name);
  return parts.join(' · ');
}

/** A filter as the frames name it, with the filter it is when the owner linked it: "H (Askar D1)". */
export function shareFilterName(r: { filter: string | null; filterGear?: string | null }, noFilter: string): string {
  return r.filter && r.filterGear && r.filterGear.toLowerCase() !== r.filter.toLowerCase() ? `${r.filter} (${r.filterGear})`
    : r.filterGear ?? r.filter ?? noFilter;
}

function facts(pairs: [string, string | null][]): string {
  const shown = pairs.filter((p): p is [string, string] => p[1] !== null && p[1] !== '');
  return `<dl>${shown.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>`;
}

function card(title: string, body: string, wide = false): string {
  return `<section class="card${wide ? ' wide' : ''}"><h2>${e(title)}</h2>${body}</section>`;
}

/* The app's own dark theme (src/index.css @theme): slate surfaces, amber accent, Inter and Space Grotesk. */
export const SHARE_STYLE = `
:root{color-scheme:dark;--s950:#0a0e17;--s900:#0f1524;--s800:#1a2235;--s700:#263049;--s500:#546b8a;--s400:#7b93b3;--s300:#a8bdd4;--s100:#e8edf4;--accent:#f59e0b;--action:#fbbf24}
*{box-sizing:border-box}
html{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
body{margin:0;background:var(--s950);color:var(--s100);font:15px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent)}
.bar{position:sticky;top:0;z-index:2;border-bottom:1px solid var(--s800);background:rgba(10,14,23,.85);backdrop-filter:blur(12px)}
.bar .in{max-width:1440px;margin:0 auto;padding:0 16px;height:60px;display:flex;align-items:center;justify-content:space-between}
.brand{font:700 24px/1 "Space Grotesk",Inter,sans-serif;letter-spacing:-.02em;color:var(--s100)}
.brand span{color:var(--accent)}
.tools{display:flex;align-items:center;gap:8px}
.tag{font-size:12px;font-weight:600;color:var(--s400);border:1px solid var(--s700);border-radius:999px;padding:4px 10px}
.lang{position:relative}
.lang summary{list-style:none;cursor:pointer;font-size:12px;font-weight:600;color:var(--s300);border:1px solid var(--s700);border-radius:999px;padding:4px 10px}
.lang summary::-webkit-details-marker{display:none}
.lang summary::after{content:" ▾";color:var(--s500)}
.lang[open] summary,.lang summary:hover{border-color:var(--s500);color:#fff}
.lang ul{position:absolute;right:0;top:calc(100% + 6px);margin:0;padding:6px;list-style:none;min-width:150px;background:var(--s900);border:1px solid var(--s700);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.5)}
.lang a{display:block;padding:6px 10px;border-radius:8px;color:var(--s300);text-decoration:none;font-size:14px}
.lang a:hover{background:var(--s800);color:#fff}
.lang a[aria-current]{color:var(--accent);font-weight:600}
main{max-width:1440px;margin:0 auto;padding:20px 16px 48px}
.gnav{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px;font-size:14px}
.gnav a{color:var(--s300);text-decoration:none;border:1px solid var(--s700);border-radius:999px;padding:5px 12px}
.gnav a:hover{color:#fff;border-color:var(--s500)}
.gnav .pos{color:var(--s400)}
.gnav .pn{display:flex;align-items:center;gap:8px}
.gnav .off{opacity:.35;pointer-events:none}
.shot{margin:0;display:flex;justify-content:center;border-radius:20px;overflow:hidden;background:#000;border:1px solid var(--s800);box-shadow:0 24px 60px rgba(0,0,0,.45)}
.shot a{display:block;line-height:0;cursor:zoom-in}
.shot img{display:block;max-width:100%;max-height:calc(100vh - 110px);width:auto;height:auto}
.hero{margin-top:16px;border:1px solid var(--s800);border-radius:24px;padding:20px;background:radial-gradient(120% 120% at 0% 0%,rgba(245,158,11,.08),transparent 55%),linear-gradient(180deg,var(--s900),var(--s950));display:grid;gap:8px 32px}
@media(min-width:1024px){.hero{grid-template-columns:minmax(0,1fr) minmax(0,1fr);padding:28px}.hero .rig .panel:first-child{margin-top:0;padding-top:0;border-top:0}}
.eyebrow{margin:0 0 6px;font-size:12px;font-weight:600;color:var(--s400)}
h1{margin:0;font:700 clamp(28px,4vw,42px)/1.1 "Space Grotesk",Inter,sans-serif;letter-spacing:-.02em;color:#fff}
.sub{margin:6px 0 0;color:var(--s300)}
.note{margin:14px 0 0;color:var(--s300);white-space:pre-line}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:14px 12px;margin:20px 0 0;padding-top:16px;border-top:1px solid var(--s800)}
.stat .v{display:block;font:700 22px/1.1 "Space Grotesk",Inter,sans-serif;color:#fff;font-variant-numeric:tabular-nums}
.stat .l{display:block;margin-top:4px;font-size:11px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--s400)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:16px 0 0}
.chip{font-size:12px;font-weight:600;color:var(--s300);background:var(--s800);border:1px solid var(--s700);border-radius:999px;padding:3px 10px}
.panel{margin-top:18px;padding-top:16px;border-top:1px solid var(--s800)}
.btn{display:inline-flex;align-items:center;gap:8px;margin-top:20px;padding:10px 18px;border-radius:12px;background:var(--action);color:var(--s950);font-weight:600;text-decoration:none}
.btn:hover{background:var(--accent)}
.grid{display:grid;gap:12px;margin-top:16px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start}
.card{background:var(--s900);border:1px solid var(--s800);border-radius:16px;padding:16px}
.card.wide{grid-column:1/-1}
h2{margin:0 0 12px;font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--s400)}
dl{margin:0;display:grid;gap:8px}
dl div{display:flex;justify-content:space-between;gap:16px}
dt{color:var(--s400)}
dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:6px 0;border-bottom:1px solid var(--s800)}
th{color:var(--s400);font-weight:500;font-size:12px}
td.n,th.n{text-align:right}
tbody tr:last-child td{border-bottom:0}
tfoot td{border-top:1px solid var(--s700);border-bottom:0;font-weight:600;color:#fff}
.about{display:grid;gap:20px}
@media(min-width:900px){.about{grid-template-columns:minmax(0,3fr) minmax(280px,2fr)}}
.desc{margin:0;color:var(--s300)}
.lead{margin:0 0 10px;color:#fff;font-weight:500}
.small{margin:10px 0 0;font-size:12px;color:var(--s500)}
.pnote{margin:12px 0 0;color:var(--s300);white-space:pre-line}
footer{max-width:1440px;margin:0 auto;padding:0 16px 32px;color:var(--s500);font-size:13px}
footer .brand{font-size:14px}
`;

export function renderSharePage(d: SharePageData, links: SharePageLinks, lang: ShareLang = 'en'): string {
  const w: ShareWords = shareWords(lang);
  const num = (n: number, digits = 0) => n.toLocaleString(w.locale, { maximumFractionDigits: digits });
  const night = (date: string) => new Date(`${date}T12:00:00Z`)
    .toLocaleDateString(w.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const summary = shareSummary(d);
  const objectLine = [d.object.catalogId, d.object.type, d.object.constellation].filter(Boolean).join(' · ');
  const span = d.nights.length === 1 ? night(d.nights[0])
    : d.nights.length > 1 ? `${night(d.nights[0])} – ${night(d.nights[d.nights.length - 1])}` : null;
  const filterName = (r: { filter: string | null; filterGear?: string | null }) => shareFilterName(r, w.noFilter);
  const filters = d.acquisition ? d.acquisition.rows.map(filterName) : [];

  const stats: string[] = [];
  const stat = (value: string, label: string) => stats.push(`<div class="stat"><span class="v">${e(value)}</span><span class="l">${e(label)}</span></div>`);
  if (d.acquisition && d.acquisition.exposureSec > 0) {
    stat(formatDuration(d.acquisition.exposureSec), w.stat.integration);
    stat(num(d.acquisition.frames), w.stat.frames);
  }
  if (d.nights.length > 0) stat(num(d.nights.length), d.nights.length === 1 ? w.stat.night : w.stat.nights);
  if (filters.length > 0) stat(num(filters.length), filters.length === 1 ? w.stat.filter : w.stat.filters);

  // The rig and the acquisition sit with the picture, in the hero.
  const panels: string[] = [];
  if (d.gear && d.gear.length > 0) {
    panels.push(`<div class="panel"><h2>${e(w.telescope)}</h2>${d.gear.map(g => facts([
      [w.telescope, g.telescope],
      [w.model, g.model && g.model !== g.telescope ? g.model : null],
      [w.tube, g.tube ?? null],
      [w.reducer, g.reducer ?? null],
      [w.camera, g.camera ?? null],
      [w.filterWheel, g.filterWheel ?? null],
      [w.focuser, g.focuser ?? null],
      [w.rotator, g.rotator ?? null],
      [w.mount, g.mount ?? null],
      [w.optics, g.tube || g.reducer ? null : g.optics],
      [w.focalLength, g.focalLengthMm ? `${num(Math.round(g.focalLengthMm))} mm` : null],
    ])).join('')}</div>`);
  }
  if (d.acquisition && d.acquisition.rows.length > 0) {
    panels.push(`<div class="panel"><h2>${e(w.acquisition)}</h2><table><thead><tr><th>${e(w.filter)}</th><th class="n">${e(w.frames)}</th><th class="n">${e(w.integration)}</th></tr></thead><tbody>${
      d.acquisition.rows.map(r => `<tr><td>${e(filterName(r))}</td><td class="n">${num(r.frames)}</td><td class="n">${e(formatDuration(r.exposureSec))}</td></tr>`).join('')
    }</tbody><tfoot><tr><td>${e(w.total)}</td><td class="n">${num(d.acquisition.frames)}</td><td class="n">${e(formatDuration(d.acquisition.exposureSec))}</td></tr></tfoot></table></div>`);
  }

  const sections: string[] = [];
  if (d.about) {
    const a = d.about;
    const where = a.where === 'milkyWay'
      ? [w.inMilkyWay, a.galactic && (a.galactic.l <= 30 || a.galactic.l >= 330) ? w.towardCentre
        : a.galactic && a.galactic.l >= 150 && a.galactic.l <= 210 ? w.towardAnticentre : null].filter(Boolean).join(', ')
      : a.where === 'localGroup' ? w.localGroup : a.where === 'beyond' ? w.beyond : null;
    const lead = [
      where ? `${where}.` : null,
      a.distanceLy ? w.lightLeft(w.years(a.distanceLy, num)) : null,
    ].filter(Boolean).join(' ');
    const text = `${lead ? `<p class="lead">${e(lead)}</p>` : ''}${a.description ? `<p class="desc">${e(a.description)}</p>` : ''}${
      a.description && w.descriptionNote ? `<p class="small">${e(w.descriptionNote)}</p>` : ''}${
      a.wikiUrl ? `<p class="small"><a href="${e(a.wikiUrl)}" rel="noreferrer noopener" target="_blank">${e(w.readMore)}</a></p>` : ''}`;
    const side = facts([
      [w.type, d.object.type],
      [w.constellation, d.object.constellation],
      [w.distance, a.distanceLy ? w.lightYears(a.distanceLy, num) : null],
      [w.magnitude, a.magnitude !== null ? num(a.magnitude, 2) : null],
      [w.size, a.sizeArcmin],
      [w.galactic, a.galactic ? `l ${num(a.galactic.l, 1)}° · b ${num(a.galactic.b, 1)}°` : null],
    ]);
    sections.push(card(w.about, `<div class="about"><div>${text}</div><div>${side}</div></div>`, true));
  }
  if (d.sky) {
    sections.push(card(w.sky, facts([
      [w.ra, formatRa(d.sky.raDeg)],
      [w.dec, formatDec(d.sky.decDeg)],
      [w.field, `${formatAngle(d.sky.widthDeg)} × ${formatAngle(d.sky.heightDeg)}`],
      [w.scale, `${d.sky.scaleArcsec.toLocaleString(w.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}″/px`],
    ]) + `<p class="small">${e(w.upIs(Math.round(d.sky.upDeg)))}</p>`));
  }
  if (d.processing && (d.processing.software || d.processing.notes)) {
    sections.push(card(w.processing, `${facts([[w.software, d.processing.software]])}${d.processing.notes ? `<p class="pnote">${e(d.processing.notes)}</p>` : ''}`));
  }

  const g = links.gallery;
  const galleryNav = g ? `<nav class="gnav"><a href="${e(g.url)}">← ${e(w.backToGallery)} · ${e(g.title)}</a><span class="pn"><span class="pos">${e(w.imageOf(g.position, g.count))}</span>${
    g.prevUrl ? `<a href="${e(g.prevUrl)}" rel="prev">${e(w.previous)}</a>` : `<a class="off" aria-disabled="true">${e(w.previous)}</a>`}${
    g.nextUrl ? `<a href="${e(g.nextUrl)}" rel="next">${e(w.next)}</a>` : `<a class="off" aria-disabled="true">${e(w.next)}</a>`}</span></nav>` : '';

  // No script on a share page: the menu is a <details>, and each language is the same page with `?lang=`.
  const langMenu = links.languages
    ? `<details class="lang"><summary aria-label="${e(w.language)}">${e(SHARE_LANG_NAMES[lang])}</summary><ul>${SHARE_LANGS.map(l =>
      `<li><a href="?lang=${l}" lang="${l}"${l === lang ? ' aria-current="true"' : ''}>${e(SHARE_LANG_NAMES[l])}</a></li>`).join('')}</ul></details>`
    : '';

  const og = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Nebulis">`,
    `<meta property="og:title" content="${e(d.title)}">`,
    `<meta property="og:description" content="${e(summary)}">`,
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
<title>${e(d.title)} · ${e(d.object.name)}</title>
<meta name="description" content="${e(summary)}">
${og}
<style>${links.fontBase ? shareFontFaces(links.fontBase) : ''}${SHARE_STYLE}</style>
</head>
<body>
<header class="bar"><div class="in"><span class="brand">Neb<span>ulis</span></span><div class="tools"><span class="tag">${e(w.sharedImage)}</span>${langMenu}</div></div></header>
<main>
${galleryNav}
<figure class="shot"><a href="${e(links.imageUrl)}" target="_blank" rel="noopener"><img src="${e(links.imageUrl)}" alt="${e(d.title)}"${d.imageWidth && d.imageHeight ? ` width="${d.imageWidth}" height="${d.imageHeight}"` : ''}></a></figure>
<section class="hero">
<div>
${objectLine ? `<p class="eyebrow">${e(objectLine)}</p>` : ''}
<h1>${e(d.title)}</h1>
<p class="sub">${e([d.object.name !== d.title ? d.object.name : null, span].filter(Boolean).join(' · '))}</p>
${d.note ? `<p class="note">${e(d.note)}</p>` : ''}
${stats.length > 0 ? `<div class="stats">${stats.join('')}</div>` : ''}
${filters.length > 0 ? `<div class="chips">${filters.map(f => `<span class="chip">${e(f)}</span>`).join('')}</div>` : ''}
${links.downloadUrl ? `<a class="btn" href="${e(links.downloadUrl)}" download>${e(w.download)}</a>` : ''}
</div>
${panels.length > 0 ? `<div class="rig">${panels.join('\n')}</div>` : ''}
</section>
${sections.length > 0 ? `<div class="grid">${sections.join('\n')}</div>` : ''}
</main>
<footer>${e(w.sharedFrom)} <span class="brand">Neb<span>ulis</span></span></footer>
</body>
</html>
`;
}
