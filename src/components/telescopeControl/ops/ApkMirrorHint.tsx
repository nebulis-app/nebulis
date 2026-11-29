import { Trans, useTranslation } from 'react-i18next';
import { SEESTAR_APP_MIRROR } from './helpers';

/** The fallback under ZWO's download link, for when that download does not work. A text link, so ZWO stays the first choice. */
export function ApkMirrorHint({ className }: { className: string }) {
  const { t } = useTranslation('settings');
  return (
    <p className={className}>
      <Trans
        t={t}
        i18nKey="telescopeControl.scope.key.mirrorHint"
        components={{ a: <a href={SEESTAR_APP_MIRROR} target="_blank" rel="noopener noreferrer" className="text-accent-500 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-500" /> }}
      />
    </p>
  );
}
