import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, ShieldCheck, Eye, EyeOff, Pencil } from 'lucide-react';
import { getUsers, createUser, deleteAppUser, toUserRole, type UserRole } from '../../lib/api/auth';
import { getInputClass, getLabelClass, Sec } from './SettingsUI';
import { ConfirmModal } from '../ConfirmModal';
import { EditUserModal } from './EditUserModal';
import { formatDate } from '../../lib/formatLocale';
import { Select } from '../ui/Select';

interface NewUserDraft {
  username: string;
  email: string;
  password: string;
  displayName: string;
  role: UserRole;
}

const EMPTY_NEW_USER: NewUserDraft = { username: '', email: '', password: '', displayName: '', role: 'viewer' };

export function UsersSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const inputClass = getInputClass(isDark);
  const labelClass = getLabelClass(isDark);

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: getUsers,
  });

  const adminCount = users.filter(u => u.role === 'admin').length;

  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUser, setNewUser] = useState<NewUserDraft>(EMPTY_NEW_USER);
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [userError, setUserError] = useState('');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [deletingUser, setDeletingUser] = useState<{ id: string; label: string } | null>(null);

  const createUserMutation = useMutation({
    mutationFn: createUser,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setShowCreateUser(false);
      setNewUser(EMPTY_NEW_USER);
      setShowNewUserPassword(false);
      setUserError('');
    },
    onError: (err) => {
      setUserError(err instanceof Error ? err.message : t('usersSection.createUserFailed'));
    },
  });

  const [deleteUserError, setDeleteUserError] = useState('');
  const deleteUserMutation = useMutation({
    mutationFn: deleteAppUser,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setDeletingUser(null);
    },
    onError: (err) => {
      // Without this a failed delete (e.g. a duplicate request 404) was
      // swallowed entirely and the modal just sat there.
      setDeleteUserError(err instanceof Error ? err.message : t('usersSection.deleteUserFailed'));
    },
  });


  return (
    <>
    <Sec
      title={t('usersSection.title')}
      description={t('usersSection.description')}
      isDark={isDark}
      actions={
        <button
          onClick={() => {
            setShowCreateUser(true);
            setUserError('');
            setShowNewUserPassword(false);
            setNewUser(EMPTY_NEW_USER);
          }}
          className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium px-3.5 py-2 rounded-xl transition-colors bg-action text-action-ink hover:bg-action-hover"
        >
          <Plus className="w-3.5 h-3.5" />
          {t('usersSection.addUser')}
        </button>
      }
    >
      <div className="p-4 space-y-4">
        {/* Create user form */}
        {showCreateUser && (
          <div className={`p-5 rounded-xl border space-y-3 ${isDark ? 'bg-slate-800/40 border-slate-700/80' : 'bg-slate-50 border-slate-200'}`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="users-section-display-name" className={labelClass}>{t('usersSection.displayName')}</label>
                <input id="users-section-display-name"
                  type="text"
                  placeholder={t('usersSection.displayNamePlaceholder')}
                  value={newUser.displayName}
                  onChange={e => setNewUser(u => ({ ...u, displayName: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="users-section-username" className={labelClass}>{t('usersSection.username')}</label>
                <input id="users-section-username"
                  type="text"
                  placeholder={t('usersSection.usernamePlaceholder')}
                  value={newUser.username}
                  onChange={e => setNewUser(u => ({ ...u, username: e.target.value }))}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="users-section-email" className={labelClass}>{t('usersSection.email')}</label>
                <input id="users-section-email"
                  type="email"
                  placeholder={t('usersSection.emailPlaceholder')}
                  value={newUser.email}
                  onChange={e => setNewUser(u => ({ ...u, email: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="users-section-password" className={labelClass}>{t('usersSection.password')}</label>
                <div className="relative">
                  <input id="users-section-password"
                    type={showNewUserPassword ? 'text' : 'password'}
                    value={newUser.password}
                    onChange={e => setNewUser(u => ({ ...u, password: e.target.value }))}
                    className={`${inputClass} pr-10`}
                  />
                  <Tip
                    text={showNewUserPassword ? t('editUserModal.hidePassword') : t('editUserModal.showPassword')}
                    describe={false}
                    className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex"
                  >
                    <button
                      type="button"
                      onClick={() => setShowNewUserPassword(v => !v)}
                      aria-label={showNewUserPassword ? t('editUserModal.hidePassword') : t('editUserModal.showPassword')}
                      className={`transition-colors ${isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-600'}`}
                      tabIndex={-1}
                    >
                      {showNewUserPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </Tip>
                </div>
                <p className={`text-xs mt-1 ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>{t('usersSection.minPasswordLength')}</p>
              </div>
            </div>
            <div>
              <label htmlFor="users-section-role" className={labelClass}>{t('usersSection.role')}</label>
              <Select id="users-section-role"
                value={newUser.role}
                onChange={e => setNewUser(u => ({ ...u, role: toUserRole(e.target.value) }))}
                isDark={isDark}
              >
                <option value="viewer">{t('usersSection.roleViewer')}</option>
                <option value="admin">{t('usersSection.roleAdmin')}</option>
              </Select>
            </div>
            {userError && (
              <p className="text-sm text-danger-500">{userError}</p>
            )}
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => {
                  setUserError('');
                  createUserMutation.mutate(newUser);
                }}
                disabled={!newUser.username || !newUser.password || createUserMutation.isPending}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover transition-all duration-150 disabled:opacity-50"
              >
                {createUserMutation.isPending ? t('usersSection.creating') : t('usersSection.createUser')}
              </button>
              <button
                onClick={() => { setShowCreateUser(false); setShowNewUserPassword(false); }}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {t('usersSection.cancel')}
              </button>
            </div>
          </div>
        )}

        {/* User list */}
        {users.length === 0 ? (
          <p className={`text-sm text-center py-8 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('usersSection.noUsers')}
          </p>
        ) : (
          <div className="space-y-1.5">
            {users.map(user => (
              <div key={user.id} className="rounded-xl overflow-hidden">
                {/* User row */}
                <div
                  className={`flex items-center gap-4 p-3.5 transition-colors duration-150 ${
                    isDark ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${
                    isDark ? 'bg-accent-500/10 text-accent-400' : 'bg-accent-50 text-accent-600'
                  }`}>
                    {(user.displayName || user.username).charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`font-medium text-sm ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        {user.displayName || user.username}
                      </span>
                      {user.role === 'admin' ? (
                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[0.625rem] font-semibold ${
                          isDark ? 'bg-accent-500/15 text-accent-400' : 'bg-accent-50 text-accent-700'
                        }`}>
                          <ShieldCheck className="w-2.5 h-2.5" />
                          {t('usersSection.admin')}
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[0.625rem] font-semibold ${
                          isDark ? 'bg-slate-700 text-slate-400' : 'bg-slate-100 text-slate-500'
                        }`}>
                          <Eye className="w-2.5 h-2.5" />
                          {t('usersSection.viewer')}
                        </span>
                      )}
                    </div>
                    <div className={`text-xs truncate ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                      {user.username}
                      {user.email ? ` · ${user.email}` : ''}
                      {' · '}
                      {t('usersSection.joined', { date: formatDate(new Date(user.createdAt)) })}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setEditingUserId(user.id)}
                      className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-all duration-150 ${
                        isDark ? 'text-slate-400 hover:bg-slate-700/50 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      {t('usersSection.edit')}
                    </button>
                    <Tip
                      text={user.role === 'admin' && adminCount <= 1 ? t('usersSection.cannotDeleteLastAdmin') : undefined}
                      describe={false}
                      className="inline-flex"
                    >
                      <button
                        onClick={() => setDeletingUser({ id: user.id, label: user.displayName || user.username })}
                        disabled={deleteUserMutation.isPending || (user.role === 'admin' && adminCount <= 1)}
                        className={`text-xs px-3 py-1.5 rounded-lg transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${isDark ? 'text-red-400 hover:bg-red-500/10' : 'text-red-700 hover:bg-red-50'}`}
                      >
                        {t('usersSection.delete')}
                      </button>
                    </Tip>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Sec>
    {editingUserId && (() => {
      const editingUser = users.find(u => u.id === editingUserId);
      return editingUser ? (
        <EditUserModal
          isDark={isDark}
          user={editingUser}
          adminCount={adminCount}
          onClose={() => setEditingUserId(null)}
        />
      ) : null;
    })()}
    {deletingUser && (
      <ConfirmModal
        title={t('usersSection.deleteUserTitle')}
        message={deleteUserError
          ? t('usersSection.deleteUserConfirmWithError', { name: deletingUser.label, error: deleteUserError })
          : t('usersSection.deleteUserConfirm', { name: deletingUser.label })}
        confirmLabel={t('usersSection.delete')}
        pending={deleteUserMutation.isPending}
        onConfirm={() => { setDeleteUserError(''); deleteUserMutation.mutate(deletingUser.id); }}
        onCancel={() => { setDeleteUserError(''); setDeletingUser(null); }}
      />
    )}
    </>
  );
}
