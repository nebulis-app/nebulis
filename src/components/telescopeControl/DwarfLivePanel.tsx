/**
 * "Live view", on a DWARF's Control page: what its telephoto or wide-angle camera sees now, the picture the DWARFLAB app shows, so the
 * DWARF can be followed from Nebulis while it moves, tracks or shoots. It works with the app open too. The picture is asked about twice a
 * second while the page is in view, and the other camera now and then so switching is instant. One sun button steps the telephoto
 * stretch through off, soft and medium (soft by default), as the app shows its stack; the picture is still
 * the newest frame, not a stack. The server stops reading a stream soon after nobody asks. Server side:
 * server/lib/dwarfSchedule/liveView.ts (GET /planned-sessions/dwarf-live).
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Focus, Loader2, Sun, SunDim, SunMedium, VideoOff } from 'lucide-react';
import { dwarfControl, fetchDwarfLiveFrame, type DwarfCamera, type DwarfCommand, type DwarfMode, type DwarfModeName, type DwarfStretch } from '../../lib/api/plannedSessions';
import { segment, segmentGroup } from '../filters/selection';
import { Tip } from '../ui/Tip';
import { DwarfFocusControls } from './DwarfFocusControls';
import { Select } from '../ui/Select';
import { DwarfLiveControls } from './DwarfLiveControls';
import { DwarfLiveOverlay } from './DwarfLiveOverlay';
import { useDwarfLiveStatus } from './useDwarfLiveStatus';
import { setUiSetting, uiSettingsStore } from '../../lib/uiSettings';
import { panelClasses } from './styles';

/** Between one picture arriving and the next ask. */
const ASK_EVERY_MS = 500;
/** After a failure, so a DWARF that is off is not asked twice a second. */
const RETRY_MS = 3000;
/**
 * The camera not on show is asked this often, and the picture dropped, so its stream stays open on the server (which lets one go after
 * 30 s unasked): a DWARF's stream takes 10 to 20 s to give its first picture, and switching would otherwise wait that long.
 */
const KEEP_WARM_MS = 10_000;
const STRETCH_KEY = 'nebulis.dwarfLive.stretch';
/** One button steps through these, and back to off. */
/** The DWARF's shooting modes, in the app's order. */
const DWARF_MODES = ['general', 'deepSky', 'solarSystem', 'milkyWay', 'starTrails', 'autoCapture', 'panorama'] as const;
/** The modes Nebulis can set, and their names in the API. */
/** The API's mode names as the selector's (and the texts') keys. */
const MODE_KEYS: Record<DwarfModeName, (typeof DWARF_MODES)[number]> = {
  'general': 'general', 'deep-sky': 'deepSky', 'solar-system': 'solarSystem', 'milky-way': 'milkyWay', 'star-trails': 'starTrails', 'auto-capture': 'autoCapture', 'panorama': 'panorama',
};
const SETTABLE_MODES: Partial<Record<(typeof DWARF_MODES)[number], DwarfMode>> = { deepSky: 'deep-sky', solarSystem: 'solar-system' };

const STRETCH_LEVELS = ['off', 'soft', 'medium'] as const;
type StretchChoice = (typeof STRETCH_LEVELS)[number];

interface Props {
  isDark: boolean;
  telescopeId: string;
}

export function DwarfLivePanel({ isDark, telescopeId }: Props) {
  const { t } = useTranslation('planner');
  const [camera, setCamera] = useState<DwarfCamera>('tele');
  // The focus button opens a line of focus controls under the picture (telephoto only).
  const [focusOpen, setFocusOpen] = useState(false);
  const [focusSent, setFocusSent] = useState<DwarfCommand[]>([]);
  // Soft by default: at night the frame as shot is nearly black, while the app shows its stack stretched.
  const [stretch, setStretchState] = useState<StretchChoice>(() => {
    const stored = uiSettingsStore.getItem(STRETCH_KEY);
    return (STRETCH_LEVELS as readonly string[]).includes(stored ?? '') ? stored as StretchChoice : 'soft';
  });
  const setStretch = (next: StretchChoice) => { setStretchState(next); setUiSetting(STRETCH_KEY, next); };
  // Only the telephoto picture is stretched: the wide-angle camera shows the surroundings.
  const asked: DwarfStretch | null = camera === 'tele' && stretch !== 'off' ? stretch : null;
  // The picture and the error belong to what was asked: a new camera or stretch starts with neither, without a reset in an effect.
  const frameKey = `${telescopeId}:${camera}:${asked ?? 'off'}`;
  const [frame, setFrame] = useState<{ key: string; url: string | null; error: string | null }>({ key: '', url: null, error: null });
  const url = frame.key === frameKey ? frame.url : null;
  const error = frame.key === frameKey ? frame.error : null;
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');

  const status = useDwarfLiveStatus(telescopeId, visible);
  // The mode shown is the DWARF's; a change sent from here shows at once, until the DWARF reports it.
  const [switchingMode, setSwitchingMode] = useState(false);
  const shownMode = MODE_KEYS[status?.mode ?? 'deep-sky'];
  const changeMode = async (mode: (typeof DWARF_MODES)[number]) => {
    const target = SETTABLE_MODES[mode];
    if (!target) return;
    setSwitchingMode(true);
    setFocusSent(previous => (previous.includes('mode') ? previous : [...previous, 'mode']));
    try { await dwarfControl.mode(telescopeId, target); } catch { /* the refusal comes back in the status */ } finally { setSwitchingMode(false); }
  };

  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      let wait = ASK_EVERY_MS;
      try {
        const blob = await fetchDwarfLiveFrame(telescopeId, camera, asked, abort.signal);
        if (abort.signal.aborted) return;
        const created = blob ? URL.createObjectURL(blob) : null;
        setFrame(previous => {
          const same = previous.key === frameKey;
          return { key: frameKey, url: created ?? (same ? previous.url : null), error: null };
        });
      } catch (err) {
        if (abort.signal.aborted) return;
        const message = err instanceof Error ? err.message : String(err);
        setFrame(previous => ({ key: frameKey, url: previous.key === frameKey ? previous.url : null, error: message }));
        wait = RETRY_MS;
      }
      timer = setTimeout(() => void ask(), wait);
    };
    void ask();
    return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [telescopeId, camera, visible, asked, frameKey]);

  useEffect(() => {
    if (!visible) return;
    const other: DwarfCamera = camera === 'tele' ? 'wide' : 'tele';
    const abort = new AbortController();
    const warm = () => { fetchDwarfLiveFrame(telescopeId, other, null, abort.signal).catch(() => { /* only keeps the stream open */ }); };
    warm();
    const timer = setInterval(warm, KEEP_WARM_MS);
    return () => { abort.abort(); clearInterval(timer); };
  }, [telescopeId, camera, visible]);

  // A picture's object URL is let go once another replaces it or the panel closes.
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <section aria-labelledby={`dwarf-live-${telescopeId}`} className={`${panelClasses(isDark)} ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <div className="min-w-0 basis-full">
          <h2 id={`dwarf-live-${telescopeId}`} className="font-display text-lg font-semibold">{t('dwarfLive.title')}</h2>
          <p className={`text-xs ${muted}`}>{t('dwarfLive.subtitle')}</p>
        </div>
        <div role="group" aria-label={t('dwarfLive.camera')} className={segmentGroup(isDark)}>
          {(['wide', 'tele'] as const).map(value => (
            <button key={value} type="button" aria-pressed={camera === value} onClick={() => setCamera(value)} className={segment(isDark, camera === value)}>
              {t(`dwarfLive.${value}`)}
            </button>
          ))}
        </div>
        {camera === 'tele' && (
          <Tip text={`${t('dwarfLive.stretch')}: ${t(`dwarfLive.stretch_${stretch}`)}. ${t('dwarfLive.stretchHint')}`} describe={false} className="inline-flex">
            <button
              type="button"
              aria-label={`${t('dwarfLive.stretch')}: ${t(`dwarfLive.stretch_${stretch}`)}`}
              aria-pressed={stretch !== 'off'}
              onClick={() => setStretch(STRETCH_LEVELS[(STRETCH_LEVELS.indexOf(stretch) + 1) % STRETCH_LEVELS.length])}
              className={`${segment(isDark, false)} !h-10 !w-10 !px-0 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'}`}
            >
              {stretch === 'off' && <SunDim aria-hidden="true" className={`h-5 w-5 ${muted}`} />}
              {stretch === 'soft' && <SunMedium aria-hidden="true" className="h-5 w-5 text-accent-400" />}
              {stretch === 'medium' && <Sun aria-hidden="true" className="h-5 w-5 text-accent-400" />}
            </button>
          </Tip>
        )}
        {camera === 'tele' && (
          <button
            type="button"
            aria-expanded={focusOpen}
            onClick={() => setFocusOpen(open => !open)}
            className={`${segment(isDark, focusOpen)} !h-10 gap-1.5 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'}`}
          >
            <Focus aria-hidden="true" className="h-5 w-5" />
            {t('dwarfLive.focus.title')}
          </button>
        )}
        {camera === 'tele' && focusOpen && (
          <DwarfFocusControls isDark={isDark} telescopeId={telescopeId} status={status}
            onSent={command => setFocusSent(previous => (previous.includes(command) ? previous : [...previous, command]))} />
        )}
        {/* The DWARF's shooting mode, as in the app. Deep sky and solar system can be set; the rest are listed, not selectable. */}
        <label className="ml-auto inline-flex items-center">
          <span className="sr-only">{t('dwarfLive.modes.label')}</span>
          <Select isDark={isDark} value={shownMode} className="w-auto"
            disabled={status?.connected !== true || switchingMode || (status.activity !== null && status.activity !== undefined)}
            onChange={event => void changeMode(event.target.value as (typeof DWARF_MODES)[number])}>
            {DWARF_MODES.map(mode => (
              <option key={mode} value={mode} disabled={!SETTABLE_MODES[mode]}>{t(`dwarfLive.modes.${mode}`)}</option>
            ))}
          </Select>
        </label>
      </div>
      <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
        {url && <img src={url} alt={t('dwarfLive.alt', { camera: t(`dwarfLive.${camera}`) })} className="h-full w-full object-contain" />}
        {!url && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-slate-300">
            {error ? <VideoOff className="h-6 w-6" aria-hidden /> : <Loader2 className="h-6 w-6 animate-spin" aria-hidden />}
            <span role={error ? 'alert' : 'status'}>{error ? t('dwarfLive.noVideo', { reason: error }) : t('dwarfLive.starting')}</span>
          </div>
        )}
        <DwarfLiveOverlay status={status} camera={camera} />
        {url && error && (
          <p role="alert" className="absolute inset-x-0 top-0 bg-black/70 px-3 py-1.5 text-xs text-amber-300">{t('dwarfLive.stale', { reason: error })}</p>
        )}
      </div>
      <DwarfLiveControls isDark={isDark} telescopeId={telescopeId} status={status} focusSent={focusSent} />
    </section>
  );
}
