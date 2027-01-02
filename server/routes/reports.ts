/**
 * Reports on a night and on an object. Frames and time come from the night record (lib/library/nightRecord.ts), so a
 * report says what the object page says. Nothing is read from the telescope.
 */
import path from 'path';
import { Router, Request, Response } from 'express';
import { getCatalogEntry } from '../lib/catalogLookup.js';
import { getById as getDsoById } from '../lib/dsoCatalog.js';
import { normalizeCatalogId } from '../lib/telescopeFiles.js';
import { isFits, listObjectFiles, readFitsValues } from '../lib/library/integration.js';
import { resolveLibraryFile } from '../lib/library/fileResolver.js';
import { countedTotal, objectNights, type NightRecord } from '../lib/library/nightRecord.js';
import { variantFamily } from '../lib/library/variants.js';
import SunCalc from 'suncalc';
import { activeSiteTimeZone } from '../lib/siteTimeZone.js';
import { timeZoneOrLocal, zonedDateTimeToUtc } from '../lib/timezone.js';
import { escapeHtml } from '../lib/escapeHtml.js';

const router = Router();

/** Files opened to find the sensor temperature and gain, which the header cache does not hold. */
const DETAIL_FILES = 5;

interface SessionStats {
  night: NightRecord;
  temperature: number | null;
  gain: number | null;
  filter: string | null;
}

async function computeSessionStats(objectId: string, sessionDate: string): Promise<SessionStats | null> {
  const night = (await objectNights(objectId)).find(n => n.night === sessionDate);
  if (!night || night.shotFrames === 0) return null;
  const stats: SessionStats = {
    night,
    temperature: null,
    gain: null,
    filter: [...new Set(night.parts.flatMap(p => (p.filter ? [p.filter] : [])))].sort().join(', ') || null,
  };

  const files = [...listObjectFiles(objectId)].filter(f => f.night === sessionDate && isFits(f.fileName)).slice(0, DETAIL_FILES);
  for (const { relPath } of files) {
    const file = resolveLibraryFile(relPath);
    const values = file && await readFitsValues(file.abs);
    if (!values) continue;
    if (stats.temperature === null && values['CCD-TEMP']) stats.temperature = parseFloat(String(values['CCD-TEMP']));
    if (stats.gain === null && values['GAIN']) stats.gain = parseFloat(String(values['GAIN']));
    if (stats.temperature !== null && stats.gain !== null) break;
  }
  return stats;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// GET /api/v1/reports/session/:objectId/:sessionDate
router.get('/session/:objectId/:sessionDate', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const sessionDate = String(req.params.sessionDate);
  const normalized = normalizeCatalogId(objectId);
  const catalogEntry = getCatalogEntry(normalized) || getDsoById(normalized);
  const objectName = catalogEntry?.name ?? objectId;

  const stats = await computeSessionStats(objectId, sessionDate);

  const thumbUrl = `/api/v1/library/objects/${encodeURIComponent(objectId)}/thumbnail`;

  // Moon data for the session date
  let moonHtml = '';
  try {
    // 22:00 at the site, not on the server's clock (UTC in Docker).
    const dateForMoon = zonedDateTimeToUtc(sessionDate, { hour: 22 }, activeSiteTimeZone());
    if (!isNaN(dateForMoon.getTime())) {
      const moon = SunCalc.getMoonIllumination(dateForMoon);
      const illum = Math.round(moon.fraction * 100);
      moonHtml = `<span class="badge">&#x1F319; ${illum}% illuminated</span>`;
    }
  } catch { /* ignore */ }

  const esc = escapeHtml;
  const safeObjectName = esc(objectName);
  const safeSessionDate = esc(sessionDate);
  const safeType = esc(catalogEntry?.type ?? '');
  const safeConstellation = catalogEntry?.constellation ? `&middot; ${esc(catalogEntry.constellation)}` : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${safeObjectName} · Session ${safeSessionDate} | Nebulis</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; padding: 2rem; }
  .container { max-width: 860px; margin: 0 auto; }
  .header { display: flex; align-items: flex-start; gap: 2rem; margin-bottom: 2rem; }
  .thumb { width: 220px; height: 165px; object-fit: cover; border-radius: 12px; border: 2px solid #334155; flex-shrink: 0; background: #1e293b; }
  .thumb-placeholder { width: 220px; height: 165px; border-radius: 12px; border: 2px solid #334155; background: #1e293b; display:flex; align-items:center; justify-content:center; color:#475569; font-size:2rem; flex-shrink:0; }
  h1 { font-size: 1.8rem; font-weight: 700; color: #f1f5f9; margin-bottom: 0.25rem; }
  .subtitle { color: #94a3b8; font-size: 0.9rem; margin-bottom: 0.75rem; }
  .badges { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .badge { background: #1e293b; border: 1px solid #334155; border-radius: 6px; padding: 0.2rem 0.6rem; font-size: 0.78rem; color: #94a3b8; }
  .badge.accent { background: #1e40af22; border-color: #3b82f6; color: #60a5fa; }
  section { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 1.25rem 1.5rem; margin-bottom: 1.25rem; }
  h2 { font-size: 0.85rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b; margin-bottom: 1rem; }
  .stats-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 1rem; }
  .stat-label { font-size: 0.75rem; color: #64748b; margin-bottom: 0.2rem; }
  .stat-value { font-size: 1.25rem; font-weight: 700; color: #f1f5f9; }
  .stat-value.good { color: #22c55e; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 0.75rem; color: #64748b; font-weight: 500; padding-bottom: 0.5rem; border-bottom: 1px solid #334155; }
  td { padding: 0.4rem 0; font-size: 0.875rem; border-bottom: 1px solid #1e293b; }
  .footer { text-align: center; color: #334155; font-size: 0.75rem; margin-top: 2rem; }
  @media print { body { background: white; color: black; } section { border-color: #e2e8f0; } }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <img src="${thumbUrl}" alt="${safeObjectName}" class="thumb" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />
    <div class="thumb-placeholder" style="display:none">&#x1F52D;</div>
    <div>
      <h1>${safeObjectName}</h1>
      <div class="subtitle">${safeType} ${safeConstellation}</div>
      <div class="badges">
        <span class="badge">&#x1F4C5; ${safeSessionDate}</span>
        ${catalogEntry?.magnitude != null ? `<span class="badge">mag ${catalogEntry.magnitude}</span>` : ''}
        ${moonHtml}
        <span class="badge accent">Nebulis Report</span>
      </div>
    </div>
  </div>

  ${stats ? `
  <section>
    <h2>Integration Summary</h2>
    <div class="stats-grid">
      <div class="stat">
        <div class="stat-label">Total Integration</div>
        <div class="stat-value good">${stats.night.shotSec > 0 ? formatDuration(stats.night.shotSec) : 'Not known'}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Total Frames</div>
        <div class="stat-value">${stats.night.shotFrames}</div>
      </div>
      ${stats.night.hereFrames < stats.night.shotFrames ? `<div class="stat"><div class="stat-label">Sub-frames in the library</div><div class="stat-value">${stats.night.hereFrames}${stats.night.hereSec > 0 ? ` (${formatDuration(stats.night.hereSec)})` : ''}</div></div>` : ''}
      ${stats.gain != null ? `<div class="stat"><div class="stat-label">Gain</div><div class="stat-value">${stats.gain}</div></div>` : ''}
      ${stats.temperature != null ? `<div class="stat"><div class="stat-label">Sensor Temp</div><div class="stat-value">${stats.temperature}&deg;C</div></div>` : ''}
      ${stats.filter ? `<div class="stat"><div class="stat-label">Filter</div><div class="stat-value">${esc(stats.filter)}</div></div>` : ''}
    </div>
  </section>
  ` : `
  <section>
    <p style="color:#64748b">No imaging data available for this session.</p>
  </section>
  `}

  <div class="footer">Generated by Nebulis &middot; ${new Date().toLocaleDateString('en-US', { timeZone: timeZoneOrLocal(activeSiteTimeZone()) })}</div>
</div>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

// GET /api/v1/reports/integration/:objectId?includeVariants=true
// An object's nights with what was shot on each. The totals are the nights with a picture; the rest are named.
router.get('/integration/:objectId', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  // Files are found through the object's own row, so such an id reads nothing. It is still a mistake worth naming.
  if (/^(\.\.)?([/\\]|$)/.test(path.normalize(objectId))) {
    res.apiError(400, 'INVALID_OBJECT_ID', 'Object id resolves outside the library');
    return;
  }
  const ids = req.query.includeVariants === 'true' ? variantFamily(objectId) : [objectId];

  const records = (await Promise.all(ids.map(objectNights))).flat();
  const sessions = new Map<string, { date: string; frames: number; exposureSec: number; subFrames: number; subFrameSec: number }>();
  for (const n of records) {
    if (n.state !== 'pictured') continue;
    const s = sessions.get(n.night) ?? { date: n.night, frames: 0, exposureSec: 0, subFrames: 0, subFrameSec: 0 };
    s.frames += n.shotFrames;
    s.exposureSec += n.shotSec;
    s.subFrames += n.hereFrames;
    s.subFrameSec += n.hereSec;
    sessions.set(n.night, s);
  }
  const total = countedTotal(records);
  res.apiSuccess({
    objectId,
    totalFrames: total.frames,
    totalExposureSec: Math.round(total.exposureSec),
    totalFormatted: formatDuration(total.exposureSec),
    sessions: [...sessions.values()].sort((a, b) => a.date.localeCompare(b.date)),
    nightsWithoutPicture: [...new Set(records.map(n => n.night))].filter(n => !sessions.has(n)).sort(),
  });
});

export { router as reportsRouter };
