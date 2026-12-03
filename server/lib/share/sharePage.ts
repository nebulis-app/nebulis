/**
 * The HTML of a share page: one self-contained document, no script, inline styles only, so it renders the same
 * served at `/s/<token>` and opened from a static export with no server. Built only from `SharePageData`, every value
 * through `escapeHtml`. In English for now: the server has no translations for pages it renders.
 */
import { escapeHtml } from '../escapeHtml.js';
import type { SharePageData } from './shareData.js';

export interface SharePageLinks {
  /** The picture shown, and the one offered for download ("full" share) or null. */
  imageUrl: string;
  downloadUrl: string | null;
  /** An absolute URL for link previews, or null in a static export where none is known. */
  cardUrl: string | null;
  pageUrl: string | null;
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

function block(title: string, body: string): string {
  return `<section><h2>${e(title)}</h2>${body}</section>`;
}

function facts(pairs: [string, string | null][]): string {
  const shown = pairs.filter((p): p is [string, string] => p[1] !== null && p[1] !== '');
  return `<dl>${shown.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>`;
}

const STYLE = `
:root{color-scheme:dark;--bg:#0b0e14;--card:#121722;--line:#1f2633;--text:#e6e9ef;--muted:#8b93a7;--accent:#f5b83d}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px 48px}
figure{margin:0 0 20px;background:#000;border-radius:14px;overflow:hidden}
figure img{display:block;width:100%;height:auto}
h1{font-size:28px;line-height:1.2;margin:0 0 4px}
.sub{color:var(--muted);margin:0 0 20px}
.note{margin:0 0 20px;white-space:pre-line}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
h2{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin:0 0 10px}
dl{margin:0;display:grid;gap:6px}
dl div{display:flex;justify-content:space-between;gap:16px}
dt{color:var(--muted)}
dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:4px 0;border-bottom:1px solid var(--line)}
th{color:var(--muted);font-weight:500;font-size:13px}
td.n,th.n{text-align:right}
tfoot td{border-bottom:0;font-weight:600}
.actions{margin:0 0 20px}
.actions a{color:var(--accent)}
footer{margin-top:28px;color:var(--muted);font-size:13px}
`;

export function renderSharePage(d: SharePageData, links: SharePageLinks): string {
  const summary = shareSummary(d);
  const objectLine = [d.object.catalogId && d.object.catalogId !== d.title ? d.object.catalogId : null, d.object.type, d.object.constellation]
    .filter(Boolean).join(' · ');
  const nights = d.nights.length === 1 ? formatNight(d.nights[0].date)
    : d.nights.length > 1 ? `${d.nights.length} nights, ${formatNight(d.nights[0].date)} to ${formatNight(d.nights[d.nights.length - 1].date)}`
      : null;

  const sections: string[] = [];
  if (d.acquisition && d.acquisition.rows.length > 0) {
    sections.push(block('Acquisition', `<table><thead><tr><th>Filter</th><th class="n">Frames</th><th class="n">Integration</th></tr></thead><tbody>${
      d.acquisition.rows.map(r => `<tr><td>${e(r.filter ?? 'No filter')}</td><td class="n">${r.frames}</td><td class="n">${e(formatDuration(r.exposureSec))}</td></tr>`).join('')
    }</tbody><tfoot><tr><td>Total</td><td class="n">${d.acquisition.frames}</td><td class="n">${e(formatDuration(d.acquisition.exposureSec))}</td></tr></tfoot></table>`));
  }
  if (d.gear && d.gear.length > 0) {
    sections.push(block('Gear', d.gear.map(g => facts([
      ['Telescope', g.model && g.model !== g.telescope ? `${g.telescope} (${g.model})` : g.telescope],
      ['Optics', g.optics],
      ['Focal length', g.focalLengthMm ? `${Math.round(g.focalLengthMm)} mm` : null],
    ])).join('')));
  }
  if (d.sky) {
    sections.push(block('Sky', facts([
      ['Centre', `${formatRa(d.sky.raDeg)} ${formatDec(d.sky.decDeg)}`],
      ['Field', `${formatAngle(d.sky.widthDeg)} × ${formatAngle(d.sky.heightDeg)}`],
      ['Scale', `${d.sky.scaleArcsec.toFixed(2)}″/px`],
      ['Up is', `${Math.round(d.sky.upDeg)}° east of north`],
    ])));
  }
  if (d.conditions && d.conditions.length > 0) {
    sections.push(block('Conditions', `<table><thead><tr><th>Night</th><th class="n">Moon</th><th class="n">Clouds</th><th class="n">Temp.</th></tr></thead><tbody>${
      d.conditions.map(n => `<tr><td>${e(formatNight(n.date))}</td><td class="n">${n.moonPct}%</td><td class="n">${n.cloudCoverPct === null ? '–' : `${Math.round(n.cloudCoverPct)}%`}</td><td class="n">${n.temperatureC === null ? '–' : `${n.temperatureC.toFixed(1)} °C`}</td></tr>`).join('')
    }</tbody></table>`));
  }
  if (d.processing && (d.processing.software || d.processing.notes)) {
    sections.push(block('Processing', `${facts([['Software', d.processing.software]])}${d.processing.notes ? `<p class="note">${e(d.processing.notes)}</p>` : ''}`));
  }

  const og = [
    `<meta property="og:type" content="website">`,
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
<title>${e(d.title)}</title>
<meta name="description" content="${e(summary)}">
${og}
<style>${STYLE}</style>
</head>
<body>
<main>
<figure><img src="${e(links.imageUrl)}" alt="${e(d.title)}"${d.imageWidth && d.imageHeight ? ` width="${d.imageWidth}" height="${d.imageHeight}"` : ''}></figure>
<h1>${e(d.title)}</h1>
<p class="sub">${e([objectLine, nights].filter(Boolean).join(' · '))}</p>
${d.note ? `<p class="note">${e(d.note)}</p>` : ''}
${links.downloadUrl ? `<p class="actions"><a href="${e(links.downloadUrl)}" download>Download the full image</a></p>` : ''}
<div class="grid">${sections.join('\n')}</div>
<footer>Shared from Nebulis.</footer>
</main>
</body>
</html>
`;
}
