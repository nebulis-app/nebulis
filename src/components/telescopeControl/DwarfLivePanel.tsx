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
import { Focus, Loader2, PictureInPicture2, Sun, SunDim, SunMedium, VideoOff } from 'lucide-react';
import { dwarfControl, fetchDwarfLiveFrame, type DwarfCamera, type DwarfCommand, type DwarfMode, type DwarfModeName, type DwarfStretch } from '../../lib/api/plannedSessions';
import { segment, segmentGroup } from '../filters/selection';
import { Tip } from '../ui/Tip';
import { DwarfFocusControls } from './DwarfFocusControls';
import { DwarfLightButtons } from './DwarfLightButtons';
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
const STRETCH_KEY = 'nebulis.dwarfLive.stretch';
/** The small picture of the other camera is asked less often than the main one. */
const MINI_EVERY_MS = 1_500;
/** Hidden, the other camera is still asked now and then, so its stream stays open and switching is quick. */
const MINI_HIDDEN_EVERY_MS = 10_000;
const MINI_KEY = 'nebulis.dwarfLive.mini';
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
  // The person's choice; during a capture it does not show, whatever they chose (see `shooting`).
  const [miniWanted, setMiniState] = useState(() => uiSettingsStore.getItem(MINI_KEY) !== 'off');
  const setMiniOn = (on: boolean) => { setMiniState(on); setUiSetting(MINI_KEY, on ? 'on' : 'off'); };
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
  // While it shoots, the DWARF sends no wide-angle video: the small picture would stand still, so it goes, as in the app.
  const shooting = status?.activity?.kind === 'shooting';
  const miniOn = miniWanted && !shooting;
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

  // The other camera, shown small in the top left corner as in the app.
  const other: DwarfCamera = camera === 'tele' ? 'wide' : 'tele';
  const miniKey = `${telescopeId}:${other}`;
  const [mini, setMini] = useState<{ key: string; url: string | null }>({ key: '', url: null });
  const miniUrl = miniOn && mini.key === miniKey ? mini.url : null;
  useEffect(() => {
    if (!visible || shooting) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      try {
        const blob = await fetchDwarfLiveFrame(telescopeId, other, null, abort.signal);
        if (abort.signal.aborted) return;
        if (miniOn && blob) {
          const created = URL.createObjectURL(blob);
          setMini({ key: miniKey, url: created });
        }
      } catch { /* the main picture reports trouble; the small one just waits */ }
      if (!abort.signal.aborted) timer = setTimeout(() => void ask(), miniOn ? MINI_EVERY_MS : MINI_HIDDEN_EVERY_MS);
    };
    void ask();
    return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [telescopeId, other, miniKey, visible, miniOn, shooting]);
  useEffect(() => () => { if (mini.url) URL.revokeObjectURL(mini.url); }, [mini.url]);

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
        {/* Wide on its own; the telephoto with its stretch, which only applies to it; then the focus. */}
        <button type="button" aria-pressed={camera === 'wide'} onClick={() => setCamera('wide')}
          className={`${segment(isDark, camera === 'wide')} !h-10 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'}`}>
          {t('dwarfLive.wide')}
        </button>
        <Tip text={t(miniOn ? 'dwarfLive.mini.hide' : 'dwarfLive.mini.show')} describe={false} className="inline-flex">
          <button type="button" aria-pressed={miniOn} aria-label={t(miniOn ? 'dwarfLive.mini.hide' : 'dwarfLive.mini.show')} disabled={shooting} onClick={() => setMiniOn(!miniWanted)}
            className={`${segment(isDark, miniOn)} !h-8 !w-8 !px-0 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'}`}>
            <PictureInPicture2 aria-hidden="true" className="h-4 w-4 rotate-180" />
          </button>
        </Tip>
        <div role="group" aria-label={t('dwarfLive.tele')} className={segmentGroup(isDark)}>
          <button type="button" aria-pressed={camera === 'tele'} onClick={() => setCamera('tele')} className={segment(isDark, camera === 'tele')}>
            {t('dwarfLive.tele')}
          </button>
          <Tip text={`${t('dwarfLive.stretch')}: ${t(`dwarfLive.stretch_${stretch}`)}. ${t('dwarfLive.stretchHint')}`} describe={false} className="inline-flex">
            <button
              type="button"
              aria-label={`${t('dwarfLive.stretch')}: ${t(`dwarfLive.stretch_${stretch}`)}`}
              aria-pressed={stretch !== 'off'}
              disabled={camera !== 'tele'}
              onClick={() => setStretch(STRETCH_LEVELS[(STRETCH_LEVELS.indexOf(stretch) + 1) % STRETCH_LEVELS.length])}
              className={`${segment(isDark, false)} !w-8 !px-0`}
            >
              {stretch === 'off' && <SunDim aria-hidden="true" className={`h-5 w-5 ${muted}`} />}
              {stretch === 'soft' && <SunMedium aria-hidden="true" className="h-5 w-5 text-accent-400" />}
              {stretch === 'medium' && <Sun aria-hidden="true" className="h-5 w-5 text-accent-400" />}
            </button>
          </Tip>
        </div>
        <button
          type="button"
          aria-expanded={camera === 'tele' && focusOpen}
          disabled={camera !== 'tele'}
          onClick={() => setFocusOpen(open => !open)}
          className={`${segment(isDark, camera === 'tele' && focusOpen)} !h-10 gap-1.5 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'}`}
        >
          <Focus aria-hidden="true" className="h-5 w-5" />
          {t('dwarfLive.focus.title')}
        </button>
        {camera === 'tele' && focusOpen && (
          <DwarfFocusControls isDark={isDark} telescopeId={telescopeId} status={status}
            onSent={command => setFocusSent(previous => (previous.includes(command) ? previous : [...previous, command]))} />
        )}
        <DwarfLightButtons isDark={isDark} telescopeId={telescopeId} status={status}
          onSent={command => setFocusSent(previous => (previous.includes(command) ? previous : [...previous, command]))} />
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
        <DwarfLiveOverlay status={status} camera={camera} miniOn={miniOn} />
        {/* The other camera, small, as in the app: pressing it swaps the two, as the T and W buttons do. */}
        {miniOn && <button type="button" onClick={() => setCamera(other)} aria-label={t('dwarfLive.mini.swap', { camera: t(`dwarfLive.${other}`) })}
          className="absolute left-2 top-2 aspect-video w-[30%] overflow-hidden rounded-lg bg-black ring-1 ring-white/40 hover:ring-white/70">
          {miniUrl && <img src={miniUrl} alt="" className="h-full w-full object-cover" />}
        </button>}
        {url && error && (
          <p role="alert" className="absolute inset-x-0 top-0 bg-black/70 px-3 py-1.5 text-xs text-amber-300">{t('dwarfLive.stale', { reason: error })}</p>
        )}
      </div>
      <DwarfLiveControls isDark={isDark} telescopeId={telescopeId} status={status} focusSent={focusSent} />
    </section>
  );
}
