import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { Button } from '../../ui/Button';
import { Modal } from '../../ui/Modal';
import { getHelperClass, getInputClass } from '../../ui/formClasses';

/**
 * A window to edit one of an object's words for this book (its opening line or its story). The field starts with the
 * text that prints now, so changing one word does not mean typing the whole thing again. Saving is the caller's.
 */
export function TextEditModal({ title, initial, hint, note, maxLength, rows, saveLabel, onSave, onCancel }: {
  title: string;
  initial: string;
  hint?: string | null;
  note?: string | null;
  maxLength: number;
  rows: number;
  saveLabel: string;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  // Null until the user types: the field then follows the object's text, which may arrive after the window opens.
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? initial;

  return (
    <Modal
      isOpen
      onClose={onCancel}
      title={title}
      hideTitle
      className={`w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-3xl border p-6 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <h2 id="book-text-edit-heading" className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</h2>
      {note && <p className={`mt-1 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{note}</p>}
      <textarea
        aria-label={title}
        rows={rows}
        maxLength={maxLength}
        className={`${getInputClass(isDark)} mt-4`}
        value={value}
        onChange={e => setDraft(e.target.value)}
      />
      {hint && <p className={getHelperClass(isDark)}>{hint}</p>}
      <div className="mt-5 flex justify-end gap-3">
        <Button variant="secondary" onClick={onCancel}>{t('confirmModal.cancel')}</Button>
        <Button onClick={() => onSave(value)}>{saveLabel}</Button>
      </div>
    </Modal>
  );
}
