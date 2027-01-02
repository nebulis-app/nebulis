import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KeyRound, LogIn } from 'lucide-react';
import { getAuthStatus, loginUser } from '../lib/api/auth';
import { ApiRequestError } from '../lib/api/client';
import { hasCookieSession, oidcStartUrl } from '../lib/api/oidc';
import { clearOidcFlagsFromUrl, parseOidcError } from '../lib/oidcSettings';
import { setAuthToken } from '../lib/api/client';
import { clearSignedOutMark } from '../lib/signOutMark';
import { useTheme } from '../hooks/useTheme';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { buttonClass } from './ui/buttonClass';

// Public recovery page on the website; it works without a signed-in session.
const FORGOT_PASSWORD_URL = 'https://nebulis.app/reset-password/';

export function LoginModal({ onLogin }: { onLogin: () => void }) {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [oidcError] = useState(() => (typeof window === 'undefined' ? null : parseOidcError(window.location.search)));
  const { data: status } = useQuery({ queryKey: ['auth-status'], queryFn: getAuthStatus, staleTime: 5 * 60 * 1000 });
  const sso = status?.oidc?.enabled ? status.oidc : null;

  // A single sign-on comes back here with the session cookie already set but no local "signed in" flag. Check once, and
  // carry on into the app instead of asking for a password.
  useEffect(() => {
    clearOidcFlagsFromUrl();
  }, []);
  // This screen replaces the app, so the tab would keep the name of the page that was left. The app renames it on return.
  useEffect(() => {
    document.title = t('auth.title');
  }, [t]);
  const onLoginRef = useRef(onLogin);
  useEffect(() => {
    onLoginRef.current = onLogin;
  }, [onLogin]);
  useEffect(() => {
    let cancelled = false;
    void hasCookieSession().then((ok) => {
      if (!ok || cancelled) return;
      setAuthToken('cookie');
      onLoginRef.current();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const loginMutation = useMutation({
    mutationFn: () => loginUser({ username, password }),
    onSuccess: (data) => {
      clearSignedOutMark();
      if (data?.token) setAuthToken(data.token);
      onLogin();
    },
    onError: (err) => {
      // A wrong name or password is said in the owner's language; the server's own text is English. Other refusals keep theirs.
      const refused = err instanceof ApiRequestError && err.code === 'LOGIN_FAILED';
      setError(!refused && err instanceof Error ? err.message : t('auth.loginFailed'));
    },
  });

  const card = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  // Design reference, Input: 40px tall, 10px 16px, 12px radius, slate-800 at 70%, slate-700 border, slate-500
  // placeholder; focus is an amber border at 40% and an amber ring at 30%.
  const inputClass = `w-full h-10 px-4 py-2.5 rounded-xl border text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/30 focus:border-accent-500/40 ${
    isDark
      ? 'bg-slate-800/70 border-slate-700 text-slate-200 placeholder-slate-500'
      : 'bg-white border-slate-300 text-slate-800 placeholder-slate-400'
  }`;
  const errorClass = isDark ? 'text-red-400' : 'text-red-600';
  const labelClass = `block text-sm font-medium mb-2 ${isDark ? 'text-slate-300' : 'text-slate-700'}`;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    loginMutation.mutate();
  }

  // Login is a non-dismissible auth gate. Esc should not close it (there is
  // nothing to return to), so onClose is a no-op.
  return (
    <Modal
      isOpen
      onClose={() => {}}
      title={t('auth.title')}
      className={`w-full max-w-sm rounded-3xl border shadow-2xl p-8 ${card}`}
    >
      <div className="flex flex-col items-center mb-8">
        {/* The wordmark alone, matching the nav lockup's type. The app icon PNG carries its own navy tile, which showed
            as a box on the card and did not dim under Night. */}
        <h1 className={`font-display text-4xl font-bold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          Neb<span className="text-accent-500">ulis</span>
        </h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="login-username" className={labelClass}>{t('auth.username')}</label>
          <input
            id="login-username"
            type="text"
            value={username}
            onChange={e => setUsername(e.target.value)}
            className={inputClass}
            placeholder={t('auth.usernamePlaceholder')}
            autoComplete="username"
            autoFocus
            required
          />
        </div>
        <div>
          <label htmlFor="login-password" className={labelClass}>{t('auth.password')}</label>
          <input
            id="login-password"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            className={inputClass}
            placeholder={t('auth.passwordPlaceholder')}
            autoComplete="current-password"
            required
          />
        </div>

        {error && (
          <p role="alert" className={`text-sm ${errorClass}`}>{error}</p>
        )}
        {!error && oidcError && (
          <p role="alert" className={`text-sm ${errorClass}`}>{t(`auth.oidcError.${oidcError}`)}</p>
        )}

        <Button
          type="submit"
          disabled={loginMutation.isPending}
          aria-busy={loginMutation.isPending}
          className="w-full"
        >
          <LogIn className="w-4 h-4" />
          {loginMutation.isPending ? t('auth.signingIn') : t('auth.signIn')}
        </Button>

        {sso && (
          <>
            <div className={`flex items-center gap-3 text-xs uppercase tracking-wide ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              <span className={`h-px flex-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
              {t('auth.ssoDivider')}
              <span className={`h-px flex-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
            </div>
            <a
              href={oidcStartUrl('login', '/')}
              onClick={clearSignedOutMark}
              className={buttonClass('secondary', 'md', isDark, `w-full ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-200'}`)}
            >
              <KeyRound className="w-4 h-4" />
              {t('auth.ssoButton', { label: sso.label })}
            </a>
          </>
        )}

        <p className="text-center">
          <a
            href={FORGOT_PASSWORD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`text-sm transition-colors rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 ${
              isDark ? 'text-slate-400 hover:text-accent-400' : 'text-slate-500 hover:text-accent-700'
            }`}
          >
            {t('auth.forgotPassword')}
          </a>
        </p>
      </form>
    </Modal>
  );
}
