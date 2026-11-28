import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getTelescopeCamera, setTelescopeCamera, TELESCOPE_CAMERAS, type TelescopeCamera } from '../../lib/api/seestarControl';
import { ChoiceRow } from './missionParts';

interface Props {
  isDark: boolean;
  id: string;
  isAdmin: boolean;
}

const CAMERA_KEY = (id: string) => ['seestar-camera', id] as const;

/**
 * Main camera or wide field, the same button the Seestar app has while it images. The telescope announces a switch to every client but
 * does not report the camera when asked, so neither choice is marked until it has said which one it is on.
 */
export function CameraSwitch({ isDark, id, isAdmin }: Props) {
  const { t } = useTranslation('settings');
  const m = (key: string) => t(`telescopeControl.mission.native.camera.${key}`);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const camera = useQuery({ queryKey: CAMERA_KEY(id), queryFn: () => getTelescopeCamera(id), refetchInterval: 3000, retry: false });
  const choose = useMutation({
    mutationFn: (next: TelescopeCamera) => setTelescopeCamera(id, next),
    onMutate: () => setError(null),
    onSuccess: next => queryClient.setQueryData(CAMERA_KEY(id), next),
    onError: err => setError(err instanceof Error ? err.message : String(err)),
  });
  return (
    <div className="space-y-1.5">
      <ChoiceRow<TelescopeCamera | null>
        isDark={isDark}
        label={m('label')}
        hint={m('hint')}
        disabled={!isAdmin || choose.isPending}
        options={TELESCOPE_CAMERAS.map(value => ({ value, label: m(value) }))}
        selected={camera.data?.camera ?? null}
        onSelect={next => { if (next) choose.mutate(next); }}
      />
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    </div>
  );
}
