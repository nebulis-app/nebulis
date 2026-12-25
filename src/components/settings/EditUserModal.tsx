import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pencil, X, Eye, EyeOff, Loader2, ShieldCheck, KeyRound, Unlink } from 'lucide-react';
import { listUserIdentities, unlinkUserIdentity } from '../../lib/api/oidc';
import { updateUserProfile, updateUserRole, resetUserPassword, toUserRole, type UserRole } from '../../lib/api/auth';
import { getInputClass, getLabelClass, getHelperClass } from './SettingsUI';
import { Modal } from '../ui/Modal';
import { ConfirmModal } from '../ConfirmModal';
import { issuerHost } from '../../lib/oidcSettings';
import { Select } from '../ui/Select';

interface EditableUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
}

/**
 * Single modal for everything an admin can change about a user: display
 * name, email, role, and an optional password reset, all saved together with
 * one button. Replaces the old inline pencil-to-expand-a-panel and separate
 * "Reset password" row, which made editing a user a two-place operation.
 */
export function EditUserModal({
  isDark,
  user,
  adminCount,
  onClose,
}: {
  isDark: boolean;
  user: EditableUser;
  /** Total admins in the system, so the last one can't demote themselves. */
  adminCount: number;
  onClose: () => void;
}) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const inputClass = getInputClass(isDark);
  const labelClass = getLabelClass(isDark);
  const helperClass = getHelperClass(isDark);

  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [email, setEmail] = useState(user.email || '');
  const [role, setRole] = useState<UserRole>(user.role);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordReset, setShowPasswordReset] = useState(false);
  const [confirmingPasswordReset, setConfirmingPasswordReset] = useState(false);

  const identitiesKey = ['user-identities', user.id];
  const { data: identities = [] } = useQuery({ queryKey: identitiesKey, queryFn: () => listUserIdentities(user.id) });
  const unlink = useMutation({
    mutationFn: (identityId: string) => unlinkUserIdentity(user.id, identityId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: identitiesKey }),
  });

  const isLastAdmin = user.role === 'admin' && adminCount <= 1;
  const passwordTooShort = password.length > 0 && password.length < 6;
  const canSave = displayName.trim().length > 0 && !passwordTooShort;

  const mutation = useMutation({
    mutationFn: async () => {
      const profileChanged = displayName !== (user.displayName || '') || email !== (user.email || '');
      if (profileChanged) {
        await updateUserProfile(user.id, { displayName, email });
      }
      if (role !== user.role) {
        await updateUserRole(user.id, role);
      }
      if (password.length > 0) {
        await resetUserPassword(user.id, password);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      // A password reset removes linked sign-ins, so a reopened dialog must not show the old list.
      queryClient.removeQueries({ queryKey: identitiesKey });
      onClose();
    },
  });

  return (
    <Modal
      isOpen
      onClose={() => { if (!mutation.isPending) onClose(); }}
      title={t('editUserModal.title')}
      className={`w-full max-w-md rounded-3xl border shadow-2xl ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}
    >
      <div className={`flex items-center justify-between p-5 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-full ${isDark ? 'bg-accent-500/10' : 'bg-accent-50'}`}>
            <Pencil className="w-4 h-4 text-accent-500" />
          </div>
          <div>
            <h3 className={`font-display font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {t('editUserModal.title')}
            </h3>
            <p className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{user.username}</p>
          </div>
        </div>
        <button
          onClick={() => onClose()}
          disabled={mutation.isPending}
          className={`p-2 rounded-lg transition disabled:opacity-50 ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
          aria-label={t('addTelescopeModal.close')}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="edit-user-modal-display-name" className={labelClass}>{t('usersSection.displayName')}</label>
            <input id="edit-user-modal-display-name"
              type="text"
              placeholder={t('usersSection.displayNamePlaceholder')}
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              className={inputClass}
              autoFocus
            />
          </div>
          <div>
            <label htmlFor="edit-user-modal-email" className={labelClass}>{t('usersSection.email')}</label>
            <input id="edit-user-modal-email"
              type="email"
              placeholder={t('usersSection.emailPlaceholder')}
              value={email}
              onChange={e => setEmail(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        <div>
          <label htmlFor="edit-user-modal-role" className={labelClass}>{t('usersSection.role')}</label>
          <Select id="edit-user-modal-role"
            value={role}
            onChange={e => setRole(toUserRole(e.target.value))}
            disabled={isLastAdmin}
            title={isLastAdmin ? t('editUserModal.cannotChangeLastAdminTitle') : undefined}
            isDark={isDark}
          >
            <option value="admin">{t('usersSection.roleAdmin')}</option>
            <option value="viewer">{t('usersSection.roleViewer')}</option>
          </Select>
          {isLastAdmin && (
            <p className={helperClass}>
              <ShieldCheck className="w-3 h-3 inline mr-1" />
              {t('editUserModal.lastAdminNote')}
            </p>
          )}
        </div>

        <div className={`pt-3 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          {showPasswordReset ? (
            <>
              <label htmlFor="edit-user-modal-new-password" className={labelClass}>{t('editUserModal.newPasswordLabel')}</label>
              <div className="relative">
                <input id="edit-user-modal-new-password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder={t('editUserModal.newPasswordPlaceholder')}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className={`${inputClass} pr-10`}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? t('editUserModal.hidePassword') : t('editUserModal.showPassword')}
                  className={`absolute right-3 top-1/2 -translate-y-1/2 transition-colors ${isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-600'}`}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex items-center justify-between mt-1.5">
                <p className={helperClass}>{passwordTooShort ? t('editUserModal.passwordTooShort') : t('editUserModal.passwordSavedNote')}</p>
                <button
                  type="button"
                  onClick={() => { setShowPasswordReset(false); setPassword(''); setShowPassword(false); }}
                  className={`text-xs font-medium shrink-0 ml-3 ${isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-600'}`}
                >
                  {t('usersSection.cancel')}
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowPasswordReset(true)}
              className={`inline-flex items-center gap-2 text-sm font-medium transition ${
                isDark ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <KeyRound className="w-4 h-4" />
              {t('editUserModal.resetPasswordButton')}
            </button>
          )}
        </div>

        {identities.length > 0 && (
          <div className={`pt-3 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <p className={labelClass}>{t('editUserModal.linkedSignIns')}</p>
            {identities.map((identity) => {
              const host = issuerHost(identity.issuer);
              const account = identity.email || host;
              return (
                <div key={identity.id} className="flex items-center justify-between gap-3 py-1">
                  <div className="min-w-0">
                    <p className={`text-sm truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{account}</p>
                    {identity.email && <p className="text-xs truncate text-slate-500">{host}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => unlink.mutate(identity.id)}
                    disabled={unlink.isPending}
                    aria-label={t('editUserModal.unlinkAccount', { account })}
                    className={`shrink-0 inline-flex items-center gap-1.5 min-h-9 px-3 rounded-xl text-xs font-medium transition-colors disabled:opacity-50 ${
                      isDark ? 'text-red-400 hover:bg-red-950/40' : 'text-red-600 hover:bg-red-50'
                    }`}
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    {t('signIn.unlink')}
                  </button>
                </div>
              );
            })}
            {unlink.isError && <p role="alert" className="text-sm text-danger-500">{t('editUserModal.unlinkFailed')}</p>}
          </div>
        )}

        {mutation.error && (
          <p className="text-sm text-danger-500">
            {mutation.error instanceof Error ? mutation.error.message : t('editUserModal.saveFailed')}
          </p>
        )}
      </div>

      <div className="flex items-center justify-end gap-3 px-5 pb-5">
        <button
          type="button"
          onClick={() => onClose()}
          disabled={mutation.isPending}
          className={`px-4 py-2 rounded-xl text-sm font-medium transition disabled:opacity-50 ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}
        >
          {t('usersSection.cancel')}
        </button>
        <button
          type="button"
          onClick={() => {
            if (password.length > 0) {
              setConfirmingPasswordReset(true);
            } else {
              mutation.mutate();
            }
          }}
          disabled={!canSave || mutation.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover transition disabled:opacity-50"
        >
          {mutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
          {t('page.saveChanges')}
        </button>
      </div>

      {confirmingPasswordReset && (
        <ConfirmModal
          title={t('editUserModal.resetPasswordConfirmTitle')}
          message={t('editUserModal.resetPasswordConfirmMessage', { name: user.displayName || user.username })}
          confirmLabel={t('editUserModal.resetPasswordButton')}
          onConfirm={() => { setConfirmingPasswordReset(false); mutation.mutate(); }}
          onCancel={() => setConfirmingPasswordReset(false)}
        />
      )}
    </Modal>
  );
}
