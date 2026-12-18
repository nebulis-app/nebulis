import { useTranslation } from 'react-i18next';
import type { ShareSettingsView } from '../../lib/api/shares';
import { ShareProblem } from './ShareProblem';

/** What stands between an album and a link someone else can open. Silent when nothing does. A link that
 *  works on the home network only is not a problem to announce here: the share dialog says it when a link is made.
 *  The way to the sharing settings is the Sharing settings button on the page. */
export function ShareNotice({ settings, error }: { settings: ShareSettingsView | undefined; error: Error | null }) {
  const { t } = useTranslation('library');
  if (!settings) return <ShareProblem error={error} />;
  if (!settings.available) return <p className="text-sm text-slate-500">{t('sharing.off')}</p>;
  if (!settings.enabled) return <p className="text-sm text-slate-500">{t('sharing.turnedOff')}</p>;
  return null;
}
