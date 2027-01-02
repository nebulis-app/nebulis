export interface Stat { label: string; value: string; tone?: string }

/** Small label over value, in equal columns. */
export function StatGrid({ stats, columns }: { stats: Stat[]; columns: 2 | 3 | 4 }) {
  if (!stats.length) return null;
  return (
    <span className={`grid gap-x-3 gap-y-1.5 ${columns === 4 ? 'grid-cols-4' : columns === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {stats.map(s => (
        <span key={s.label} className="min-w-0">
          <span className="block truncate text-[0.625rem] uppercase tracking-wide text-slate-400">{s.label}</span>
          <span className={`block truncate text-[0.75rem] font-semibold tabular-nums ${s.tone ?? 'text-slate-200'}`}>{s.value}</span>
        </span>
      ))}
    </span>
  );
}
