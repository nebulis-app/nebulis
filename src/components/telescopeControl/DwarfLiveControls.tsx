/**
 * The basic orders under a DWARF's live view, as in the DWARFLAB app: Calibrate; GOTO to an object picked from the catalog (the
 * DWARF calibrates first when it needs to, then tracks); Run with the telephoto's exposure, gain, filter and frame count; and Stop,
 * for the capture or the tracking. The orders return once sent; the overlay on the picture shows the progress.
 * Server side: server/lib/dwarfSchedule/liveControl.ts (POST /planned-sessions/dwarf-control/:action).
 */
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Crosshair, Loader2, Navigation, Play, Square } from 'lucide-react';
import { dwarfControl, type DwarfCommand, type DwarfLiveStatus } from '../../lib/api/plannedSessions';
import { searchDsoCatalog } from '../../lib/api/planner';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { Tip } from '../ui/Tip';
import { getInputClass } from '../ui/formClasses';

const COUNT_KEY = 'nebulis.dwarfLive.count';

interface Props {
  isDark: boolean;
  telescopeId: string;
  status: DwarfLiveStatus | null;
}

/** A refusal code in words, for the codes the DWARF is known to send. */
function refusal(code: number, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const known: Record<number, string> = { [-11501]: 'busy', [-11504]: 'calibrationFailed', [-16309]: 'busy' };
  return known[code] ? t(`dwarfLive.control.refused.${known[code]}`) : t('dwarfLive.control.refused.other', { code });
}

export function DwarfLiveControls({ isDark, telescopeId, status }: Props) {
  const { t } = useTranslation('planner');
  const listId = useId();
  const [object, setObject] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [exposure, setExposure] = useState<number | null>(null);
  const [gain, setGain] = useState<number | null>(null);
  const [filter, setFilter] = useState<number | null>(null);
  const [count, setCount] = useState(() => Number(localStorage.getItem(COUNT_KEY)) || 10);
  const [busy, setBusy] = useState<DwarfCommand | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options = status?.options ?? null;
  const tele = status?.cameras.tele;
  // Start from what the DWARF has now, once it has told it.
  useEffect(() => {
    if (!options || !tele) return;
    setExposure(prev => prev ?? options.exposures.find(e => e.name === tele.exposure)?.value ?? options.exposures[0]?.value ?? null);
    setGain(prev => prev ?? (tele.gain !== null && options.gains.includes(tele.gain) ? tele.gain : options.gains[0] ?? null));
    setFilter(prev => prev ?? options.filters.find(f => f.label === tele.filter)?.index ?? options.filters[0]?.index ?? null);
  }, [options, tele]);
  useEffect(() => { localStorage.setItem(COUNT_KEY, String(count)); }, [count]);

  useEffect(() => {
    const q = object.trim();
    if (q.length < 2) { setSuggestions([]); return; }
    const timer = setTimeout(() => {
      searchDsoCatalog(q, 8)
        .then(r => setSuggestions(r.results.map(e => (e.commonNames[0] ? `${e.id} · ${e.commonNames[0]}` : e.id))))
        .catch(() => setSuggestions([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [object]);

  const run = async (command: DwarfCommand, order: () => Promise<unknown>) => {
    setBusy(command);
    setError(null);
    try { await order(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(null); }
  };

  const connected = status?.connected === true;
  const active = status?.activity !== null && status?.activity !== undefined;
  const lastError = status?.lastError && Date.now() - status.lastError.at < 5 * 60_000 ? status.lastError : null;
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
          const target = object.split(' · ')[0].trim();
          if (target) void run('goto', () => dwarfControl.goto(telescopeId, target));
        }}>
          <input
            type="text"
            value={object}
            onChange={e => setObject(e.target.value)}
            list={listId}
            placeholder={t('dwarfLive.control.objectPlaceholder')}
            aria-label={t('dwarfLive.control.object')}
            className={`${field} min-w-0 flex-1`}
          />
          <datalist id={listId}>{suggestions.map(s => <option key={s} value={s} />)}</datalist>
          <Tip text={t('dwarfLive.control.goto')} describe={false} className="inline-flex">
            <Button type="submit" variant="secondary" aria-label={t('dwarfLive.control.goto')} className="max-sm:!w-10 max-sm:!px-0"
              disabled={!connected || busy !== null || !object.trim()}>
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
        <label className="flex flex-col gap-0.5">
          <span className={`text-xs ${muted}`}>{t('dwarfLive.exposure')}</span>
          <Select value={exposure ?? ''} disabled={!options} onChange={e => setExposure(Number(e.target.value))} className="w-24">
            {options?.exposures.map(e => <option key={e.value} value={e.value}>{e.name} s</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className={`text-xs ${muted}`}>{t('dwarfLive.gain')}</span>
          <Select value={gain ?? ''} disabled={!options} onChange={e => setGain(Number(e.target.value))} className="w-24">
            {options?.gains.map(g => <option key={g} value={g}>{g}</option>)}
          </Select>
        </label>
        {options && options.filters.length > 0 && (
          <label className="flex flex-col gap-0.5">
            <span className={`text-xs ${muted}`}>{t('dwarfLive.control.filter')}</span>
            <Select value={filter ?? ''} onChange={e => setFilter(Number(e.target.value))} className="w-28">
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
          disabled={!connected || busy !== null || exposure === null || gain === null || (filter === null && (options?.filters.length ?? 0) > 0)}
          onClick={() => void run('shoot', () => dwarfControl.shoot(telescopeId, { exposure: exposure!, gain: gain!, filter: options?.filters.length ? filter : null, count }))}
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
