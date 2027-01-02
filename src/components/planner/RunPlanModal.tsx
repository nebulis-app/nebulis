/**
 * "Run on telescope": checks the night's plan against a live Seestar, then sends it to the telescope to run by itself. The checks are
 * the server's (a telescope that is not connected stops the run; a target that sinks too low, the Moon close to a target, cloud on the
 * forecast, or centering that cannot run are warnings), and each is worded here from its code.
 *
 * The telescope runs the whole plan on its own.
 *
 * A DWARF 3 can be picked too: it takes the plan as an on-device shooting schedule, with its own checks and per-block capture settings
 * (DwarfRunPanel), and shoots it without Nebulis.
 */
import { useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Ban, Check, Gauge, Info, Play, X } from 'lucide-react';
import { listTelescopes } from '../../lib/api/telescopes';
import { isScheduleDwarfKind, isSeestarKind } from '../../lib/telescopePresets';
import { preflightPlanRun, startTelescopePlan, type PreflightItem, type PlanRunRequest } from '../../lib/api/planRun';
import { useConnectionKey } from '../telescopeControl/ops/helpers';
import type { PlannedSession } from '../../lib/api/plannedSessions';
import { formatHm } from '../../lib/timeFormat';
import { Select } from '../ui/Select';
import { Checkbox } from '../ui/Checkbox';
import { setUiSetting } from '../../lib/uiSettings';
import { DwarfRunPanel } from './DwarfRunPanel';
import { Modal } from '../ui/Modal';
import { Tip } from '../ui/Tip';
import { ChoiceRow } from '../telescopeControl/missionParts';
import { NATIVE_EXPOSURES, NATIVE_KEYS, storedNativeSettings } from '../telescopeControl/nativeImagingOptions';

interface Props {
  isDark: boolean;
  isAdmin: boolean;
  /** The night's blocks. */
  sessions: PlannedSession[];
  /** The site's time zone, for the clock times. */
  timeZone: string | undefined;
  /** The observing night (YYYY-MM-DD). A DWARF is offered only when it is given: its schedule is named after the night. */
  night?: string;
  /** Pins the telescope when the dialog is opened from that telescope's own Control page, instead of the remembered or first one. */
  telescopeId?: string;
  onClose: () => void;
}

const LAST_TELESCOPE_KEY = 'nebulis_plan_run_telescope';

function rememberedTelescope(): string | null {
  try { return localStorage.getItem(LAST_TELESCOPE_KEY); } catch { return null; }
}

/** A tick box whose explanation sits behind an (i), so the list of options stays short. */
function PlanOption({ isDark, label, aboutLabel, help, checked, onChange }: { isDark: boolean; label: string; aboutLabel: string; help: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const helpId = useId();
  return (
    <div className="flex items-center gap-1">
      <Checkbox checked={checked} onChange={onChange} inputProps={{ 'aria-describedby': helpId }}>
        <span>{label}</span>
      </Checkbox>
      <span id={helpId} className="sr-only">{help}</span>
      <Tip text={help} describe={false} className="inline-flex shrink-0">
        <button
          type="button"
          aria-label={aboutLabel}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${isDark ? 'text-slate-500 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'}`}
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </Tip>
    </div>
  );
}

export function RunPlanModal({ isDark, isAdmin, sessions, timeZone, night, telescopeId: pinnedTelescopeId, onClose }: Props) {
  const { t } = useTranslation('planner');
  const { t: tSettings } = useTranslation('settings');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [telescopeId, setTelescopeId] = useState<string | null>(rememberedTelescope);
  const [autofocus, setAutofocus] = useState(false);
  const [parkWhenDone, setParkWhenDone] = useState(false);
  const [focusGuard, setFocusGuard] = useState(false);
  const [dewHeater, setDewHeater] = useState(false);
  // The same choice as Control's "Telescope imaging", remembered in the same place.
  const [exposureS, setExposureS] = useState(() => storedNativeSettings().exposure);
  const pickExposure = (value: number) => {
    setExposureS(value);
    try { setUiSetting(NATIVE_KEYS.exposure, String(value)); } catch { /* the choice still applies this time */ }
  };

  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  const seestars = useMemo(
    () => (telescopes.data ?? []).filter(p => isSeestarKind(p.kind) || (night !== undefined && isScheduleDwarfKind(p.kind) && !p.archivedAt)),
    [telescopes.data, night],
  );
  // The remembered telescope if it still exists, else the first one.
  const chosen = seestars.find(p => p.id === (pinnedTelescopeId ?? telescopeId)) ?? seestars[0] ?? null;
  const dwarf = chosen !== null && isScheduleDwarfKind(chosen.kind);

  // A block planned for another telescope is that telescope's to shoot. One whose telescope is gone is anyone's again.
  const { blocks, otherCount } = useMemo(() => {
    const live = new Set((telescopes.data ?? []).filter(p => !p.archivedAt).map(p => p.id));
    const night = sessions.filter(s => !s.skipped).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const mine = night.filter(s => !s.telescopeId || s.telescopeId === chosen?.id || !live.has(s.telescopeId));
    return { blocks: mine, otherCount: night.length - mine.length };
  }, [sessions, telescopes.data, chosen?.id]);
  const request: PlanRunRequest | null = chosen && !dwarf && blocks.length > 0
    ? { telescopeId: chosen.id, sessionIds: blocks.map(b => b.id), center: false, parkWhenDone }
    : null;

  const preflight = useQuery({
    // Parking after the plan does not change any check, so it stays out of the key: a new key would empty the list and the dialog would jump.
    queryKey: ['plan-run-preflight', request?.telescopeId, request?.sessionIds.join(',')],
    queryFn: () => preflightPlanRun(request as PlanRunRequest),
    enabled: request !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const keyQuery = useConnectionKey();
  const keyPresent = keyQuery.data?.present ?? true;

  // The telescope's own plan runs without Nebulis, so closing the dialog would leave nothing to show it worked: say what was sent.
  const [sentCount, setSentCount] = useState<number | null>(null);
  const start = useMutation({
    mutationFn: async (): Promise<number> => {
      const sent = await startTelescopePlan({
        telescopeId: chosen?.id ?? '',
        sessionIds: blocks.map(b => b.id),
        autofocus,
        parkWhenDone,
        focusGuard,
        dewHeater,
        exposureS,
      });
      if (!sent.sent) throw new Error(t('planRun.method.notSent'));
      return sent.plan?.targets.length ?? blocks.length;
    },
    onSuccess: count => {
      void queryClient.invalidateQueries({ queryKey: ['telescope-plan'] });
      setSentCount(count);
    },
  });

  const nameOf = (id?: number) => blocks.find(b => b.id === id)?.objectName ?? '';
  const clock = (iso: string) => formatHm(new Date(iso), timeZone);

  const wording = (item: PreflightItem): string => {
    const d = item.data ?? {};
    return t(`planRun.check.${item.code}`, { object: nameOf(item.blockId), ...d });
  };

  const items = preflight.data?.items ?? [];
  const blocked = items.some(i => i.level === 'block');
  const startError = start.error instanceof Error ? start.error.message : null;
  const canStart = isAdmin && request !== null && keyPresent && preflight.data !== undefined && !blocked && !start.isPending;

  const surface = isDark ? 'bg-slate-900 text-slate-100 ring-slate-700' : 'bg-white text-slate-900 ring-slate-200';
  const faint = isDark ? 'text-slate-400' : 'text-slate-500';

  const picker = (
    <label className="block text-sm">
      <span className={`mb-1 block text-xs font-medium ${faint}`}>{t('planRun.telescope')}</span>
      <Select
        value={chosen?.id ?? ''}
        disabled={pinnedTelescopeId !== undefined}
        onChange={e => {
          setTelescopeId(e.target.value);
          try { setUiSetting(LAST_TELESCOPE_KEY, e.target.value); } catch { /* the choice still applies this time */ }
        }}
        isDark={isDark}
      >
        {seestars.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
    </label>
  );

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('planRun.title')}
      hideTitle
      className={`flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl ring-1 ${surface}`}
    >
        <header className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <h2 id="run-plan-title" className="font-display text-base font-semibold">{t('planRun.title')}</h2>
          <button type="button" onClick={onClose} aria-label={t('planRun.close')} className="flex h-9 w-9 items-center justify-center rounded-xl opacity-60 transition hover:opacity-100"><X className="h-4 w-4" /></button>
        </header>

        {dwarf && chosen && night !== undefined ? (
          <>
            <div className="px-5 pt-4">{picker}</div>
            <DwarfRunPanel
              key={chosen.id}
              isDark={isDark}
              isAdmin={isAdmin}
              telescopeId={chosen.id}
              blocks={blocks}
              otherCount={otherCount}
              night={night}
              timeZone={timeZone}
              onClose={onClose}
              onOpenControl={() => { navigate(`/control/${encodeURIComponent(chosen.id)}`); onClose(); }}
            />
          </>
        ) : (<>
        <div className="space-y-5 overflow-y-auto px-5 py-4">
          {sentCount !== null ? (
            <div role="status" className="space-y-3">
              <p className="flex items-start gap-2 text-sm text-emerald-500"><Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('planRun.method.sent', { count: sentCount })}</p>
              <button
                type="button"
                onClick={() => { navigate(`/control/${encodeURIComponent(chosen?.id ?? '')}`); onClose(); }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-action h-10 px-4 text-sm font-semibold text-action-ink transition hover:bg-action-hover"
              >
                <Gauge className="h-4 w-4" aria-hidden="true" />
                {t('planRun.method.openControl')}
              </button>
            </div>
          ) : seestars.length === 0 ? (
            <p className="text-sm">{telescopes.isPending ? t('planRun.loading') : t('planRun.noSeestar')}</p>
          ) : (
            <>
              {picker}

              <section aria-label={t('planRun.blocks')}>
                <h3 className={`mb-2 text-xs font-semibold ${faint}`}>{t('planRun.blocks')}</h3>
                {blocks.length === 0 ? (
                  <p className="text-sm">{t('planRun.noBlocks')}</p>
                ) : (
                  <ol className="space-y-1.5">
                    {blocks.map(b => (
                      <li key={b.id} className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate font-medium">{b.objectName}</span>
                        <span className={`shrink-0 text-xs tabular-nums ${faint}`}>
                          {t('planRun.timeRange', { start: clock(b.startTime), end: clock(b.endTime) })}{b.filter ? ` · ${b.filter}` : ''}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
                {otherCount > 0 && <p className={`mt-2 text-xs ${faint}`}>{t('dwarfExport.otherTelescope', { count: otherCount, name: chosen.name })}</p>}
              </section>

              <ChoiceRow
                isDark={isDark}
                label={tSettings('telescopeControl.capture.exposure')}
                disabled={!isAdmin || start.isPending}
                options={NATIVE_EXPOSURES.map(value => ({ value: value as number, label: tSettings('telescopeControl.capture.seconds', { count: value }) }))}
                selected={exposureS}
                labelClassName={`text-xs font-semibold ${faint}`}
                onSelect={pickExposure}
              />

              <section aria-label={t('planRun.options')}>
                <PlanOption isDark={isDark} label={t('planRun.focusEach')} aboutLabel={tSettings('alerts.about', { name: t('planRun.focusEach') })} help={t('planRun.focusEachHelp')} checked={autofocus} onChange={setAutofocus} />
                <PlanOption isDark={isDark} label={t('planRun.park')} aboutLabel={tSettings('alerts.about', { name: t('planRun.park') })} help={t('planRun.parkHelp')} checked={parkWhenDone} onChange={setParkWhenDone} />
                <PlanOption isDark={isDark} label={t('planRun.monitorFocus')} aboutLabel={tSettings('alerts.about', { name: t('planRun.monitorFocus') })} help={t('planRun.monitorFocusHelp')} checked={focusGuard} onChange={setFocusGuard} />
                {focusGuard && (
                  <p role="note" className={`flex items-start gap-2 rounded-lg bg-amber-500/15 px-3 py-2 text-xs ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('planRun.monitorFocusWarning')}</span>
                  </p>
                )}
                <PlanOption isDark={isDark} label={t('planRun.dewHeater')} aboutLabel={tSettings('alerts.about', { name: t('planRun.dewHeater') })} help={t('planRun.dewHeaterHelp')} checked={dewHeater} onChange={setDewHeater} />
              </section>

              <section aria-label={t('planRun.checks')}>
                <h3 className={`mb-2 text-xs font-semibold ${faint}`}>{t('planRun.checks')}</h3>
                {preflight.isPending && request !== null ? (
                  <p className={`text-sm ${faint}`}>{t('planRun.checking')}</p>
                ) : preflight.isError ? (
                  <p role="alert" className="text-sm text-red-500">{t('planRun.checkFailed', { message: preflight.error instanceof Error ? preflight.error.message : '' })}</p>
                ) : items.length === 0 ? (
                  <p className="flex items-center gap-2 text-sm text-emerald-500"><Check className="h-4 w-4" aria-hidden="true" />{t('planRun.allClear')}</p>
                ) : (
                  <ul className="space-y-1.5">
                    {items.map((item, i) => (
                      <li key={`${item.code}-${item.blockId ?? 'all'}-${i}`} className={`flex items-start gap-2 text-sm ${item.level === 'block' ? 'text-red-500' : ''}`}>
                        {item.level === 'block'
                          ? <Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />}
                        <span>{wording(item)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <p className={`rounded-lg px-3 py-2 text-xs ${isDark ? 'bg-slate-800/70' : 'bg-slate-100'} ${faint}`}>{t('planRun.method.telescopeHelp')}</p>
              {!keyPresent && <p role="alert" className="text-sm text-amber-500">{t('planRun.method.needsKey')}</p>}
              {!isAdmin && <p className={`text-xs ${faint}`}>{t('planRun.adminOnly')}</p>}
              {startError && <p role="alert" className="text-sm text-red-500">{t('planRun.startFailed', { message: startError })}</p>}
            </>
          )}
        </div>

        <footer className="flex justify-end gap-2 border-t border-white/10 px-5 py-3">
          <button type="button" onClick={onClose} className={`h-10 rounded-xl px-4 text-sm font-medium ${isDark ? 'bg-slate-800 hover:bg-slate-700' : 'bg-slate-100 hover:bg-slate-200'}`}>{sentCount !== null ? t('planRun.close') : t('planRun.cancel')}</button>
          {sentCount === null && <button
            type="button"
            disabled={!canStart}
            onClick={() => start.mutate()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-action h-10 px-4 text-sm font-semibold text-action-ink transition hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            {start.isPending ? t('planRun.starting') : t('planRun.start')}
          </button>}
        </footer>
        </>)}
    </Modal>
  );
}
