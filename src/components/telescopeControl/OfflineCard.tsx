/**
 * A card that holds the place of one the telescope feeds, so the page keeps its shape while the telescope is silent or the first answer
 * is on its way. It pulses while waiting and is still once the telescope has been asked and did not answer.
 */
import type { LucideIcon } from 'lucide-react';

interface Props {
  isDark: boolean;
  title: string;
  icon: LucideIcon;
  /** One line under the title saying what will appear here. */
  hint: string;
  /** How many empty rows to draw. */
  rows?: number;
  /** The first answer has not come yet. */
  waiting: boolean;
}

export function OfflineCard({ isDark, title, icon: Icon, hint, rows = 2, waiting }: Props) {
  const bar = isDark ? 'bg-slate-800' : 'bg-slate-200';
  return (
    <section
      aria-label={title}
      data-placeholder={waiting ? 'waiting' : 'offline'}
      className={`rounded-2xl border border-dashed p-3 ${isDark ? 'border-slate-700 bg-slate-900/40' : 'border-slate-300 bg-slate-50'}`}
    >
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 opacity-50" aria-hidden="true" />
        <h2 className="text-sm font-semibold opacity-70">{title}</h2>
      </div>
      <p className="mt-0.5 text-xs opacity-60">{hint}</p>
      <div aria-hidden="true" className={`mt-2.5 space-y-2 ${waiting ? 'animate-pulse' : ''}`}>
        {Array.from({ length: rows }, (_, row) => <div key={row} className={`h-5 rounded-lg ${bar} ${row % 2 === 0 ? 'w-full' : 'w-2/3'}`} />)}
      </div>
    </section>
  );
}
