import type { ReactNode } from 'react';
import { Tip } from '../ui/Tip';
import { VITAL_CELL, VITAL_LABEL } from './styles';

interface Props {
  isDark: boolean;
  label: string;
  /** A shorter label for a narrow gauge, where the full one would be cut off ("TEMPERAT…"). */
  short?: string;
  icon?: ReactNode;
  /** The figure. */
  value: ReactNode;
  /** A few words after the figure, cut off when the gauge is narrow. The tooltip should say the same in full. */
  note?: string;
  tip?: string | null;
  tone?: string;
  /** A small control beside the figure, such as a button that acts on this gauge. */
  action?: ReactNode;
  className?: string;
}

/** One gauge in the rows above the controls: a label, a figure and any detail in a tooltip, the same size whatever it measures. */
export function VitalTile({ isDark, label, short, icon, value, note, tip, tone = '', action, className = '' }: Props) {
  return (
    // A container only when there is a short label to switch to: a container takes no width from its words, so in a row that
    // sizes tiles to their content (the weather strip) it would collapse and the figures would print over each other.
    <Tip text={tip} focusable className={`${VITAL_CELL} ${short ? '@container' : ''} ${className}`}>
      <span className={`${VITAL_LABEL} ${isDark ? 'text-slate-400' : 'text-slate-500'}`}><span className="hidden min-[1400px]:contents">{icon}</span>{short ? (
        // The gauge's own width decides (a container query), not the window's: the same gauge sits in rows of 3 to 6.
        <>
          <span className="truncate @[7rem]:hidden" aria-hidden="true">{short}</span>
          <span className="sr-only @[7rem]:not-sr-only @[7rem]:truncate">{label}</span>
        </>
      ) : <span className="truncate">{label}</span>}</span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 sm:flex-nowrap">
        <span className={`font-display shrink-0 whitespace-nowrap text-[0.8125rem] font-semibold leading-tight tabular-nums ${tone}`}>{value}</span>
        {note && <span className={`min-w-0 truncate text-[0.6875rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{note}</span>}
        {action}
      </span>
    </Tip>
  );
}
