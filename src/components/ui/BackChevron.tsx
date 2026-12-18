import { Link } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';

/** The way back from a page inside a tabbed section, beside its title. The lit tab already names the section. */
export function BackChevron({ to, label }: { to: string; label: string }) {
  const { isDark } = useTheme();
  return (
    // Pulled left so the chevron itself, not its hit area, lines up with the page edge.
    <Link to={to} aria-label={label} title={label} className={`-ml-2.5 -mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-accent-400' : 'text-slate-500 hover:bg-slate-200 hover:text-accent-600'}`}>
      <ChevronLeft className="h-6 w-6" aria-hidden="true" />
    </Link>
  );
}
