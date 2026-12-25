import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { X, Usb, Network, Wifi, Trash2, Pencil, Plus, Pin, PinOff, RotateCw, Check } from 'lucide-react';
import {
  updateTelescope,
  addProfileTransport,
  updateProfileTransport,
  deleteProfileTransport,
  testTelescopeConnection,
  MASKED_PASSWORD,
  type TelescopeProfile,
  type TelescopeTransport,
  type ConnectionType,
  type SavedTransport,
} from '../../lib/api/telescopes';
import { isAsiairKind, isDwarfKind, isSeestarKind } from '../../lib/telescopePresets';
import { Tip } from '../ui/Tip';
import { shareNameError } from '../../lib/shareName';
import { hostAddressError } from '../../lib/hostAddress';
import { getInputClass, getLabelClass, getHelperClass } from './SettingsUI';
import { Modal } from '../ui/Modal';
import { LocalPathPicker } from '../ui/LocalPathPicker';
import { ApiRequestError } from '../../lib/api/client';
import { Select } from '../ui/Select';

// Medium first, protocol as the parenthetical, matching AddTelescopeModal.
// This is a config screen, so the protocol stays visible here even though the
// status pills elsewhere show only "Wi-Fi" / "USB".
function kindLabel(t: (key: string) => string, kind: ConnectionType): string {
  return t(`transportEditor.kindLabel.${kind}`);
}
const KIND_ICON: Record<ConnectionType, typeof Usb> = { smb: Network, ftp: Wifi, local: Usb };

interface FormState {
  kind: ConnectionType;
  hostname: string;
  shareName: string;
  username: string;
  password: string;
  localPath: string;
}

function blankForm(kind: ConnectionType): FormState {
  return { kind, hostname: '', shareName: '', username: '', password: '', localPath: '' };
}

function formFromTransport(transport: TelescopeTransport): FormState {
  return {
    kind: transport.kind,
    hostname: transport.hostname,
    shareName: transport.shareName,
    username: transport.username,
    password: transport.password,
    localPath: transport.localPath,
  };
}

/**
 * Manage the transports (ways to reach a telescope) on an existing profile:
 * add, edit, delete, test, and pin one as the manual override for
 * `selectActiveTransport`. Only opened for saved profiles — a brand-new
 * profile's first transport is created alongside it by AddTelescopeModal.
 */
export function TransportEditorModal({ profile, isDark, onClose }: {
  profile: TelescopeProfile;
  isDark: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const inputClass = getInputClass(isDark);
  const labelClass = getLabelClass(isDark);
  const helperClass = getHelperClass(isDark);
  const isDwarf = isDwarfKind(profile.kind);
  const isAsiair = isAsiairKind(profile.kind);
  // Which kind of drive the USB picker looks for. A telescope that is neither has no picker, only a path field.
  const pickerKind: 'seestar' | 'dwarf' | 'asiair' | null = isDwarf ? 'dwarf' : isAsiair ? 'asiair' : isSeestarKind(profile.kind) ? 'seestar' : null;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<FormState>(blankForm(isDwarf ? 'ftp' : 'smb'));
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');
  const [formError, setFormError] = useState('');
  // Set when the telescope is paired with a different drive than the one picked: the person decides whether the
  // drive was swapped. Holds the server's sentence, which names the drives involved.
  const [swapPrompt, setSwapPrompt] = useState<string | null>(null);
  // Set after saving a USB drive Nebulis could not mark, since that drive is recognized by its path alone.
  const [unmarkedNote, setUnmarkedNote] = useState(false);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['telescopes'] });

  const pinMutation = useMutation({
    mutationFn: (pinnedTransportId: string | null) => updateTelescope(profile.id, { pinnedTransportId }),
    onSuccess: invalidate,
  });

  const afterSave = (saved: SavedTransport) => {
    invalidate();
    setSwapPrompt(null);
    setUnmarkedNote(saved.pairing?.status === 'unmarked' && saved.pairing.reason === 'read-only');
  };
  const onSaveError = (err: Error) => {
    if (err instanceof ApiRequestError && err.code === 'DRIVE_SWAP_NEEDED') {
      setSwapPrompt(err.message);
      setFormError('');
    } else {
      setSwapPrompt(null);
      setFormError(err.message);
    }
  };

  const addMutation = useMutation({
    mutationFn: (data: FormState & { replaceDrive?: boolean }) => addProfileTransport(profile.id, data),
    onSuccess: (saved) => { afterSave(saved); setAdding(false); },
    onError: onSaveError,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: FormState & { replaceDrive?: boolean } }) => updateProfileTransport(profile.id, id, data),
    onSuccess: (saved) => { afterSave(saved); setEditingId(null); },
    onError: onSaveError,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteProfileTransport(profile.id, id),
    onSuccess: invalidate,
    onError: (err: Error) => setFormError(err.message),
  });

  const transports = profile.transports ?? [];
  // Dwarf runs no SMB share; ASIAIR runs no FTP server. Both are enforced
  // server-side too (server/routes/telescopes.ts), so this only saves the user
  // from picking an option that would be rejected on save.
  const availableKinds: ConnectionType[] = isDwarf
    ? ['ftp', 'local']
    : isAsiair
      ? ['smb', 'local']
      : ['smb', 'ftp', 'local'];

  function startAdd() {
    setForm(blankForm(availableKinds[0]));
    setFormError('');
    setTestStatus('idle');
    setEditingId(null);
    setAdding(true);
  }

  function startEdit(transport: TelescopeTransport) {
    setForm(formFromTransport(transport));
    setFormError('');
    setTestStatus('idle');
    setAdding(false);
    setEditingId(transport.id);
  }

  function cancelForm() {
    setAdding(false);
    setEditingId(null);
    setFormError('');
    setSwapPrompt(null);
  }

  async function handleTest() {
    setTestStatus('testing');
    setTestMessage('');
    try {
      const result = await testTelescopeConnection({
        kind: profile.kind,
        hostname: form.hostname.trim(),
        shareName: form.shareName.trim(),
        username: form.username.trim(),
        password: form.password,
        connectionType: form.kind,
        // Editing a saved transport: let the server use the stored password
        // when the field still holds the mask.
        ...(editingId ? { profileId: profile.id, transportId: editingId } : {}),
      });
      if (result.connected) {
        setTestStatus('success');
        setTestMessage(t(
          (result.objectCount ?? 0) === 1 ? 'transportEditor.connectedFound_one' : 'transportEditor.connectedFound_other',
          { count: result.objectCount ?? 0 },
        ));
      } else {
        setTestStatus('error');
        setTestMessage(result.error || t('addTelescopeModal.connectionFailed'));
      }
    } catch (err) {
      setTestStatus('error');
      setTestMessage(err instanceof Error ? err.message : t('addTelescopeModal.connectionFailed'));
    }
  }

  function submitForm(replaceDrive = false) {
    setFormError('');
    const data = replaceDrive ? { ...form, replaceDrive: true } : form;
    if (editingId) {
      updateMutation.mutate({ id: editingId, data });
    } else {
      addMutation.mutate(data);
    }
  }

  // Only SMB carries a share; local (USB) has no address. The server rejects
  // the same values on write.
  const shareError = form.kind === 'smb' ? shareNameError(form.shareName) : null;
  const hostError = form.kind === 'local' ? null : hostAddressError(form.hostname);
  const canTest = form.kind !== 'local' && form.hostname.trim().length > 0 && !shareError && !hostError;
  const canSubmit = !shareError && !hostError && (form.kind === 'local'
    ? form.localPath.trim().length > 0
    : form.hostname.trim().length > 0 && (form.kind === 'ftp' || form.shareName.trim().length > 0));

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('transportEditor.title', { name: profile.name })}
      className={`relative w-full max-w-lg rounded-3xl shadow-2xl flex flex-col max-h-[85vh] ${
        isDark ? 'bg-slate-900 border border-slate-800' : 'bg-white shadow-xl'
      }`}
    >
      <div className={`flex items-center justify-between px-5 py-4 border-b ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <h2 className={`font-display font-semibold text-base ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
          {t('transportEditor.heading')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('transportEditor.close')}
          className={`p-1.5 rounded-lg transition ${isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'}`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
        <p className={helperClass}>
          {t('transportEditor.reachableExplanation', { name: profile.name })}
        </p>

        {profile.pinnedTransportId && (
          <button
            onClick={() => pinMutation.mutate(null)}
            disabled={pinMutation.isPending}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium transition ${
              isDark ? 'bg-slate-800/60 text-slate-300 hover:bg-slate-800' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <PinOff className="w-3.5 h-3.5" />
            {t('transportEditor.usingManualPin')}
          </button>
        )}

        <div className="space-y-2">
          {transports.map(transport => {
            const Icon = KIND_ICON[transport.kind];
            const isActive = transport.id === profile.activeTransportId;
            const isPinned = transport.id === profile.pinnedTransportId;
            const isEditingThis = editingId === transport.id;
            return (
              <div
                key={transport.id}
                className={`rounded-xl border overflow-hidden ${
                  isDark ? 'border-slate-800' : 'border-slate-200'
                }`}
              >
                <div className={`flex items-center gap-3 px-3 py-2.5 ${isDark ? 'bg-slate-800/30' : 'bg-slate-50'}`}>
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-accent-500' : isDark ? 'text-slate-500' : 'text-slate-400'}`} />
                  <div className="flex-1 min-w-0">
                    <div className={`text-sm font-medium truncate ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      {kindLabel(t, transport.kind)}
                      {isPinned && <span className="ml-1.5 text-[0.625rem] font-semibold text-accent-500">{t('transportEditor.pinnedBadge')}</span>}
                      {isActive && !isPinned && <span className={`ml-1.5 text-[0.625rem] font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>{t('addTelescopeModal.activeLabel')}</span>}
                    </div>
                    <div className={`text-xs font-mono truncate ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                      {transport.kind === 'local'
                        ? (transport.localPath || t('transportEditor.noPathSet'))
                        : (transport.shareName ? `${transport.hostname} / ${transport.shareName}` : transport.hostname || t('transportEditor.noHostSet'))}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!isPinned && (
                      <Tip text={t('transportEditor.pinTransportTitle')} describe={false} className="inline-flex">
                        <button
                          type="button"
                          onClick={() => pinMutation.mutate(transport.id)}
                          disabled={pinMutation.isPending}
                          aria-label={t('transportEditor.pinTransportTitle')}
                          className={`p-1.5 rounded-lg transition ${isDark ? 'hover:bg-slate-700 text-slate-400' : 'hover:bg-slate-200 text-slate-500'}`}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                      </Tip>
                    )}
                    <Tip text={t('transportEditor.editTitle')} describe={false} className="inline-flex">
                      <button
                        type="button"
                        onClick={() => (isEditingThis ? cancelForm() : startEdit(transport))}
                        aria-label={t('transportEditor.editTitle')}
                        className={`p-1.5 rounded-lg transition ${isDark ? 'hover:bg-slate-700 text-slate-400' : 'hover:bg-slate-200 text-slate-500'}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </Tip>
                    <Tip
                      text={transports.length <= 1 ? t('transportEditor.cannotDeleteLastTitle') : t('transportEditor.deleteTitle')}
                      describe={false}
                      className="inline-flex"
                    >
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(transport.id)}
                        disabled={transports.length <= 1 || deleteMutation.isPending}
                        aria-label={transports.length <= 1 ? t('transportEditor.cannotDeleteLastTitle') : t('transportEditor.deleteTitle')}
                        className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
                          isDark ? 'hover:bg-red-500/10 text-slate-400 hover:text-red-400' : 'hover:bg-red-50 text-slate-500 hover:text-red-600'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </Tip>
                  </div>
                </div>

                {isEditingThis && (
                  <TransportForm
                    form={form}
                    setForm={setForm}
                    isDark={isDark}
                    inputClass={inputClass}
                    labelClass={labelClass}
                    availableKinds={availableKinds}
                    kindLocked
                    isEditing
                    onTest={canTest ? handleTest : undefined}
                    testStatus={testStatus}
                    testMessage={testMessage}
                    error={formError}
                    swapPrompt={swapPrompt}
                    deviceKind={pickerKind}
                    onCancel={cancelForm}
                    onSubmit={submitForm}
                    canSubmit={canSubmit}
                    submitting={updateMutation.isPending}
                    submitLabel={t('transportEditor.saveLabel')}
                  />
                )}
              </div>
            );
          })}
        </div>

        {unmarkedNote && (
          <p className={`text-xs ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>{t('transportEditor.unmarkedNote')}</p>
        )}

        {adding ? (
          <div className={`rounded-xl border overflow-hidden ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <TransportForm
              form={form}
              setForm={setForm}
              isDark={isDark}
              inputClass={inputClass}
              labelClass={labelClass}
              availableKinds={availableKinds}
              kindLocked={false}
              isEditing={false}
              onTest={canTest ? handleTest : undefined}
              testStatus={testStatus}
              testMessage={testMessage}
              error={formError}
              swapPrompt={swapPrompt}
              deviceKind={pickerKind}
              onCancel={cancelForm}
              onSubmit={submitForm}
              canSubmit={canSubmit}
              submitting={addMutation.isPending}
              submitLabel={t('transportEditor.addTransport')}
            />
          </div>
        ) : (
          <button
            onClick={startAdd}
            className={`w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium border border-dashed transition ${
              isDark ? 'border-slate-700 text-slate-400 hover:bg-slate-800/50' : 'border-slate-300 text-slate-500 hover:bg-slate-50'
            }`}
          >
            <Plus className="w-4 h-4" />
            {t('transportEditor.addTransport')}
          </button>
        )}
      </div>

      <div className={`px-5 py-3 border-t flex justify-end ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <button
          onClick={onClose}
          className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
            isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-600'
          }`}
        >
          {t('transportEditor.done')}
        </button>
      </div>
    </Modal>
  );
}

function TransportForm({
  form, setForm, isDark, inputClass, labelClass, availableKinds, kindLocked, isEditing,
  onTest, testStatus, testMessage, error, swapPrompt, deviceKind, onCancel, onSubmit, canSubmit, submitting, submitLabel,
}: {
  form: FormState;
  setForm: (f: FormState) => void;
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  availableKinds: ConnectionType[];
  kindLocked: boolean;
  isEditing: boolean;
  onTest?: () => void;
  testStatus: 'idle' | 'testing' | 'success' | 'error';
  testMessage: string;
  error: string;
  swapPrompt: string | null;
  deviceKind: 'seestar' | 'dwarf' | 'asiair' | null;
  onCancel: () => void;
  onSubmit: (replaceDrive?: boolean) => void;
  canSubmit: boolean;
  submitting: boolean;
  submitLabel: string;
}) {
  const { t } = useTranslation('settings');
  // Recomputed here rather than passed down: the parent needs it for its
  // submit/test guards, this component needs it to annotate the field. Both
  // derive from the same `form`, so they cannot drift.
  const shareError = form.kind === 'smb' ? shareNameError(form.shareName) : null;
  const hostError = form.kind === 'local' ? null : hostAddressError(form.hostname);
  return (
    <div className={`px-3 py-3 space-y-3 ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
      {!kindLocked && (
        <div>
          <label htmlFor="transport-editor-modal-type" className={labelClass}>{t('transportEditor.typeLabel')}</label>
          <Select id="transport-editor-modal-type"
            value={form.kind}
            onChange={e => {
              // The options are built from availableKinds, so a value outside
              // that list means the DOM and the model have drifted. Ignore it
              // rather than assert it into the union.
              const kind = availableKinds.find(k => k === e.target.value);
              if (kind) setForm({ ...blankForm(kind) });
            }}
            isDark={isDark}
          >
            {availableKinds.map(k => <option key={k} value={k}>{kindLabel(t, k)}</option>)}
          </Select>
        </div>
      )}

      {form.kind === 'local' ? (
        deviceKind ? (
          <LocalPathPicker
            kind={deviceKind}
            localPath={form.localPath}
            setLocalPath={localPath => setForm({ ...form, localPath })}
            inputClass={`${inputClass} font-mono`}
            labelClass={labelClass}
            helperClass={`text-xs mt-1 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}
            isDark={isDark}
            // The drive is picked on purpose here: with two telescopes plugged in, guessing the first one is how
            // a telescope ends up on the wrong drive.
            autoSelect={false}
          />
        ) : (
          <div>
            <label htmlFor="transport-editor-modal-local-path" className={labelClass}>{t('transportEditor.localPathLabel')}</label>
            <input id="transport-editor-modal-local-path"
              type="text"
              value={form.localPath}
              onChange={e => setForm({ ...form, localPath: e.target.value })}
              placeholder={t('transportEditor.localPathPlaceholder')}
              className={`${inputClass} font-mono`}
            />
          </div>
        )
      ) : (
        <>
          <div>
            <label htmlFor="transport-editor-modal-host" className={labelClass}>{t('transportEditor.hostLabel')}</label>
            <input id="transport-editor-modal-host"
              type="text"
              value={form.hostname}
              onChange={e => setForm({ ...form, hostname: e.target.value })}
              placeholder={form.kind === 'ftp' ? '192.168.88.1' : '192.168.1.50'}
              className={`${inputClass} font-mono`}
              aria-invalid={!!hostError}
            />
            {hostError && (
              <p className={`text-xs mt-1 ${isDark ? 'text-red-400' : 'text-red-600'}`}>{hostError}</p>
            )}
          </div>
          {form.kind === 'smb' && (
            <div>
              <label htmlFor="transport-editor-modal-share-name" className={labelClass}>{t('transportEditor.shareNameLabel')}</label>
              <input id="transport-editor-modal-share-name"
                type="text"
                value={form.shareName}
                onChange={e => setForm({ ...form, shareName: e.target.value })}
                placeholder={t('transportEditor.sharePlaceholder')}
                className={inputClass}
                aria-invalid={!!shareError}
              />
              {shareError && (
                <p className={`text-xs mt-1 ${isDark ? 'text-red-400' : 'text-red-600'}`}>{shareError}</p>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label htmlFor="transport-editor-modal-username" className={labelClass}>{t('transportEditor.usernameLabel')}</label>
              <input id="transport-editor-modal-username"
                type="text"
                value={form.username}
                onChange={e => setForm({ ...form, username: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="transport-editor-modal-password" className={labelClass}>{t('transportEditor.passwordLabel')}</label>
              <input id="transport-editor-modal-password"
                type="password"
                value={form.password}
                onChange={e => setForm({ ...form, password: e.target.value })}
                className={inputClass}
              />
              {isEditing && form.password === MASKED_PASSWORD && (
                <p className={`text-xs mt-1 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                  {t('transportEditor.passwordKeepNote')}
                </p>
              )}
            </div>
          </div>
        </>
      )}

      {onTest && (
        <div className="flex items-center gap-2">
          <button
            onClick={onTest}
            disabled={testStatus === 'testing'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {testStatus === 'testing' ? <RotateCw className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
            {t('transportEditor.testConnection')}
          </button>
          {testMessage && (
            <span className={`text-xs ${testStatus === 'success' ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : 'text-red-500'}`}>
              {testMessage}
            </span>
          )}
        </div>
      )}

      {error && <p className="text-xs text-red-500">{error}</p>}

      {swapPrompt && (
        <div className={`rounded-lg border px-3 py-2 text-xs space-y-2 ${
          isDark ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-900'
        }`}>
          <p>{swapPrompt}</p>
          <button
            onClick={() => onSubmit(true)}
            disabled={submitting}
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-action text-action-ink hover:bg-action-hover transition disabled:opacity-40"
          >
            {t('transportEditor.pairThisDrive')}
          </button>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          onClick={onCancel}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
            isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'
          }`}
        >
          {t('transportEditor.cancel')}
        </button>
        <button
          onClick={() => onSubmit()}
          disabled={!canSubmit || submitting}
          className="px-3 py-1.5 rounded-xl text-xs font-medium bg-action text-action-ink hover:bg-action-hover transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
