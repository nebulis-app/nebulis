import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { useTheme } from '../../../hooks/useTheme';

/** From this width the cards stand in a column beside the pictures (Tailwind's `xl`). */
const BESIDE_PICTURES = '(min-width: 1280px)';

/**
 * One card beside an object's pictures. On a narrower window the cards sit above the pictures, so each is one line
 * there, with what matters most on it, and opens on a tap.
 */
export function SideCard({ title, figure, summary, action, children }: {
  title: string;
  /** Beside the title on the full card. */
  figure?: ReactNode;
  /** After the title on the one-line card. */
  summary?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { isDark } = useTheme();
  const beside = useMediaQuery(BESIDE_PICTURES);
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const card = `rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const heading = `shrink-0 text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`;
  const quiet = `min-w-0 truncate text-sm tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`;

  if (beside) {
    return (
      <section aria-label={title} className={`${card} px-4 py-3`}>
        <div className="flex min-h-8 items-center gap-2.5">
          <h3 className={heading}>{title}</h3>
          {figure && <span className={quiet}>{figure}</span>}
          {action && <div className="ml-auto shrink-0">{action}</div>}
        </div>
        {children}
      </section>
    );
  }
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label={title} className={card}>
      <h3>
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
          aria-controls={bodyId}
          className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        >
          <span className={heading}>{title}</span>
          {!open && summary && <span className={quiet}>{summary}</span>}
          <Chevron className={`ml-auto h-4 w-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} aria-hidden="true" />
        </button>
      </h3>
      <div id={bodyId} hidden={!open} className="px-4 pb-3">
        {children}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </section>
  );
}

/** "Show all 7 projects", and back. */
export function ShowAllButton({ label, onClick, expanded }: { label: string; onClick: () => void; expanded: boolean }) {
  const { isDark } = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      className={`relative mt-1 rounded-lg py-1 text-xs font-medium underline-offset-2 before:absolute before:-inset-x-1 before:-inset-y-1.5 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
        isDark ? 'text-slate-400' : 'text-slate-500'
      }`}
    >
      {label}
    </button>
  );
}
