import { useSyncExternalStore } from 'react';
import { Tip } from './Tip';
import { ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { scrollPageToTop } from '../../lib/scrollPageToTop';

/** How far down, in screen heights, before the button is worth its space. */
const SHOW_AFTER_SCREENS = 2;

function subscribe(onChange: () => void): () => void {
  window.addEventListener('scroll', onChange, { passive: true });
  window.addEventListener('resize', onChange);
  return () => {
    window.removeEventListener('scroll', onChange);
    window.removeEventListener('resize', onChange);
  };
}

const isFarDown = () => window.scrollY > window.innerHeight * SHOW_AFTER_SCREENS;

/**
 * Floating button that appears once a page is scrolled a long way down. It sits at z-30, so dialogs, menus and the
 * bottom bars (all z-40 and up) cover it rather than the other way round.
 */
export function BackToTop({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('common');
  const visible = useSyncExternalStore(subscribe, isFarDown, () => false);
  if (!visible) return null;

  const toTop = () => {
    scrollPageToTop();
    // The button is about to disappear; hand keyboard focus to the page instead of dropping it.
    document.getElementById('main-content')?.focus({ preventScroll: true });
  };

  return (
    <Tip text={t('layout.backToTop')} describe={false} className="fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:right-6 sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-30 inline-flex">
      <button
        type="button"
        onClick={toTop}
        aria-label={t('layout.backToTop')}
        className={`flex h-11 w-11 items-center justify-center rounded-xl border shadow-2xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
          isDark
            ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
        }`}
      >
        <ArrowUp className="h-5 w-5" aria-hidden />
      </button>
    </Tip>
  );
}
