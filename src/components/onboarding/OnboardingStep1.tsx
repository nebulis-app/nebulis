import { useState } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface OnboardingStep1Props {
  username: string;
  password: string;
  confirmPassword: string;
  userError: string;
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  helperClass: string;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onSubmit: () => void;
}

/** The account form. The welcome header above it comes from the frame, so this has no heading of its own.
 *  The two length rules are the server's (3 and 6); saying them here means no one learns them from an error. */
export function OnboardingStep1({
  username,
  password,
  confirmPassword,
  userError,
  isDark,
  inputClass,
  labelClass,
  helperClass,
  onUsernameChange,
  onPasswordChange,
  onConfirmPasswordChange,
  onSubmit,
}: OnboardingStep1Props) {
  const { t } = useTranslation('onboarding');
  const [showPassword, setShowPassword] = useState(false);
  const mismatch = confirmPassword !== '' && password !== confirmPassword;
  const submitOnEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') onSubmit();
  };

  return (
    <>
      <div>
        <label htmlFor="onboarding-username" className={labelClass}>{t('step1.usernameLabel')}</label>
        <input
          id="onboarding-username"
          type="text"
          autoComplete="username"
          placeholder={t('step1.usernamePlaceholder')}
          value={username}
          onChange={e => onUsernameChange(e.target.value)}
          onKeyDown={submitOnEnter}
          className={inputClass}
          autoFocus
        />
        <p className={helperClass}>{t('step1.usernameHelp')}</p>
      </div>

      <div>
        <label htmlFor="onboarding-password" className={labelClass}>{t('step1.passwordLabel')}</label>
        <div className="relative">
          <input
            id="onboarding-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder={t('step1.passwordPlaceholder')}
            value={password}
            onChange={e => onPasswordChange(e.target.value)}
            onKeyDown={submitOnEnter}
            className={`${inputClass} pr-11`}
          />
          <button
            type="button"
            onClick={() => setShowPassword(v => !v)}
            aria-label={showPassword ? t('step1.hidePassword') : t('step1.showPassword')}
            aria-pressed={showPassword}
            className={`absolute right-0.5 top-0.5 flex h-9 w-9 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
              isDark ? 'text-slate-400 hover:bg-slate-700 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
            }`}
          >
            {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
        <p className={helperClass}>{t('step1.passwordHelp')}</p>
      </div>

      <div>
        <label htmlFor="onboarding-confirm" className={labelClass}>{t('step1.confirmPasswordLabel')}</label>
        <input
          id="onboarding-confirm"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder={t('step1.confirmPasswordPlaceholder')}
          value={confirmPassword}
          onChange={e => onConfirmPasswordChange(e.target.value)}
          onKeyDown={submitOnEnter}
          aria-invalid={mismatch}
          className={`${inputClass} ${mismatch ? 'border-danger-500 focus:ring-danger-500/40' : ''}`}
        />
        {mismatch && (
          <p className="mt-1.5 flex items-center gap-1 text-xs text-danger-500">
            <AlertCircle className="h-3 w-3" aria-hidden="true" />
            {t('step1.passwordMismatch')}
          </p>
        )}
      </div>

      {userError && (
        <div role="alert" className="flex items-center gap-2 text-sm text-danger-500">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {userError}
        </div>
      )}
    </>
  );
}
