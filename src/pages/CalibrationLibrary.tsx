/**
 * Calibration Library — browses every bias/dark/flat/flat-dark frame Nebulis
 * has archived from a telescope or a folder-import run (see
 * server/lib/library/calibrationScan.ts). These frames are never library
 * objects (a dark frame is not an observation of anything in the sky — see
 * archiveFolders.ts), so unlike every other nav section this one reads
 * straight off disk rather than the library database, and there is nothing
 * to import/edit here: it is a browser, not an editor.
 *
 * Frames are organized by capture settings (exposure, binning, gain, TEC/
 * sensor temperature) rather than by raw folder name — that is the grouping
 * that actually matters for matching calibration frames to lights in Siril/
 * PixInsight, and it works even when the source folder gives no hint at all
 * (a live ASIAIR sync's flat `Plan/Dark/` has no per-setting subfolders).
 * Each settings group downloads as one ZIP bundle, ready to hand to a
 * stacking app.
 *
 * Route: /calibrations
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Tip } from '../components/ui/Tip';
import { AlertCircle, Aperture, ChevronRight, Download, File, Link2, Loader2, RotateCw, Telescope, Trash2, X } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import {
  getCalibrationLibrary,
  requestCalibrationBundleUrl,
  detachCalibrationBundle,
  deleteCalibrationBundle,
  type CalibrationFrameInfo,
  type CalibrationFrameType,
  type CalibrationGroup,
  type CalibrationSettingsGroup,
} from '../lib/api/library';
import { listTelescopes } from '../lib/api/telescopes';
import {
  ALL_SCOPES,
  buildScopeOptions,
  filterByScope,
  resolveScope,
  scopeValueOf,
} from '../lib/calibrationScope';
import { formatBytes } from '../lib/utils';
import { formatDate } from '../lib/formatLocale';
import { Sec } from '../components/settings/SettingsUI';
import { calibrationRowKey } from '../lib/nightCalibration';
import { CalibrationHeader } from '../components/library/CalibrationHeader';
import { Select } from '../components/ui/Select';
import { AttachCalibrationModal } from '../components/AttachCalibrationModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { CalibrationNeedsCard } from '../components/calibrations/CalibrationNeedsCard';
import { calibrationExpiry } from '../lib/calibrationExpiry';

/** Only flats and their matching flat-darks are session-specific enough to
 *  need attaching to an object at all — bias/darks stay valid across
 *  sessions on a cooled camera and stay in the shared calibration pool. See
 *  server/lib/library/calibrationAttachments.ts. */
function isAttachableType(type: CalibrationFrameType): boolean {
  return type === 'flat' || type === 'flatDark';
}

/** Only bias/darks age out (Settings → Telescopes → "Dark/bias validity"), so only they show a validity status. See
 *  calibrationScan.ts's isExpiredCalibration. Every type can be deleted. */
function isAgingType(type: CalibrationFrameType): boolean {
  return type === 'bias' || type === 'dark';
}

/** A bundle's real type for attach/delete purposes — its own resolved
 *  `frameType` (only ever set within a `mixed` CALI_FRAME group, one of its
 *  bias/dark/flat subfolders) falling back to the group's own type
 *  everywhere else. Mirrors server/lib/library/calibrationScan.ts's
 *  `resolveFrameType` exactly — a `mixed` group's own bundles can each be a
 *  different real type, so attach/delete eligibility (and the Status column)
 *  must be checked per row, not once for the whole group. */
function resolveRowType(group: CalibrationGroup, set: CalibrationSettingsGroup): CalibrationFrameType {
  return group.type === 'mixed' ? (set.frameType ?? 'mixed') : group.type;
}

/** Rendered top-to-bottom, mirroring a real calibration workflow: bias first
 *  (used to derive the others' noise floor), then darks, then flats and their
 *  matching flat-darks, with Dwarf's blended folder last since it isn't one
 *  type. */
const TYPE_ORDER: CalibrationFrameType[] = ['bias', 'dark', 'flat', 'flatDark', 'mixed'];

/** A dark or bias set's validity: days left (amber in the last two weeks), or how long ago it expired, with the date
 *  in the tip. An older server sends no `expiresAt`: then only Valid or Expired, as before. */
function ExpiryStatus({ set, isDark, t }: { set: CalibrationSettingsGroup; isDark: boolean; t: TFunction }) {
  const expiry = calibrationExpiry(set.expiresAt);
  const date = expiry ? formatDate(expiry.expiresAt, { dateStyle: 'long' }) : '';
  const until = !expiry ? '' : ` ${expiry.state === 'expired' ? t('calibrations.status.expiredOn', { date }) : t('calibrations.status.until', { date })}`;
  const tone = { amber: isDark ? 'text-amber-400' : 'text-amber-700', emerald: isDark ? 'text-emerald-400' : 'text-emerald-700', slate: isDark ? 'text-slate-500' : 'text-slate-400' };
  const dot = { amber: 'bg-amber-500', emerald: 'bg-emerald-500', slate: 'bg-slate-500' };
  const badge = (color: keyof typeof tone, label: string, tip: string) => (
    <Tip text={tip} describe={false} className="inline-flex">
      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${tone[color]}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${dot[color]}`} aria-hidden="true" />
        {label}
      </span>
    </Tip>
  );
  if (set.isExpired || expiry?.state === 'expired') {
    const label = expiry?.state === 'expired'
      ? (expiry.daysAgo === 0 ? t('calibrations.status.expiredToday') : t('calibrations.status.expiredAgo', { count: expiry.daysAgo }))
      : t('calibrations.status.expired');
    return badge('amber', label, t('calibrations.status.expiredTitle') + until);
  }
  if (expiry?.state === 'soon') return badge('amber', t('calibrations.status.expiresIn', { count: expiry.daysLeft }), t('calibrations.status.validTitle') + until);
  if (expiry?.state === 'valid') return badge('emerald', t('calibrations.status.daysLeft', { count: expiry.daysLeft }), t('calibrations.status.validTitle') + until);
  if (set.capturedAt) return badge('emerald', t('calibrations.status.valid'), t('calibrations.status.validTitle'));
  return badge('slate', t('calibrations.status.unknown'), t('calibrations.status.unknownTitle'));
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '–';
  return formatDate(new Date(iso), {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function formatExposure(v: number | null): string {
  if (v === null) return '–';
  return v < 1 ? `${Math.round(v * 1000)}ms` : `${v}s`;
}

function formatBinning(v: number | null): string {
  return v === null ? '–' : `${v}×${v}`;
}

function formatGain(v: number | null): string {
  return v === null ? '–' : String(v);
}

/** Rounded to the nearest whole degree for display: `set.sensorTempC` is a
 *  bundle's own mean (see calibrationScan.ts's TEC clustering), not
 *  necessarily any single frame's exact reading, so showing it to a decimal
 *  place reads as more precise than it is. A per-file reading in the
 *  expanded row below stays exact — see frameInfoSummary. */
function formatTemp(v: number | null): string {
  return v === null ? '–' : `${Math.round(v)}°C`;
}

/** A camera angle on a rotator, to the tenth of a degree the ASIAIR writes. */
function formatAngle(v: number): string {
  return `${v}°`;
}

/** The bundle's settings on one line, for the attach and delete dialogs. */
function bundleLabel(group: CalibrationGroup, set: CalibrationSettingsGroup): string {
  const parts = [group.typeLabel, formatExposure(set.exposureSec), formatBinning(set.binning), `gain ${formatGain(set.gain)}`, formatTemp(set.sensorTempC)];
  if (set.cameraAngleDeg != null) parts.push(formatAngle(set.cameraAngleDeg));
  return parts.join(' · ');
}

/** The delete dialog's text: what goes, and the objects a flat set is attached to, which lose it. */
function deleteMessage(t: TFunction, group: CalibrationGroup, set: CalibrationSettingsGroup): string {
  const message = t('calibrations.delete.confirmMessage', { count: set.fileCount, size: formatBytes(set.bytes), bundle: bundleLabel(group, set) });
  const attachments = set.attachments ?? [];
  if (attachments.length === 0) return message;
  const objects = [...new Set(attachments.map(a => (a.date ? `${a.objectName} (${a.date})` : a.objectName)))].join(', ');
  return `${message}\n\n${t('calibrations.delete.confirmAttached', { count: attachments.length, objects })}`;
}

/** `cam_0` -> `Cam 0` — Dwarf 3 only, see CalibrationSettingsGroup.camera. */
function formatCamera(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /^cam_(\d+)$/i.exec(v);
  return m ? `Cam ${m[1]}` : v;
}

/** A short "5.0s · Bin1 · gain100 · -8.0°C" line from parsed filename
 *  metadata, omitting whichever fields weren't recognized rather than
 *  showing a placeholder for each. These are camera-setting tokens, not
 *  prose, so they are not run through t() — "Bin1"/"gain100" read the same
 *  in every language. */
function frameInfoSummary(info: CalibrationFrameInfo | null): string | null {
  if (!info) return null;
  const parts: string[] = [];
  const camera = formatCamera(info.camera);
  if (camera) parts.push(camera);
  if (info.exposureSec !== undefined) parts.push(formatExposure(info.exposureSec));
  if (info.binning !== undefined) parts.push(`Bin${info.binning}`);
  if (info.gain !== undefined) parts.push(`gain${info.gain}`);
  if (info.sensorTempC !== undefined) parts.push(`${info.sensorTempC}°C`);
  if (info.cameraAngleDeg !== undefined) parts.push(formatAngle(info.cameraAngleDeg));
  return parts.length > 0 ? parts.join(' · ') : null;
}

function rowKeyFor(group: CalibrationGroup, set: CalibrationSettingsGroup): string {
  return calibrationRowKey(group.scope, group.folderName, set.key);
}

/** The element id of a bundle's row, and of a frame type's section, for scrolling to them. */
const rowElementId = (rowKey: string) => `calibration-row-${rowKey}`;
const typeElementId = (type: string) => `calibration-type-${type}`;

function SettingsGroupTable({
  group,
  isDark,
  expanded,
  onToggle,
  onDownload,
  downloadingKey,
  onAttach,
  onDetach,
  detachingId,
  onDeleteRequest,
  deletingKey,
  highlighted,
}: {
  group: CalibrationGroup;
  isDark: boolean;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  onDownload: (group: CalibrationGroup, set: CalibrationSettingsGroup) => void;
  downloadingKey: string | null;
  onAttach: (group: CalibrationGroup, set: CalibrationSettingsGroup) => void;
  onDetach: (attachmentId: string) => void;
  detachingId: string | null;
  onDeleteRequest: (group: CalibrationGroup, set: CalibrationSettingsGroup) => void;
  deletingKey: string | null;
  /** The row a link opened the page on. */
  highlighted: string | null;
}) {
  const { t } = useTranslation('library');
  const borderClass = isDark ? 'border-slate-800' : 'border-slate-100';
  const headClass = `text-left font-medium px-4 py-2.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`;
  // A non-mixed group is uniformly one type, so every row agrees — but a
  // Dwarf `mixed` (CALI_FRAME) group blends bias/dark/flat rows together, so
  // whether to show these columns AT ALL depends on whether ANY row in the
  // group qualifies; which row actually gets content in them is decided
  // per-row below via resolveRowType.
  const showAttachedToColumn = group.settingsGroups.some(set => isAttachableType(resolveRowType(group, set)));
  const showStatusColumn = group.settingsGroups.some(set => isAgingType(resolveRowType(group, set)));

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className={isDark ? 'bg-slate-800/60' : 'bg-slate-50'}>
            <th className={headClass}>{t('calibrations.table.exposure')}</th>
            <th className={headClass}>{t('calibrations.table.bin')}</th>
            <th className={headClass}>{t('calibrations.table.gain')}</th>
            <th className={headClass}>{t('calibrations.table.tec')}</th>
            <th className={headClass}>{t('calibrations.table.frames')}</th>
            <th className={headClass}>{t('calibrations.table.size')}</th>
            <th className={headClass}>{t('calibrations.table.modified')}</th>
            {showAttachedToColumn && <th className={headClass}>{t('calibrations.table.attachedTo')}</th>}
            {showStatusColumn && <th className={headClass}>{t('calibrations.table.status')}</th>}
            <th className={headClass} aria-label={t('calibrations.table.actionsLabel')} />
          </tr>
        </thead>
        <tbody>
          {group.settingsGroups.map(set => {
            const key = rowKeyFor(group, set);
            const isOpen = expanded.has(key);
            const isDownloading = downloadingKey === key;
            const isDeleting = deletingKey === key;
            const rowType = resolveRowType(group, set);
            const rowAttachable = isAttachableType(rowType);
            const rowAges = isAgingType(rowType);
            // Frames read from a linked folder are the user's own files: never offered for deletion.
            const rowDeletable = !group.linked;
            return (
              <Fragment key={key}>
                <tr
                  id={rowElementId(key)}
                  onClick={() => onToggle(key)}
                  className={`scroll-mt-24 cursor-pointer transition-colors border-t ${borderClass} ${
                    highlighted === key ? 'ring-2 ring-inset ring-accent-500' : ''
                  } ${
                    isDark ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50'
                  }`}
                >
                  <td className={`px-4 py-3 font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                    <div className="flex items-center gap-2">
                      <ChevronRight className={`w-3.5 h-3.5 shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''} ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
                      {formatExposure(set.exposureSec)}
                      {set.frameType !== null && (
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded-lg text-[0.625rem] font-semibold uppercase tracking-wide ${
                            isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {t(`calibrations.frameType.${set.frameType}`)}
                        </span>
                      )}
                      {set.camera !== null && (
                        <Tip text={t('calibrations.table.cameraTitle')} describe={false} className="inline-flex">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[0.625rem] font-semibold uppercase tracking-wide ${
                              isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            <Aperture className="w-2.5 h-2.5" />
                            {formatCamera(set.camera)}
                          </span>
                        </Tip>
                      )}
                      {set.cameraAngleDeg != null && (
                        <Tip text={t('calibrations.table.angleTitle')} describe={false} className="inline-flex">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[0.625rem] font-semibold tracking-wide tabular-nums ${
                              isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            <RotateCw className="w-2.5 h-2.5" />
                            {formatAngle(set.cameraAngleDeg)}
                          </span>
                        </Tip>
                      )}
                    </div>
                  </td>
                  <td className={`px-4 py-3 tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{formatBinning(set.binning)}</td>
                  <td className={`px-4 py-3 tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{formatGain(set.gain)}</td>
                  <td className={`px-4 py-3 tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{formatTemp(set.sensorTempC)}</td>
                  <td className={`px-4 py-3 tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{set.fileCount}</td>
                  <td className={`px-4 py-3 tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{formatBytes(set.bytes)}</td>
                  <td className={`px-4 py-3 whitespace-nowrap ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{formatDateTime(set.modifiedAt)}</td>
                  {showAttachedToColumn && (
                    <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                      {rowAttachable ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(set.attachments ?? []).map(a => (
                            <span
                              key={a.id}
                              title={a.date ? t('calibrations.attachment.sessionTitle', { date: a.date }) : t('calibrations.attachment.everySessionTitle')}
                              className={`inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-full text-xs font-medium ${
                                isDark ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              <span className="truncate max-w-[9rem]">{a.objectName}{a.date ? ` · ${a.date}` : ''}</span>
                              <Tip text={t('calibrations.attachment.detach')} describe={false} className="inline-flex shrink-0">
                                <button
                                  type="button"
                                  onClick={() => onDetach(a.id)}
                                  disabled={detachingId === a.id}
                                  aria-label={t('calibrations.attachment.detach')}
                                  className={`p-0.5 rounded-full transition disabled:opacity-40 ${isDark ? 'hover:bg-emerald-500/20' : 'hover:bg-emerald-100'}`}
                                >
                                  {detachingId === a.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3" />}
                                </button>
                              </Tip>
                            </span>
                          ))}
                          <Tip text={t('calibrations.attachment.attachToObject')} describe={false} className="inline-flex">
                            <button
                              type="button"
                              onClick={() => onAttach(group, set)}
                              aria-label={t('calibrations.attachment.attachToObject')}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium transition ${
                                isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
                              }`}
                            >
                              <Link2 className="w-3 h-3" />
                              {(set.attachments ?? []).length === 0 ? t('calibrations.attachment.attach') : ''}
                            </button>
                          </Tip>
                        </div>
                      ) : null}
                    </td>
                  )}
                  {showStatusColumn && (
                    <td className="px-4 py-3">
                      {!rowAges ? null : <ExpiryStatus set={set} isDark={isDark} t={t} />}
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <Tip text={t('calibrations.actions.downloadZip')} describe={false} className="inline-flex">
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); onDownload(group, set); }}
                          disabled={isDownloading}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                            isDark
                              ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                              : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                          }`}
                        >
                          {isDownloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                          <span className="hidden sm:inline">{t('calibrations.actions.zip')}</span>
                        </button>
                      </Tip>
                      {rowDeletable && (
                        <Tip text={t('calibrations.actions.delete')} describe={false} className="inline-flex">
                          <button
                            type="button"
                            onClick={e => { e.stopPropagation(); onDeleteRequest(group, set); }}
                            disabled={isDeleting}
                            aria-label={t('calibrations.actions.delete')}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                              isDark
                                ? 'text-slate-500 hover:bg-red-500/10 hover:text-red-400'
                                : 'text-slate-400 hover:bg-red-50 hover:text-red-700'
                            }`}
                          >
                            {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          </button>
                        </Tip>
                      )}
                    </div>
                  </td>
                </tr>
                {isOpen && set.files.map(file => (
                  <tr key={`${key}/${file.name}`} className={`border-t ${borderClass} ${isDark ? 'bg-slate-900/40' : 'bg-slate-50/60'}`}>
                    <td colSpan={4} className={`px-4 py-2 pl-11 font-mono text-xs truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      <div className="flex items-center gap-2">
                        <File className="w-3.5 h-3.5 shrink-0 opacity-60" />
                        <span className="truncate" title={file.path}>{file.name}</span>
                      </div>
                    </td>
                    <td className={`px-4 py-2 text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                      {frameInfoSummary(file.info) ?? '–'}
                    </td>
                    <td className={`px-4 py-2 text-xs tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{formatBytes(file.size)}</td>
                    <td className={`px-4 py-2 text-xs whitespace-nowrap ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{formatDateTime(file.modifiedAt)}</td>
                    {showAttachedToColumn && <td />}
                    {showStatusColumn && <td />}
                    <td />
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function CalibrationLibrary() {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['calibration-library'],
    queryFn: getCalibrationLibrary,
    staleTime: 60_000,
  });
  const groups = useMemo(() => data?.groups ?? [], [data]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [attachTarget, setAttachTarget] = useState<{ group: CalibrationGroup; set: CalibrationSettingsGroup } | null>(null);
  const [detachingId, setDetachingId] = useState<string | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ group: CalibrationGroup; set: CalibrationSettingsGroup } | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Frames are stored per telescope, so the page offers a scope filter once
  // there is more than one scope to choose from. The selection lives in
  // `?scope=` so Settings → Telescopes can link straight at one telescope's
  // frames, and an unknown id (deleted telescope, hand-edited URL) falls back to
  // every scope rather than an empty page. The profiles are fetched rather than
  // taken from the API's own `scopeLabel`, which is English-only.
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: telescopes = [] } = useQuery({
    queryKey: ['telescopes'],
    queryFn: listTelescopes,
    staleTime: 60_000,
  });
  const telescopeNames = useMemo(
    () => new Map(telescopes.map(profile => [profile.id, profile.name])),
    [telescopes],
  );
  const activeScope = resolveScope(searchParams.get('scope'), groups);

  // Opened from a night's calibration (the object's Nights tab): `?bundle=` names the set that night uses, opened and
  // marked; `?type=` the section to look in when the night has none. Once, when the library has loaded.
  const linkedBundle = searchParams.get('bundle');
  const linkedType = searchParams.get('type');
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const [followedLink, setFollowedLink] = useState(false);
  // Set while rendering, as soon as the library is there, so the row is already open on the first render that shows it.
  if (!followedLink && groups.length > 0 && (linkedBundle || linkedType)) {
    setFollowedLink(true);
    const found = linkedBundle !== null
      && groups.some(g => g.settingsGroups.some(set => rowKeyFor(g, set) === linkedBundle));
    if (found) {
      setExpanded(prev => new Set(prev).add(linkedBundle));
      setHighlighted(linkedBundle);
    }
    setScrollTarget(found ? rowElementId(linkedBundle) : linkedType ? typeElementId(linkedType) : null);
  }
  useEffect(() => {
    if (scrollTarget) document.getElementById(scrollTarget)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [scrollTarget]);

  function selectScope(value: string) {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (value === ALL_SCOPES) next.delete('scope');
      else next.set('scope', value);
      return next;
    }, { replace: true });
  }

  // A linked folder's calibration frames are scoped to the folder, named by the label it was linked with.
  const linkedNames = useMemo(
    () => new Map(groups.flatMap(g => (g.linked && g.scope ? [[g.scope, g.scopeLabel] as const] : []))),
    [groups],
  );

  function scopeName(scope: string | null): string {
    if (scope === null) return t('calibrations.scope.unassigned');
    const linkedName = linkedNames.get(scope);
    if (linkedName !== undefined) return t('calibrations.scope.linked', { name: linkedName });
    return telescopeNames.get(scope) ?? t('calibrations.scope.deleted');
  }

  function toggle(key: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // The "Download" button can't be a plain <a href>: the ZIP route needs a
  // credential, and a browser download navigation can't send the auth
  // header. Mint a short-lived signed URL, then click a synthetic <a> at it
  // — same pattern ObjectDetail.tsx's "Download All" uses.
  async function handleDownload(group: CalibrationGroup, set: CalibrationSettingsGroup) {
    const key = rowKeyFor(group, set);
    setDownloadError(null);
    setDownloadingKey(key);
    try {
      const { url } = await requestCalibrationBundleUrl(group.scope, group.folderName, set.key);
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : t('calibrations.errors.download'));
    } finally {
      setDownloadingKey(null);
    }
  }

  function handleAttached() {
    queryClient.invalidateQueries({ queryKey: ['calibration-library'] });
  }

  async function handleDetach(attachmentId: string) {
    setAttachError(null);
    setDetachingId(attachmentId);
    try {
      await detachCalibrationBundle(attachmentId);
      queryClient.invalidateQueries({ queryKey: ['calibration-library'] });
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : t('calibrations.errors.detach'));
    } finally {
      setDetachingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    const { group, set } = deleteTarget;
    const key = rowKeyFor(group, set);
    setDeleteError(null);
    setDeletingKey(key);
    try {
      await deleteCalibrationBundle(group.scope, group.folderName, set.key);
      queryClient.invalidateQueries({ queryKey: ['calibration-library'] });
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : t('calibrations.errors.delete'));
    } finally {
      setDeletingKey(null);
    }
  }

  const visibleGroups = useMemo(() => filterByScope(groups, activeScope), [groups, activeScope]);

  const groupsByType = useMemo(() => {
    const map = new Map<CalibrationFrameType, CalibrationGroup[]>();
    for (const g of visibleGroups) {
      const list = map.get(g.type) ?? [];
      list.push(g);
      map.set(g.type, list);
    }
    return map;
  }, [visibleGroups]);

  // Folder-per-scope badges and the filter row are only useful once more than
  // one scope is actually present — a single-telescope household (the common
  // case) would otherwise see a redundant "Unassigned"/telescope-name tag on
  // every row. Built from every group, not the filtered set, so the filter row
  // does not disappear once a scope is selected.
  const multiScope = useMemo(
    () => new Set(groups.map(g => scopeValueOf(g.scope))).size > 1,
    [groups],
  );
  const scopeOptions = useMemo(
    () => buildScopeOptions(groups, telescopeNames, t, linkedNames),
    [groups, telescopeNames, t, linkedNames],
  );

  const totalFiles = visibleGroups.reduce((sum, g) => sum + g.fileCount, 0);
  const totalBytes = visibleGroups.reduce((sum, g) => sum + g.bytes, 0);

  // The scope picker rides in the page header. A dropdown rather than a row of
  // pills, so a household with several telescopes stays one control wide. With
  // one scope there is nothing to pick, but the page must still say which
  // telescope these frames belong to: frames are stored per telescope.
  const scopeFilter = multiScope ? (
    <Select
      value={activeScope}
      onChange={e => selectScope(e.target.value)}
      aria-label={t('calibrations.scope.filterLabel')}
      className="w-auto"
    >
      {scopeOptions.map(option => (
        <option key={option.value} value={option.value}>
          {option.label} ({option.fileCount})
        </option>
      ))}
    </Select>
  ) : groups.length > 0 ? (
    // Plain text, not a box: a label that looks like a control invites a click.
    <p className={`inline-flex min-w-0 items-center gap-1.5 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      <Telescope className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="max-w-40 truncate sm:max-w-none" title={scopeName(groups[0].scope)}>{scopeName(groups[0].scope)}</span>
    </p>
  ) : undefined;

  return (
    <div className="space-y-8">
      <CalibrationHeader
        isDark={isDark}
        // No stats to show: nothing archived, still loading, or failed. Zeros read as "0 frames" while loading.
        empty={isLoading || !!error || groups.length === 0}
        totalFiles={totalFiles}
        totalBytes={totalBytes}
        frameTypeCount={groupsByType.size}
        filter={scopeFilter}
      />

      {/* What to shoot first: the sets below are what the library has, this is what the recent nights lack. */}
      <CalibrationNeedsCard isDark={isDark} />

      {(downloadError || attachError || deleteError) && (
        <div className={`max-w-2xl mx-auto flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm ${
          isDark ? 'bg-red-500/10 text-red-400' : 'bg-red-50 text-red-700'
        }`}>
          <AlertCircle className="w-4 h-4 shrink-0" />
          {downloadError ?? attachError ?? deleteError}
        </div>
      )}

      {isLoading && (
        <div className="flex items-center gap-2 py-16 justify-center">
          <Loader2 className={`w-5 h-5 animate-spin ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
          <span className={isDark ? 'text-slate-500' : 'text-slate-400'}>{t('calibrations.loading')}</span>
        </div>
      )}

      {!isLoading && error && (
        <div className={`flex flex-col items-center gap-2 py-16 text-center ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          <AlertCircle className="w-6 h-6 text-red-500" />
          <p>{t('calibrations.loadError')}</p>
        </div>
      )}

      {!isLoading && !error && groups.length === 0 && (
        <div className={`flex flex-col items-center gap-3 py-16 text-center ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
          <Aperture className="w-10 h-10 opacity-30" />
          <p className="max-w-sm">{t('calibrations.empty')}</p>
        </div>
      )}

      {!isLoading && !error && groups.length > 0 && (
        <>
          {TYPE_ORDER.map(type => {
            const typeGroups = groupsByType.get(type);
            if (!typeGroups) return null;
            return (
              <div key={type} id={typeElementId(type)} className="scroll-mt-24">
              <Sec title={typeGroups[0].typeLabel} description={t(`calibrations.typeDescription.${type}`)} isDark={isDark}>
                <div className="divide-y divide-slate-800/50">
                  {typeGroups.map(group => (
                    <div key={`${group.scope ?? 'unscoped'}:${group.folderName}`}>
                      {(typeGroups.length > 1 || multiScope) && (
                        <div className={`px-4 py-2 text-xs font-semibold uppercase tracking-wider ${
                          isDark ? 'text-slate-500 bg-slate-800/30' : 'text-slate-400 bg-slate-50'
                        }`}>
                          {group.folderName}
                          {multiScope && (
                            <>
                              <span aria-hidden="true">{' · '}</span>
                              {/* The scope in the row header doubles as a
                                  shortcut to that telescope's frames. */}
                              <Tip
                                text={t('calibrations.scope.filterBy', { name: scopeName(group.scope) })}
                                describe={false}
                                className="inline-flex"
                              >
                                <button
                                  type="button"
                                  onClick={() => selectScope(scopeValueOf(group.scope))}
                                  className="hover:underline focus-visible:underline"
                                >
                                  {scopeName(group.scope)}
                                </button>
                              </Tip>
                            </>
                          )}
                        </div>
                      )}
                      {group.linked && (
                        <p className={`px-4 py-2 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('calibrations.linkedNote')}</p>
                      )}
                      <SettingsGroupTable
                        group={group}
                        isDark={isDark}
                        expanded={expanded}
                        onToggle={toggle}
                        onDownload={handleDownload}
                        downloadingKey={downloadingKey}
                        onAttach={(g, s) => setAttachTarget({ group: g, set: s })}
                        onDetach={handleDetach}
                        detachingId={detachingId}
                        onDeleteRequest={(g, s) => setDeleteTarget({ group: g, set: s })}
                        deletingKey={deletingKey}
                        highlighted={highlighted}
                      />
                    </div>
                  ))}
                </div>
              </Sec>
              </div>
            );
          })}
        </>
      )}

      {attachTarget && (
        <AttachCalibrationModal
          isDark={isDark}
          scope={attachTarget.group.scope}
          folderName={attachTarget.group.folderName}
          settingsKey={attachTarget.set.key}
          bundleLabel={bundleLabel(attachTarget.group, attachTarget.set)}
          onClose={() => setAttachTarget(null)}
          onAttached={handleAttached}
        />
      )}

      {deleteTarget && (
        <ConfirmModal
          title={t('calibrations.delete.confirmTitle')}
          message={deleteMessage(t, deleteTarget.group, deleteTarget.set)}
          confirmLabel={t('calibrations.delete.confirmButton')}
          pending={deletingKey === rowKeyFor(deleteTarget.group, deleteTarget.set)}
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
