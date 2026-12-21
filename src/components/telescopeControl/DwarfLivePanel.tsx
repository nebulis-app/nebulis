/**
 * "Live view", on a DWARF's Control page: what its telephoto or wide-angle camera sees now, the picture the DWARFLAB app shows, so the
 * DWARF can be followed from Nebulis while it moves, tracks or shoots. It works with the app open too. The picture is asked about twice a
 * second while the page is in view, and the other camera now and then so switching is instant. A sun with down and up arrows sets how
 * hard the telephoto picture is stretched (off and three levels, soft by default), as the app shows its stack; the picture is still
 * the newest frame, not a stack. The server stops reading a stream soon after nobody asks. Server side:
 * server/lib/dwarfSchedule/liveView.ts (GET /planned-sessions/dwarf-live).
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Loader2, SunMedium, VideoOff } from 'lucide-react';
import { fetchDwarfLiveFrame, type DwarfCamera, type DwarfStretch } from '../../lib/api/plannedSessions';
import { buttonClasses, panelClasses } from './styles';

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
const STRETCH_LEVELS = ['off', 'soft', 'medium', 'strong'] as const;
type StretchChoice = (typeof STRETCH_LEVELS)[number];

interface Props {
  isDark: boolean;
  telescopeId: string;
}

export function DwarfLivePanel({ isDark, telescopeId }: Props) {
  const { t } = useTranslation('planner');
  const [camera, setCamera] = useState<DwarfCamera>('tele');
  // Soft by default: at night the frame as shot is nearly black, while the app shows its stack stretched.
  const [stretch, setStretch] = useState<StretchChoice>(() => {
    const stored = localStorage.getItem(STRETCH_KEY);
    return (STRETCH_LEVELS as readonly string[]).includes(stored ?? '') ? stored as StretchChoice : 'soft';
  });
  useEffect(() => { localStorage.setItem(STRETCH_KEY, stretch); }, [stretch]);
  // Only the telephoto picture is stretched: the wide-angle camera shows the surroundings.
  const levelIndex = STRETCH_LEVELS.indexOf(stretch);
  const asked: DwarfStretch | null = camera === 'tele' && stretch !== 'off' ? stretch : null;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');

  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    setUrl(previous => { if (previous) URL.revokeObjectURL(previous); return null; });
    setError(null);
    if (!visible) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      let wait = ASK_EVERY_MS;
      try {
        const blob = await fetchDwarfLiveFrame(telescopeId, camera, asked, abort.signal);
        if (abort.signal.aborted) return;
        setError(null);
        if (blob) {
          const created = URL.createObjectURL(blob);
          setUrl(previous => { if (previous) URL.revokeObjectURL(previous); return created; });
        }
      } catch (err) {
        if (abort.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
        wait = RETRY_MS;
      }
      timer = setTimeout(() => void ask(), wait);
    };
    void ask();
    return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [telescopeId, camera, visible, asked]);

  useEffect(() => {
    if (!visible) return;
    const other: DwarfCamera = camera === 'tele' ? 'wide' : 'tele';
    const abort = new AbortController();
    const warm = () => { fetchDwarfLiveFrame(telescopeId, other, null, abort.signal).catch(() => { /* only keeps the stream open */ }); };
    warm();
    const timer = setInterval(warm, KEEP_WARM_MS);
    return () => { abort.abort(); clearInterval(timer); };
  }, [telescopeId, camera, visible]);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <section aria-labelledby={`dwarf-live-${telescopeId}`} className={`${panelClasses(isDark)} ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <div className="min-w-0 basis-full">
          <h2 id={`dwarf-live-${telescopeId}`} className="font-display text-lg font-semibold">{t('dwarfLive.title')}</h2>
          <p className={`text-xs ${muted}`}>{t('dwarfLive.subtitle')}</p>
        </div>
        {camera === 'tele' && (
          <div
            role="group"
            aria-label={t('dwarfLive.stretch')}
            title={`${t('dwarfLive.stretch')}: ${t(`dwarfLive.stretch_${stretch}`)}. ${t('dwarfLive.stretchHint')}`}
            className="flex items-center gap-1"
          >
            <SunMedium aria-hidden="true" className={`h-4 w-4 ${stretch === 'off' ? muted : isDark ? 'text-amber-300' : 'text-amber-500'}`} />
            <button
              type="button"
              aria-label={t('dwarfLive.stretchLess')}
              disabled={levelIndex === 0}
              onClick={() => setStretch(STRETCH_LEVELS[levelIndex - 1])}
              className={`${buttonClasses(isDark, 'neutral')} !px-1.5 !py-1 disabled:opacity-40`}
            >
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
            <span role="status" aria-label={t(`dwarfLive.stretch_${stretch}`)} className="flex gap-0.5 px-0.5">
              {STRETCH_LEVELS.slice(1).map((level, i) => (
                <span
                  key={level}
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${i < levelIndex ? isDark ? 'bg-amber-300' : 'bg-amber-500' : isDark ? 'bg-slate-600' : 'bg-slate-300'}`}
                />
              ))}
            </span>
            <button
              type="button"
              aria-label={t('dwarfLive.stretchMore')}
              disabled={levelIndex === STRETCH_LEVELS.length - 1}
              onClick={() => setStretch(STRETCH_LEVELS[levelIndex + 1])}
              className={`${buttonClasses(isDark, 'neutral')} !px-1.5 !py-1 disabled:opacity-40`}
            >
              <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div role="group" aria-label={t('dwarfLive.camera')} className="flex gap-1.5">
          {(['tele', 'wide'] as const).map(value => (
            <button
              key={value}
              type="button"
              aria-pressed={camera === value}
              onClick={() => setCamera(value)}
              className={`${buttonClasses(isDark, camera === value ? 'selected' : 'neutral')} !px-3 !py-1 !text-xs`}
            >
              {t(`dwarfLive.${value}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
        {url && <img src={url} alt={t('dwarfLive.alt', { camera: t(`dwarfLive.${camera}`) })} className="h-full w-full object-contain" />}
        {!url && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-slate-300">
            {error ? <VideoOff className="h-6 w-6" aria-hidden /> : <Loader2 className="h-6 w-6 animate-spin" aria-hidden />}
            <span role={error ? 'alert' : 'status'}>{error ? t('dwarfLive.noVideo', { reason: error }) : t('dwarfLive.starting')}</span>
          </div>
        )}
        {url && error && (
          <p role="alert" className="absolute inset-x-0 bottom-0 bg-black/70 px-3 py-1.5 text-xs text-amber-300">{t('dwarfLive.stale', { reason: error })}</p>
        )}
      </div>
    </section>
  );
}
