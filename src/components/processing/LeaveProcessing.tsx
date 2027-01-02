import { useEffect } from 'react';
import { useBlocker } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

interface Props {
  /** Whether there is work that has not been saved as a picture. */
  active: boolean;
  saving: boolean;
  failed: boolean;
  /** Saves the picture, then calls `done` once it is in the library. */
  onSave: (done: () => void) => void;
  /** Run before the page is left, to keep the settings. */
  onLeave: () => void;
}

/**
 * Holds every way off the processing page while its work is unsaved (links, Back, search, any `navigate`) and asks first.
 * A reload or a closed tab gets the browser's own question: a page cannot put its buttons in that one.
 */
export function LeaveProcessing({ active, saving, failed, onSave, onLeave }: Props) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => active && currentLocation.pathname !== nextLocation.pathname);

  useEffect(() => {
    if (!active) return;
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', hold);
    return () => window.removeEventListener('beforeunload', hold);
  }, [active]);

  if (blocker.state !== 'blocked') return null;
  const leave = () => { onLeave(); blocker.proceed(); };
  return (
    <Modal
      isOpen
      onClose={() => blocker.reset()}
      title={t('edit.leaveTitle')}
      hideTitle
      className={`mx-4 w-full max-w-md rounded-3xl border p-6 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <h2 className={`mb-2 font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('edit.leaveTitle')}</h2>
      <p className={`mb-6 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('edit.leaveMessage')}</p>
      {failed && <p role="alert" className="mb-3 text-sm text-red-500">{t('edit.exportFailed')}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => blocker.reset()}>{t('edit.cancel')}</Button>
        <Button variant="secondary" disabled={saving} onClick={leave}>{t('edit.leaveWithoutSaving')}</Button>
        <Button disabled={saving} onClick={() => onSave(leave)}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {t('edit.saveJpeg')}
        </Button>
      </div>
    </Modal>
  );
}
