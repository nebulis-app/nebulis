/**
 * Library — what a processing-project archive holds.
 *
 * A processing tool (astroagent, or a person zipping a PixInsight/Siril
 * working folder) pushes one zip per run. Inside are the final image(s), a
 * processing log, process icons, sometimes a documentation page, and, when
 * the tool writes one, a stage-by-stage `report.json`. This module reads the
 * archive's central directory (see zipReader.ts, never unpacking it) and
 * answers what the object page shows: the finals, the report, the log text
 * and the file list.
 *
 * The report format is tool-neutral and versioned; it is documented in
 * docs/processing-report.md. Everything from the archive is data to display
 * as text: nothing here produces HTML, and the documentation page an archive
 * may carry is only listed for download.
 */
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import {
  readZipDirectory,
  readZipEntryHead,
  isReadableEntry,
  type ZipEntry,
} from './zipReader.js';
import {
  getAllProcessedImagesForObject,
  isFitsProcessedName,
  isRenderableProcessedName,
  processedResizeUrl,
  type ProcessedImageRecord,
} from './processed.js';

export const PROCESSING_REPORT_FORMAT = 'nebulis-processing-report';
export const PROCESSING_REPORT_VERSION = 1;

/** report.json past this is refused rather than parsed. A real report is a few KB. */
export const MAX_REPORT_BYTES = 1024 * 1024;
/** Only the head of a log is shown; the whole file stays one download away. */
export const MAX_LOG_BYTES = 256 * 1024;
/** An inline preview past this is offered as a download instead. */
export const MAX_PREVIEW_BYTES = 50 * 1024 * 1024;
const MAX_PATH_LENGTH = 1024;

// ─── Report schema (format version 1) ───────────────────────────────────────

const text = (max: number) => z.string().max(max);

const measurementSchema = z.object({
  label: text(200).min(1),
  value: z.union([z.number().finite(), text(200)]),
  unit: text(40).optional(),
});

const stageSchema = z.object({
  name: text(200).min(1),
  measurements: z.array(measurementSchema).max(200).default([]),
  proposal: text(20_000).optional(),
  // A closed set, so any tool's report reads the same on the object page.
  // The free-text reason goes in decisionNote.
  decision: z.enum(['accepted', 'rejected', 'adjusted', 'skipped']).optional(),
  decisionNote: text(20_000).optional(),
  preview: text(MAX_PATH_LENGTH).optional(),
});

const reportSchema = z.object({
  format: z.literal(PROCESSING_REPORT_FORMAT),
  version: z.literal(PROCESSING_REPORT_VERSION),
  tool: z.object({ name: text(100).min(1), version: text(50).optional() }),
  target: z.object({ name: text(200).min(1) }).optional(),
  createdAt: text(64).optional(),
  summary: text(20_000).optional(),
  stages: z.array(stageSchema).max(500).default([]),
  finals: z.array(z.object({ path: text(MAX_PATH_LENGTH).min(1), title: text(200).optional() })).max(100).default([]),
  log: text(MAX_PATH_LENGTH).optional(),
});

export type ProcessingReport = z.infer<typeof reportSchema>;

/** The report as the client gets it: stage previews resolved to archive
 *  paths, or null when the file is missing or not a safe image. */
export interface ProcessingReportView extends Omit<ProcessingReport, 'stages' | 'finals' | 'log'> {
  stages: (Omit<ProcessingReport['stages'][number], 'preview'> & { preview: string | null })[];
}

/**
 * Parse a report.json body. Returns the report, the reason it was refused, or `foreign` for a report.json that does
 * not declare this format: processing tools write their own report.json (astroagent does), and that file is not a
 * broken Nebulis report but someone else's, so it is listed as a plain file with no warning.
 */
export function parseProcessingReport(raw: string): { report: ProcessingReport } | { error: string } | { foreign: true } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { error: 'report.json is not valid JSON' };
  }
  // Answer "wrong version" plainly instead of listing every field a newer
  // format might have moved.
  const head = z.object({ format: z.unknown(), version: z.unknown() }).partial().safeParse(json);
  if (!head.success || head.data.format !== PROCESSING_REPORT_FORMAT) return { foreign: true };
  if (head.success && head.data.format === PROCESSING_REPORT_FORMAT
      && typeof head.data.version === 'number' && head.data.version !== PROCESSING_REPORT_VERSION) {
    return { error: `report.json is format version ${head.data.version}; this Nebulis reads version ${PROCESSING_REPORT_VERSION}` };
  }
  const parsed = reportSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? issue.path.join('.') : 'report';
    return { error: `report.json is not a valid processing report (${where}: ${issue?.message ?? 'invalid'})` };
  }
  return { report: parsed.data };
}

// ─── Entry names and kinds ──────────────────────────────────────────────────

/**
 * The entry name as a clean relative path, or null when it could point
 * outside the archive (absolute, drive letter, `..`), carries control
 * characters, or is absurdly long. Nothing here writes entries to disk, but
 * these names also become download filenames and report references, so a
 * hostile name is refused outright rather than trusted anywhere.
 */
export function safeEntryPath(name: string): string | null {
  if (!name || name.length > MAX_PATH_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  // Zips made on Windows sometimes use backslashes; treat them as separators
  // so `..\\x` is caught like `../x`.
  const p = name.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const segments = p.split('/');
  // A trailing slash (a directory entry) leaves one empty last segment.
  if (segments[segments.length - 1] === '') segments.pop();
  if (segments.length === 0) return null;
  if (segments.some(s => s === '' || s === '.' || s === '..')) return null;
  return segments.join('/');
}

// Only raster formats a browser decodes without running anything. SVG is
// left out on purpose: it can carry script.
const PREVIEW_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};
const IMAGE_EXT = new Set([...Object.keys(PREVIEW_MIME), 'tif', 'tiff', 'xisf', 'fits', 'fit', 'fts']);
const DOCUMENT_EXT = new Set(['html', 'htm', 'md', 'pdf']);
const TEXT_EXT = new Set(['log', 'txt']);

function extOf(p: string): string {
  const base = p.slice(p.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function baseName(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1);
}

function stemOf(p: string): string {
  const base = baseName(p);
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).toLowerCase();
}

/** MIME type for an inline preview, or null when the entry must only be downloaded. */
export function previewMimeType(p: string): string | null {
  return PREVIEW_MIME[extOf(p)] ?? null;
}

export type ArchiveEntryKind = 'image' | 'log' | 'report' | 'document' | 'other';

function kindOf(p: string): ArchiveEntryKind {
  const ext = extOf(p);
  if (baseName(p).toLowerCase() === 'report.json') return 'report';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (TEXT_EXT.has(ext)) return 'log';
  if (DOCUMENT_EXT.has(ext)) return 'document';
  return 'other';
}

// ─── Contents ───────────────────────────────────────────────────────────────

export interface ArchiveEntryView {
  path: string;
  size: number;
  kind: ArchiveEntryKind;
  /** The bytes can be served (not encrypted, stored or deflated). */
  readable: boolean;
  /** Safe to show inline as an image. */
  previewable: boolean;
}

export interface ArchiveFinalView {
  path: string;
  title: string | null;
  size: number;
  previewable: boolean;
  /** The object's processed image this final matches, by file name. */
  processedImage: { id: string; title: string; thumbUrl: string | null } | null;
}

export interface ArchiveContents {
  archiveId: string;
  entries: ArchiveEntryView[];
  /** Entries left out because their names are unsafe (see safeEntryPath). */
  skipped: number;
  /** The archive has more entries than are listed. */
  truncated: boolean;
  reportPath: string | null;
  report: ProcessingReportView | null;
  /** Why a report.json present in the archive was not shown. */
  reportError: string | null;
  finals: ArchiveFinalView[];
  /** Where the finals came from: the report, or the file-name convention. */
  finalsSource: 'report' | 'convention';
  log: { path: string; text: string; size: number; truncated: boolean } | null;
  documents: string[];
}

interface SafeEntry { path: string; entry: ZipEntry }

// Listing a large archive costs a few reads, but the object page asks for the
// listing and then one request per preview, each needing the directory. A
// small cache keyed on the file's identity keeps that to one read.
const directoryCache = new Map<string, { key: string; entries: SafeEntry[]; skipped: number; truncated: boolean }>();
const DIRECTORY_CACHE_SIZE = 8;

async function listSafeEntries(filePath: string): Promise<{ entries: SafeEntry[]; skipped: number; truncated: boolean }> {
  const stat = await fs.promises.stat(filePath);
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = directoryCache.get(filePath);
  if (cached && cached.key === key) return cached;

  const dir = await readZipDirectory(filePath);
  const entries: SafeEntry[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const entry of dir.entries) {
    const p = safeEntryPath(entry.name);
    if (!p) { skipped++; continue; }
    // A second entry under the same name would make "which one did the
    // user download" ambiguous; the first wins, as most unzip tools do.
    if (entry.isDirectory || seen.has(p)) continue;
    seen.add(p);
    entries.push({ path: p, entry });
  }
  const value = { key, entries, skipped, truncated: dir.truncated };
  directoryCache.delete(filePath);
  directoryCache.set(filePath, value);
  if (directoryCache.size > DIRECTORY_CACHE_SIZE) {
    const oldest = directoryCache.keys().next().value;
    if (oldest !== undefined) directoryCache.delete(oldest);
  }
  return value;
}

/** Find one entry by its listed path, for streaming. Null when absent. */
export async function findArchiveEntry(filePath: string, entryPath: string): Promise<ZipEntry | null> {
  const p = safeEntryPath(entryPath);
  if (!p) return null;
  const { entries } = await listSafeEntries(filePath);
  return entries.find(e => e.path === p)?.entry ?? null;
}

function depth(p: string): number {
  return p.split('/').length;
}

/** A report path, relative to the report's own folder, as an archive path. */
function resolveReportPath(baseDir: string, ref: string): string | null {
  const joined = path.posix.normalize(`${baseDir}${ref.replace(/\\/g, '/')}`);
  return safeEntryPath(joined);
}

// Without a report, a final is an image under a folder named `final` or
// `finals`, or one whose name carries `final` as its own word
// (`M31_final.tif`, `final-HOO.xisf`), so `finalize_notes.png` does not count.
const FINAL_DIR = /^finals?$/i;
const FINAL_WORD = /(^|[_\-. ])final([_\-. ]|$)/i;

function isConventionFinal(p: string): boolean {
  if (kindOf(p) !== 'image') return false;
  const segments = p.split('/');
  if (segments.slice(0, -1).some(s => FINAL_DIR.test(s))) return true;
  return FINAL_WORD.test(stemOf(p));
}

function processedThumb(img: ProcessedImageRecord): string | null {
  if (isFitsProcessedName(img.filename)) return img.thumbUrl;
  if (isRenderableProcessedName(img.filename)) return processedResizeUrl(img.path, img.uploadedAt, 400);
  return null;
}

/** The processed image a final matches: same file name first, then same
 *  name without extension (a TIFF final exported as the JPEG uploaded). */
function matchProcessed(finalPath: string, images: ProcessedImageRecord[]): ProcessedImageRecord | null {
  const name = baseName(finalPath).toLowerCase();
  const stem = stemOf(finalPath);
  return images.find(i => i.originalName.toLowerCase() === name || i.filename.toLowerCase() === name)
    ?? images.find(i => stemOf(i.originalName) === stem || stemOf(i.filename) === stem)
    ?? null;
}

/** Describe what a processing archive holds, reading only its central
 *  directory plus report.json and the head of its log. */
export async function readArchiveContents(archiveId: string, objectId: string, filePath: string): Promise<ArchiveContents> {
  const { entries, skipped, truncated } = await listSafeEntries(filePath);
  const byPath = new Map(entries.map(e => [e.path, e.entry]));

  // The shallowest report.json in this format: a zipped folder puts everything under one top-level directory, so the
  // report is rarely at the very root, and a tool's own report.json (another format) is passed over, not refused.
  const reportCandidates = entries
    .filter(e => baseName(e.path).toLowerCase() === 'report.json')
    .sort((a, b) => depth(a.path) - depth(b.path));

  let report: ProcessingReport | null = null;
  let reportError: string | null = null;
  let reportPath: string | null = null;
  for (const candidate of reportCandidates) {
    // Unreadable or oversized: whose format it is cannot be told, so say why rather than guess.
    if (candidate.entry.size > MAX_REPORT_BYTES) {
      reportError = 'report.json is larger than 1 MB';
    } else if (!isReadableEntry(candidate.entry)) {
      reportError = 'report.json cannot be read (encrypted or unsupported compression)';
    } else {
      try {
        const { data } = await readZipEntryHead(filePath, candidate.entry, MAX_REPORT_BYTES);
        const parsed = parseProcessingReport(data.toString('utf8'));
        if ('foreign' in parsed) continue;
        if ('report' in parsed) report = parsed.report;
        else reportError = parsed.error;
      } catch {
        // A damaged entry: say so, and still list the rest of the archive.
        reportError = 'report.json could not be read from the archive';
      }
    }
    reportPath = candidate.path;
    break;
  }
  const reportDir = reportPath && reportPath.includes('/') ? reportPath.slice(0, reportPath.lastIndexOf('/') + 1) : '';

  const refer = (ref: string | undefined): string | null => {
    if (!ref) return null;
    const p = resolveReportPath(reportDir, ref);
    return p && byPath.has(p) ? p : null;
  };

  const images = getAllProcessedImagesForObject(objectId);
  const finalView = (p: string, title: string | null): ArchiveFinalView => {
    const entry = byPath.get(p)!;
    const match = matchProcessed(p, images);
    return {
      path: p,
      title,
      size: entry.size,
      previewable: previewMimeType(p) !== null && isReadableEntry(entry) && entry.size <= MAX_PREVIEW_BYTES,
      processedImage: match ? { id: match.id, title: match.title || match.originalName, thumbUrl: processedThumb(match) } : null,
    };
  };

  let finals: ArchiveFinalView[] = [];
  let finalsSource: ArchiveContents['finalsSource'] = 'convention';
  if (report && report.finals.length > 0) {
    finalsSource = 'report';
    for (const f of report.finals) {
      const p = refer(f.path);
      if (p && !finals.some(x => x.path === p)) finals.push(finalView(p, f.title ?? null));
    }
  } else {
    finals = entries.filter(e => isConventionFinal(e.path)).map(e => finalView(e.path, null));
  }

  // The report's log when it names one; otherwise the shallowest *.log,
  // preferring one called "processing".
  let logPath = report ? refer(report.log) : null;
  if (!logPath) {
    const logs = entries.filter(e => extOf(e.path) === 'log')
      .sort((a, b) => {
        const pa = /processing/i.test(baseName(a.path)) ? 0 : 1;
        const pb = /processing/i.test(baseName(b.path)) ? 0 : 1;
        return pa - pb || depth(a.path) - depth(b.path) || a.path.localeCompare(b.path);
      });
    logPath = logs[0]?.path ?? null;
  }
  let log: ArchiveContents['log'] = null;
  const logEntry = logPath ? byPath.get(logPath) : undefined;
  if (logPath && logEntry && isReadableEntry(logEntry)) {
    try {
      const { data, truncated: logTruncated } = await readZipEntryHead(filePath, logEntry, MAX_LOG_BYTES);
      log = { path: logPath, text: data.toString('utf8'), size: logEntry.size, truncated: logTruncated };
    } catch {
      // A damaged log entry should not hide the rest of the archive; it is
      // still in the file list.
    }
  }

  const reportView: ProcessingReportView | null = report
    ? {
      format: report.format,
      version: report.version,
      tool: report.tool,
      target: report.target,
      createdAt: report.createdAt,
      summary: report.summary,
      stages: report.stages.map(s => {
        const p = refer(s.preview);
        const entry = p ? byPath.get(p) : undefined;
        const safe = p && entry && previewMimeType(p) && isReadableEntry(entry) && entry.size <= MAX_PREVIEW_BYTES;
        return { ...s, preview: safe ? p : null };
      }),
    }
    : null;

  return {
    archiveId,
    entries: entries.map(({ path: p, entry }) => ({
      path: p,
      size: entry.size,
      kind: kindOf(p) === 'report' && p !== reportPath ? 'other' : kindOf(p),
      readable: isReadableEntry(entry),
      previewable: previewMimeType(p) !== null && isReadableEntry(entry) && entry.size <= MAX_PREVIEW_BYTES,
    })),
    skipped,
    truncated,
    reportPath,
    report: reportView,
    reportError,
    finals,
    finalsSource,
    log,
    documents: entries.filter(e => kindOf(e.path) === 'document').map(e => e.path),
  };
}
