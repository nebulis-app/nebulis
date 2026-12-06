import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HardDrive, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getLibraryLocation } from '../../lib/api/storage';
import { ChangeLocationModal } from '../ui/ChangeLocationModal';
import { Button } from '../ui/Button';
import { StepHeading } from './OnboardingParts';

/**
 * Where the library lives. The library is empty at setup, so picking a drive just records the location
 * (the copy is a no-op). It starts on the built-in location and the person can change it later in
 * Settings, so most people only press Continue.
 */
export function OnboardingStorageChoice({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('onboarding');
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);

  const { data } = useQuery({ queryKey: ['library-location'], queryFn: getLibraryLocation });
  const location = data?.location;

  return (
    <div>
      <StepHeading
        icon={HardDrive}
        title={t('storageChoice.heading')}
        subtitle={t('storageChoice.subheading')}
        isDark={isDark}
      />

      <div
        className={`flex items-center justify-between gap-3 rounded-2xl border p-4 ${
          isDark ? 'border-slate-800 bg-slate-800/30' : 'border-slate-200 bg-slate-50'
        }`}
      >
        <div className="min-w-0">
          <div className={`truncate font-mono text-[0.8125rem] ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
            {location?.path ?? t('storageChoice.defaultLocation')}
          </div>
          <div className={`mt-0.5 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {location?.pinned
              ? t('storageChoice.pinnedNote')
              : location?.isDefault === false
                ? t('storageChoice.customNote')
                : t('storageChoice.defaultNote')}
          </div>
        </div>
        {!location?.pinned && (
          <Button variant="secondary" onClick={() => setModalOpen(true)}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            {t('storageChoice.chooseDrive')}
          </Button>
        )}
      </div>

      {modalOpen && (
        <ChangeLocationModal
          isDark={isDark}
          location={location}
          onClose={() => setModalOpen(false)}
          onStarted={() => {
            setModalOpen(false);
            queryClient.invalidateQueries({ queryKey: ['library-location'] });
          }}
        />
      )}
    </div>
  );
}
