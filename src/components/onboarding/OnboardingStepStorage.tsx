import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { OnboardingStorageChoice } from './OnboardingStorageChoice';
import { CheckOption, OptionList } from './OnboardingParts';

interface OnboardingStepStorageProps {
  isDark: boolean;
  prefetchCatalogAssets: boolean;
  onPrefetchCatalogAssetsChange: (value: boolean) => void;
}

/** Where the library lives, and whether to fetch the reference pictures. Both use disk, and both have a
 *  default that is already right for most people. */
export function OnboardingStepStorage({
  isDark,
  prefetchCatalogAssets,
  onPrefetchCatalogAssetsChange,
}: OnboardingStepStorageProps) {
  const { t } = useTranslation('onboarding');
  return (
    <>
      <OnboardingStorageChoice isDark={isDark} />
      <OptionList isDark={isDark}>
        <CheckOption
          checked={prefetchCatalogAssets}
          onChange={onPrefetchCatalogAssetsChange}
          icon={Download}
          label={t('step3.downloadCatalogLabel')}
          description={t('step3.downloadCatalogDescription')}
          isDark={isDark}
        />
      </OptionList>
    </>
  );
}
