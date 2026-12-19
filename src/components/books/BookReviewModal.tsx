import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { Modal } from '../ui/Modal';
import { Tip } from '../ui/Tip';

/**
 * The book's pages in a dialog, to look through at a larger size: the page, then the strip of pages with its arrows
 * (both given as children, drawn the same as beside the steps). The left and right arrow keys step through the pages.
 */
export function BookReviewModal({ onClose, onStep, children }: { onClose: () => void; onStep: (by: -1 | 1) => void; children: ReactNode }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Arrows inside a field keep their own meaning.
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); onStep(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); onStep(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onStep]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('books.pages.review')}
      hideTitle
      focusOnOpen="dialog"
      backdropClassName="bg-black/80"
      paddingClassName="p-2 sm:p-5"
      className={`flex max-h-full w-full max-w-4xl flex-col overflow-y-auto rounded-3xl border p-4 shadow-2xl sm:p-5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('books.pages.review')}</h2>
        <Tip text={t('books.pages.close')} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={onClose}
            aria-label={t('books.pages.close')}
            className={`flex h-10 w-10 items-center justify-center rounded-xl ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </Tip>
      </div>
      <div className="space-y-3">{children}</div>
    </Modal>
  );
}
