import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KeyRound, Link2, Trash2 } from 'lucide-react';
import { getAuthStatus } from '../../lib/api/auth';
import { ApiRequestError } from '../../lib/api/client';
import { listMyIdentities, oidcStartUrl, unlinkIdentity } from '../../lib/api/oidc';
import { clearOidcFlagsFromUrl, issuerHost, parseOidcError } from '../../lib/oidcSettings';
import { formatDate } from '../../lib/formatLocale';
import { Sec } from './SettingsUI';

/** Every user's pane: the single sign-on accounts linked to them, with Link and Unlink. */
export function LinkedSignInSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const queryClient = useQueryClient();
  const { data: status } = useQuery({ queryKey: ['auth-status'], queryFn: getAuthStatus, staleTime: 5 * 60 * 1000 });
  const { data: identities = [] } = useQuery({ queryKey: ['oidc-identities'], queryFn: listMyIdentities });
  const unlink = useMutation({
    mutationFn: unlinkIdentity,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['oidc-identities'] }),
  });
  const unlinkRefused = unlink.error instanceof ApiRequestError && unlink.error.code === 'LAST_SIGN_IN';

  // Read once, then cleared from the address bar so the message does not come back on the next visit.
  const [{ justLinked, error }] = useState(() => {
    const search = typeof window === 'undefined' ? '' : window.location.search;
    return { justLinked: new URLSearchParams(search).get('oidcLinked') === '1', error: parseOidcError(search) };
  });
  useEffect(() => {
    clearOidcFlagsFromUrl();
  }, []);
  const sso = status?.oidc?.enabled ? status.oidc : null;
  // Name the account that was just linked, so a wrong one is noticed at once.
  const newest = identities.reduce<(typeof identities)[number] | undefined>((a, b) => (!a || b.createdAt > a.createdAt ? b : a), undefined);
  const label = sso?.label ?? status?.oidc?.label ?? '';
  const row = `flex items-center justify-between gap-4 px-5 py-3.5 border-b ${isDark ? 'border-slate-800/70' : 'border-slate-100'}`;
  const muted = isDark ? 'text-slate-500' : 'text-slate-500';

  return (
    <Sec
      title={t('signIn.title')}
      description={sso ? t('signIn.description', { label }) : t('signIn.off')}
      isDark={isDark}
      actions={sso ? (
        <a
          href={oidcStartUrl('link')}
          className="shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-[0.8125rem] font-medium bg-action text-action-ink hover:bg-action-hover transition-colors shadow-sm"
        >
          <Link2 className="w-4 h-4" />
          {t('signIn.link', { label })}
        </a>
      ) : undefined}
    >
      {justLinked && !error && (
        <p role="status" className={`px-5 py-3 text-sm ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
          {newest ? t('signIn.linkedAccount', { account: newest.email || issuerHost(newest.issuer) }) : t('signIn.linked')}
        </p>
      )}
      {error && (
        <p role="alert" className="px-5 py-3 text-sm text-red-500">{tc(`auth.oidcError.${error}`)}</p>
      )}
      {unlinkRefused && (
        <p role="alert" className="px-5 py-3 text-sm text-red-500">{t('signIn.lastSignIn')}</p>
      )}
      {identities.length === 0 ? (
        <p className={`px-5 py-4 text-sm ${muted}`}>{t('signIn.none')}</p>
      ) : (
        identities.map((identity) => (
          <div key={identity.id} className={row}>
            <div className="flex items-center gap-3 min-w-0">
              <KeyRound className={`w-4 h-4 shrink-0 ${muted}`} />
              <div className="min-w-0">
                <p className={`text-sm truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{identity.email || issuerHost(identity.issuer)}</p>
                <p className={`text-xs truncate ${muted}`}>
                  {issuerHost(identity.issuer)}
                  {' · '}
                  {identity.lastLoginAt ? t('signIn.lastUsed', { when: formatDate(new Date(identity.lastLoginAt), { year: 'numeric', month: 'short', day: 'numeric' }) }) : t('signIn.never')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => unlink.mutate(identity.id)}
              disabled={unlink.isPending}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                isDark ? 'text-red-400 hover:bg-red-950/40' : 'text-red-600 hover:bg-red-50'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('signIn.unlink')}
            </button>
          </div>
        ))
      )}
    </Sec>
  );
}
