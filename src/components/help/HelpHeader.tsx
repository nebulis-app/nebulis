/**
 * Page header for Help: the title, the one-line description of what lives
 * here, and the guided-tour action on a plain row. No banner behind it,
 * matching the Library, Gallery and Observations headers.
 */
import { Compass } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageTitleRow } from '../ui/PageTitleRow';

interface Props {
  isDark: boolean;
  onStartTour: () => void;
}

export function HelpHeader({ isDark, onStartTour }: Props) {
  const { t } = useTranslation('help');

  return (
    <PageTitleRow
      title={t('page.title')}
      isDark={isDark}
      showStats={false}
      stats={[]}
      // No figures to count here, so the line normally reserved for them
      // carries the page's description instead.
      emptyHint={t('page.subtitle')}
      actions={(
        <button
          type="button"
          onClick={onStartTour}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-accent-400 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-accent-500 xl:hidden"
        >
          <Compass className="h-4 w-4" aria-hidden />
          {t('page.startTour')}
        </button>
      )}
    />
  );
}
