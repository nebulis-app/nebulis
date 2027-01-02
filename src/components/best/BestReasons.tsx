import { useTranslation } from 'react-i18next';
import type { BestResult } from '../../lib/api/planner';

/** Why the server ranks this target where it does, one reason to a line. Shown only where someone asked to see it. */
export function BestReasons({ best, className = '' }: { best: BestResult | undefined; className?: string }) {
  const { t, i18n } = useTranslation('planner');
  if (!best) return null;
  const h = (n: number) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(n);
  const lines = best.reasons.map(r => t(`best.reason.${r.key}`, {
    hours: h(r.hours ?? 0), need: h(r.need ?? 0), goal: h(r.goal ?? 0), percent: r.percent ?? 0, defaultValue: '',
  })).filter(Boolean);
  if (lines.length === 0) return null;
  return (
    <ul className={`space-y-0.5 ${className}`}>
      {lines.map(line => <li key={line} className="leading-snug">{line}</li>)}
    </ul>
  );
}
