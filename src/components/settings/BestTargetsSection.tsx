import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { Sec, Row, RowGroup, Seg, Toggle } from './SettingsUI';
import { PlannerSection } from './PlannerSection';
import { buttonClass } from '../ui/buttonClass';
import { useAuth } from '../../contexts/AuthContext';
import { useBestSettings } from '../../hooks/useBestSettings';
import { usePlannerPreferences } from '../../hooks/usePlannerPreferences';
import { savePlannerPreferences } from '../../lib/plannerPreferences';
import type { BestSettings } from '../../lib/api/planner';

/** The server's defaults (server/lib/best/settings.ts). `countStacked` is the server's own, so Restore leaves it. */
const DEFAULTS: Omit<BestSettings, 'countStacked'> = {
  quality: 'clean', nightStyle: 'deeper', lean: 'none', moonless: 'none', objects: 'famous',
  goalsBy: 'time', framing: 'normal', avoidMeridian: false,
};

const CHOICES = {
  quality: ['quick', 'clean', 'deep', 'showpiece'],
  nightStyle: ['deeper', 'lighter'],
  lean: ['started', 'none', 'new'],
  moonless: ['none', 'galaxies'],
  objects: ['famous', 'surprise'],
  goalsBy: ['time', 'snr'],
  framing: ['strict', 'normal', 'mosaics'],
} as const;

/** Settings → Planner: what "best" leans toward, for every list and Plan My Night, saved with the account. */
export function BestTargetsSection({ isDark, cometsRow }: { isDark: boolean; cometsRow?: ReactNode }) {
  const { t } = useTranslation('settings');
  const { isAdmin } = useAuth();
  const { data, save, saveFailed } = useBestSettings();
  const prefs = usePlannerPreferences();
  // A server set to rank as before has nothing these rows would change.
  if (data?.ruleOn === false) return <PlannerSection isDark={isDark} cometsRow={cometsRow} />;
  if (!data) return null;
  const s = data.settings;

  const row = <K extends keyof typeof CHOICES>(key: K) => (
    <Row label={t(`bestTargets.${key}.label`)} description={t(`bestTargets.${key}.description`)} isDark={isDark}>
      <Seg label={t(`bestTargets.${key}.label`)} value={s[key]} isDark={isDark}
        options={CHOICES[key].map(id => ({ id: id as BestSettings[K], label: t(`bestTargets.${key}.options.${id}`) }))}
        onChange={v => save({ [key]: v })} />
    </Row>
  );
  const isDefault = (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).every(key => s[key] === DEFAULTS[key]);

  return (
    <Sec
      title={t('bestTargets.title')}
      description={t('bestTargets.description')}
      isDark={isDark}
      actions={(
        <button type="button" onClick={() => save(DEFAULTS)} disabled={isDefault} className={buttonClass('secondary', 'sm', isDark)}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> {t('plannerSection.restoreDefaults')}
        </button>
      )}
    >
      {saveFailed && <p role="alert" className={`px-4 py-2 text-sm ${isDark ? 'text-danger-500' : 'text-danger-600'}`}>{t('bestTargets.saveFailed')}</p>}
      {row('quality')}
      {row('nightStyle')}
      {row('lean')}
      {row('moonless')}
      {row('objects')}

      <RowGroup label={t('bestTargets.moreOptions')} isDark={isDark} />
      {isAdmin && (
        <Row label={t('bestTargets.countStacked.label')} description={t('bestTargets.countStacked.description')} isDark={isDark}>
          <Toggle label={t('bestTargets.countStacked.label')} checked={s.countStacked} onChange={v => save({ countStacked: v })} />
        </Row>
      )}
      {cometsRow}
      {row('goalsBy')}
      {row('framing')}
      <Row label={t('plannerSection.avoidMeridian.label')} description={t('plannerSection.avoidMeridian.description')} isDark={isDark}>
        <Toggle label={t('plannerSection.avoidMeridian.label')} checked={s.avoidMeridian} onChange={v => save({ avoidMeridian: v })} />
      </Row>
      <Row label={t('plannerSection.rememberChoices.label')} description={t('plannerSection.rememberChoices.description')} isDark={isDark}>
        <Toggle label={t('plannerSection.rememberChoices.label')} checked={prefs.rememberChoices} onChange={v => savePlannerPreferences({ ...prefs, rememberChoices: v })} />
      </Row>
    </Sec>
  );
}
