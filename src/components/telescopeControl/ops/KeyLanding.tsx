/**
 * What the Operate tab shows while no Seestar connection key has been imported. The Seestar refuses unsigned commands, so
 * there is no way past this page except importing the key: two numbered steps, download the app file, then upload it here.
 */
import { useRef, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { ChevronRight, ExternalLink, Info, Loader2, Upload } from 'lucide-react';
import { buttonClass } from '../../ui/buttonClass';
import { Tip } from '../../ui/Tip';
import { ApkMirrorHint } from './ApkMirrorHint';
import { ZWO_APP_PAGE, useKeyMutations } from './helpers';

const FILE_TYPES = '.apk,.xapk';

export function KeyLanding({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const input = useRef<HTMLInputElement>(null);
  const { upload } = useKeyMutations();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const k = 'telescopeControl.scope.key.landing';

  function picked(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) upload.mutate(file);
  }

  return (
    <section aria-labelledby="key-landing-title" className="mx-auto w-full max-w-4xl space-y-8 py-4 sm:py-8">
      <header className="space-y-2 text-center">
        <h2 id="key-landing-title" className="font-display text-2xl font-semibold sm:text-3xl">{t(`${k}.title`)}</h2>
        <p className={`mx-auto max-w-xl text-sm sm:text-base ${muted}`}>{t(`${k}.lead`)}</p>
      </header>

      <ol className="grid gap-4 md:grid-cols-2 md:gap-10">
        <Step
          isDark={isDark}
          n={1}
          title={t(`${k}.downloadTitle`)}
          why={{ label: t(`${k}.whyLabel`), text: t(`${k}.whyText`) }}
          body={t(`${k}.downloadBody`)}
          hint={<Trans t={t} i18nKey={`${k}.downloadHint`} components={{ b: <strong className={isDark ? 'font-semibold text-slate-100' : 'font-semibold text-slate-900'} /> }} />}
          extra={<ApkMirrorHint className={`text-sm ${muted}`} />}
        >
          {/* Quiet: it only opens ZWO's page. The one filled button on this screen is the upload, the step that finishes the job. */}
          <a href={ZWO_APP_PAGE} target="_blank" rel="noopener noreferrer" className={buttonClass('quiet', 'md', isDark, 'w-full')}>
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {t(`${k}.downloadButton`)}
          </a>
        </Step>
        <Step isDark={isDark} n={2} title={t(`${k}.uploadTitle`)} body={t(`${k}.uploadBody`)} arrow>
          <input ref={input} type="file" accept={FILE_TYPES} className="hidden" onChange={picked} aria-label={t('telescopeControl.scope.key.choose')} />
          <button type="button" className={buttonClass('primary', 'md', isDark, 'w-full')} disabled={upload.isPending} onClick={() => input.current?.click()}>
            {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
            {upload.isPending ? t('telescopeControl.scope.key.reading') : t('telescopeControl.scope.key.choose')}
          </button>
        </Step>
      </ol>

      {upload.error && <p role="alert" className={`text-center text-sm ${isDark ? 'text-red-400' : 'text-red-600'}`}>{upload.error.message}</p>}
    </section>
  );
}

function Step({ isDark, n, title, body, hint, extra, why, arrow = false, children }: {
  isDark: boolean;
  n: number;
  title: string;
  body: string;
  hint?: ReactNode;
  /** A further paragraph of its own under the hint. */
  extra?: ReactNode;
  why?: { label: string; text: string };
  /** Draws the chevron in the gap before this card on wide screens, so the two cards read as a sequence. */
  arrow?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation('settings');
  return (
    <li className={`relative flex flex-col gap-4 rounded-2xl border p-5 sm:p-6 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
      {arrow && (
        <ChevronRight aria-hidden="true" className={`absolute -left-[1.85rem] top-1/2 hidden h-5 w-5 -translate-y-1/2 md:block ${isDark ? 'text-slate-600' : 'text-slate-400'}`} />
      )}
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-base font-semibold ${isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-800'}`}>{n}</span>
        <h3 className="text-lg font-semibold"><span className="sr-only">{t('telescopeControl.scope.key.landing.stepLabel', { n })}. </span>{title}</h3>
        {/* Ghost icon button (design reference: 36px hit area, aria-label). */}
        {why && (
          <Tip text={why.text} className="-ml-2 inline-flex">
            <button
              type="button"
              aria-label={why.label}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
                isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
              }`}
            >
              <Info className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tip>
        )}
      </div>
      <div className="flex-1 space-y-2">
        <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{body}</p>
        {hint && <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{hint}</p>}
        {extra}
      </div>
      {children}
    </li>
  );
}
