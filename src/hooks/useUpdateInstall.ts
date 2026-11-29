import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getUpdateStatus, applyUpdate } from '../lib/api/update';
import { installState } from '../lib/updateInstall';

/** How long a picked-up request may show "Installing" before the button comes back. A finished
 *  install restarts the server on a newer version, so still being offered it means it did not. */
const INSTALL_GIVE_UP_MS = 5 * 60 * 1000;

/** Update status and the Install action, shared by the update banner and the settings card. */
export function useUpdateInstall() {
  const queryClient = useQueryClient();
  const [watching, setWatching] = useState(false);

  const { data: status } = useQuery({
    queryKey: ['update-status'],
    queryFn: getUpdateStatus,
    refetchInterval: q => (watching || q.state.data?.applyRequested ? 5_000 : 60_000),
  });

  const apply = useMutation({
    mutationFn: applyUpdate,
    onSuccess: () => {
      setWatching(true);
      return queryClient.invalidateQueries({ queryKey: ['update-status'] });
    },
  });

  const { reset } = apply;
  useEffect(() => {
    if (!watching) return;
    const timer = setTimeout(() => {
      setWatching(false);
      reset();
    }, INSTALL_GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [watching, reset]);

  return {
    status,
    apply,
    install: status ? installState(status, apply.isSuccess) : 'idle' as const,
    // The new release's notes are only online: the installed changelog does not have them yet.
    notesUrl: status?.notesUrl && /^https?:\/\//i.test(status.notesUrl) ? status.notesUrl : null,
    unansweredKey: status?.platform?.startsWith('mac')
      ? 'softwareUpdate.installUnansweredMac' as const
      : 'softwareUpdate.installUnansweredWindows' as const,
  };
}
