import { useTranslation } from 'react-i18next';
import type { Settings as SettingsType } from '../../types';
import { Row, Toggle } from './SettingsUI';

/** "Autofocus after going to a target", shown under the telescope list. One server rule for every client; see autofocusPolicy.ts. */
export function AutofocusAfterGotoRow({
  isDark,
  form,
  setForm,
}: {
  isDark: boolean;
  form: Partial<SettingsType>;
  setForm: React.Dispatch<React.SetStateAction<Partial<SettingsType>>>;
}) {
  const { t } = useTranslation('settings');
  return (
    <Row
      label={t('connectionSection.autofocus.label')}
      description={t('connectionSection.autofocus.description')}
      isDark={isDark}
    >
      <Toggle
        checked={form.autofocusAfterGoto ?? true}
        onChange={v => setForm(f => ({ ...f, autofocusAfterGoto: v }))}
        label={t('connectionSection.autofocus.label')}
      />
    </Row>
  );
}
