/**
 * The connection key: importing it from the Seestar app file, and replacing or removing it. The key is one setting for the whole
 * server, so this is shown once, in Setup. Until a key is imported, a banner on the other tabs points here.
 */
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ExternalLink, KeyRound, Loader2, Upload } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { buttonClasses } from '../styles';
import { ApkMirrorHint } from './ApkMirrorHint';
import { ZWO_APP_PAGE, useConnectionKey, useKeyMutations } from './helpers';

const FILE_TYPES = '.apk,.xapk';

export function KeyManager({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const input = useRef<HTMLInputElement>(null);
  const keyQuery = useConnectionKey();
  const { upload, remove } = useKeyMutations();
  const present = keyQuery.data?.present === true;
  const error = upload.error ?? remove.error;

  function picked(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) upload.mutate(file);
  }

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  const steps = (
    <ol className="space-y-4">
      <Step isDark={isDark} n={1} done={present} title={t('telescopeControl.scope.key.steps.download')}>
        <p className={`text-sm ${muted}`}>{t('telescopeControl.scope.key.getHelp')}</p>
        <a href={ZWO_APP_PAGE} target="_blank" rel="noopener noreferrer" className={`${buttonClasses(isDark)} mt-2 inline-flex`}>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          {t('telescopeControl.scope.key.getLink')}
        </a>
        <ApkMirrorHint className={`mt-2 text-sm ${muted}`} />
      </Step>
      <Step isDark={isDark} n={2} done={present} title={t('telescopeControl.scope.key.steps.upload')}>
        <p className={`text-sm ${muted}`}>{t('telescopeControl.scope.key.steps.uploadBody')}</p>
        {picker(present ? 'neutral' : 'accent')}
      </Step>
      <Step isDark={isDark} n={3} done={false} title={t('telescopeControl.scope.key.steps.done')}>
        <p className={`text-sm ${muted}`}>{t('telescopeControl.scope.key.steps.pending')}</p>
      </Step>
    </ol>
  );

  function picker(tone: 'neutral' | 'accent') {
    return (
      <>
        <input ref={input} type="file" accept={FILE_TYPES} className="hidden" onChange={picked} aria-label={t('telescopeControl.scope.key.choose')} />
        <button type="button" className={`${buttonClasses(isDark, tone)} mt-2`} disabled={upload.isPending} onClick={() => input.current?.click()}>
          {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
          {upload.isPending ? t('telescopeControl.scope.key.reading') : present ? t('telescopeControl.scope.key.replace') : t('telescopeControl.scope.key.choose')}
        </button>
      </>
    );
  }

  return (
    <SessionPanel title={t('telescopeControl.scope.key.title')} icon={KeyRound}>
      <div className="space-y-3">
        {present ? (
          <>
            {/* Once the key is in, the three setup steps are history: one line says it is ready, with the two things left to do. */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm">
                <Check className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
                <span>{t('telescopeControl.scope.key.ready')} <span className="font-mono opacity-70">{keyQuery.data?.fingerprint}</span></span>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {picker('neutral')}
                <button type="button" className={`${buttonClasses(isDark)} mt-2`} disabled={remove.isPending} onClick={() => remove.mutate()}>
                  {t('telescopeControl.scope.key.remove')}
                </button>
              </div>
            </div>
            <details className="text-sm">
              <summary className={`cursor-pointer ${muted}`}>{t('telescopeControl.scope.key.steps.download')}</summary>
              <div className="mt-3 space-y-3">
                <p className={muted}>{t('telescopeControl.scope.key.explain')}</p>
                <p className={muted}>{t('telescopeControl.scope.key.getHelp')}</p>
                <a href={ZWO_APP_PAGE} target="_blank" rel="noopener noreferrer" className={`${buttonClasses(isDark)} inline-flex`}>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  {t('telescopeControl.scope.key.getLink')}
                </a>
                <ApkMirrorHint className={muted} />
              </div>
            </details>
          </>
        ) : (
          <>
            <p className={`text-sm ${muted}`}>{t('telescopeControl.scope.key.explain')}</p>
            {steps}
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-500">{error.message}</p>}
      </div>
    </SessionPanel>
  );
}

/** One numbered step. A finished step shows a check where its number was. */
function Step({ isDark, n, done, title, children }: { isDark: boolean; n: number; done: boolean; title: string; children: ReactNode }) {
  const badge = done
    ? 'bg-emerald-500/15 text-emerald-500'
    : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600';
  return (
    <li className="flex gap-3">
      <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${badge}`}>
        {done ? <Check className="h-3.5 w-3.5" /> : n}
      </span>
      <div className="min-w-0">
        <h3 className="text-sm font-medium"><span className="sr-only">{n}. </span>{title}</h3>
        {children}
      </div>
    </li>
  );
}

/** Shown on the other tabs while there is no key: what is missing and the way to Setup. */
export function KeyBanner({ isDark, onSetup }: { isDark: boolean; onSetup: () => void }) {
  const { t } = useTranslation('settings');
  return (
    <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-sm ${isDark ? 'border-amber-500/40 bg-amber-500/10' : 'border-amber-500/50 bg-amber-50'}`}>
      <p className="flex items-center gap-2"><KeyRound className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />{t('telescopeControl.ops.keyBanner')}</p>
      <button type="button" className={buttonClasses(isDark, 'accent')} onClick={onSetup}>{t('telescopeControl.ops.keyBannerButton')}</button>
    </div>
  );
}
