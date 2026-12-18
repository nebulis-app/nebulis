/**
 * "About Control": what the page is, how far to trust it, and where to send bugs. It opens by itself on a user's first visit, once on any
 * browser (the server keeps the record), and the button it renders in the control bar opens it again.
 */
import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Info, Telescope, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useTour } from '../tour/TourProvider';
import { useWhatsNewGate } from '../../contexts/WhatsNewGateContext';
import { useTheme } from '../../hooks/useTheme';
import { getControlIntroSeen, setControlIntroSeen } from '../../lib/api/auth';

const SUPPORT_EMAIL = 'support@nebulis.app';
const QUERY_KEY = ['control-intro'];

export function ControlIntro() {
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const { settled } = useWhatsNewGate();
  const { active: touring } = useTour();
  const [reopened, setReopened] = useState(false);
  // A failed read leaves `data` unset, so nothing opens.
  const { data } = useQuery({ queryKey: QUERY_KEY, queryFn: getControlIntroSeen, staleTime: Infinity, retry: false });
  const unseen = data?.seenAt === null;
  // Never on top of the What's New popup or the tour.
  const isOpen = reopened || (unseen && settled && !touring);

  function close() {
    setReopened(false);
    if (!unseen) return;
    queryClient.setQueryData(QUERY_KEY, { seenAt: new Date().toISOString() });
    // A failed save only means it shows once more after a reload.
    setControlIntroSeen().catch(() => {});
  }

  const heading = isDark ? 'text-slate-100' : 'text-slate-900';
  const body = isDark ? 'text-slate-300' : 'text-slate-700';
  const divider = isDark ? 'border-slate-800' : 'border-slate-200';
  const link = isDark ? 'text-accent-400' : 'text-accent-700';
  const section = `text-sm font-semibold ${heading}`;
  const text = `text-sm leading-relaxed ${body}`;

  return (
    <>
      <Tip text={t('telescopeControl.intro.title')} describe={false} className="inline-flex shrink-0">
        <button
          type="button"
          onClick={() => setReopened(true)}
          aria-label={t('telescopeControl.intro.title')}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/55 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </button>
      </Tip>
      <Modal isOpen={isOpen} onClose={close} title={t('telescopeControl.intro.title')} focusOnOpen="dialog" className="w-full max-w-lg">
        <div className={`flex max-h-[90vh] flex-col overflow-hidden rounded-3xl border shadow-xl ${divider} ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
          <div className={`flex items-center gap-3 border-b px-5 py-4 ${divider}`}>
            <Telescope className={`h-5 w-5 shrink-0 ${link}`} aria-hidden="true" />
            <h2 className={`min-w-0 text-lg font-bold ${heading}`}>{t('telescopeControl.intro.title')}</h2>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${isDark ? 'bg-accent-500/15 text-accent-300' : 'bg-accent-100 text-accent-700'}`}>
              {t('telescopeControl.intro.beta')}
            </span>
            <button
              type="button"
              onClick={close}
              aria-label={t('telescopeControl.intro.close')}
              className={`ml-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="space-y-4 overflow-y-auto px-5 py-4">
            <p className={`text-sm font-medium leading-relaxed ${heading}`}>{t('telescopeControl.intro.verified')}</p>
            <div className="space-y-1.5">
              <h3 className={section}>{t('telescopeControl.intro.canTitle')}</h3>
              <ul className={`list-disc space-y-1 pl-5 ${text}`}>
                <li>{t('telescopeControl.intro.canImage')}</li>
                <li>{t('telescopeControl.intro.canPlan')}</li>
                <li>{t('telescopeControl.intro.canWatch')}</li>
              </ul>
            </div>
            <div className="space-y-1.5">
              <h3 className={section}>{t('telescopeControl.intro.beforeTitle')}</h3>
              <p className={text}>{t('telescopeControl.intro.before')}</p>
            </div>
            <div className="space-y-1.5">
              <h3 className={section}>{t('telescopeControl.intro.whyTitle')}</h3>
              <p className={text}>{t('telescopeControl.intro.why')}</p>
            </div>
            <p className={text}>
              <strong className={heading}>{t('telescopeControl.intro.bugs')}</strong>{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className={`font-medium underline ${link}`}>{SUPPORT_EMAIL}</a>
            </p>
          </div>
          <div className={`flex justify-end border-t px-5 py-3 ${divider}`}>
            <button type="button" onClick={close} className="rounded-xl bg-action px-4 py-2 text-sm font-semibold text-action-ink transition-colors hover:bg-action-hover">
              {t('telescopeControl.intro.gotIt')}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
