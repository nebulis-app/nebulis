/**
 * Library — object "media" view.
 *
 * One flat, filterable list of everything an object has: processed images,
 * telescope images, sub-frames, videos and project archives, across every
 * night and every variant. Backs `GET /library/objects/:id/media` and the
 * web / native "All media" object page.
 *
 * Split in two on purpose:
 *  - `collectMediaItems` reads the existing per-variant sources
 *    (`getLocalFiles`, processed images, project archives), so the set of files
 *    shown (and what is hidden: Dwarf artifacts, thumbnails, stack previews)
 *    can never drift from what the observation page shows.
 *  - `buildObjectMedia` is pure: filter, facet, group, sort, page.
 */
import path from 'path';
import { creditStacks, longerRecord } from './stackCredit.js';
import { getLocalFiles } from './observations.js';
import { getAllProcessedImagesForObject, processedResizeUrl, type ProcessedImageRecord } from './processed.js';
import { ownerKeysWithVersions } from './imageVersions.js';
import { getProjectArchivesForObject, type ProjectArchiveRecord } from './projectArchives.js';
import { getLibraryFilesForObject, sessionDateForRow } from './libraryFiles.js';
import { countedRuns, getCaptureInfoForObject, summarizeSessionCapture } from './captureInfo.js';
import { getAllProfiles } from '../telescopes.js';
import { comparePanels, framePanel } from '../mosaicPanel.js';

export const MEDIA_KINDS = ['processed', 'telescope', 'sub', 'project', 'video'] as const;
export const MEDIA_GROUP_BYS = ['night', 'observation', 'telescope', 'filter', 'panel', 'type', 'none'] as const;
export const MEDIA_SORTS = ['newest', 'oldest', 'time'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];
export type MediaGroupBy = (typeof MEDIA_GROUP_BYS)[number];
export type MediaSort = (typeof MEDIA_SORTS)[number];

export interface MediaTelescope {
  id: string;
  name: string;
  color: string;
}

export interface MediaItem {
  /** Stable across requests: the library path for files, the row id for
   *  processed images and project archives. */
  id: string;
  kind: MediaKind;
  /** The variant the item really lives under (delete / move act on this). */
  objectId: string;
  /** The row id, for processed images and project archives. */
  recordId?: string;
  name: string;
  title?: string;
  software?: string;
  /** Derived observing night (YYYY-MM-DD), null when the item belongs to none. */
  date: string | null;
  runDates?: string[] | null;
  telescope: MediaTelescope | null;
  exposure: string | null;
  filter: string | null;
  /** The mosaic panel a sub-frame was shot for (`1-2`), null outside a mosaic (see mosaicPanel.ts). */
  panel: string | null;
  frameCount: number | null;
  /** Upper-case format label: JPEG, PNG, TIFF, FITS, MP4, ... */
  format: string;
  size: number;
  /** Sortable capture/upload time, or null. */
  capturedAt: string | null;
  isFavorite: boolean;
  previewable: boolean;
  /** Library path (folder/…), what /library/file and favorites key on. */
  path: string;
  thumbUrl: string | null;
  previewUrl: string | null;
  downloadUrl: string;
  videoUrl?: string;
  /** A browser-renderable still (not FITS, not a download-only format). */
  isImage: boolean;
  isFits: boolean;
  /** The picture has recoverable prior states (see imageVersions.ts), so the viewer offers History. */
  hasHistory: boolean;
  /** Set on every item in a response: the `ObjectMedia.groups[].key` it sits under. */
  groupKey?: string;
  /** The source record, so a client can hand it straight to the existing
   *  viewers (which take a session file / processed image). Exactly one is set,
   *  matching `kind`. */
  file?: ReturnType<typeof getLocalFiles>[number];
  processed?: ProcessedImageRecord;
  project?: ProjectArchiveRecord;
}

export interface MediaQuery {
  kind: MediaKind | 'all';
  group: MediaGroupBy;
  sort: MediaSort;
  telescope?: string;
  filter?: string;
  night?: string;
  from?: string;
  to?: string;
  format?: string;
  favorites?: boolean;
  /** List pictures Nebulis stacked with the telescope's images instead of under Processed. The web asks for it. */
  stacksAsImages?: boolean;
  offset: number;
  limit: number;
  /** In the All tab, sub-frames are capped per group to this many. */
  subPreview: number;
}

export interface MediaGroup {
  key: string;
  /** Display text for dated / named groups; the tokens `across`, `projects`
   *  and `none` for the special groups, which clients translate. */
  label: string;
  /** Present when grouped by night or observation. */
  date: string | null;
  telescope: MediaTelescope | null;
  /** Items in this group in the current filter (before the All-tab sub cap). */
  count: number;
  subCount: number;
  /** Sum of `frameCount` over sub-frames, or the sub count when frames are not
   *  counted individually. */
  frames: number;
  exposure: string | null;
  integrationSec: number | null;
  /** Where `frames` and `integrationSec` come from: the sub-frames themselves, or, when a night has none synced, the
   *  frame count and exposure the telescope wrote into its stacked file's name (`Stacked_120_M31_10.0s_...`), which
   *  is the device's own count of what went into the stack. Null when neither is known. */
  integrationSource: 'subs' | 'stacks' | null;
  /** The mosaic panels this group's sub-frames were shot for, in reading order; empty outside a mosaic. */
  panels: string[];
  /** The objects (this one or its variants) the group's captures sit under. Finished pictures and projects are left
   *  out: they are often filed under the base object whichever one was shot. */
  objectIds: string[];
  /** `across` and `projects` are pinned above the dated groups. */
  pinned: boolean;
}

export interface MediaFacets {
  telescopes: Array<MediaTelescope & { count: number }>;
  filters: Array<{ value: string; count: number }>;
  nights: Array<{ date: string; count: number }>;
  formats: Array<{ value: string; count: number }>;
  /** Mosaic panels, in reading order, with their sub-frame counts; empty outside a mosaic. */
  panels: Array<{ value: string; count: number }>;
}

export interface ObjectMedia {
  counts: Record<MediaKind | 'all', number>;
  /** The same counts for the whole object, ignoring every filter: the tab badges, so a night picked on one tab never
   *  makes the object look smaller on the others. */
  totals: Record<MediaKind | 'all', number>;
  /** Distinct nights across every kind, so the Nights tab keeps its count whichever tab is showing. */
  nightCount: number;
  facets: MediaFacets;
  groups: MediaGroup[];
  items: MediaItem[];
  total: number;
  nextOffset: number | null;
}

export const DEFAULT_MEDIA_QUERY: MediaQuery = {
  kind: 'all',
  group: 'night',
  sort: 'newest',
  offset: 0,
  limit: 120,
  subPreview: 6,
};

// ─── Collection ──────────────────────────────────────────────────────────────

const FORMAT_BY_EXT: Record<string, string> = {
  jpg: 'JPEG', jpeg: 'JPEG', png: 'PNG', tif: 'TIFF', tiff: 'TIFF',
  fit: 'FITS', fits: 'FITS', fts: 'FITS', mp4: 'MP4', mov: 'MOV', avi: 'AVI',
  xisf: 'XISF', psd: 'PSD', zip: 'ZIP', webp: 'WEBP',
};

export function formatLabel(name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase();
  return FORMAT_BY_EXT[ext] ?? (ext ? ext.toUpperCase() : 'FILE');
}

function parseExposureSeconds(exposure: string | null): number | null {
  if (!exposure) return null;
  const m = exposure.match(/([\d.]+)\s*(ms|s)?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  return (m[2] ?? 's').toLowerCase() === 'ms' ? n / 1000 : n;
}

/**
 * Gather every media item for the given object ids (a base object plus its
 * variants). `favoritePaths` is the calling user's favorited image paths.
 */
export function collectMediaItems(objectIds: string[], favoritePaths: ReadonlySet<string>): MediaItem[] {
  const profiles = new Map(getAllProfiles().map(p => [p.id, { id: p.id, name: p.name, color: p.color }]));
  const items: MediaItem[] = [];
  // Which pictures have version history: one query for the whole page, so the viewer's
  // History menu item comes from the store, not from a filename heuristic.
  const withHistory = ownerKeysWithVersions();

  for (const objectId of objectIds) {
    // Per-file attribution and observing night come from the libraryFiles rows;
    // `getLocalFiles` supplies the (already filtered) set of files to show.
    const rowByPath = new Map(getLibraryFilesForObject(objectId).map(r => [r.relPath, r]));

    for (const f of getLocalFiles(objectId)) {
      if (f.isThumbnail || f.fileType === 'thumbnail') continue;
      const isVideo = f.type === 'video';
      const isImage = f.type === 'image';
      const isFits = f.type === 'fits';
      if (!isVideo && !isImage && !isFits) continue;

      const row = rowByPath.get(f.path);
      let date = row ? sessionDateForRow(row) : null;
      // No row (or no recorded date): fall back to the date in the filename,
      // the same fallback getLocalFiles itself uses.
      if (!date && f.date) date = f.date;
      const kind: MediaKind = isVideo ? 'video' : f.fileType === 'sub' ? 'sub' : 'telescope';
      const telescope = row?.telescopeId ? profiles.get(row.telescopeId) ?? null : null;
      items.push({
        id: f.path,
        kind,
        objectId,
        name: f.name,
        date,
        telescope,
        exposure: f.exposure,
        filter: f.filter,
        panel: kind === 'sub' ? framePanel(objectId, f.name) : null,
        frameCount: f.frameCount,
        format: formatLabel(f.name),
        size: f.size,
        capturedAt: f.timestamp || (row?.captureDate ? `${row.captureDate}${row.captureTime ?? ''}` : null),
        isFavorite: favoritePaths.has(f.path),
        previewable: f.previewable !== false,
        path: f.path,
        thumbUrl: f.thumbUrl ?? null,
        previewUrl: f.previewUrl ?? null,
        downloadUrl: f.downloadUrl,
        videoUrl: f.videoUrl,
        isImage,
        isFits,
        hasHistory: withHistory.has(`file:${f.path}`),
        file: f,
      });
    }

    for (const p of getAllProcessedImagesForObject(objectId)) {
      const renderable = p.previewUrl !== null && p.thumbUrl === null;
      items.push({
        id: `processed:${p.id}`,
        kind: 'processed',
        objectId,
        recordId: p.id,
        name: p.originalName,
        title: p.title || undefined,
        date: p.date,
        runDates: p.runDates,
        telescope: null,
        exposure: null,
        filter: null,
        panel: null,
        frameCount: null,
        format: formatLabel(p.originalName),
        size: p.size,
        capturedAt: p.uploadedAt,
        isFavorite: favoritePaths.has(p.path),
        previewable: p.previewUrl !== null,
        path: p.path,
        // A browser-renderable processed file has no separate thumb tier; give
        // grids the bounded server resize instead of the full-size original.
        thumbUrl: p.thumbUrl ?? (renderable ? processedResizeUrl(p.path, p.uploadedAt) : null),
        previewUrl: p.previewUrl,
        downloadUrl: p.url,
        isImage: renderable,
        isFits: p.thumbUrl !== null,
        hasHistory: withHistory.has(`proc:${p.id}`),
        processed: p,
      });
    }

    for (const a of getProjectArchivesForObject(objectId)) {
      items.push({
        id: `project:${a.id}`,
        kind: 'project',
        objectId,
        recordId: a.id,
        name: a.originalName,
        title: a.title || undefined,
        software: a.software || undefined,
        date: null,
        telescope: null,
        exposure: null,
        filter: null,
        panel: null,
        frameCount: null,
        format: formatLabel(a.originalName),
        size: a.size,
        capturedAt: a.uploadedAt,
        isFavorite: false,
        previewable: false,
        path: a.path,
        thumbUrl: null,
        previewUrl: null,
        downloadUrl: a.url,
        isImage: false,
        isFits: false,
        hasHistory: false,
        project: a,
      });
    }
  }
  return items;
}

// ─── Building ────────────────────────────────────────────────────────────────

const KIND_ORDER: Record<MediaKind, number> = { processed: 0, telescope: 1, video: 2, project: 3, sub: 4 };

const GROUP_ACROSS = '_across';
const GROUP_PROJECTS = '_projects';
const GROUP_NONE = '_none';
/** Splits an observation key into its night and exposure: `2026-01-02|30.0s`. */
const OBSERVATION_SEP = '|';

/** An observation is one night of one exposure setting. Only telescope pictures and sub-frames carry an exposure,
 *  so the other kinds (processed images, videos) sit under `date|`, which the Nights tab counts in the night's totals but not as a setting. */
function observationKeyFor(item: MediaItem): string {
  if (!item.date) return GROUP_NONE;
  const exposure = item.kind === 'sub' || item.kind === 'telescope' ? item.exposure ?? '' : '';
  return `${item.date}${OBSERVATION_SEP}${exposure}`;
}

/** The tab an item is listed and counted under. A picture Nebulis stacked is kept as a processed image, so it is
 *  deleted and downloaded as one, but nothing has been done to it yet. */
function listedKind(item: MediaItem, q: MediaQuery): MediaKind {
  return q.stacksAsImages && item.processed?.source === 'nebulis-stack' ? 'telescope' : item.kind;
}

function groupKeyFor(item: MediaItem, q: MediaQuery): string {
  const by = q.group;
  if (item.kind === 'project') return GROUP_PROJECTS;
  switch (by) {
    case 'night':
      if (item.runDates && item.runDates.length > 1) return GROUP_ACROSS;
      return item.date ?? GROUP_NONE;
    case 'observation':
      if (item.runDates && item.runDates.length > 1) return GROUP_ACROSS;
      return observationKeyFor(item);
    case 'telescope': return item.telescope?.id ?? GROUP_NONE;
    case 'filter': return item.filter ?? GROUP_NONE;
    case 'panel': return item.panel ?? GROUP_NONE;
    case 'type': return listedKind(item, q);
    case 'none': return 'all';
  }
}

function matchesFilters(item: MediaItem, q: MediaQuery): boolean {
  if (q.telescope && item.telescope?.id !== q.telescope) return false;
  if (q.filter && item.filter !== q.filter) return false;
  if (q.format && item.format !== q.format) return false;
  if (q.favorites && !item.isFavorite) return false;
  if (q.night && item.date !== q.night) return false;
  if (q.from && (!item.date || item.date < q.from)) return false;
  if (q.to && (!item.date || item.date > q.to)) return false;
  return true;
}

/** The stack a file belongs to: its name without the extension and the `_thn` thumbnail suffix, so the JPEG preview
 *  and the FITS of one stack count once. */
export function stackKey(item: MediaItem): string {
  return `${item.objectId}/${item.date ?? ''}/${item.name.replace(/\.[^.]+$/, '').replace(/_thn$/i, '')}`;
}

/** Frames and integration from the telescope's stacked files alone, for a night with no sub-frames. Every stack with
 *  a frame count in its name contributes once; a stack without one says nothing and is left out. */
export function stackTotals(
  items: MediaItem[],
  credits: ReadonlyMap<string, number> = new Map(),
): { frames: number; exposure: string | null; integrationSec: number } | null {
  const seen = new Map<string, MediaItem>();
  for (const i of items) {
    if (i.kind !== 'telescope' || !i.frameCount) continue;
    const key = stackKey(i);
    const prev = seen.get(key);
    // Prefer the entry that knows its exposure; otherwise the first one seen.
    if (!prev || (!prev.exposure && i.exposure)) seen.set(key, i);
  }
  if (seen.size === 0) return null;
  let frames = 0;
  let integrationSec = 0;
  const exposures = new Set<string>();
  for (const [key, i] of seen) {
    // An undated stack has no credit worked out, so it stands as it is.
    const added = credits.get(key) ?? i.frameCount ?? 0;
    if (added === 0) continue;
    frames += added;
    const sec = parseExposureSeconds(i.exposure);
    if (sec !== null) {
      integrationSec += sec * added;
      if (i.exposure) exposures.add(i.exposure);
    }
  }
  return { frames, exposure: exposures.size === 1 ? [...exposures][0] : null, integrationSec };
}

/** The frames each stack adds (see `creditStacks`), by stack key. Worked out over every item, because a group can
 *  hold only part of a night (the observation grouping splits it by exposure). */
function stackCredits(items: MediaItem[]): ReadonlyMap<string, number> {
  const objects = new Map<string, Map<string, MediaItem>>();
  for (const i of items) {
    if (i.kind !== 'telescope' || !i.frameCount || !i.date) continue;
    let stacks = objects.get(i.objectId);
    if (!stacks) objects.set(i.objectId, stacks = new Map());
    const key = stackKey(i);
    const prev = stacks.get(key);
    if (!prev || (!prev.exposure && i.exposure)) stacks.set(key, i);
  }
  const out = new Map<string, number>();
  for (const stacks of objects.values()) {
    const entries = [...stacks];
    const credit = creditStacks(entries, ([, i]) => ({
      fileName: i.name, night: i.date ?? '', frames: i.frameCount ?? 0,
      exposureSec: parseExposureSeconds(i.exposure) ?? 0, telescopeId: i.telescope?.id ?? null,
    }));
    for (const entry of entries) out.set(entry[0], credit.get(entry) ?? 0);
  }
  return out;
}

function bump<K>(m: Map<K, number>, k: K): void {
  m.set(k, (m.get(k) ?? 0) + 1);
}

function cmpTime(a: MediaItem, b: MediaItem): number {
  return (a.capturedAt ?? '').localeCompare(b.capturedAt ?? '') || a.name.localeCompare(b.name);
}

/** What the device recorded for a night (its sidecar), by `objectId|date`. */
export interface NightRecord {
  frames: number | null;
  integrationSec: number | null;
  /** The night's runs, for a night listed by exposure. */
  runs?: readonly { exposureSec: number; frames: number }[];
}
export type NightRecords = ReadonlyMap<string, NightRecord>;

export function nightRecords(objectIds: string[]): NightRecords {
  const out = new Map<string, NightRecord>();
  for (const objectId of objectIds) {
    const byNight = new Map<string, ReturnType<typeof getCaptureInfoForObject>>();
    for (const row of getCaptureInfoForObject(objectId)) {
      if (!row.sessionDate) continue;
      const rows = byNight.get(row.sessionDate);
      if (rows) rows.push(row); else byNight.set(row.sessionDate, [row]);
    }
    for (const [date, rows] of byNight) {
      const summary = summarizeSessionCapture(rows);
      const runs = countedRuns(rows).flatMap(r => (
        r.exposureSec && r.framesStacked ? [{ exposureSec: r.exposureSec, frames: r.framesStacked }] : []));
      out.set(`${objectId}|${date}`, { frames: summary?.framesStacked ?? null, integrationSec: summary?.integrationSec ?? null, runs });
    }
  }
  return out;
}

interface GroupFigures { frames: number; exposure: string | null; integration: number; integrationSource: MediaGroup['integrationSource'] }

function subTotals(items: MediaItem[]): { frames: number; exposureSec: number } | null {
  const subs = items.filter(i => i.kind === 'sub');
  if (subs.length === 0) return null;
  return {
    frames: subs.reduce((n, i) => n + (i.frameCount ?? 1), 0),
    exposureSec: subs.reduce((n, i) => n + (parseExposureSeconds(i.exposure) ?? 0) * (i.frameCount ?? 1), 0),
  };
}

/**
 * One night's figures when it is listed by exposure setting. Which record counts (sub-frames, sidecar or stacks) is
 * decided per object over the whole night, as everywhere else, and only then divided over the settings. So the
 * settings always add up to the night: judged one by one, seven synced sub-frames hid a sidecar's 84.
 */
function splitNightFigures(
  night: ReadonlyMap<string, MediaItem[]>,
  credits: ReadonlyMap<string, number>,
  date: string,
  records: NightRecords,
): Map<string, GroupFigures> {
  const parts = new Map([...night.keys()].map(key => [key, { frames: 0, integration: 0, exposures: new Set<string | null>(), sources: new Set<'subs' | 'stacks'>() }]));
  const add = (key: string, source: 'subs' | 'stacks', frames: number, sec: number, exposure: string | null) => {
    const part = parts.get(key);
    if (!part || (frames === 0 && sec === 0)) return;
    part.frames += frames;
    part.integration += sec;
    part.sources.add(source);
    if (exposure || source === 'stacks') part.exposures.add(exposure);
  };

  for (const objectId of new Set([...night.values()].flat().map(i => i.objectId))) {
    const byKey = [...night].map(([key, items]) => ({ key, items: items.filter(i => i.objectId === objectId) })).filter(g => g.items.length > 0);
    const all = byKey.flatMap(g => g.items);
    const stacks = stackTotals(all, credits);
    const sidecar = records.get(`${objectId}|${date}`);
    const recorded = sidecar?.integrationSec
      ? { frames: sidecar.frames ?? stacks?.frames ?? 0, exposureSec: sidecar.integrationSec }
      : stacks ? { frames: stacks.frames, exposureSec: stacks.integrationSec } : null;

    if (longerRecord(subTotals(all), recorded) !== 'recorded') {
      for (const { key, items } of byKey) {
        const subs = subTotals(items);
        if (subs) add(key, 'subs', subs.frames, subs.exposureSec, items.find(i => i.kind === 'sub' && i.exposure)?.exposure ?? null);
      }
    } else if (sidecar?.integrationSec) {
      let framesLeft = recorded?.frames ?? 0;
      let secLeft = sidecar.integrationSec;
      for (const run of sidecar.runs ?? []) {
        const group = byKey.find(g => g.items.some(i => parseExposureSeconds(i.exposure) === run.exposureSec));
        if (!group) continue;
        add(group.key, 'stacks', run.frames, run.frames * run.exposureSec, group.items.find(i => i.exposure)?.exposure ?? null);
        framesLeft -= run.frames;
        secLeft -= run.frames * run.exposureSec;
      }
      // A run at a setting none of the files here carry goes with the files that have no exposure.
      const rest = byKey.find(g => g.items.every(i => !i.exposure)) ?? byKey[0];
      add(rest.key, 'stacks', Math.max(0, framesLeft), Math.max(0, secLeft), null);
    } else {
      for (const { key, items } of byKey) {
        const own = stackTotals(items, credits);
        if (own) add(key, 'stacks', own.frames, own.integrationSec, own.exposure);
      }
    }
  }

  return new Map([...parts].map(([key, p]) => [key, {
    frames: p.frames,
    exposure: p.exposures.size === 1 ? [...p.exposures][0] : null,
    integration: p.integration,
    integrationSource: p.integration <= 0 ? null : p.sources.has('stacks') ? 'stacks' : 'subs',
  }]));
}

/** A group's frames and integration. Each object is worked out on its own and the results added, as the integration
 *  card does: a Seestar user rarely syncs sub-frames, or syncs only some, so a night reads whichever is longer, the
 *  sub-frames or the device's record (its sidecar, else its stacks' names). */
function bucketFigures(
  bucket: MediaItem[],
  credits: ReadonlyMap<string, number>,
  date: string | null,
  records: NightRecords,
): GroupFigures {
  const objects = new Map<string, MediaItem[]>();
  for (const i of bucket) {
    const items = objects.get(i.objectId);
    if (items) items.push(i); else objects.set(i.objectId, [i]);
  }
  let frames = 0;
  let integration = 0;
  const exposures = new Set<string | null>();
  const sources = new Set<'subs' | 'stacks'>();
  for (const [objectId, items] of objects) {
    const subItems = items.filter(i => i.kind === 'sub');
    const subs = subTotals(items);
    const stacks = stackTotals(items, credits);
    const sidecar = date ? records.get(`${objectId}|${date}`) : undefined;
    const recorded = sidecar?.integrationSec
      ? { frames: sidecar.frames ?? stacks?.frames ?? 0, exposureSec: sidecar.integrationSec }
      : stacks ? { frames: stacks.frames, exposureSec: stacks.integrationSec } : null;
    const which = longerRecord(subs, recorded);
    // Frames with no readable exposure still count as frames.
    const used = which === 'recorded' ? recorded : subs ?? recorded;
    if (!used) continue;
    frames += used.frames;
    integration += used.exposureSec;
    if (used.frames === 0) continue;
    if (which === 'subs') {
      sources.add('subs');
      for (const i of subItems) if (i.exposure) exposures.add(i.exposure);
    } else {
      sources.add('stacks');
      exposures.add(sidecar?.integrationSec ? null : stacks?.exposure ?? null);
    }
  }
  const only = exposures.size === 1 ? [...exposures][0] : null;
  const source = sources.size === 0 ? null : sources.has('stacks') ? 'stacks' : 'subs';
  return { frames, exposure: only, integration, integrationSource: integration > 0 ? source : null };
}

export function buildObjectMedia(all: MediaItem[], q: MediaQuery, records: NightRecords = new Map()): ObjectMedia {
  // Facets describe the tab being shown, ignoring every other filter, so an
  // option never disappears just because another one is active.
  const inTab = q.kind === 'all' ? all : all.filter(i => listedKind(i, q) === q.kind);
  const telescopeCounts = new Map<string, MediaTelescope & { count: number }>();
  const filterCounts = new Map<string, number>();
  const nightCounts = new Map<string, number>();
  const formatCounts = new Map<string, number>();
  const panelCounts = new Map<string, number>();
  for (const i of inTab) {
    if (i.telescope) {
      const t = telescopeCounts.get(i.telescope.id);
      if (t) t.count += 1; else telescopeCounts.set(i.telescope.id, { ...i.telescope, count: 1 });
    }
    if (i.filter) bump(filterCounts, i.filter);
    if (i.panel) bump(panelCounts, i.panel);
    if (i.date) bump(nightCounts, i.date);
    bump(formatCounts, i.format);
  }
  const facets: MediaFacets = {
    telescopes: [...telescopeCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    filters: [...filterCounts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    nights: [...nightCounts].map(([date, count]) => ({ date, count })).sort((a, b) => b.date.localeCompare(a.date)),
    formats: [...formatCounts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    panels: [...panelCounts].map(([value, count]) => ({ value, count })).sort((a, b) => comparePanels(a.value, b.value)),
  };

  const filtered = all.filter(i => matchesFilters(i, q));
  const counts: Record<MediaKind | 'all', number> = {
    all: filtered.length, processed: 0, telescope: 0, sub: 0, project: 0, video: 0,
  };
  for (const i of filtered) counts[listedKind(i, q)] += 1;
  const totals: Record<MediaKind | 'all', number> = {
    all: all.length, processed: 0, telescope: 0, sub: 0, project: 0, video: 0,
  };
  for (const i of all) totals[listedKind(i, q)] += 1;

  const shown = q.kind === 'all' ? filtered : filtered.filter(i => listedKind(i, q) === q.kind);

  // Bucket, then order the buckets and each bucket's contents.
  const buckets = new Map<string, MediaItem[]>();
  for (const i of shown) {
    const key = groupKeyFor(i, q);
    const b = buckets.get(key);
    if (b) b.push(i); else buckets.set(key, [i]);
  }

  const dir = q.sort === 'oldest' ? 1 : -1;
  const groups: MediaGroup[] = [];
  const ordered: Array<{ key: string; items: MediaItem[] }> = [];

  const byDate = (a: string, b: string) => dir * a.localeCompare(b);
  const keys = [...buckets.keys()].sort((a, b) => {
    const pinA = a === GROUP_ACROSS ? 0 : a === GROUP_PROJECTS ? 1 : 2;
    const pinB = b === GROUP_ACROSS ? 0 : b === GROUP_PROJECTS ? 1 : 2;
    if (pinA !== pinB) return pinA - pinB;
    if (a === GROUP_NONE) return 1;
    if (b === GROUP_NONE) return -1;
    if (q.group === 'night' || q.group === 'observation') return byDate(a, b);
    if (q.group === 'panel') return comparePanels(a, b);
    if (q.group === 'type') {
      // Grouped by type, every key is the item's MediaKind (see groupKeyFor).
      const kindA = MEDIA_KINDS.find(k => k === a);
      const kindB = MEDIA_KINDS.find(k => k === b);
      if (kindA && kindB) return KIND_ORDER[kindA] - KIND_ORDER[kindB];
      return a.localeCompare(b);
    }
    // telescope / filter: biggest group first. Keys come from `buckets`, so both are present.
    return ((buckets.get(b)?.length ?? 0) - (buckets.get(a)?.length ?? 0)) || a.localeCompare(b);
  });

  const credits = stackCredits(all);
  const splitNights = new Map<string, Map<string, GroupFigures>>();
  const inGroupDir = q.sort === 'oldest' || q.sort === 'time' ? 1 : -1;
  for (const key of keys) {
    const bucket = buckets.get(key);
    if (!bucket) continue; // unreachable: `keys` is built from `buckets`
    bucket.sort((a, b) => KIND_ORDER[listedKind(a, q)] - KIND_ORDER[listedKind(b, q)] || inGroupDir * cmpTime(a, b));

    const subs = bucket.filter(i => i.kind === 'sub');
    const first = bucket[0];
    const date = q.group === 'night' && /^\d{4}-\d{2}-\d{2}$/.test(key) ? key
      : q.group === 'observation' && /^\d{4}-\d{2}-\d{2}\|/.test(key) ? key.slice(0, 10) : null;
    // The device's record covers the whole night, so a night in several groups is worked out as one and then divided.
    const nightKeys = date === null ? [] : keys.filter(k => k.startsWith(date));
    if (date !== null && nightKeys.length > 1 && !splitNights.has(date)) {
      splitNights.set(date, splitNightFigures(new Map(nightKeys.map(k => [k, buckets.get(k) ?? []])), credits, date, records));
    }
    const { frames, exposure, integration, integrationSource } =
      (date !== null ? splitNights.get(date)?.get(key) : undefined) ?? bucketFigures(bucket, credits, date, records);
    groups.push({
      key,
      label: key === GROUP_ACROSS ? 'across'
        : key === GROUP_PROJECTS ? 'projects'
        : key === GROUP_NONE || key === 'all' ? 'none'
        : q.group === 'telescope' ? (first.telescope?.name ?? key)
        : key,
      date,
      telescope: q.group === 'telescope' ? first.telescope : null,
      count: bucket.length,
      subCount: subs.length,
      frames,
      exposure,
      integrationSec: integration > 0 ? Math.round(integration) : null,
      integrationSource,
      panels: [...new Set(subs.flatMap(i => (i.panel ? [i.panel] : [])))].sort(comparePanels),
      objectIds: [...new Set(bucket.filter(i => i.kind !== 'processed' && i.kind !== 'project').map(i => i.objectId))],
      pinned: key === GROUP_ACROSS || key === GROUP_PROJECTS,
    });

    // The All tab only previews sub-frames: a 2,000-frame night would bury the
    // pictures. The Sub-frames tab (kind=sub) is where they are browsed in full.
    if (q.kind === 'all') {
      let seenSubs = 0;
      ordered.push({
        key,
        items: bucket.filter(i => i.kind !== 'sub' || ++seenSubs <= q.subPreview),
      });
    } else {
      ordered.push({ key, items: bucket });
    }
  }

  const flat = ordered.flatMap(g => g.items.map(i => ({ ...i, groupKey: g.key })));
  const page = flat.slice(q.offset, q.offset + q.limit);
  const end = q.offset + page.length;

  return {
    counts,
    totals,
    nightCount: new Set(all.flatMap(i => (i.date ? [i.date] : []))).size,
    facets,
    groups,
    items: page,
    total: flat.length,
    nextOffset: end < flat.length ? end : null,
  };
}
