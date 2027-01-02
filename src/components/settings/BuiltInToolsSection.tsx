import { useTranslation } from 'react-i18next';
import type { Settings as SettingsType } from '../../types';
import { Sec, Row, Toggle } from './SettingsUI';

interface Props {
  isDark: boolean;
  form: Partial<SettingsType>;
  setForm: React.Dispatch<React.SetStateAction<Partial<SettingsType>>>;
}

/** Turns Nebulis's own stacking and processing off, for people who do that work in another program. */
export function BuiltInToolsSection({ isDark, form, setForm }: Props) {
  const { t } = useTranslation('settings');
  const stacking = form.stackingEnabled !== false;
  const processing = form.processingEnabled !== false;

  return (
    <Sec title={t('builtInTools.title')} description={t('builtInTools.description')} isDark={isDark}>
      <Row label={t('builtInTools.stacking')} note={t(stacking ? 'builtInTools.stackingOn' : 'builtInTools.stackingOff')} isDark={isDark}>
        <Toggle checked={stacking} onChange={v => setForm(f => ({ ...f, stackingEnabled: v }))} label={t('builtInTools.stacking')} />
      </Row>
      <Row label={t('builtInTools.processing')} note={t(processing ? 'builtInTools.processingOn' : 'builtInTools.processingOff')} isDark={isDark}>
        <Toggle checked={processing} onChange={v => setForm(f => ({ ...f, processingEnabled: v }))} label={t('builtInTools.processing')} />
      </Row>
    </Sec>
  );
}
