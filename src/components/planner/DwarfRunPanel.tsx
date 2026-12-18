/**
 * The DWARF side of "Run on telescope" (RunPlanModal): the night's blocks as an on-device shooting schedule. The DWARF stores it,
 * wakes itself and shoots it without Nebulis.
 *
 * The user sets each block's filter, exposure and gain here (saved on the block); the server builds and validates the schedule
 * (preview, no network), and only a schedule with no errors can be sent. A time conflict with another schedule on the device is shown
 * and needs an explicit "Replace". It renders the dialog's body and footer, so the dialog stays one dialog whichever telescope is picked.
 * Server side: server/lib/dwarfSchedule/. What the DWARF holds is shown on its Control page (DwarfSchedulePanel).
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Gauge, Loader2, Send, XCircle } from 'lucide-react';
import { formatHm } from '../../lib/timeFormat';
import { Select } from '../ui/Select';
import { setUiSetting } from '../../lib/uiSettings';
import { ApiRequestError } from '../../lib/api/client';
import {
  listDwarfTelescopes, previewDwarfExport, sendDwarfExport, updatePlannedSession,
  type DwarfExportDefaults, type DwarfExportResult, type DwarfIssue, type DwarfTelescope, type PlannedSession,
} from '../../lib/api/plannedSessions';

interface Props {
  isDark: boolean;
  isAdmin: boolean;
  telescopeId: string;
  /** The night's blocks this telescope may shoot, skipped ones left out. */
  blocks: PlannedSession[];
  /** How many of the night's blocks are planned for another telescope, and so are not in `blocks`. */
  otherCount: number;
  /** Observing night, YYYY-MM-DD. */
  night: string;
  timeZone: string | undefined;
  onClose: () => void;
  /** After a send: open the telescope's Control page. */
  onOpenControl: () => void;
}

/** The device filter (VIS / Astro / HO) a block's free-text filter names, mirroring filterFor() in server/lib/dwarfSchedule/models.ts.
 *  Null when it names none of them (or none is set). */
const FILTER_ALIASES: Record<string, string> = {
  vis: 'VIS', visfilter: 'VIS', uvir: 'VIS', uvircut: 'VIS', ircut: 'VIS',
  astro: 'Astro', astrofilter: 'Astro', irpass: 'Astro',
  ho: 'HO', duoband: 'HO', duobandfilter: 'HO', dualband: 'HO', hao3: 'HO', hoiii: 'HO',
};
const filterKey = (name: string) => name.trim().toLowerCase().replace(/[\s_-]+/g, '');
function deviceFilter(filter: string | null | undefined): string | null {
  const key = filterKey(filter ?? '');
  return key ? FILTER_ALIASES[key] ?? null : null;
}

/** What the block's Filter drop-down shows: the built-in filter the planner's text names, or that text when it names none (the
 *  preview then reports it, and only a built-in filter can be picked instead). */
function shownFilter(filter: string | null | undefined): string | null {
  if (!filter) return null;
  return deviceFilter(filter) ?? filter;
}

type BlockPatch = Parameters<typeof updatePlannedSession>[1];

/** The exposure and gain a block with none of its own is previewed and sent with: the last ones used when the telescope has them, else
 *  60 s / gain 60 (or the nearest the model has). They are written to the block by the server, and only once the send went through:
 *  opening this dialog must not change the plan. There is no default filter to store: the server picks one from the block's band. */
function defaultsFor(telescope: DwarfTelescope | null): DwarfExportDefaults {
  if (!telescope) return {};
  const last = readLastSettings();
  const { exposures, gains } = telescope;
  return {
    exposureSec: exposures.length === 0 ? null
      : last.exposureSec && exposures.includes(last.exposureSec) ? last.exposureSec
      : exposures.includes(60) ? 60 : exposures[exposures.length - 1],
    gain: gains.length === 0 ? null : last.gain && gains.includes(last.gain) ? last.gain : gains.includes(60) ? 60 : gains[0],
  };
}

const LAST_SETTINGS_KEY = 'nebulis.dwarfExport.lastSettings';

function readLastSettings(): { exposureSec?: number; gain?: number } {
  try {
    const raw = localStorage.getItem(LAST_SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as { exposureSec?: number; gain?: number }) : {};
  } catch {
    return {};
  }
}

function writeLastSettings(v: { exposureSec?: number; gain?: number }): void {
  try { setUiSetting(LAST_SETTINGS_KEY, JSON.stringify(v)); } catch { /* private mode */ }
}

export function DwarfRunPanel({ isDark, isAdmin, telescopeId, blocks, otherCount, night, timeZone, onClose, onOpenControl }: Props) {
  const { t } = useTranslation('planner');
  const queryClient = useQueryClient();

  const telescopesQuery = useQuery({ queryKey: ['dwarf-telescopes'], queryFn: listDwarfTelescopes });
  const telescope = (telescopesQuery.data ?? []).find(s => s.id === telescopeId) ?? null;
  const name = telescope?.name ?? '';
  // Read once per telescope: choosing an exposure for one block remembers it for next time, and must not move the other blocks.
  const [frozenDefaults, setFrozenDefaults] = useState<DwarfExportDefaults | null>(null);
  if (telescope && frozenDefaults === null) setFrozenDefaults(defaultsFor(telescope));
  const defaults = useMemo(() => frozenDefaults ?? {}, [frozenDefaults]);
  const sessionIds = useMemo(() => blocks.map(b => b.id), [blocks]);

  const [result, setResult] = useState<DwarfExportResult | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  // The preview is rebuilt whenever a block or the telescope changes.
  const versionKey = blocks.map(b => `${b.id}:${b.updatedAt}:${b.filter}:${b.filterBand}:${b.exposureSec}:${b.gain}`).join('|');
  const previewQuery = useQuery({
    queryKey: ['dwarf-export-preview', night, telescopeId, versionKey, defaults],
    queryFn: () => previewDwarfExport({ night, telescopeId, sessionIds, defaults }),
    enabled: sessionIds.length > 0 && frozenDefaults !== null,
  });
  const preview = previewQuery.data ?? null;

  const patchMut = useMutation({
    mutationFn: (vars: { id: number; patch: BlockPatch }) => updatePlannedSession(vars.id, vars.patch),
    onSuccess: () => {
      setResult(null);
      void queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
    },
  });

  const sendMut = useMutation({
    mutationFn: (replace: boolean) => sendDwarfExport({ night, telescopeId, sessionIds, defaults, replace }),
    onMutate: () => { setSendError(null); },
    onSuccess: r => {
      setResult(r);
      if (r.status === 'sent' || ((r.status === 'conflict' || r.status === 'refused') && r.previousLost)) {
        void queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
        void queryClient.invalidateQueries({ queryKey: ['dwarf-device-schedules', telescopeId] });
      }
    },
    // No connection (switched off, off the network, or the DWARFLAB app holding it) gets a plain explanation; anything else shows the
    // server's message.
    onError: err => {
      const code = err instanceof ApiRequestError ? err.code : null;
      if (code === 'DWARF_PREVIOUS_LOST') void queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
      setSendError(
        code === 'DWARF_OCCUPIED' ? t('dwarfExport.occupied', { name })
          : code === 'DWARF_UNREACHABLE' || code === 'DWARF_TIMEOUT' ? t('dwarfExport.connectionError', { name })
          : code === 'DWARF_PREVIOUS_LOST' ? t('dwarfExport.previousLost', { name })
          : err instanceof Error ? err.message : String(err),
      );
    },
  });

  const fmtTime = (iso: string) => formatHm(new Date(iso), timeZone);

  // Only the telescope's built-in filters: it cannot change an external filter between blocks. HO is the narrowband (dual-band)
  // filter; VIS and Astro are broadband.
  const setFilter = (b: PlannedSession, value: string) => {
    if (!telescope?.filters.includes(value)) return;
    patchMut.mutate({ id: b.id, patch: { filter: value, filterBand: value === 'HO' ? 'narrowband' : 'broadband' } });
  };
  const filterOptions = telescope?.filters ?? [];

  const setBlock = (b: PlannedSession, patch: { exposureSec?: number | null; gain?: number | null }) => {
    const last = readLastSettings();
    writeLastSettings({ ...last, ...(patch.exposureSec ? { exposureSec: patch.exposureSec } : {}), ...(patch.gain ? { gain: patch.gain } : {}) });
    patchMut.mutate({ id: b.id, patch });
  };

  const issueText = (i: DwarfIssue) => t(`dwarfExport.issue.${i.code}`, {
    name,
    ...(i.data ?? {}),
    allowed: Array.isArray(i.data?.allowed) ? (i.data!.allowed as unknown[]).join(', ') : undefined,
    time: typeof i.data?.sendFrom === 'string' ? fmtTime(i.data.sendFrom) : undefined,
    defaultValue: i.code,
  });
  const issuesFor = (list: DwarfIssue[] | undefined, blockId: number) => (list ?? []).filter(i => i.blockId === blockId);
  const globalIssues = (list: DwarfIssue[] | undefined) => (list ?? []).filter(i => i.blockId === undefined);

  const taskFor = (blockId: number) => preview?.tasks.find(x => x.blockId === blockId) ?? null;
  const sendState = (b: PlannedSession): 'sent' | 'changed' | null => {
    if (!b.dwarfExportHash || b.telescopeId !== telescopeId) return null;
    const task = taskFor(b.id);
    return task && task.hash === b.dwarfExportHash ? 'sent' : 'changed';
  };

  const sent = result?.status === 'sent';
  const canSend = isAdmin && Boolean(preview && preview.errors.length === 0 && preview.tasks.length > 0 && telescope?.host) && !sendMut.isPending;
  const faint = isDark ? 'text-slate-400' : 'text-slate-500';
  const border = isDark ? 'border-slate-800' : 'border-slate-200';
  const warning = isDark ? 'text-accent-400' : 'text-accent-700';

  return (
    <>
      <div className="space-y-5 overflow-y-auto px-5 py-4">
        {sent ? (
          <div role="status" className="space-y-3">
            <p className="flex items-start gap-2 text-sm text-emerald-500">
              <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {t('dwarfExport.sent', { count: result.preview.tasks.length, name: result.preview.telescope.name })}
            </p>
            <button
              type="button"
              onClick={onOpenControl}
              className="inline-flex items-center gap-1.5 rounded-xl bg-action h-10 px-4 text-sm font-semibold text-action-ink transition hover:bg-action-hover"
            >
              <Gauge className="h-4 w-4" aria-hidden="true" />
              {t('planRun.method.openControl')}
            </button>
          </div>
        ) : telescopesQuery.isPending ? (
          <p className={`text-sm ${faint}`}><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />{t('planRun.loading')}</p>
        ) : !telescope ? (
          <p className="text-sm">{t('planRun.noSeestar')}</p>
        ) : (
          <>
            {!telescope.host && <p role="alert" className={`text-sm ${warning}`}>{t('dwarfExport.noHost')}</p>}
            {!telescope.fieldTested && (
              <p className={`flex items-start gap-1 text-xs ${warning}`}><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{t('dwarfExport.untested', { model: telescope.modelLabel })}</p>
            )}

            <section aria-label={t('planRun.blocks')}>
              <h3 className={`mb-2 text-xs font-semibold ${faint}`}>{t('planRun.blocks')}</h3>
              {blocks.length === 0 ? (
                otherCount === 0 && <p className="text-sm">{t('planRun.noBlocks')}</p>
              ) : (
                <div className={`overflow-hidden rounded-xl border ${border}`}>
                  {blocks.map(b => {
                    const errs = issuesFor(preview?.errors, b.id);
                    const warns = issuesFor(preview?.warnings, b.id);
                    const state = sendState(b);
                    // With no filter on the block, what the server will pick for it.
                    const shown = shownFilter(b.filter) ?? taskFor(b.id)?.filter?.label
                      ?? (b.filterBand === 'narrowband' && filterOptions.includes('HO') ? 'HO' : 'Astro');
                    const exposure = b.exposureSec ?? defaults.exposureSec ?? null;
                    const gain = b.gain ?? defaults.gain ?? null;
                    return (
                      <div key={b.id} className={`border-b px-3 py-2.5 last:border-b-0 ${border}`}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                          <div className="basis-full">
                            <div className="text-sm font-medium">{b.objectName}</div>
                            <div className={`text-xs tabular-nums ${faint}`}>
                              {t('planRun.timeRange', { start: fmtTime(b.startTime), end: fmtTime(b.endTime) })}
                              {taskFor(b.id) ? ` · ${t('dwarfExport.frames', { count: taskFor(b.id)!.count })}` : ''}
                            </div>
                          </div>
                          {filterOptions.length > 0 && (
                            <label className="flex items-center gap-1.5 text-xs">
                              {t('dwarfExport.filter')}
                              <Select size="sm" className="w-auto" isDark={isDark} value={shown ?? ''} disabled={!isAdmin} onChange={e => setFilter(b, e.target.value)}>
                                {filterOptions.map(f => <option key={f} value={f}>{f}</option>)}
                                {/* A filter from the planner this telescope does not have: listed so it shows, and can be changed. */}
                                {shown && !filterOptions.includes(shown) && <option value={shown}>{shown}</option>}
                              </Select>
                            </label>
                          )}
                          <label className="flex items-center gap-1.5 text-xs">
                            {t('dwarfExport.exposure')}
                            <Select size="sm" className="w-auto" isDark={isDark} value={exposure ?? ''} disabled={!isAdmin} onChange={e => setBlock(b, { exposureSec: Number(e.target.value) })}>
                              {telescope.exposures.map(sec => <option key={sec} value={sec}>{sec} s</option>)}
                              {exposure != null && !telescope.exposures.includes(exposure) && <option value={exposure}>{exposure} s</option>}
                            </Select>
                          </label>
                          <label className="flex items-center gap-1.5 text-xs">
                            {t('dwarfExport.gain')}
                            <Select size="sm" className="w-auto" isDark={isDark} value={gain ?? ''} disabled={!isAdmin} onChange={e => setBlock(b, { gain: Number(e.target.value) })}>
                              {telescope.gains.map(g => <option key={g} value={g}>{g}</option>)}
                              {gain != null && !telescope.gains.includes(gain) && <option value={gain}>{gain}</option>}
                            </Select>
                          </label>
                          {state === 'sent' && <span className="text-xs text-emerald-500">{t('dwarfExport.sentAt', { time: fmtTime(b.dwarfExportedAt!) })}</span>}
                          {state === 'changed' && <span className={`text-xs ${warning}`}>{t('dwarfExport.changedSinceSent')}</span>}
                        </div>
                        {errs.map((i, k) => <p key={`e${k}`} className="mt-1 flex items-start gap-1 text-xs text-red-500"><XCircle className="mt-0.5 h-3 w-3 shrink-0" />{issueText(i)}</p>)}
                        {warns.map((i, k) => <p key={`w${k}`} className={`mt-1 flex items-start gap-1 text-xs ${warning}`}><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{issueText(i)}</p>)}
                      </div>
                    );
                  })}
                </div>
              )}
              {otherCount > 0 && <p className={`mt-2 text-xs ${faint}`}>{t('dwarfExport.otherTelescope', { count: otherCount, name })}</p>}
              {telescope.filters.length > 0 && (
                <p className={`mt-2 text-xs ${faint}`}>{t('dwarfExport.builtInOnly', { name, filters: telescope.filters.join(', ') })}</p>
              )}
            </section>

            {blocks.length > 0 && globalIssues(preview?.errors).map((i, k) => (
              <p key={`ge${k}`} role="alert" className="flex items-start gap-1 text-sm text-red-500"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{issueText(i)}</p>
            ))}

            <p className={`rounded-lg px-3 py-2 text-xs ${isDark ? 'bg-slate-800/70' : 'bg-slate-100'} ${faint}`}>{t('dwarfExport.runHelp', { name })}</p>
            {preview?.siteName && <p className={`text-xs ${faint}`}>{t('dwarfExport.writesSite', { site: preview.siteName })}</p>}
            {!isAdmin && <p className={`text-xs ${faint}`}>{t('planRun.adminOnly')}</p>}

            {sendError && <p role="alert" className="flex items-start gap-1 text-sm text-red-500"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{sendError}</p>}
            {(result?.status === 'conflict' || result?.status === 'refused') && result.previousLost && (
              <p role="alert" className="flex items-start gap-1 text-sm text-red-500"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{t('dwarfExport.previousLost', { name })}</p>
            )}
            {result?.status === 'conflict' && (
              <div className={`space-y-2 text-sm ${warning}`}>
                <p className="flex items-start gap-1">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {t(result.canReplace ? 'dwarfExport.conflictReplace' : 'dwarfExport.conflictNoReplace', { name, ids: result.conflictScheduleIds.join(', ') })}
                </p>
                {result.canReplace && (
                  <button type="button" onClick={() => sendMut.mutate(true)} className={`h-10 rounded-xl px-4 text-sm font-medium ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-800 hover:bg-slate-200'}`}>
                    {t('dwarfExport.replace')}
                  </button>
                )}
              </div>
            )}
            {result?.status === 'refused' && (
              <p role="alert" className="flex items-start gap-1 text-sm text-red-500">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                {t(`dwarfExport.deviceCode.${result.deviceCode}`, { name, defaultValue: t('dwarfExport.deviceCodeUnknown', { name, code: result.deviceCode }) })}
              </p>
            )}
            {result?.status === 'invalid' && <p role="alert" className="text-sm text-red-500">{t('dwarfExport.fixErrors')}</p>}
          </>
        )}
      </div>

      <footer className="flex items-center justify-end gap-2 border-t border-white/10 px-5 py-3">
        {previewQuery.isFetching && <Loader2 className={`h-4 w-4 animate-spin ${faint}`} aria-hidden="true" />}
        <button type="button" onClick={onClose} className={`h-10 rounded-xl px-4 text-sm font-medium ${isDark ? 'bg-slate-800 hover:bg-slate-700' : 'bg-slate-100 hover:bg-slate-200'}`}>
          {sent ? t('planRun.close') : t('planRun.cancel')}
        </button>
        {!sent && (
          <button
            type="button"
            disabled={!canSend}
            onClick={() => sendMut.mutate(false)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-action h-10 px-4 text-sm font-semibold text-action-ink transition hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sendMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
            {t('dwarfExport.send')}
          </button>
        )}
      </footer>
    </>
  );
}
