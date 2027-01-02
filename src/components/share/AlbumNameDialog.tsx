import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { Modal } from '../ui/Modal';
import { buttonClass } from '../ui/buttonClass';
import { getInputClass, getLabelClass } from '../ui/formClasses';
import { ShareProblem } from './ShareProblem';

interface Props {
  heading: string;
  confirmLabel: string;
  initialName?: string;
  /** The album is being saved. Leaving would not stop that, so the dialog stays until there is an answer. */
  pending?: boolean;
  error?: Error | null;
  onConfirm: (name: string) => void;
  onClose: () => void;
}

/** Asks for an album's name: a new album, or a new name for one. */
export function AlbumNameDialog({ heading, confirmLabel, initialName = '', pending, error = null, onConfirm, onClose }: Props) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [name, setName] = useState(initialName);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && !pending) onConfirm(name.trim());
  };
  return (
    <Modal
      isOpen
      onClose={() => { if (!pending) onClose(); }}
      title={heading}
      className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <form onSubmit={submit} className="space-y-4">
        <h2 aria-hidden="true" className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{heading}</h2>
        <label className={`block ${getLabelClass(isDark)}`}>{t('sharing.albumName')}
          <input className={`${getInputClass(isDark)} mt-1.5`} value={name} maxLength={120} onChange={event => setName(event.target.value)} />
        </label>
        <ShareProblem error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className={buttonClass('ghost', 'md', isDark)} onClick={onClose} disabled={pending}>{t('sharing.cancel')}</button>
          <button type="submit" className={buttonClass('primary', 'md', isDark)} disabled={!name.trim() || pending}>{confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
}
