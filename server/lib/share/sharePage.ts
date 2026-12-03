/**
 * The HTML of a share page: one self-contained document, no script, inline styles only, so it renders the same
 * served at `/s/<token>` and opened from a static export with no server. Built only from `SharePageData`, every value
 * through `escapeHtml`. In English for now: the server has no translations for pages it renders.
 */
import { escapeHtml } from '../escapeHtml.js';
import type { SharePageData } from './shareData.js';
import { shareFontFaces } from './shareFonts.js';

export interface SharePageLinks {
  /** The picture shown, and the one offered for download ("full" share) or null. */
  imageUrl: string;
  downloadUrl: string | null;
  /** An absolute URL for link previews, or null in a static export where none is known. */
  cardUrl: string | null;
  pageUrl: string | null;
  /** Where the font files are, relative to the page (`_fonts/` served, `fonts/` in a static export), or null for none. */
  fontBase: string | null;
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

function formatNight(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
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

function card(title: string, body: string): string {
  return `<section class="card"><h2>${e(title)}</h2>${body}</section>`;
}

function facts(pairs: [string, string | null][]): string {
  const shown = pairs.filter((p): p is [string, string] => p[1] !== null && p[1] !== '');
  return `<dl>${shown.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>`;
}

function stat(value: string, label: string): string {
  return `<div class="stat"><span class="v">${e(value)}</span><span class="l">${e(label)}</span></div>`;
}

/* The app's own dark theme (src/index.css @theme): slate surfaces, amber accent, Inter and Space Grotesk. */
const STYLE = `
:root{color-scheme:dark;--s950:#0a0e17;--s900:#0f1524;--s800:#1a2235;--s700:#263049;--s500:#546b8a;--s400:#7b93b3;--s300:#a8bdd4;--s100:#e8edf4;--accent:#f59e0b;--action:#fbbf24}
*{box-sizing:border-box}
html{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
body{margin:0;background:var(--s950);color:var(--s100);font:15px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:inherit}
.bar{position:sticky;top:0;z-index:2;border-bottom:1px solid var(--s800);background:rgba(10,14,23,.85);backdrop-filter:blur(12px)}
.bar .in{max-width:1200px;margin:0 auto;padding:0 16px;height:60px;display:flex;align-items:center;justify-content:space-between}
.brand{font:700 24px/1 "Space Grotesk",Inter,sans-serif;letter-spacing:-.02em;text-decoration:none}
.brand span{color:var(--accent)}
.tag{font-size:12px;font-weight:600;color:var(--s400);border:1px solid var(--s700);border-radius:999px;padding:4px 10px}
main{max-width:1200px;margin:0 auto;padding:24px 16px 48px}
.hero{border:1px solid var(--s800);border-radius:24px;padding:16px;background:radial-gradient(120% 120% at 100% 0%,rgba(245,158,11,.08),transparent 55%),linear-gradient(180deg,var(--s900),var(--s950));display:grid;gap:20px}
@media(min-width:1024px){.hero{grid-template-columns:minmax(0,3fr) minmax(300px,2fr);align-items:start;padding:20px}}
figure{margin:0;border-radius:16px;overflow:hidden;background:#000;border:1px solid var(--s800)}
figure img{display:block;width:100%;height:auto}
.eyebrow{margin:0 0 6px;font-size:12px;font-weight:600;color:var(--s400)}
h1{margin:0;font:700 34px/1.1 "Space Grotesk",Inter,sans-serif;letter-spacing:-.02em;color:#fff}
.sub{margin:6px 0 0;color:var(--s300)}
.note{margin:14px 0 0;color:var(--s300);white-space:pre-line}
.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 12px;margin:20px 0 0;padding-top:16px;border-top:1px solid var(--s800)}
.stat .v{display:block;font:700 22px/1.1 "Space Grotesk",Inter,sans-serif;color:#fff;font-variant-numeric:tabular-nums}
.stat .l{display:block;margin-top:4px;font-size:11px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--s400)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:16px 0 0}
.chip{font-size:12px;font-weight:600;color:var(--s300);background:var(--s800);border:1px solid var(--s700);border-radius:999px;padding:3px 10px}
.btn{display:inline-flex;align-items:center;gap:8px;margin-top:20px;padding:10px 18px;border-radius:12px;background:var(--action);color:var(--s950);font-weight:600;text-decoration:none}
.btn:hover{background:var(--accent)}
.grid{display:grid;gap:12px;margin-top:16px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start}
.card{background:var(--s900);border:1px solid var(--s800);border-radius:16px;padding:16px}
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
.pnote{margin:12px 0 0;color:var(--s300);white-space:pre-line}
footer{max-width:1200px;margin:0 auto;padding:0 16px 32px;color:var(--s500);font-size:13px}
footer .brand{font-size:14px}
`;

export function renderSharePage(d: SharePageData, links: SharePageLinks): string {
  const summary = shareSummary(d);
  const objectLine = [d.object.catalogId, d.object.type, d.object.constellation].filter(Boolean).join(' · ');
  const nights = d.nights.length === 1 ? formatNight(d.nights[0].date)
    : d.nights.length > 1 ? `${formatNight(d.nights[0].date)} – ${formatNight(d.nights[d.nights.length - 1].date)}`
      : null;
  const filters = d.acquisition ? d.acquisition.rows.map(r => r.filter ?? 'No filter') : [];

  const stats: string[] = [];
  if (d.acquisition && d.acquisition.exposureSec > 0) {
    stats.push(stat(formatDuration(d.acquisition.exposureSec), 'Integration'));
    stats.push(stat(String(d.acquisition.frames), 'Frames'));
  }
  if (d.nights.length > 0) stats.push(stat(String(d.nights.length), d.nights.length === 1 ? 'Night' : 'Nights'));
  if (filters.length > 0) stats.push(stat(String(filters.length), filters.length === 1 ? 'Filter' : 'Filters'));

  const sections: string[] = [];
  if (d.acquisition && d.acquisition.rows.length > 0) {
    sections.push(card('Acquisition', `<table><thead><tr><th>Filter</th><th class="n">Frames</th><th class="n">Integration</th></tr></thead><tbody>${
      d.acquisition.rows.map(r => `<tr><td>${e(r.filter ?? 'No filter')}</td><td class="n">${r.frames}</td><td class="n">${e(formatDuration(r.exposureSec))}</td></tr>`).join('')
    }</tbody><tfoot><tr><td>Total</td><td class="n">${d.acquisition.frames}</td><td class="n">${e(formatDuration(d.acquisition.exposureSec))}</td></tr></tfoot></table>`));
  }
  if (d.gear && d.gear.length > 0) {
    sections.push(card('Gear', d.gear.map(g => facts([
      ['Telescope', g.telescope],
      ['Model', g.model && g.model !== g.telescope ? g.model : null],
      ['Optics', g.optics],
      ['Focal length', g.focalLengthMm ? `${Math.round(g.focalLengthMm)} mm` : null],
    ])).join('')));
  }
  if (d.sky) {
    sections.push(card('Sky', facts([
      ['Right ascension', formatRa(d.sky.raDeg)],
      ['Declination', formatDec(d.sky.decDeg)],
      ['Field', `${formatAngle(d.sky.widthDeg)} × ${formatAngle(d.sky.heightDeg)}`],
      ['Scale', `${d.sky.scaleArcsec.toFixed(2)}″/px`],
      ['Up is', `${Math.round(d.sky.upDeg)}° east of north`],
    ])));
  }
  if (d.conditions && d.conditions.length > 0) {
    sections.push(card('Conditions', `<table><thead><tr><th>Night</th><th class="n">Moon</th><th class="n">Clouds</th><th class="n">Temp.</th></tr></thead><tbody>${
      d.conditions.map(n => `<tr><td>${e(formatNight(n.date))}</td><td class="n">${n.moonPct}%</td><td class="n">${n.cloudCoverPct === null ? '–' : `${Math.round(n.cloudCoverPct)}%`}</td><td class="n">${n.temperatureC === null ? '–' : `${n.temperatureC.toFixed(1)} °C`}</td></tr>`).join('')
    }</tbody></table>`));
  }
  if (d.processing && (d.processing.software || d.processing.notes)) {
    sections.push(card('Processing', `${facts([['Software', d.processing.software]])}${d.processing.notes ? `<p class="pnote">${e(d.processing.notes)}</p>` : ''}`));
  }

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
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#0a0e17">
<title>${e(d.title)} · ${e(d.object.name)}</title>
<meta name="description" content="${e(summary)}">
${og}
<style>${links.fontBase ? shareFontFaces(links.fontBase) : ''}${STYLE}</style>
</head>
<body>
<header class="bar"><div class="in"><span class="brand">Neb<span>ulis</span></span><span class="tag">Shared image</span></div></header>
<main>
<section class="hero">
<figure><img src="${e(links.imageUrl)}" alt="${e(d.title)}"${d.imageWidth && d.imageHeight ? ` width="${d.imageWidth}" height="${d.imageHeight}"` : ''}></figure>
<div>
${objectLine ? `<p class="eyebrow">${e(objectLine)}</p>` : ''}
<h1>${e(d.title)}</h1>
<p class="sub">${e([d.object.name !== d.title ? d.object.name : null, nights].filter(Boolean).join(' · '))}</p>
${d.note ? `<p class="note">${e(d.note)}</p>` : ''}
${stats.length > 0 ? `<div class="stats">${stats.join('')}</div>` : ''}
${filters.length > 0 ? `<div class="chips">${filters.map(f => `<span class="chip">${e(f)}</span>`).join('')}</div>` : ''}
${links.downloadUrl ? `<a class="btn" href="${e(links.downloadUrl)}" download>Download the full image</a>` : ''}
</div>
</section>
${sections.length > 0 ? `<div class="grid">${sections.join('\n')}</div>` : ''}
</main>
<footer>Shared from <span class="brand">Neb<span>ulis</span></span></footer>
</body>
</html>
`;
}
