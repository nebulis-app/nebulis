/** What the setup wizard left open, on Home for administrators until both steps are done or the card is hidden. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, MapPin } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { canDetectLocation, useDetectLocation } from '../../hooks/useDetectLocation';
import { useTour } from '../tour/TourProvider';
import { buttonClass } from '../ui/buttonClass';
import type { SetupProgress } from './useSetupProgress';

const SITES_LINK = '/settings?tab=sky&section=sites';

const LINK = 'inline-flex min-h-8 items-center text-sm font-medium text-accent-500 hover:text-accent-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 rounded-lg';

function Step({ number, done, current, title, body, children }: {
  number: number; done: boolean; current: boolean; title: string; body: string; children: ReactNode;
}) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const border = current ? 'border-accent-500/50' : isDark ? 'border-slate-800' : 'border-slate-200';
  const marker = done
    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-500'
    : current ? 'text-accent-500 border-accent-500' : 'border-slate-500 text-slate-500';
  return (
    <li className={`flex flex-col gap-1.5 rounded-xl border p-4 ${border} ${isDark ? 'bg-slate-950/40' : 'bg-slate-50'}`}>
      <div className={`flex items-center gap-2.5 text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs ${marker}`} aria-hidden="true">
          {done ? <Check className="h-3.5 w-3.5" /> : number}
        </span>
        {title}
        {done && <span className="sr-only">{t('setup.done')}</span>}
      </div>
      {!done && (
        <>
          <p className={`flex-1 text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{body}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div>
        </>
      )}
    </li>
  );
}

export function SetupCard({ progress }: { progress: SetupProgress }) {
  const { t } = useTranslation(['home', 'common']);
  const { isDark } = useTheme();
  const tour = useTour();
  const location = useDetectLocation();
  const { locationDone, sourceDone } = progress;
  const done = Number(locationDone) + Number(sourceDone);

  return (
    <section aria-labelledby="home-setup-title" className={`rounded-2xl border p-4 sm:p-5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      <div className="mb-3.5 flex items-baseline gap-3">
        <h2 id="home-setup-title" className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('setup.title')}</h2>
        <span className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{t('setup.progress', { done, total: 2 })}</span>
        <button type="button" onClick={progress.hide} className={buttonClass('ghost', 'sm', isDark, 'ml-auto self-center')}>{t('setup.hide')}</button>
      </div>

      <ol className="grid gap-3 md:grid-cols-2">
        <Step number={1} done={locationDone} current={!locationDone} title={t('setup.location.title')} body={t('setup.location.body')}>
          {canDetectLocation() ? (
            <>
              <button type="button" onClick={location.detect} disabled={location.detecting} className={buttonClass('primary', 'md', isDark)}>
                <MapPin className="h-4 w-4" />
                {location.status === 'detecting' ? t('locationPrompt.detecting', { ns: 'common' })
                  : location.status === 'saving' ? t('locationPrompt.saving', { ns: 'common' })
                    : t('setup.location.detect')}
              </button>
              <Link to={SITES_LINK} className={LINK}>{t('setup.location.manual')}</Link>
            </>
          ) : (
            <Link to={SITES_LINK} className={buttonClass('primary', 'md', isDark)}><MapPin className="h-4 w-4" />{t('setup.location.add')}</Link>
          )}
          {location.status === 'error' && <p role="alert" className="basis-full text-sm text-red-500">{location.errorMsg}</p>}
        </Step>
        <Step number={2} done={sourceDone} current={locationDone && !sourceDone} title={t('setup.source.title')} body={t('setup.source.body')}>
          <Link to="/settings?tab=hardware" className={buttonClass(locationDone ? 'primary' : 'secondary', 'md', isDark)}>{t('setup.source.telescope')}</Link>
          <Link to="/settings?tab=storage&section=linked" className={LINK}>{t('setup.source.folder')}</Link>
        </Step>
      </ol>

      <p className={`mt-3 text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
        {t('setup.tour.lead')}{' '}
        <button type="button" onClick={tour.start} className={LINK}>{t('setup.tour.link')}</button>
      </p>
    </section>
  );
}

/** Stands in for the sky widgets while there is no location to work them out for. */
export function NoLocationPanel({ showButton }: { showButton: boolean }) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  return (
    <section className={`flex flex-col items-center gap-2 rounded-2xl border border-dashed px-6 py-12 text-center ${isDark ? 'border-slate-700 bg-slate-900/50' : 'border-slate-300 bg-slate-50'}`}>
      <MapPin className="h-7 w-7 text-accent-500" aria-hidden="true" />
      <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('noLocation.title')}</h2>
      <p className={`max-w-md text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{t('noLocation.body')}</p>
      {showButton && <Link to={SITES_LINK} className={buttonClass('primary', 'md', isDark, 'mt-2')}><MapPin className="h-4 w-4" />{t('setup.location.add')}</Link>}
    </section>
  );
}
