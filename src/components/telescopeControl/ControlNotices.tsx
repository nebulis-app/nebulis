import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, AlertTriangle, Bell, Info, X } from 'lucide-react';
import { Tip } from '../ui/Tip';

export interface ControlNotice {
  /**
   * What the problem is, not how it is worded right now. Dismissing it holds until this key goes away, so "No new frame for 30 minutes"
   * turning into "31 minutes" is the same warning. A key that carries a message (a failed command) comes back when the message changes.
   */
  key: string;
  /** `info` is a standing fact, such as view only: it waits behind the bell and never takes over the status pill. */
  tone: 'error' | 'warn' | 'info';
  /** A few words for the toolbar. */
  short: string;
  /** The full sentence, for the tooltip, the list and screen readers. */
  text: string;
  /** Replaces the sentence in the list, when there is more to it than words. */
  body?: ReactNode;
}

const toneIcon = { error: AlertCircle, warn: AlertTriangle, info: Info } as const;
const toneColor = { error: 'text-red-400', warn: 'text-amber-400', info: 'text-sky-400' } as const;
const pillColor = {
  error: 'bg-red-500/15 text-red-200 ring-red-400/40 hover:bg-red-500/25',
  warn: 'bg-amber-500/15 text-amber-200 ring-amber-400/40 hover:bg-amber-500/25',
  info: 'bg-white/10 text-white/70 ring-white/15 hover:bg-white/15',
} as const;

/**
 * Errors and warnings for the control center, as part of the toolbar. The worst one that has not been dismissed takes the place of the status
 * pill, covers nothing and goes by itself when the problem clears. Pressing it lists everything, where each can be dismissed. A dismissed
 * problem stays quiet until it clears and then happens again. Dismissed ones and standing facts wait behind a small bell.
 *
 * Returns a function rather than an element, so the page can call the hook before its early returns and work out the list after them.
 */
export function useControlNotices(): (notices: ControlNotice[]) => { pill: ReactNode; bell: ReactNode; announcements: ReactNode } {
  const { t } = useTranslation('settings');
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);

  return notices => {
    // A dismissed problem that has cleared is forgotten, so the next time it happens it shows again.
    const current = new Set(notices.map(notice => notice.key));
    if ([...dismissed].some(key => !current.has(key))) setDismissed(new Set([...dismissed].filter(key => current.has(key))));

    const rank = { error: 0, warn: 1, info: 2 } as const;
    const sorted = [...notices].sort((a, b) => rank[a.tone] - rank[b.tone]);
    const active = sorted.filter(notice => notice.tone !== 'info' && !dismissed.has(notice.key));
    const lead = active[0] ?? null;

    const list = open && sorted.length > 0 && (
      <div className="absolute right-0 top-full z-40 mt-2 w-[min(24rem,calc(100vw-2rem))] space-y-2 rounded-xl border border-slate-700 bg-slate-950/95 p-2 text-left text-sm font-normal text-slate-100 shadow-2xl backdrop-blur-sm">
        {sorted.map(notice => {
          const Icon = toneIcon[notice.tone];
          const isDismissed = dismissed.has(notice.key);
          return (
            <div key={notice.key} className={`flex items-start gap-2 ${isDismissed ? 'opacity-60' : ''}`}>
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${toneColor[notice.tone]}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">{notice.body ?? <p>{notice.text}</p>}</div>
              {notice.tone !== 'info' && !isDismissed && (
                <button
                  type="button"
                  aria-label={t('telescopeControl.bar.dismiss')}
                  onClick={() => {
                    setDismissed(previous => new Set(previous).add(notice.key));
                    if (active.length === 1) setOpen(false);
                  }}
                  className="-m-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    );

    const LeadIcon = lead ? toneIcon[lead.tone] : null;
    const pill = lead && LeadIcon && (
      <Tip text={lead.text} describe={false} className="inline-flex max-w-full">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(previous => !previous)}
          className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition ${pillColor[lead.tone]}`}
        >
          <LeadIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{lead.short}</span>
          {active.length > 1 && <span className="shrink-0 opacity-80">+{active.length - 1}</span>}
        </button>
      </Tip>
    );

    const waiting = sorted.length - active.length;
    const bell = !lead && waiting > 0 && (
      <Tip text={t('telescopeControl.bar.showMessages', { count: waiting })} describe={false} className="inline-flex">
        <button
          type="button"
          aria-expanded={open}
          aria-label={t('telescopeControl.bar.showMessages', { count: waiting })}
          onClick={() => setOpen(previous => !previous)}
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset transition ${pillColor.info}`}
        >
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
          {waiting}
        </button>
      </Tip>
    );

    const announcements = (
      <div ref={root} className="contents">
        {pill}{bell}
        {list}
        {active.map(notice => <p key={notice.key} role="alert" className="sr-only">{notice.text}</p>)}
      </div>
    );
    return { pill, bell, announcements };
  };
}
