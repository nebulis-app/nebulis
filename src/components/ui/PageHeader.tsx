/**
 * Header for pages that do not carry a banner: a back link, a 20px title, an optional subtitle and
 * an actions slot. Pages with figures of their own use PageTitleRow instead.
 */
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  back?: { to: string; label: string };
  actions?: ReactNode;
  /** For a view inside a header that already names the section (a tab): the title is the second-level heading there. */
  nested?: boolean;
}

export function PageHeader({ title, subtitle, icon: Icon, back, actions, nested }: PageHeaderProps) {
  const { isDark } = useTheme();
  const Heading = nested ? 'h2' : 'h1';
  return (
    <header className="space-y-3">
      {back && (
        <Link
          to={back.to}
          className={`inline-flex items-center gap-2 rounded-lg text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
            isDark ? 'text-slate-400 hover:text-accent-400' : 'text-slate-500 hover:text-accent-600'
          }`}
        >
          <ArrowLeft className="h-4 w-4" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Heading className={`font-display flex items-center gap-2 text-xl font-bold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {Icon && <Icon className="h-5 w-5 shrink-0 text-accent-500" aria-hidden="true" />}
            {title}
          </Heading>
          {subtitle && (
            <p className={`max-w-2xl text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{subtitle}</p>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
