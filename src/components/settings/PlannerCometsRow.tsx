import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Settings } from '../../types';
import { updateSettings } from '../../lib/api/settings';
import { Row, Toggle } from './SettingsUI';

/**
 * Settings → Planner: whether the Planner suggests comets and asteroids. One choice for the whole server, so only an
 * admin gets it, and it saves at once like the rest of that page. The other Settings pages share a draft that is saved
 * whole, so the draft gets the new value too: without that, its next save would put the old one back.
 */
export function PlannerCometsRow({ isDark, form, setForm }: {
  isDark: boolean;
  form: Partial<Settings>;
  setForm: React.Dispatch<React.SetStateAction<Partial<Settings>>>;
}) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (on: boolean) => updateSettings({ cometEphemerides: on }),
    onSuccess: data => {
      const before = JSON.stringify(queryClient.getQueryData(['settings']));
      setForm(f => (JSON.stringify(f) === before ? data : { ...f, cometEphemerides: data.cometEphemerides }));
      queryClient.setQueryData(['settings'], data);
      // Its answer says whether this setting is on, and is kept for ten minutes.
      void queryClient.invalidateQueries({ queryKey: ['planner-comets'] });
    },
  });

  return (
    <Row
      label={t('librarySection.organization.comets.label')}
      description={t('librarySection.organization.comets.description')}
      note={save.isError ? <span role="alert" className={isDark ? 'text-danger-500' : 'text-danger-600'}>{t('bestTargets.saveFailed')}</span> : undefined}
      isDark={isDark}
    >
      <Toggle
        checked={save.isPending ? save.variables : form.cometEphemerides ?? false}
        disabled={save.isPending}
        onChange={on => save.mutate(on)}
        label={t('librarySection.organization.comets.label')}
      />
    </Row>
  );
}
