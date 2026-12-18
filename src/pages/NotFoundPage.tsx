/** Any address the app has no page for. Without it the page body was blank. */
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';

export function NotFoundPage() {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  return (
    <div className="flex flex-col items-center gap-4 py-24 text-center">
      <h1 className={`font-display text-2xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('notFoundPage.title')}</h1>
      <p className="text-sm text-slate-500">{t('notFoundPage.body')}</p>
      <Link
        to="/library"
        className="inline-flex items-center rounded-xl bg-action px-4 py-2 text-sm font-semibold text-action-ink hover:bg-action-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
      >
        {t('notFoundPage.back')}
      </Link>
    </div>
  );
}
