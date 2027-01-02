import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { Sec, Row, RowGroup, Seg, Toggle } from './SettingsUI';
import { buttonClass } from '../ui/buttonClass';
import { usePlannerPreferences } from '../../hooks/usePlannerPreferences';
import {
  FRAMING_PREFERENCES,
  GOALS_BY,
  GOAL_WEIGHTS,
  IMAGED_PREFERENCES,
  MOON_TOLERANCES,
  WELL_KNOWN_PREFERENCES,
  isDefaultPlannerPreferences,
  resetPlannerPreferences,
  savePlannerPreferences,
  type PlannerPreferences,
} from '../../lib/plannerPreferences';

/**
 * Settings → Planner: what Plan My Night and a catalog's Plan Tonight favor. Saved per user as soon as a choice
 * changes (no Save bar), and sent with each plan; web only. Restore defaults puts every row back to the planner's
 * own rules.
 */
export function PlannerSection({ isDark, cometsRow }: { isDark: boolean; cometsRow?: ReactNode }) {
  const { t } = useTranslation('settings');
  const prefs = usePlannerPreferences();
  const set = <K extends keyof PlannerPreferences>(key: K, value: PlannerPreferences[K]) =>
    savePlannerPreferences({ ...prefs, [key]: value });
  const options = <V extends string>(values: readonly V[], group: string) =>
    values.map(id => ({ id, label: t(`plannerSection.${group}.options.${id}`) }));
  const isDefault = isDefaultPlannerPreferences(prefs);

  return (
    <Sec
      title={t('plannerSection.title')}
      description={t('plannerSection.description')}
      isDark={isDark}
      actions={(
        <button
          type="button"
          onClick={resetPlannerPreferences}
          disabled={isDefault}
          className={buttonClass('secondary', 'sm', isDark)}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> {t('plannerSection.restoreDefaults')}
        </button>
      )}
    >
      <RowGroup label={t('plannerSection.groups.goals')} isDark={isDark} />
      <Row label={t('plannerSection.goalWeight.label')} description={t('plannerSection.goalWeight.description')} isDark={isDark}>
        <Seg label={t('plannerSection.goalWeight.label')} value={prefs.goalWeight} options={options(GOAL_WEIGHTS, 'goalWeight')}
          onChange={v => set('goalWeight', v)} isDark={isDark} />
      </Row>
      <Row label={t('plannerSection.goalsBy.label')} description={t('plannerSection.goalsBy.description')} isDark={isDark}>
        <Seg label={t('plannerSection.goalsBy.label')} value={prefs.goalsBy} options={options(GOALS_BY, 'goalsBy')}
          onChange={v => set('goalsBy', v)} isDark={isDark} />
      </Row>

      <RowGroup label={t('plannerSection.groups.sky')} isDark={isDark} />
      <Row label={t('plannerSection.moonTolerance.label')} description={t('plannerSection.moonTolerance.description')} isDark={isDark}>
        <Seg label={t('plannerSection.moonTolerance.label')} value={prefs.moonTolerance} options={options(MOON_TOLERANCES, 'moonTolerance')}
          onChange={v => set('moonTolerance', v)} isDark={isDark} />
      </Row>
      <Row label={t('plannerSection.avoidMeridian.label')} description={t('plannerSection.avoidMeridian.description')} isDark={isDark}>
        <Toggle label={t('plannerSection.avoidMeridian.label')} checked={prefs.avoidMeridian} onChange={v => set('avoidMeridian', v)} />
      </Row>

      <RowGroup label={t('plannerSection.groups.targets')} isDark={isDark} />
      <Row label={t('plannerSection.imaged.label')} description={t('plannerSection.imaged.description')} isDark={isDark}>
        <Seg label={t('plannerSection.imaged.label')} value={prefs.imaged} options={options(IMAGED_PREFERENCES, 'imaged')}
          onChange={v => set('imaged', v)} isDark={isDark} />
      </Row>
      <Row label={t('plannerSection.wellKnown.label')} description={t('plannerSection.wellKnown.description')} isDark={isDark}>
        <Seg label={t('plannerSection.wellKnown.label')} value={prefs.wellKnown} options={options(WELL_KNOWN_PREFERENCES, 'wellKnown')}
          onChange={v => set('wellKnown', v)} isDark={isDark} />
      </Row>
      <Row label={t('plannerSection.framing.label')} description={t('plannerSection.framing.description')} isDark={isDark}>
        <Seg label={t('plannerSection.framing.label')} value={prefs.framing} options={options(FRAMING_PREFERENCES, 'framing')}
          onChange={v => set('framing', v)} isDark={isDark} />
      </Row>
      {cometsRow}

      <RowGroup label={t('plannerSection.groups.planMyNight')} isDark={isDark} />
      <Row label={t('plannerSection.rememberChoices.label')} description={t('plannerSection.rememberChoices.description')} isDark={isDark}>
        <Toggle label={t('plannerSection.rememberChoices.label')} checked={prefs.rememberChoices} onChange={v => set('rememberChoices', v)} />
      </Row>
    </Sec>
  );
}
