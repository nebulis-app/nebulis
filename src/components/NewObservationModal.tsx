import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Modal } from './ui/Modal';
import { CloseConfirm } from './ui/CloseConfirm';
import { useTheme } from '../hooks/useTheme';
import { NewObservationForm, type NewObservationResult } from './observations/NewObservationForm';

/**
 * Modal presentation of the Log Observation form. Used from ObjectDetail so
 * adding an observation to an object stays in place instead of navigating to
 * the full `/observations/new` page. Shares all form logic with that page via
 * `NewObservationForm`.
 */
export function NewObservationModal({
  isOpen,
  onClose,
  objectId,
  objectName,
  existingObjectId,
  onSuccess,
}: {
  isOpen: boolean;
  onClose: () => void;
  /** Locks the form to an existing object. Omit (library entry point) to let
   *  the user search for any object. */
  objectId?: string;
  objectName?: string;
  /** Set when that object is in the library, so a save after it was deleted is refused. */
  existingObjectId?: string;
  onSuccess: (result: NewObservationResult) => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('observations');
  const [isDirty, setIsDirty] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const requestClose = () => {
    if (isDirty) setConfirmingClose(true);
    else onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={requestClose}
      title={t('newObservationPage.title')}
      className={`w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden rounded-3xl border shadow-2xl ${
        isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
      }`}
    >
      {/* Header */}
      <div className={`flex items-center justify-between gap-4 px-6 py-4 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div>
          <h2 className={`font-display text-lg font-bold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {t('newObservationPage.title')}
          </h2>
          <p className={`text-xs mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {t('newObservationPage.subtitle')}
          </p>
        </div>
        <button
          onClick={requestClose}
          className={`shrink-0 p-1.5 rounded-lg transition ${
            isDark ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
          }`}
          aria-label={t('newObservationPage.closeAriaLabel')}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Scrollable body */}
      <div className="px-6 py-5 overflow-y-auto">
        <NewObservationForm
          prefilledObjectId={objectId}
          prefilledObjectName={objectName}
          existingObjectId={existingObjectId}
          onSuccess={onSuccess}
          onCancel={requestClose}
          onDirtyChange={setIsDirty}
        />
      </div>
      {confirmingClose && (
        <CloseConfirm
          message={t('newObservationPage.discardUnsaved')}
          onCancel={() => setConfirmingClose(false)}
          onDiscard={() => { setConfirmingClose(false); onClose(); }}
          isDark={isDark}
        />
      )}
    </Modal>
  );
}
