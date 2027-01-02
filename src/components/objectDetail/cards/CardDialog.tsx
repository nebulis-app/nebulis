import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { Modal } from '../../ui/Modal';

/** The dialog a card opens for what does not fit in its column. */
export function CardDialog({ title, onClose, wide = false, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      hideTitle
      className={`mx-4 flex max-h-[90vh] w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <div className="flex items-center justify-between gap-3 px-6 pb-2 pt-5">
        <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('objectDetail.cards.close')}
          className={`-mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 overflow-y-auto px-6 pb-6">{children}</div>
    </Modal>
  );
}
