import { useState } from 'react';
import { Checkbox } from '../ui/Checkbox';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { useTheme } from '../../hooks/useTheme';
import { buttonClass } from '../ui/buttonClass';
import { getLabelClass } from '../ui/formClasses';
import { Select } from '../ui/Select';
import { publishAlbum, type AlbumSummary, type ShareLanguage } from '../../lib/api/shares';
import { ShareProblem } from './ShareProblem';

const LANGUAGES: { value: ShareLanguage; key: string }[] = [
  { value: 'en', key: 'sharing.langEn' },
  { value: 'de', key: 'sharing.langDe' },
  { value: 'es', key: 'sharing.langEs' },
  { value: 'fr', key: 'sharing.langFr' },
  { value: 'nl', key: 'sharing.langNl' },
];

/** The choices for a new link. */
export function PublishSheet({ album, onDone, onCancel }: { album: AlbumSummary; onDone: () => void; onCancel: () => void }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [lifetime, setLifetime] = useState<7 | 30 | 90>(30);
  const [countViews, setCountViews] = useState(false);
  const [fullSize, setFullSize] = useState(false);
  const [lang, setLang] = useState<ShareLanguage>('en');
  const publish = useMutation({
    mutationFn: () => publishAlbum({ albumId: album.id, lifetimeDays: lifetime, countViews, fullSize, lang }),
    onSuccess: () => onDone(),
  });
  const check = `flex min-h-9 items-center gap-2 text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`;

  return (
    <section aria-label={`${t('sharing.newLink')}: ${album.title || t('sharing.untitled')}`} className={`space-y-3 rounded-2xl border p-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      <h3 className={`font-display text-[0.9375rem] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('sharing.newLink')}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={getLabelClass(isDark)}>{t('sharing.lifetime')}
          <Select className="mt-1.5" value={lifetime} onChange={event => setLifetime(Number(event.target.value) as 7 | 30 | 90)}>
            <option value={7}>{t('sharing.days7')}</option>
            <option value={30}>{t('sharing.days30')}</option>
            <option value={90}>{t('sharing.days90')}</option>
          </Select>
        </label>
        <label className={getLabelClass(isDark)}>{t('sharing.language')}
          <Select className="mt-1.5" value={lang} onChange={event => setLang(event.target.value as ShareLanguage)}>
            {LANGUAGES.map(item => <option key={item.value} value={item.value}>{t(item.key)}</option>)}
          </Select>
        </label>
      </div>
      <div>
        <Checkbox className={check} checked={countViews} onChange={setCountViews}>{t('sharing.countViews')}</Checkbox>
        <Checkbox className={check} checked={fullSize} onChange={setFullSize}>{t('sharing.fullSize')}</Checkbox>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className={buttonClass('ghost', 'md', isDark)} onClick={onCancel}>{t('sharing.cancel')}</button>
        <button type="button" className={buttonClass('primary', 'md', isDark)} onClick={() => publish.mutate()} disabled={publish.isPending}>
          {publish.isPending ? t('sharing.publishing') : t('sharing.publish')}
        </button>
      </div>
      <ShareProblem error={publish.error} />
    </section>
  );
}
