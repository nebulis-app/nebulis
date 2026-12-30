import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Download, Loader2, MinusCircle, PackageCheck, X, XCircle } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useArchiveJob } from '../hooks/useArchiveJob';
import { useNightsFrameAnalysis } from '../hooks/useNightsFrameAnalysis';
import { useStackableNights } from '../hooks/useStackableNights';
import { Modal } from './ui/Modal';
import { Checkbox } from './ui/Checkbox';
import { formatBytes } from '../lib/utils';
import { getInputClass } from './ui/formClasses';
import { setUiSetting } from '../lib/uiSettings';
import { DEFAULT_NAME_TEMPLATE, MAX_NAME_TEMPLATE_LENGTH, NAME_TOKENS, lightExportName, nameTemplateProblem } from '../lib/exportNames';
import { nightLabel } from '../lib/stackLabels';
import {
  getStackingPlan,
  startStackingExport,
  type StackingCalibration,
  type StackingIssue,
  type StackingLayout,
  type StackingPlanGroup,
} from '../lib/api/library';
import { segment, segmentGroup } from './filters/selection';
import { MeasureRow } from './stacking/MeasureRow';
import { NightPicker } from './stacking/NightPicker';

/** Which calibration row an issue belongs to. */
const ISSUE_ROW: Record<StackingIssue['code'], 'dark' | 'flat' | 'flatDark' | 'bias' | null> = {
  no_dark: 'dark',
  dark_temp_far: 'dark',
  dark_expired: 'dark',
  dark_unknown_settings: 'dark',
  no_flat: 'flat',
  flat_other_night: 'flat',
  flat_other_angle: 'flat',
  no_flat_calibration: 'flatDark',
  bias_expired: 'bias',
  unknown_settings: null,
};

const ROWS = ['dark', 'flat', 'flatDark', 'bias'] as const;

/**
 * Export an object's kept lights for the chosen nights with the darks,
 * flats, flat darks and bias that match them, as a ZIP laid out for
 * PixInsight WBPP or Siril. Opened from the object page; every night with
 * sub-frames is selected to start with. The plan is shown first so missing
 * or doubtful calibration is visible before downloading gigabytes.
 */
export function StackingExportModal({ objectId, initialNights, onClose }: {
  objectId: string;
  /** Start with only these nights ticked (opened from one night's review); every night otherwise. */
  initialNights?: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const nights = useStackableNights(objectId, initialNights);
  const { dates } = nights;
  const [includeNotKept, setIncludeNotKept] = useState(false);
  const [precalibrated, setPrecalibrated] = useState(false);
  const [layout, setLayout] = useState<StackingLayout>('wbpp');
  // Renaming the lights in the copies (#216): off by default, the last template remembered on this browser.
  const [rename, setRenameState] = useState(() => localStorage.getItem(RENAME_KEY) === '1');
  const [template, setTemplateState] = useState(() => localStorage.getItem(TEMPLATE_KEY) || DEFAULT_NAME_TEMPLATE);
  const setRename = (on: boolean) => { setRenameState(on); setUiSetting(RENAME_KEY, on ? '1' : '0'); };
  const setTemplate = (v: string) => { setTemplateState(v); setUiSetting(TEMPLATE_KEY, v); };
  const templateInput = useRef<HTMLInputElement>(null);
  const insertToken = (token: string) => {
    const el = templateInput.current;
    const at = el?.selectionStart ?? template.length;
    const end = el?.selectionEnd ?? at;
    const next = `${template.slice(0, at)}{${token}}${template.slice(end)}`.slice(0, MAX_NAME_TEMPLATE_LENGTH);
    setTemplate(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length + 2, at + token.length + 2); });
  };
  const nameTemplate = rename && template.trim() ? template.trim() : null;
  const templateProblem = nameTemplate ? templateIssue(nameTemplate) : null;
  const job = useArchiveJob();

  const { data: plan, isFetching, error: planError } = useQuery({
    queryKey: ['stacking-plan', objectId, dates.join(','), includeNotKept, precalibrated],
    queryFn: () => getStackingPlan(objectId, dates, includeNotKept, precalibrated),
    enabled: dates.length > 0,
    placeholderData: prev => prev,
    // Always rebuilt on open: a Keep decision changed on the observation page
    // must show up here straight away.
    staleTime: 0,
  });

  // Keep decisions only exist for measured nights: offer to measure the
  // others, and rebuild the plan once the measurement is done.
  const queryClient = useQueryClient();
  const refreshPlan = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ['stacking-plan', objectId] }),
    [queryClient, objectId],
  );
  const quality = useNightsFrameAnalysis(objectId, dates, refreshPlan);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-800';

  const running = job.phase === 'running';
  const pct = job.status && job.status.filesTotal > 0 ? Math.round((job.status.filesDone / job.status.filesTotal) * 100) : 0;
  const requestClose = () => { if (running) job.cancel(); onClose(); };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={t('stackingExport.title')}
      className={`relative flex max-h-[90dvh] w-full max-w-3xl flex-col rounded-3xl shadow-2xl ${
        isDark ? 'border border-slate-800 bg-slate-900' : 'bg-white'
      }`}
    >
      <div className={`flex items-center justify-between border-b px-5 py-4 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <div className="flex items-center gap-2">
          <PackageCheck className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <h2 className={`font-display text-base font-semibold ${strong}`}>{t('stackingExport.title')}</h2>
        </div>
        <button
          type="button"
          onClick={requestClose}
          aria-label={t('stackingExport.close')}
          className={`rounded-lg p-1.5 transition ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <p className={`text-xs ${muted}`}>{t('stackingExport.intro')}</p>

        <NightPicker nights={nights} />

        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className={segmentGroup(isDark)} role="group" aria-label={t('stackingExport.layout')}>
            <button type="button" className={segment(isDark, layout === 'wbpp')} aria-pressed={layout === 'wbpp'} onClick={() => setLayout('wbpp')}>
              {t('stackingExport.wbpp')}
            </button>
            <button type="button" className={segment(isDark, layout === 'siril')} aria-pressed={layout === 'siril'} onClick={() => setLayout('siril')}>
              {t('stackingExport.siril')}
            </button>
          </div>
          <Checkbox className="!inline-flex !min-h-0 !gap-2 !text-xs" checked={includeNotKept} onChange={setIncludeNotKept}>
            <span className={muted}>{t('stackingExport.includeNotKept')}</span>
          </Checkbox>
          <Checkbox className="!inline-flex !min-h-0 !gap-2 !text-xs" checked={precalibrated} onChange={setPrecalibrated}>
            <span className={muted}>{t('stackingExport.precalibratedOption')}</span>
          </Checkbox>
        </div>
        <p className={`text-[0.6875rem] ${muted}`}>{t(layout === 'wbpp' ? 'stackingExport.wbppHint' : 'stackingExport.sirilHint')}</p>

        <div className="space-y-2">
          <Checkbox className="!inline-flex !min-h-0 !gap-2 !text-xs" checked={rename} onChange={setRename}>
            <span className={muted}>{t('stackingExport.rename')}</span>
          </Checkbox>
          {rename && (
            <div className="space-y-1.5 pl-6">
              <input
                ref={templateInput}
                type="text"
                value={template}
                maxLength={MAX_NAME_TEMPLATE_LENGTH}
                onChange={e => setTemplate(e.target.value)}
                aria-label={t('stackingExport.nameTemplate')}
                aria-invalid={!!templateProblem}
                spellCheck={false}
                className={`${getInputClass(isDark)} !py-1.5 font-mono !text-xs`}
              />
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('stackingExport.tokens')}>
                {NAME_TOKENS.map(token => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => insertToken(token)}
                    aria-label={t('stackingExport.insertToken', { token: `{${token}}`, meaning: t(`stackingExport.token.${token}`) })}
                    className={`rounded-lg border px-1.5 py-0.5 font-mono text-[0.6875rem] transition ${isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-100'}`}
                  >
                    {`{${token}}`}
                  </button>
                ))}
              </div>
              {templateProblem ? (
                <p className={`text-[0.6875rem] ${isDark ? 'text-red-400' : 'text-red-700'}`}>
                  {templateProblem.kind === 'unknown'
                    ? t('stackingExport.unknownToken', { token: `{${templateProblem.token}}` })
                    : templateProblem.kind === 'counter' ? t('stackingExport.needsCounter') : t('stackingExport.tooLong', { max: MAX_NAME_TEMPLATE_LENGTH })}
                </p>
              ) : nameTemplate && plan?.groups[0] && (
                <p className={`text-[0.6875rem] ${muted}`}>
                  {t('stackingExport.example', { name: lightExportName(nameTemplate, {
                    object: objectId, night: plan.groups[0].night, filter: plan.groups[0].filter, exposureSec: plan.groups[0].exposureSec,
                    gain: plan.groups[0].gain, binning: plan.groups[0].binning, sensorTempC: plan.groups[0].sensorTempC,
                    index: 1, fileName: 'Light_0001.fit',
                  }) })}
                </p>
              )}
              <p className={`text-[0.6875rem] ${muted}`}>{t('stackingExport.renameHint')}</p>
            </div>
          )}
        </div>

        {dates.length > 0 && <MeasureRow quality={quality} />}

        {planError && (
          <p className={`text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>
            {planError instanceof Error ? planError.message : t('stackingExport.planFailed')}
          </p>
        )}

        {!plan && !planError && dates.length > 0 && (
          <div className={`flex items-center gap-2 py-8 text-xs ${muted}`}>
            <Loader2 className="h-4 w-4 animate-spin" /> {t('stackingExport.matching')}
          </div>
        )}

        {plan && dates.length > 0 && (
          <div className={`space-y-3 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
            <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${muted}`}>
              <span className={`font-medium ${strong}`}>
                {t('stackingExport.summary', {
                  lights: plan.totals.lights,
                  calibration: plan.totals.calibrationFrames,
                  size: formatBytes(plan.totals.bytes),
                })}
              </span>
              {plan.totals.excluded > 0 && <span>{t('stackingExport.excluded', { count: plan.totals.excluded })}</span>}
              {plan.totals.errors === 0
                ? <span className={isDark ? 'text-emerald-400' : 'text-emerald-700'}>{t('stackingExport.ready')}</span>
                : <span className={isDark ? 'text-red-400' : 'text-red-700'}>{t('stackingExport.problems', { count: plan.totals.errors })}</span>}
            </div>

            {plan.rigs && plan.rigs.length > 1 ? (
              <>
                {/* Lights from several rigs or optical trains are exported as one set each, never stacked together. */}
                <p className={`text-xs ${muted}`}>{t('stackingExport.rigsNote', { count: plan.rigs.length })}</p>
                {plan.rigs.map(rig => {
                  const label = rig.label ?? t('stackingExport.unknownRig');
                  return (
                    <section key={rig.id} aria-label={label} className="space-y-2">
                      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                        <h3 className={`font-semibold ${strong}`}>{label}</h3>
                        <span className={`font-mono text-[0.6875rem] ${muted}`}>{rig.folder}/</span>
                        <span className={`ml-auto tabular-nums ${muted}`}>
                          {t('stackingExport.summary', {
                            lights: rig.totals.lights,
                            calibration: rig.totals.calibrationFrames,
                            size: formatBytes(rig.totals.bytes),
                          })}
                        </span>
                      </header>
                      {plan.groups.filter(g => g.rig === rig.id).map(g => (
                        <GroupCard key={g.id} group={g} includeNotKept={plan.includeNotKept} multiNight={plan.nights.length > 1} />
                      ))}
                    </section>
                  );
                })}
              </>
            ) : (
              plan.groups.map(g => <GroupCard key={g.id} group={g} includeNotKept={plan.includeNotKept} multiNight={plan.nights.length > 1} />)
            )}

            {plan.totals.errors > 0 && (
              <p className={`text-xs ${muted}`}>
                {t('stackingExport.fixHint')}{' '}
                <Link to="/calibrations" className="text-accent-500 underline hover:text-accent-400">{t('stackingExport.openLibrary')}</Link>
              </p>
            )}
          </div>
        )}
      </div>

      <div className={`flex flex-wrap items-center gap-3 border-t px-5 py-3 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        {running ? (
          <>
            <div
              className={`h-1.5 min-w-[8rem] flex-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label={t('stackingExport.building')}
            >
              <div className="h-full rounded-full bg-accent-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <span className={`text-xs tabular-nums ${muted}`}>
              {t('stackingExport.progress', { done: job.status?.filesDone ?? 0, total: job.status?.filesTotal ?? 0 })}
            </span>
            <button type="button" onClick={job.cancel} className={`text-xs underline ${muted}`}>{t('stackingExport.cancel')}</button>
          </>
        ) : (
          <>
            <span className={`flex-1 text-xs ${job.phase === 'error' ? (isDark ? 'text-red-400' : 'text-red-600') : muted}`}>
              {job.phase === 'done' && t('stackingExport.started')}
              {job.phase === 'error' && (job.error ?? t('stackingExport.failed'))}
            </span>
            <button
              type="button"
              disabled={!plan || dates.length === 0 || plan.totals.lights === 0 || isFetching || quality.measuring || !!templateProblem}
              onClick={() => void job.start(() => startStackingExport(objectId, dates, includeNotKept, layout, precalibrated, nameTemplate))}
              className="inline-flex items-center gap-1.5 rounded-xl bg-action px-3.5 py-2 text-xs font-semibold text-action-ink transition hover:bg-action-hover disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {t('stackingExport.download')}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

const RENAME_KEY = 'nebulis.stackingExport.rename' as const;
const TEMPLATE_KEY = 'nebulis.stackingExport.nameTemplate' as const;

/** What is wrong with a template, for a message in the user's language (the server says the same in English). */
function templateIssue(template: string): { kind: 'long' | 'unknown' | 'counter'; token?: string } | null {
  if (!nameTemplateProblem(template)) return null;
  if (template.length > MAX_NAME_TEMPLATE_LENGTH) return { kind: 'long' };
  const unknown = [...template.matchAll(/\{([a-z]+)\}/g)].map(m => m[1]).find(tk => !(NAME_TOKENS as readonly string[]).includes(tk));
  return unknown ? { kind: 'unknown', token: unknown } : { kind: 'counter' };
}

function GroupCard({ group: g, includeNotKept, multiNight }: { group: StackingPlanGroup; includeNotKept: boolean; multiNight: boolean }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const settings = [
    g.exposureSec !== null ? `${g.exposureSec}s` : null,
    g.gain !== null ? t('stackingExport.gain', { value: g.gain }) : null,
    g.binning !== null ? `bin ${g.binning}` : null,
    g.sensorTempC !== null ? `${g.sensorTempC} °C` : null,
    // A night can hold two rotations (before and after a meridian flip), each with its own flats.
    g.cameraAngleDeg != null ? `${g.cameraAngleDeg}°` : null,
    g.camera,
  ].filter(Boolean).join(' · ');
  const groupIssues = g.issues.filter(i => ISSUE_ROW[i.code] === null);

  return (
    <section className={`rounded-xl border p-3 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50/60'}`}>
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
        {multiNight && <span className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{nightLabel(g.night)}</span>}
        <span className={`rounded-lg px-1.5 py-0.5 font-semibold ${isDark ? 'bg-slate-800 text-slate-100' : 'bg-white text-slate-800 ring-1 ring-slate-200'}`}>
          {g.filter ?? t('stackingExport.noFilter')}
        </span>
        <span className={muted}>{settings}</span>
        <span className={`ml-auto tabular-nums ${muted}`}>
          {includeNotKept ? t('stackingExport.lights', { count: g.frames }) : t('stackingExport.lightsKept', { kept: g.kept, total: g.frames })}
        </span>
      </header>
      {g.precalibrated ? (
        <p className={`mt-2 inline-flex items-center gap-1.5 text-xs ${muted}`}>
          <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
          {t('stackingExport.precalibrated')}
        </p>
      ) : (
        <dl className="mt-2 grid gap-1 text-xs">
          {ROWS.map(row => (
            <CalibrationRow key={row} row={row} group={g} issues={g.issues.filter(i => ISSUE_ROW[i.code] === row)} />
          ))}
        </dl>
      )}
      {groupIssues.map(i => (
        <p key={i.code} className={`mt-1 text-[0.6875rem] ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>{t(`stackingExport.issue.${i.code}`, i.params)}</p>
      ))}
    </section>
  );
}

function CalibrationRow({ row, group: g, issues }: { row: typeof ROWS[number]; group: StackingPlanGroup; issues: StackingIssue[] }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const pick: StackingCalibration | null = g[row];
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const error = issues.find(i => i.severity === 'error');
  const warnings = issues.filter(i => i.severity === 'warning');
  // Bias and flat darks stand in for each other on the flats.
  const notNeeded = !pick && !error && (row === 'bias' ? !!g.flatDark : row === 'flatDark' ? !!g.bias : false) && !!g.flat;

  const chips: string[] = [];
  if (pick) {
    chips.push(t('stackingExport.frames', { count: pick.fileCount }));
    if (pick.deltaTempC !== undefined && pick.deltaTempC > 0) chips.push(`Δ ${pick.deltaTempC} °C`);
    if (pick.source === 'attached') chips.push(t('stackingExport.attached'));
    if ((row === 'flat' || row === 'flatDark') && pick.deltaDays === 0) chips.push(t('stackingExport.sameNight'));
  }

  return (
    <div className="grid grid-cols-[4.75rem_1fr] items-start gap-2 sm:grid-cols-[6.5rem_1fr]">
      <dt className={`pt-px ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t(`stackingExport.row.${row}`)}</dt>
      <dd className="min-w-0">
        {pick ? (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="flex min-w-0 max-w-full items-center gap-1.5">
              {warnings.length > 0
                ? <AlertTriangle className={`h-3.5 w-3.5 flex-shrink-0 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} aria-hidden="true" />
                : <CheckCircle2 className={`h-3.5 w-3.5 flex-shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} aria-hidden="true" />}
              <span className={`truncate font-mono text-[0.6875rem] ${isDark ? 'text-slate-200' : 'text-slate-700'}`} title={pick.name}>{pick.name}</span>
            </span>
            <span className={muted}>{chips.join(' · ')}</span>
          </span>
        ) : notNeeded ? (
          <span className={`inline-flex items-center gap-1.5 ${muted}`}>
            <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {t(row === 'bias' ? 'stackingExport.biasNotNeeded' : 'stackingExport.flatDarkNotNeeded')}
          </span>
        ) : error ? (
          <span className={`inline-flex items-center gap-1.5 ${isDark ? 'text-red-400' : 'text-red-700'}`}>
            <XCircle className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
            {t(`stackingExport.issue.${error.code}`, { ...error.params, exposure: g.exposureSec ?? '?', gain: g.gain ?? '?', bin: g.binning ?? '?', filter: g.filter ?? '?' })}
          </span>
        ) : (
          <span className={muted}>–</span>
        )}
        {warnings.map(w => (
          <span key={w.code} className={`block text-[0.6875rem] ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
            {t(`stackingExport.issue.${w.code}`, w.params)}
          </span>
        ))}
      </dd>
    </div>
  );
}
