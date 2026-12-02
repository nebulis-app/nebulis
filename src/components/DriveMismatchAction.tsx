import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';
import { useAuth } from '../contexts/AuthContext';
import { claimTransportDrive } from '../lib/api/telescopes';
import type { ImportStatus } from '../lib/api/library';

/** "Use this drive" under an import error about a USB drive no telescope owns. Saving the telescope again never re-pairs it. */
export function DriveMismatchAction({ mismatch }: { mismatch: ImportStatus['driveMismatch'] }) {
  const { t } = useTranslation('library');
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const claim = useMutation({
    mutationFn: (m: NonNullable<ImportStatus['driveMismatch']>) => claimTransportDrive(m.profileId, m.transportId),
    onSuccess: () => {
      for (const key of ['import-status', 'telescopes', 'telescope-status', 'telescope-status-all']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });

  if (!mismatch || !isAdmin) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button variant="secondary" size="sm" disabled={claim.isPending} onClick={() => claim.mutate(mismatch)}>
        {t('driveMismatch.useDrive')}
      </Button>
      <span className="text-xs">{claim.error ? claim.error.message : t('driveMismatch.hint')}</span>
    </div>
  );
}
