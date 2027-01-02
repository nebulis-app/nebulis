import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Tip } from '../ui/Tip';

export function CopyPath({ path, isDark, raised = false }: { path: string; isDark: boolean; raised?: boolean }) {
  const { t } = useTranslation('settings');
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked; the path is still selectable in the list */
    }
  };
  return (
    <Tip text={t('libraryIndex.missing.copyPath')} describe={false} className="inline-flex shrink-0">
      <button
        type="button"
        onClick={copy}
        className={`shrink-0 rounded-lg p-1.5 transition ${
          copied
            ? 'text-emerald-500'
            : isDark
              ? `text-slate-400 ${raised ? 'hover:bg-slate-700 hover:text-slate-200' : 'hover:bg-slate-800'}`
              : `text-slate-400 ${raised ? 'hover:bg-slate-200 hover:text-slate-600' : 'hover:bg-slate-100'}`
        }`}
      >
        {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        <span className="sr-only">{t('libraryIndex.missing.copyPath')}</span>
      </button>
    </Tip>
  );
}

/** The dialog frame shared by the lists of files and folders in Settings -> Storage. */
export function PathListModal({ isDark, title, onClose, children }: {
  isDark: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation('settings');
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      hideTitle
      className={`flex max-h-[85vh] w-full max-w-2xl flex-col rounded-3xl border shadow-2xl ${
        isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
      }`}
    >
      <div className={`flex items-center justify-between border-b px-5 py-3.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <h3 className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</h3>
        <button
          type="button"
          onClick={onClose}
          className={`rounded-lg p-1.5 transition ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-100'}`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">{t('libraryIndex.missing.close')}</span>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>
    </Modal>
  );
}
