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
import { stmts } from './objects.js';
import { getLocalFiles } from './observations.js';
import { isEmptyFits } from '../fitsIntegrity.js';
import { getAllProcessedImagesForObject, processedResizeUrl, type ProcessedImageRecord } from './processed.js';
import { pictureOrigins } from './pictureOrigins.js';
import { ownerKeysWithVersions } from './imageVersions.js';
import { getProjectArchivesForObject, type ProjectArchiveRecord } from './projectArchives.js';
import { getLibraryFilesForObject, sessionDateForRow } from './libraryFiles.js';
import { getFilterAliasMap, normalizeFilterName, NO_FILTER } from './integration.js';
import { objectNights, type NightRecord } from './nightRecord.js';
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
  /** Finished pictures only: the time in the stack it was made from, and the project it is the final picture of. Null when unknown. */
  integrationSec?: number | null;
  finalOf?: { id: string; name: string } | null;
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
  /** Where `frames` and `integrationSec` come from: the sub-frames themselves, or the telescope's own record of the
   *  night (its sidecar, else the frame count and exposure in its stacks' names) when that is the longer one. Null when
   *  neither is known. */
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
    const deleted = new Set(stmts.getDeletedSessions.all(objectId).map(r => r.date));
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
      if (date && deleted.has(date)) continue; // a deleted night stays deleted, even if its files could not be removed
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

    const pictures = getAllProcessedImagesForObject(objectId);
    const origins = pictureOrigins(objectId, pictures);
    for (const p of pictures) {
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
        integrationSec: origins.get(p.id)?.integrationSec ?? null,
        finalOf: origins.get(p.id)?.project ?? null,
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

function bump<K>(m: Map<K, number>, k: K): void {
  m.set(k, (m.get(k) ?? 0) + 1);
}

function cmpTime(a: MediaItem, b: MediaItem): number {
  return (a.capturedAt ?? '').localeCompare(b.capturedAt ?? '') || a.name.localeCompare(b.name);
}

/** The night records of the listed objects, by `objectId|night` (nightRecord.ts). */
export type NightRecords = ReadonlyMap<string, NightRecord>;

export async function nightRecords(objectIds: readonly string[]): Promise<NightRecords> {
  const out = new Map<string, NightRecord>();
  for (const objectId of objectIds) {
    for (const night of await objectNights(objectId)) out.set(`${objectId}|${night.night}`, night);
  }
  return out;
}

interface GroupFigures { frames: number; exposure: string | null; integration: number; integrationSource: MediaGroup['integrationSource'] }

/** One exposure setting of a night, with the frames a group shows for it. */
interface Share { exposureSec: number | null; frames: number; sec: number; stacks: boolean }

const recordKey = (i: MediaItem): string => `${i.objectId}|${i.date ?? 'unknown'}`;

/** Which part of a night the list is narrowed to. */
interface Narrowed { here: boolean; telescope?: string | null; filter?: string }

/** Frames, time and exposures of one object's night, read from its record. The Sub-frames tab shows what is here, every
 *  other list what was shot. */
function sharesOf(record: NightRecord, narrowed: Narrowed): Share[] {
  const wanted = (p: { telescopeId: string | null; filter: string | null }): boolean =>
    // A night with a file that names no telescope is judged as one, so it belongs to each of them.
    (narrowed.telescope === undefined || p.telescopeId === narrowed.telescope || p.telescopeId === null)
    && (narrowed.filter === undefined || (p.filter ?? NO_FILTER) === narrowed.filter);
  const out = record.settings.filter(wanted).map((s): Share => ({
    exposureSec: s.exposureSec,
    frames: narrowed.here ? s.hereFrames : s.shotFrames,
    sec: narrowed.here ? s.hereSec : s.shotSec,
    stacks: !narrowed.here && s.shotSec > s.hereSec,
  })).filter(s => s.frames > 0);
  // The parts are what every page adds up. Where a night has more sub-frames than its record says, or a filter of its
  // own, the settings can be a few frames off: the difference goes with the first one.
  const parts = record.parts.filter(wanted);
  const frames = parts.reduce((n, p) => n + (narrowed.here ? p.hereFrames : p.shotFrames), 0);
  const sec = parts.reduce((n, p) => n + (narrowed.here ? p.hereSec : p.shotSec), 0);
  const first = out[0];
  if (first) {
    first.frames += frames - out.reduce((n, s) => n + s.frames, 0);
    first.sec += sec - out.reduce((n, s) => n + s.sec, 0);
  }
  return out;
}

/** The figures of a group from the shares it holds. An exposure is named when it is the only one. */
function figuresOf(shares: readonly Share[], items: readonly MediaItem[]): GroupFigures {
  const integration = shares.reduce((n, s) => n + s.sec, 0);
  const exposures = new Set(shares.map(s => s.exposureSec));
  const only = exposures.size === 1 ? shares[0]!.exposureSec : null;
  return {
    frames: shares.reduce((n, s) => n + s.frames, 0),
    exposure: only === null ? null : items.find(i => parseExposureSeconds(i.exposure) === only)?.exposure ?? `${only}s`,
    integration,
    integrationSource: integration <= 0 ? null : shares.some(s => s.stacks) ? 'stacks' : 'subs',
  };
}

/**
 * The figures of every group. Each object's night is read once from its record and given to the group that shows it, so
 * the groups of a list add up to what the object page counts. A night listed by exposure is divided by the record's own
 * settings; one that no file here carries goes with the files that name no exposure.
 */
function groupFigures(buckets: ReadonlyMap<string, MediaItem[]>, q: MediaQuery, records: NightRecords): Map<string, GroupFigures> {
  const filterName = (raw: string) => normalizeFilterName(raw, getFilterAliasMap());
  const narrowed: Narrowed = {
    here: q.kind === 'sub',
    ...(q.telescope ? { telescope: q.telescope } : {}),
    ...(q.filter ? { filter: filterName(q.filter) } : {}),
  };
  const shares = new Map([...buckets.keys()].map(key => [key, [] as Share[]]));
  /** The groups that show something of an object's night. */
  const holders = new Map<string, Map<string, MediaItem[]>>();
  for (const [key, items] of buckets) {
    if (key === GROUP_ACROSS || key === GROUP_PROJECTS) continue;
    for (const i of items) {
      const groups = holders.get(recordKey(i)) ?? new Map<string, MediaItem[]>();
      holders.set(recordKey(i), groups);
      groups.set(key, [...(groups.get(key) ?? []), i]);
    }
  }

  for (const [night, groups] of holders) {
    const record = records.get(night);
    if (!record) continue;
    const give = (key: string, given: readonly Share[]) => shares.get(key)!.push(...given);
    if (q.group === 'observation') {
      const all = [...groups];
      const rest = all.find(([, items]) => items.every(i => !i.exposure)) ?? all[0]!;
      for (const share of sharesOf(record, narrowed)) {
        const own = all.find(([, items]) => items.some(i => parseExposureSeconds(i.exposure) === share.exposureSec));
        give((own ?? rest)[0], [share]);
      }
      continue;
    }
    const keys = [...groups.keys()];
    const holding = (own: string | undefined): string => own ?? (groups.has(GROUP_NONE) ? GROUP_NONE : keys[0]!);
    if (q.group === 'telescope' && !q.telescope) {
      for (const id of new Set(record.parts.map(p => p.telescopeId))) {
        give(holding(keys.find(k => k === id)), sharesOf(record, { ...narrowed, telescope: id }));
      }
    } else if (q.group === 'filter' && !q.filter) {
      for (const filter of new Set(record.parts.map(p => p.filter ?? NO_FILTER))) {
        give(holding(keys.find(k => k !== GROUP_NONE && filterName(k) === filter)), sharesOf(record, { ...narrowed, filter }));
      }
    } else if (q.group === 'type') {
      for (const key of keys) if (key === 'sub' || key === 'telescope') give(key, sharesOf(record, { ...narrowed, here: key === 'sub' }));
    } else if (q.group !== 'panel') {
      give(keys[0]!, sharesOf(record, narrowed));
    }
  }

  return new Map([...buckets].map(([key, items]) => {
    if (q.group !== 'panel') return [key, figuresOf(shares.get(key)!, items)];
    // A panel is part of a night, which the record does not divide: its sub-frames as their names say.
    const subs = items.filter(i => i.kind === 'sub');
    return [key, figuresOf(subs.map(i => {
      const exposureSec = parseExposureSeconds(i.exposure);
      const frames = i.frameCount ?? 1;
      return { exposureSec, frames, sec: frames * (exposureSec ?? 0), stacks: false };
    }), subs)];
  }));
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

  const figures = groupFigures(buckets, q, records);
  const inGroupDir = q.sort === 'oldest' || q.sort === 'time' ? 1 : -1;
  for (const key of keys) {
    const bucket = buckets.get(key);
    if (!bucket) continue; // unreachable: `keys` is built from `buckets`
    bucket.sort((a, b) => KIND_ORDER[listedKind(a, q)] - KIND_ORDER[listedKind(b, q)] || inGroupDir * cmpTime(a, b));

    const subs = bucket.filter(i => i.kind === 'sub');
    const first = bucket[0];
    const date = q.group === 'night' && /^\d{4}-\d{2}-\d{2}$/.test(key) ? key
      : q.group === 'observation' && /^\d{4}-\d{2}-\d{2}\|/.test(key) ? key.slice(0, 10) : null;
    const { frames, exposure, integration, integrationSource } = figures.get(key)!;
    groups.push({
      key,
      label: key === GROUP_ACROSS ? 'across'
        : key === GROUP_PROJECTS ? 'projects'
        : key === GROUP_NONE || key === 'all' ? 'none'
        : q.group === 'telescope' ? (first.telescope?.name ?? key)
        : key,
      date,
      telescope: q.group === 'telescope' ? first.telescope : null,
      // An empty FITS is still listed, so it can be seen and deleted, but it is not a picture. A sub-frame stays in the
      // count: the list of a night's frames is how one is found.
      count: bucket.filter(i => i.kind === 'sub' || !isEmptyFits(i.name, i)).length,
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
    // A finished picture makes no night of its own: its date counts only when something was shot then.
    nightCount: new Set(all.flatMap(i => (i.date && (i.kind !== 'processed' || records.has(recordKey(i))) ? [i.date] : []))).size,
    facets,
    groups,
    items: page,
    total: flat.length,
    nextOffset: end < flat.length ? end : null,
  };
}
