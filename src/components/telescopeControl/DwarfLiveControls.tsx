/**
 * The basic orders under a DWARF's live view, as in the DWARFLAB app: Calibrate; GOTO to an object picked from the catalog (the
 * DWARF calibrates first when it needs to, then tracks); Run with the telephoto's exposure, gain, filter and frame count; and Stop,
 * for the capture or the tracking. The orders return once sent; the overlay on the picture shows the progress.
 * Server side: server/lib/dwarfSchedule/liveControl.ts (POST /planned-sessions/dwarf-control/:action).
 */
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Crosshair, Loader2, Navigation, Play, Square } from 'lucide-react';
import { DWARF_SOLAR_TARGETS, dwarfControl, type DwarfCommand, type DwarfLiveStatus, type DwarfSolarTarget } from '../../lib/api/plannedSessions';
import { searchDsoCatalog } from '../../lib/api/planner';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { Tip } from '../ui/Tip';
import { getInputClass } from '../ui/formClasses';
import { segment } from '../filters/selection';
import { setUiSetting, uiSettingsStore } from '../../lib/uiSettings';

const COUNT_KEY = 'nebulis.dwarfLive.count';

interface Props {
  isDark: boolean;
  telescopeId: string;
  status: DwarfLiveStatus | null;
  /** Orders sent from the focus buttons above the picture, so their refusals show here too. */
  focusSent: DwarfCommand[];
}

/** A refusal code in words, for the codes the DWARF is known to send. */
function refusal(code: number, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const known: Record<number, string> = { [-11501]: 'busy', [-11504]: 'calibrationFailed', [-15100]: 'autofocusFailed', [-15101]: 'autofocusFailed', [-16309]: 'busy' };
  return known[code] ? t(`dwarfLive.control.refused.${known[code]}`) : t('dwarfLive.control.refused.other', { code });
}

export function DwarfLiveControls({ isDark, telescopeId, status, focusSent }: Props) {
  const { t } = useTranslation('planner');
  const listId = useId();
  const [object, setObject] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [exposure, setExposure] = useState<number | null>(null);
  const [auto, setAuto] = useState<boolean | null>(null);
  const [gain, setGain] = useState<number | null>(null);
  const [filter, setFilter] = useState<number | null>(null);
  const [count, setCountState] = useState(() => Number(uiSettingsStore.getItem(COUNT_KEY)) || 10);
  const setCount = (next: number) => { setCountState(next); setUiSetting(COUNT_KEY, String(next)); };
  // The orders sent from this page: a refusal is shown only for one of them, not for one sent before it opened.
  const [sent, setSent] = useState<DwarfCommand[]>([]);
  const [solar, setSolar] = useState<DwarfSolarTarget>('moon');
  const [busy, setBusy] = useState<DwarfCommand | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options = status?.options ?? null;
  const tele = status?.cameras.tele;
  // Until a value is picked, each one follows what the DWARF has now.
  const exposureValue = exposure ?? (options && tele ? options.exposures.find(e => e.name === tele.exposure)?.value ?? options.exposures[0]?.value ?? null : null);
  const gainValue = gain ?? (options && tele ? (tele.gain !== null && options.gains.includes(tele.gain) ? tele.gain : options.gains[0] ?? null) : null);
  // Auto: the camera sets exposure and gain, and the filter stays; it follows the DWARF until switched here.
  const autoOn = auto ?? (tele?.exposureAuto === true);
  const filterValue = filter ?? (options && tele ? options.filters.find(f => f.label === tele.filter)?.index ?? options.filters[0]?.index ?? null : null);

  const query = object.trim();
  useEffect(() => {
    if (query.length < 2) return;
    const q = query;
    const timer = setTimeout(() => {
      searchDsoCatalog(q, 8)
        .then(r => setSuggestions(r.results.map(e => (e.commonNames[0] ? `${e.id} · ${e.commonNames[0]}` : e.id))))
        .catch(() => setSuggestions([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  const shownSuggestions = query.length < 2 ? [] : suggestions;

  const run = async (command: DwarfCommand, order: () => Promise<unknown>) => {
    setBusy(command);
    setError(null);
    setSent(previous => (previous.includes(command) ? previous : [...previous, command]));
    try { await order(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(null); }
  };

  /**
   * A setting goes to the DWARF at once, as in the app. The choice shows here while it is sent, then the DWARF's own value takes
   * over again (the server reads the settings back before answering; the status comes every 2 s).
   */
  const apply = (change: { auto?: boolean; exposure?: number; gain?: number; filter?: number }, show: () => void) => {
    show();
    void run('settings', () => dwarfControl.settings(telescopeId, change)).finally(() => {
      setTimeout(() => { setAuto(null); setExposure(null); setGain(null); setFilter(null); }, 2_500);
    });
  };

  const connected = status?.connected === true;
  const active = status?.activity !== null && status?.activity !== undefined;
  // In solar system mode the GOTO picks the Moon or a planet (the Sun is left out: it needs the solar filter).
  const solarMode = status?.mode === 'solar-system';
  // The settings are deep sky's (their ids are read for mode 2): in another mode the DWARF refuses them (-3).
  const deepSky = status?.mode === 'deep-sky';
  const lastError = status?.lastError && (sent.includes(status.lastError.command) || focusSent.includes(status.lastError.command)) ? status.lastError : null;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const field = `${getInputClass(isDark)} !h-10 !py-0`;
  const icon = (command: DwarfCommand, Icon: typeof Play) =>
    busy === command ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Icon className="h-4 w-4" aria-hidden />;

  // On a phone the three order buttons show only their icon; the name stays as the aria-label and in a Tip.
  const label = (key: string) => <span className="hidden sm:inline">{t(key)}</span>;

  return (
    <div className="mt-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Tip text={t('dwarfLive.control.calibrate')} describe={false} className="inline-flex">
          <Button variant="secondary" aria-label={t('dwarfLive.control.calibrate')} className="max-sm:!w-10 max-sm:!px-0"
            disabled={!connected || busy !== null} onClick={() => void run('calibrate', () => dwarfControl.calibrate(telescopeId))}>
            {icon('calibrate', Crosshair)}{label('dwarfLive.control.calibrate')}
          </Button>
        </Tip>
        <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={e => {
          e.preventDefault();
          if (solarMode) { void run('goto', () => dwarfControl.gotoSolar(telescopeId, solar)); return; }
          const target = object.split(' · ')[0].trim();
          if (target) void run('goto', () => dwarfControl.goto(telescopeId, target));
        }}>
          {solarMode ? (
            <Select isDark={isDark} value={solar} onChange={e => setSolar(e.target.value as DwarfSolarTarget)}
              aria-label={t('dwarfLive.control.object')} className="min-w-0 flex-1">
              {DWARF_SOLAR_TARGETS.map(target => <option key={target} value={target}>{t(`dwarfLive.solar.${target}`)}</option>)}
            </Select>
          ) : (<>
          <input
            type="text"
            value={object}
            onChange={e => setObject(e.target.value)}
            list={listId}
            placeholder={t('dwarfLive.control.objectPlaceholder')}
            aria-label={t('dwarfLive.control.object')}
            className={`${field} min-w-0 flex-1`}
          />
          <datalist id={listId}>{shownSuggestions.map(s => <option key={s} value={s} />)}</datalist>
          </>)}
          <Tip text={t('dwarfLive.control.goto')} describe={false} className="inline-flex">
            <Button type="submit" variant="secondary" aria-label={t('dwarfLive.control.goto')} className="max-sm:!w-10 max-sm:!px-0"
              disabled={!connected || busy !== null || (!solarMode && !object.trim())}>
              {icon('goto', Navigation)}{label('dwarfLive.control.goto')}
            </Button>
          </Tip>
        </form>
        <Tip text={t('dwarfLive.control.stop')} describe={false} className="inline-flex">
          <Button variant="danger" aria-label={t('dwarfLive.control.stop')} className="max-sm:!w-10 max-sm:!px-0"
            disabled={!connected || busy !== null || !active} onClick={() => void run('stop', () => dwarfControl.stop(telescopeId))}>
            {icon('stop', Square)}{label('dwarfLive.control.stop')}
          </Button>
        </Tip>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <Tip text={t('dwarfLive.control.autoHint')} describe={false} className="inline-flex">
          <button type="button" aria-pressed={autoOn} disabled={!connected || busy !== null || !deepSky} onClick={() => apply(!autoOn ? { auto: true } : { exposure: exposureValue ?? undefined, gain: gainValue ?? undefined }, () => setAuto(!autoOn))}
            className={`${segment(isDark, autoOn)} !h-10 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'}`}>
            {t('dwarfLive.auto')}
          </button>
        </Tip>
        <label className="flex flex-col gap-0.5">
          <span className={`text-xs ${muted}`}>{t('dwarfLive.exposure')}</span>
          <Select value={exposureValue ?? ''} disabled={!options || autoOn || !deepSky} onChange={e => { const value = Number(e.target.value); apply({ exposure: value }, () => setExposure(value)); }} className="w-24">
            {options?.exposures.map(e => <option key={e.value} value={e.value}>{e.name} s</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className={`text-xs ${muted}`}>{t('dwarfLive.gain')}</span>
          <Select value={gainValue ?? ''} disabled={!options || autoOn || !deepSky} onChange={e => { const value = Number(e.target.value); apply({ gain: value }, () => setGain(value)); }} className="w-24">
            {options?.gains.map(g => <option key={g} value={g}>{g}</option>)}
          </Select>
        </label>
        {options && options.filters.length > 0 && (
          <label className="flex flex-col gap-0.5">
            <span className={`text-xs ${muted}`}>{t('dwarfLive.control.filter')}</span>
            <Select value={filterValue ?? ''} disabled={autoOn || !deepSky} onChange={e => { const value = Number(e.target.value); apply({ filter: value }, () => setFilter(value)); }} className="w-28">
              {options.filters.map(f => <option key={f.index} value={f.index}>{f.label}</option>)}
            </Select>
          </label>
        )}
        <label className="flex flex-col gap-0.5">
          <span className={`text-xs ${muted}`}>{t('dwarfLive.control.count')}</span>
          <input type="number" min={1} max={options?.maxCount ?? 999} value={count}
            onChange={e => setCount(Math.max(1, Math.min(options?.maxCount ?? 999, Math.round(Number(e.target.value) || 1))))}
            className={`${field} !w-24`} />
        </label>
        <Button variant="primary"
          disabled={!connected || busy !== null || (!autoOn && (exposureValue === null || gainValue === null)) || (filterValue === null && (options?.filters.length ?? 0) > 0)}
          onClick={() => void run('shoot', () => dwarfControl.shoot(telescopeId, {
            exposure: exposureValue ?? 0, gain: gainValue ?? 0, filter: options?.filters.length ? filterValue : null, count, auto: autoOn,
          }))}
        >
          {icon('shoot', Play)}{t('dwarfLive.control.run')}
        </Button>
      </div>

      {(error || lastError) && (
        <p role="alert" className={`text-sm ${isDark ? 'text-red-400' : 'text-red-700'}`}>
          {error ?? t('dwarfLive.control.refusedBy', { command: t(`dwarfLive.control.${lastError!.command === 'shoot' ? 'run' : lastError!.command}`), reason: refusal(lastError!.code, t) })}
        </p>
      )}
      {!connected && status?.error === 'occupied' && <p className={`text-xs ${muted}`}>{t('dwarfLive.control.occupied')}</p>}
    </div>
  );
}
