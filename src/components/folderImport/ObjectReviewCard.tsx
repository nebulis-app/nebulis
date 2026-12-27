import { useRef, useState } from 'react';
import { Checkbox } from '../ui/Checkbox';
import { DateField } from '../ui/DateField';
import { Tip } from '../ui/Tip';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Search, Trash2, RotateCcw, Telescope, CircleHelp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { searchDsoCatalog } from '../../lib/api/planner';
import { useTheme } from '../../hooks/useTheme';
import { formatDate } from '../../lib/formatLocale';
import { formatBytes } from '../../lib/utils';

/** One session's review state. `derivedDate` is the scan's grouping key (kept
 *  stable for the commit sessionMap); `finalDate` is what the user wants. */
interface SessionEdit {
  derivedDate: string;
  finalDate: string;
  drop: boolean;
  fileCount: number;
  confidence: 'high' | 'medium' | 'low' | 'none';
  source: 'fits' | 'filename' | 'folder' | 'mtime' | 'none';
}

export interface ObjectEdit {
  folderName: string;
  fileCount: number;
  bytes: number;
  skip: boolean;
  targetObjectId: string;
  targetFolderName: string;
  /** Display label for the current mapping (catalog name, or null = as-is). */
  catalogName: string | null;
  /** Other catalog designations for the matched object ("C1" for NGC188). */
  aliases?: string[];
  sessions: SessionEdit[];
  unsortedCount: number;
  /** YYYY-MM-DD to assign unsorted files to, or '' to skip them. */
  unsortedAssign: string;
}

function sourceLabel(t: (key: string) => string, source: SessionEdit['source']): string {
  switch (source) {
    case 'fits': return t('objectReviewCard.sourceFits');
    case 'filename': return t('objectReviewCard.sourceFilename');
    case 'folder': return t('objectReviewCard.sourceFolder');
    case 'mtime': return t('objectReviewCard.sourceMtime');
    case 'none': return t('objectReviewCard.sourceNone');
  }
}

/** Ids have their spaces stripped ("DWARFStarTrails"); a name that only differs by spaces is the same thing. */
const compact = (v: string): string => v.replace(/\s+/g, '').toLowerCase();

/** A session key ("2026-09-08") as a local date, never shifted by timezone. */
const sessionDate = (key: string): string => {
  const [y, m, d] = key.split('-').map(Number);
  return formatDate(new Date(y, (m || 1) - 1, d || 1));
};

export function ObjectReviewCard({
  edit,
  onChange,
  mode = 'import',
  lockedReason,
  resetTo,
}: {
  edit: ObjectEdit;
  onChange: (next: ObjectEdit) => void;
  /** 'link' shows the same card for a folder that is indexed in place. Nothing is copied or renamed, so the
   *  session dates are what the scan found and cannot be edited or dropped; the object can still be changed
   *  or left out. */
  mode?: 'import' | 'link';
  /** Why this object cannot be changed or left out here (it shares a folder with another object). */
  lockedReason?: string;
  /** What "use as is" returns to. Defaults to the source folder's own name, as the copy import does; a link
   *  passes what the scan detected. */
  resetTo?: Pick<ObjectEdit, 'targetObjectId' | 'catalogName' | 'aliases'>;
}) {
  const linking = mode === 'link';
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const [picking, setPicking] = useState(false);

  const card = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const subText = isDark ? 'text-slate-400' : 'text-slate-500';
  const mutedText = isDark ? 'text-slate-500' : 'text-slate-400';
  const inputCls = `px-2.5 py-1.5 rounded-lg border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 ${
    isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-300 text-slate-800'
  }`;

  const update = (patch: Partial<ObjectEdit>) => onChange({ ...edit, ...patch });
  const updateSession = (i: number, patch: Partial<SessionEdit>) =>
    update({ sessions: edit.sessions.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });

  // Merge preview: which final dates collect more than one source session.
  const finalCounts = new Map<string, number>();
  for (const s of edit.sessions) {
    if (s.drop) continue;
    finalCounts.set(s.finalDate, (finalCounts.get(s.finalDate) ?? 0) + 1);
  }

  const keptFiles =
    edit.sessions.reduce((sum, s) => (s.drop ? sum : sum + s.fileCount), 0) +
    (edit.unsortedAssign ? edit.unsortedCount : 0);

  return (
    <div role="group" aria-label={edit.folderName} className={`rounded-xl border ${card} ${edit.skip ? 'opacity-55' : ''}`}>
      {/* Header: folder → object mapping */}
      <div className={`flex items-center gap-3 px-4 py-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <Checkbox
          ariaLabel={t('objectReviewCard.importFolder', { name: edit.folderName })}
          checked={!edit.skip}
          disabled={!!lockedReason}
          inputProps={{ title: lockedReason }}
          onChange={on => update({ skip: !on })}
          className="!m-0 !min-h-0 h-4 w-4 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`font-medium truncate ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
              {edit.folderName}
            </span>
            <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${mutedText}`} />
            <Tip text={lockedReason} describe={false} className="inline-flex">
              <button
                onClick={() => setPicking(v => !v)}
                disabled={!!lockedReason}
                aria-expanded={lockedReason ? undefined : picking}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-sm font-medium transition disabled:cursor-not-allowed ${
                  edit.catalogName
                    ? isDark ? 'bg-accent-500/15 text-accent-300 hover:bg-accent-500/25' : 'bg-accent-50 text-accent-700 hover:bg-accent-100'
                    : isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Telescope className="w-3.5 h-3.5" />
                {edit.catalogName && compact(edit.catalogName) !== compact(edit.targetObjectId)
                  ? `${edit.targetObjectId} · ${edit.catalogName}`
                  : edit.catalogName ?? edit.targetObjectId}
              </button>
            </Tip>
            {!edit.catalogName && (
              <span className={`inline-flex items-center gap-1 text-xs ${mutedText}`}>
                <CircleHelp className="w-3 h-3" /> {t('objectReviewCard.noCatalogMatch')}
              </span>
            )}
          </div>
          {edit.catalogName && (edit.aliases?.length ?? 0) > 0 && (
            <p className={`text-xs mt-0.5 ${subText}`}>
              {t('objectReviewCard.alsoKnownAs', { names: (edit.aliases ?? []).join(', ') })}
            </p>
          )}
          <p className={`text-xs mt-0.5 ${mutedText}`}>
            {t('objectReviewCard.fileCount', { count: edit.fileCount })} · {formatBytes(edit.bytes)} · {t('objectReviewCard.sessionCount', { count: edit.sessions.length })}
          </p>
        </div>
      </div>

      {/* Catalog picker (collapsible) */}
      {picking && (
        <CatalogPicker
          folderName={edit.folderName}
          inputCls={inputCls}
          onPick={(objectId, name) => { update({ targetObjectId: objectId, catalogName: name, aliases: [] }); setPicking(false); }}
          onUseAsIs={() => {
            update(resetTo ? { ...resetTo } : { targetObjectId: edit.folderName, catalogName: null });
            setPicking(false);
          }}
        />
      )}

      {/* Sessions */}
      {!edit.skip && (
        <div className="px-4 py-3 space-y-1.5">
          {edit.sessions.map((s, i) => (
            <div key={s.derivedDate} className={`flex items-center gap-3 ${s.drop ? 'opacity-50' : ''}`}>
              <ConfidenceDot confidence={s.confidence} t={t} />
              {linking ? (
                <span className={`${inputCls} w-[9.5rem] inline-block opacity-80`}>{sessionDate(s.finalDate)}</span>
              ) : (
                <DateField aria-label={`${t('lightboxFrame.infoDate')} ${i + 1}`}
                  value={s.finalDate}
                  disabled={s.drop}
                  onChange={next => updateSession(i, { finalDate: next })}
                  wrapperClassName="w-[9.5rem]"
                />
              )}
              <span className={`text-sm ${subText} flex-1`}>
                {t('objectReviewCard.fileCount', { count: s.fileCount })}
                <span className={`ml-2 text-xs ${mutedText}`}>{sourceLabel(t, s.source)}</span>
                {!linking && !s.drop && (finalCounts.get(s.finalDate) ?? 0) > 1 && (
                  <span className={`ml-2 text-xs ${isDark ? 'text-amber-400' : 'text-amber-600'}`}>{t('objectReviewCard.merges')}</span>
                )}
              </span>
              {!linking && (
                <Tip text={s.drop ? t('objectReviewCard.keepSession') : t('objectReviewCard.skipSession')} describe={false} className="inline-flex shrink-0">
                  <button
                    type="button"
                    onClick={() => updateSession(i, { drop: !s.drop })}
                    aria-label={s.drop ? t('objectReviewCard.keepSession') : t('objectReviewCard.skipSession')}
                    className={`p-1.5 rounded-lg transition ${
                      s.drop
                        ? isDark ? 'text-slate-500 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-100'
                        : 'text-red-500 hover:bg-red-500/10'
                    }`}
                  >
                    {s.drop ? <RotateCcw className="w-4 h-4" /> : <Trash2 className="w-4 h-4" />}
                  </button>
                </Tip>
              )}
            </div>
          ))}

          {/* Unsorted bucket */}
          {linking && edit.unsortedCount > 0 && (
            <div className={`flex items-center gap-3 pt-2 mt-1 border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
              <ConfidenceDot confidence="none" t={t} />
              <span className={`text-sm ${subText} flex-1`}>{t('objectReviewCard.unsortedLinked', { count: edit.unsortedCount })}</span>
            </div>
          )}
          {!linking && edit.unsortedCount > 0 && (
            <div className={`flex items-center gap-3 pt-2 mt-1 border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
              <ConfidenceDot confidence="none" t={t} />
              <DateField aria-label={t('objectReviewCard.unsortedFiles', { count: edit.unsortedCount })}
                value={edit.unsortedAssign}
                onChange={next => update({ unsortedAssign: next })}
                wrapperClassName="w-[9.5rem]"
              />
              <span className={`text-sm ${subText} flex-1`}>
                {t('objectReviewCard.unsortedFiles', { count: edit.unsortedCount })}
                <span className={`ml-2 text-xs ${mutedText}`}>
                  {edit.unsortedAssign ? t('objectReviewCard.assigned') : t('objectReviewCard.leaveBlankToSkip')}
                </span>
              </span>
            </div>
          )}

          <p className={`text-xs pt-1 ${mutedText}`}>
            {t(linking ? 'objectReviewCard.willLink' : 'objectReviewCard.willImport', { count: linking ? edit.fileCount : keptFiles })}
          </p>
        </div>
      )}
    </div>
  );
}

function ConfidenceDot({ confidence, t }: { confidence: SessionEdit['confidence']; t: (key: string) => string }) {
  const color =
    confidence === 'high' ? 'bg-emerald-500'
      : confidence === 'medium' ? 'bg-amber-500'
        : confidence === 'low' ? 'bg-orange-500'
          : 'bg-red-500';
  const label =
    confidence === 'high' ? t('objectReviewCard.highConfidence')
      : confidence === 'medium' ? t('objectReviewCard.mediumConfidence')
        : confidence === 'low' ? t('objectReviewCard.lowConfidence')
          : t('objectReviewCard.noDate');
  return <span className={`w-2 h-2 rounded-full shrink-0 ${color}`} title={label} aria-label={label} />;
}

export function CatalogPicker({
  folderName,
  inputCls,
  onPick,
  onUseAsIs,
}: {
  folderName: string;
  inputCls: string;
  onPick: (objectId: string, name: string) => void;
  onUseAsIs: () => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const [query, setQuery] = useState(folderName);
  // Search the pre-filled name straight away; waiting for a keystroke left an open picker with a query
  // in the box and nothing under it.
  const [debounced, setDebounced] = useState(folderName.trim());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onType = (q: string) => {
    setQuery(q);
    if (timer.current) clearTimeout(timer.current);
    if (!q.trim()) { setDebounced(''); return; }
    timer.current = setTimeout(() => setDebounced(q.trim()), 250);
  };

  const { data, isFetching } = useQuery({
    queryKey: ['dso-search', debounced, 8],
    queryFn: () => searchDsoCatalog(debounced, 8),
    enabled: debounced.length > 0,
    staleTime: 30_000,
  });
  const results = data?.results ?? [];
  const mutedText = isDark ? 'text-slate-500' : 'text-slate-400';

  return (
    <div className={`px-4 py-3 border-b ${isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-200 bg-slate-50'}`}>
      <div className="relative">
        <Search className={`absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 ${mutedText}`} />
        <input aria-label={t('objectReviewCard.searchPlaceholder')}
          autoFocus
          value={query}
          onChange={e => onType(e.target.value)}
          placeholder={t('objectReviewCard.searchPlaceholder')}
          className={`${inputCls} w-full pl-8`}
        />
      </div>
      <div className="mt-2 max-h-48 overflow-y-auto space-y-0.5">
        {isFetching && <p className={`text-xs px-1 ${mutedText}`}>{t('objectReviewCard.searching')}</p>}
        {!isFetching && debounced && results.length === 0 && (
          <p className={`text-xs px-1 ${mutedText}`}>{t('objectReviewCard.noMatches')}</p>
        )}
        {results.map(r => (
          <button
            key={r.id}
            onClick={() => onPick(r.id, r.name)}
            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-sm transition ${
              isDark ? 'hover:bg-slate-700 text-slate-200' : 'hover:bg-slate-200 text-slate-800'
            }`}
          >
            <span className="font-medium">{r.id}</span>
            <span className={`ml-2 ${mutedText}`}>{r.name}</span>
            <span className={`ml-2 text-xs ${mutedText}`}>{r.type}{r.constellation ? ` · ${r.constellation}` : ''}</span>
          </button>
        ))}
      </div>
      <button
        onClick={onUseAsIs}
        className={`mt-2 text-xs ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
      >
        {t('objectReviewCard.useAsIs', { name: folderName })}
      </button>
    </div>
  );
}

