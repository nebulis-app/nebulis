import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';
import { Modal } from './ui/Modal';

interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /**
   * While true the confirm button is disabled and ignores clicks. Pass the
   * mutation's `isPending` at any call site that keeps this modal mounted
   * across the request (i.e. closes it in `onSuccess`, not synchronously in
   * `onConfirm`) so the destructive action can't be double-fired.
   */
  pending?: boolean;
}

/**
 * Left/Right (and Up/Down) move focus between the dialog's buttons, so Cancel can
 * reach Delete without Tab. Stops the event so a viewer behind the dialog never
 * sees it as "next image". Disabled buttons are skipped.
 */
function moveFocusWithArrows(e: KeyboardEvent<HTMLDivElement>) {
  const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
  const backward = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
  if (!forward && !backward) return;
  const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  if (buttons.length < 2) return;
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next = forward ? Math.min(at + 1, buttons.length - 1) : Math.max(at - 1, 0);
  e.preventDefault();
  e.stopPropagation();
  buttons[next < 0 ? 0 : next].focus();
}

export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  pending = false,
}: ConfirmModalProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation('common');

  return (
    <Modal
      isOpen
      onClose={onCancel}
      title={title}
      className={`rounded-3xl border p-6 w-full max-w-sm shadow-2xl mx-4 ${
        isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
      }`}
    >
      <h2 className={`font-display text-lg font-semibold mb-2 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        {title}
      </h2>
      <p className={`text-sm mb-6 whitespace-pre-line ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
        {message}
      </p>
      <div className="flex justify-end gap-3" onKeyDown={moveFocusWithArrows}>
        <button
          onClick={onCancel}
          className={`min-h-10 px-4 py-2 rounded-xl text-sm font-medium transition ${
            isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {t('confirmModal.cancel')}
        </button>
        <button
          onClick={() => { if (!pending) onConfirm(); }}
          disabled={pending}
          className="min-h-10 px-4 py-2 rounded-xl text-sm font-medium bg-red-500 text-white hover:bg-red-600 transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {confirmLabel ?? t('confirmModal.delete')}
        </button>
      </div>
    </Modal>
  );
}
