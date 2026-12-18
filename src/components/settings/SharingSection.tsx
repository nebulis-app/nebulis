import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getShareSettings, saveShareSettings, testShareAddress, type ShareSettingsView } from '../../lib/api/shares';
import { buttonClass } from '../ui/buttonClass';
import { ShareProblem } from '../share/ShareProblem';
import { Row, Sec, Toggle, getInputClass } from './SettingsUI';

function SharingRows({ settings, isDark }: { settings: ShareSettingsView; isDark: boolean }) {
  const { t } = useTranslation('settings');
  const qc = useQueryClient();
  const [address, setAddress] = useState(settings.publicUrl);
  const test = useMutation({ mutationFn: testShareAddress });
  const save = useMutation({
    mutationFn: saveShareSettings,
    onSuccess: (next) => {
      qc.setQueryData(['share-settings'], next);
      setAddress(next.publicUrl);
      test.reset();
      // Link addresses are built from the public address.
      void qc.invalidateQueries({ queryKey: ['shares'] });
    },
  });

  const result = test.data && (
    test.data.appReachable ? { bad: true, text: t('sharingSection.testAppOpen') }
      : test.data.sharePages ? { bad: false, text: t('sharingSection.testGood') }
        : { bad: true, text: t('sharingSection.testNoAnswer') }
  );

  return (
    <>
      <Row label={t('sharingSection.enable')} description={t('sharingSection.enableHelp')} isDark={isDark}>
        <div className="flex items-center md:justify-end">
          <Toggle label={t('sharingSection.enable')} checked={settings.enabled} disabled={save.isPending} onChange={enabled => save.mutate({ enabled })} />
        </div>
      </Row>
      <Row
        label={t('sharingSection.publicUrl')}
        description={t('sharingSection.publicUrlHelp')}
        note={settings.publicUrl ? t('sharingSection.noPortForward') : t('sharingSection.localOnly')}
        isDark={isDark}
      >
        <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); save.mutate({ publicUrl: address }); }}>
          <input
            className={`${getInputClass(isDark)} min-w-0 flex-1`}
            aria-label={t('sharingSection.publicUrl')}
            placeholder={t('sharingSection.publicUrlExample')}
            value={address}
            onChange={event => setAddress(event.target.value)}
          />
          <button type="submit" className={buttonClass('secondary', 'md', isDark)} disabled={save.isPending || address === settings.publicUrl}>
            {t('sharingSection.save')}
          </button>
        </form>
      </Row>
      {settings.publicUrl && (
        <Row
          label={t('sharingSection.shareOnly')}
          description={t('sharingSection.shareOnlyHelp')}
          note={settings.shareOnly ? t('sharingSection.shareOnlyOn') : <span className="text-amber-500">{t('sharingSection.shareOnlyOff')}</span>}
          isDark={isDark}
        >
          <div className="flex items-center md:justify-end">
            <Toggle label={t('sharingSection.shareOnly')} checked={settings.shareOnly} disabled={save.isPending} onChange={shareOnly => save.mutate({ shareOnly })} />
          </div>
        </Row>
      )}
      {settings.publicUrl && settings.enabled && (
        <Row
          label={t('sharingSection.test')}
          note={result && <span role="status" className={result.bad ? 'text-amber-500' : 'text-emerald-500'}>{result.text}</span>}
          isDark={isDark}
        >
          <div className="flex items-center md:justify-end">
            <button type="button" className={buttonClass('secondary', 'md', isDark)} onClick={() => test.mutate()} disabled={test.isPending}>
              {t(test.isPending ? 'sharingSection.testing' : 'sharingSection.testRun')}
            </button>
          </div>
        </Row>
      )}
      {(save.error ?? test.error) && <div className="px-5 pb-3"><ShareProblem error={save.error ?? test.error} /></div>}
    </>
  );
}

export function SharingSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const settings = useQuery({ queryKey: ['share-settings'], queryFn: getShareSettings });
  return (
    <Sec title={t('sharingSection.title')} description={t('sharingSection.description')} isDark={isDark}>
      {settings.data?.available && <SharingRows settings={settings.data} isDark={isDark} />}
      <div className="px-5 py-3.5">
        {settings.data && !settings.data.available && <p className="mb-2 text-sm text-slate-500">{t('sharingSection.removed')}</p>}
        <ShareProblem error={settings.error} />
        <Link to="/library/albums" className="text-sm text-accent-500 underline">{t('sharingSection.openPage')}</Link>
      </div>
    </Sec>
  );
}
