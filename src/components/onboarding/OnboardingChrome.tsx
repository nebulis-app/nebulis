import type { ReactNode } from 'react';
import { RotateCw, ChevronRight, ChevronLeft, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { STEP, TOTAL_STEPS, type StepNumber } from './stepReducer';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';

interface OnboardingChromeProps {
  step: StepNumber;
  transitioning: boolean;
  isDark: boolean;
  /** The telescope step cannot continue until a model and an address (or a USB folder) are given. */
  telescopeIncomplete: boolean;
  /** The location step cannot continue until a place is picked; "Skip for now" leaves without one. */
  locationIncomplete: boolean;
  isSavingLocation: boolean;
  isCreatingUser: boolean;
  isFinishing: boolean;
  isSkipping: boolean;
  /** Saving at the end failed, so the primary button offers a retry. */
  finishFailed: boolean;
  onSkip: () => void;
  onBack: () => void;
  onContinue: () => void;
  onSaveLocation: () => void;
  onFinish: () => void;
  onSubmitStep1: () => void;
  children: ReactNode;
}

const STEP_KEYS = ['account', 'storage', 'location', 'telescope', 'import', 'review'] as const;

/** The wordmark exactly as the nav draws it: "Neb" in the heading ink, "ulis" in the accent. */
function Wordmark({ isDark, className }: { isDark: boolean; className: string }) {
  return (
    <div className={`font-display font-bold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'} ${className}`}>
      Neb<span className="text-accent-500">ulis</span>
    </div>
  );
}

/** A title that names the product, with the name drawn like the wordmark ("Neb" in the ink, "ulis" in the accent). */
function BrandedTitle({ text }: { text: string }) {
  const [before, ...rest] = text.split('Nebulis');
  if (rest.length === 0) return <>{text}</>;
  return (
    <>
      {before}Neb<span className="text-accent-500">ulis</span>
      {rest.join('Nebulis')}
    </>
  );
}

/**
 * The frame every setup step sits in.
 *
 * **Nothing here can leave the wizard by accident.** The dialog ignores Escape and a click outside
 * (as the login dialog does). Before the account exists, leaving would drop the person into the app
 * as an anonymous viewer on an install with no admin, where nothing can be saved. After it, the only
 * way out is the explicit "Set up later" on the telescope step.
 *
 * **Back stays at the far left and the primary action at the far right on every step**, so the two
 * are never next to each other. There is no Back from storage: the account is already created, and
 * returning to that form would try to register a second admin.
 */
export function OnboardingChrome({
  step,
  transitioning,
  isDark,
  telescopeIncomplete,
  locationIncomplete,
  isSavingLocation,
  isCreatingUser,
  isFinishing,
  isSkipping,
  finishFailed,
  onSkip,
  onBack,
  onContinue,
  onSaveLocation,
  onFinish,
  onSubmitStep1,
  children,
}: OnboardingChromeProps) {
  const { t } = useTranslation('onboarding');
  const card = isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white';
  const divider = isDark ? 'border-slate-800' : 'border-slate-200';
  const showBack = step > STEP.storage;
  const canSkip = step === STEP.telescope;
  const canSkipLocation = step === STEP.location;
  const stepOf = t('chrome.stepOf', { step, total: TOTAL_STEPS });

  const next = (() => {
    switch (step) {
      case STEP.account:
        return {
          onClick: onSubmitStep1,
          disabled: isCreatingUser,
          label: isCreatingUser ? t('chrome.creating') : t('chrome.createAccount'),
          icon: isCreatingUser ? <RotateCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />,
          iconFirst: isCreatingUser,
        };
      case STEP.location:
        return {
          onClick: onSaveLocation,
          disabled: locationIncomplete || isSavingLocation,
          label: isSavingLocation ? t('chrome.saving') : t('chrome.continue'),
          icon: isSavingLocation ? <RotateCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />,
          iconFirst: isSavingLocation,
        };
      case STEP.telescope:
        return { onClick: onContinue, disabled: telescopeIncomplete || isSkipping, label: t('chrome.continue'), icon: <ChevronRight className="h-4 w-4" aria-hidden="true" />, iconFirst: false };
      case STEP.review:
        return {
          onClick: onFinish,
          disabled: isFinishing,
          label: isFinishing ? t('chrome.saving') : finishFailed ? t('chrome.tryAgain') : t('chrome.finishSetup'),
          icon: isFinishing ? <RotateCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />,
          iconFirst: isFinishing,
        };
      default:
        return { onClick: onContinue, disabled: false, label: t('chrome.continue'), icon: <ChevronRight className="h-4 w-4" aria-hidden="true" />, iconFirst: false };
    }
  })();

  return (
    <Modal
      isOpen
      // Deliberately inert: see the component comment.
      onClose={() => undefined}
      title={t('chrome.title')}
      className={`flex max-h-[calc(100dvh-2rem)] w-full max-w-[35rem] flex-col overflow-hidden rounded-3xl border shadow-2xl ${card}`}
    >
      {step === STEP.account ? (
        <div className="px-5 pb-5 pt-8 sm:px-8">
          <h2 className={`font-display text-[1.75rem] font-bold leading-tight tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            <BrandedTitle text={t('chrome.welcomeTitle')} />
          </h2>
          <p className={`mt-2 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('chrome.welcomeBody')}</p>
        </div>
      ) : (
        <div className="flex items-center justify-between px-5 pb-3.5 pt-5 sm:px-8">
          <Wordmark isDark={isDark} className="text-[1.375rem] leading-none" />
          <p className={`text-xs tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {stepOf}
            <span className={`ml-1.5 hidden text-[0.6875rem] font-medium uppercase tracking-[0.12em] sm:inline ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              {t(`chrome.stepName.${STEP_KEYS[step - 1]}`)}
            </span>
          </p>
        </div>
      )}

      <div
        role="progressbar"
        aria-label={t('chrome.title')}
        aria-valuemin={1}
        aria-valuemax={TOTAL_STEPS}
        aria-valuenow={step}
        aria-valuetext={`${stepOf}: ${t(`chrome.stepName.${STEP_KEYS[step - 1]}`)}`}
        className="flex gap-1.5 px-5 sm:px-8"
      >
        {STEP_KEYS.map((key, i) => (
          <span
            key={key}
            className={`h-1 flex-1 rounded-full transition-colors duration-300 ${
              i < step ? 'bg-accent-500' : isDark ? 'bg-slate-800' : 'bg-slate-200'
            }`}
          />
        ))}
      </div>

      <div
        className={`min-h-[21rem] flex-1 overflow-y-auto px-5 py-6 transition-opacity duration-150 sm:px-8 ${
          transitioning ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div className="space-y-4">{children}</div>
      </div>

      <div
        className={`flex flex-col-reverse gap-2 border-t px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-8 ${divider}`}
      >
        <div className="flex sm:block">
          {showBack && (
            <Button variant="ghost" onClick={onBack} disabled={isFinishing} className="max-sm:w-full">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              {t('chrome.back')}
            </Button>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
          {canSkipLocation && (
            <Button variant="ghost" onClick={onContinue} disabled={isSavingLocation} className="max-sm:w-full">
              {t('chrome.skipForNow')}
            </Button>
          )}
          {canSkip && (
            <Button variant="ghost" onClick={onSkip} disabled={isSkipping} className="max-sm:w-full">
              {t('chrome.setUpLater')}
            </Button>
          )}
          <Button onClick={next.onClick} disabled={next.disabled} className="max-sm:w-full">
            {next.iconFirst && next.icon}
            {next.label}
            {!next.iconFirst && next.icon}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
