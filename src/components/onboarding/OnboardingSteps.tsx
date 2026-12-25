import { OnboardingStep1 } from './OnboardingStep1';
import { OnboardingStepStorage } from './OnboardingStepStorage';
import { OnboardingStepLocation, type OnboardingPlace } from './OnboardingStepLocation';
import { OnboardingStep2, type TestStatus } from './OnboardingStep2';
import { OnboardingStep3 } from './OnboardingStep3';
import { OnboardingStep4 } from './OnboardingStep4';
import type { TelescopeKind } from '../../lib/telescopePresets';
import type { ConnectionType, FoundDevice } from '../../lib/api/telescopes';
import type { DeviceScan } from '../settings/FindDevice';
import { STEP, type StepNumber } from './stepReducer';

interface OnboardingStepsProps {
  step: StepNumber;
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  helperClass: string;

  // Account
  username: string;
  password: string;
  confirmPassword: string;
  userError: string;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onSubmitStep1: () => void;

  // Location
  place: OnboardingPlace | null;
  /** The name of the site that was actually saved, or '' when the step was skipped. */
  savedPlaceLabel: string;
  siteName: string;
  locationError: string;
  onPlaceChange: (place: OnboardingPlace | null) => void;
  onSiteNameChange: (name: string) => void;

  // Telescope
  kind: TelescopeKind | '';
  isLocalKind: boolean;
  transportMode?: ConnectionType;
  telescopeName: string;
  hostname: string;
  localPath: string;
  smbShareName: string;
  smbUsername: string;
  smbPassword: string;
  testStatus: TestStatus;
  testMessage: string;
  skipError: string;
  onKindChange: (kind: TelescopeKind | '') => void;
  onTransportModeChange?: (mode: ConnectionType) => void;
  onTelescopeNameChange: (value: string) => void;
  onHostnameChange: (value: string) => void;
  onLocalPathChange: (value: string) => void;
  onSmbShareNameChange: (value: string) => void;
  onSmbUsernameChange: (value: string) => void;
  onSmbPasswordChange: (value: string) => void;
  onTestConnection: () => void;
  deviceScan: DeviceScan;
  onPickFound: (device: FoundDevice) => void;

  // Storage and import
  autoImportInterval: number;
  importJpg: boolean;
  importFits: boolean;
  importSubFrames: boolean;
  prefetchCatalogAssets: boolean;
  onAutoImportIntervalChange: (value: number) => void;
  onImportJpgChange: (value: boolean) => void;
  onImportFitsChange: (value: boolean) => void;
  onImportSubFramesChange: (value: boolean) => void;
  onPrefetchCatalogAssetsChange: (value: boolean) => void;

  // Review
  finishError: Error | null;
  onEdit: (step: StepNumber) => void;
}

export function OnboardingSteps(p: OnboardingStepsProps) {
  switch (p.step) {
    case STEP.account:
      return (
        <OnboardingStep1
          username={p.username}
          password={p.password}
          confirmPassword={p.confirmPassword}
          userError={p.userError}
          isDark={p.isDark}
          inputClass={p.inputClass}
          labelClass={p.labelClass}
          helperClass={p.helperClass}
          onUsernameChange={p.onUsernameChange}
          onPasswordChange={p.onPasswordChange}
          onConfirmPasswordChange={p.onConfirmPasswordChange}
          onSubmit={p.onSubmitStep1}
        />
      );
    case STEP.storage:
      return (
        <OnboardingStepStorage
          isDark={p.isDark}
          prefetchCatalogAssets={p.prefetchCatalogAssets}
          onPrefetchCatalogAssetsChange={p.onPrefetchCatalogAssetsChange}
        />
      );
    case STEP.location:
      return (
        <OnboardingStepLocation
          isDark={p.isDark}
          inputClass={p.inputClass}
          labelClass={p.labelClass}
          helperClass={p.helperClass}
          place={p.place}
          siteName={p.siteName}
          saveError={p.locationError}
          onPlaceChange={p.onPlaceChange}
          onSiteNameChange={p.onSiteNameChange}
        />
      );
    case STEP.telescope:
      return (
        <OnboardingStep2
          kind={p.kind}
          isLocalKind={p.isLocalKind}
          transportMode={p.transportMode}
          onTransportModeChange={p.onTransportModeChange}
          telescopeName={p.telescopeName}
          hostname={p.hostname}
          localPath={p.localPath}
          smbShareName={p.smbShareName}
          smbUsername={p.smbUsername}
          smbPassword={p.smbPassword}
          testStatus={p.testStatus}
          testMessage={p.testMessage}
          skipError={p.skipError}
          isDark={p.isDark}
          inputClass={p.inputClass}
          labelClass={p.labelClass}
          helperClass={p.helperClass}
          onKindChange={p.onKindChange}
          onTelescopeNameChange={p.onTelescopeNameChange}
          onHostnameChange={p.onHostnameChange}
          onLocalPathChange={p.onLocalPathChange}
          onSmbShareNameChange={p.onSmbShareNameChange}
          onSmbUsernameChange={p.onSmbUsernameChange}
          onSmbPasswordChange={p.onSmbPasswordChange}
          onTestConnection={p.onTestConnection}
          deviceScan={p.deviceScan}
          onPickFound={p.onPickFound}
        />
      );
    case STEP.import:
      return (
        <OnboardingStep3
          autoImportInterval={p.autoImportInterval}
          importJpg={p.importJpg}
          importFits={p.importFits}
          importSubFrames={p.importSubFrames}
          isDark={p.isDark}
          labelClass={p.labelClass}
          helperClass={p.helperClass}
          onAutoImportIntervalChange={p.onAutoImportIntervalChange}
          onImportJpgChange={p.onImportJpgChange}
          onImportFitsChange={p.onImportFitsChange}
          onImportSubFramesChange={p.onImportSubFramesChange}
        />
      );
    case STEP.review:
      return (
        <OnboardingStep4
          username={p.username}
          placeLabel={p.savedPlaceLabel}
          kind={p.kind}
          isLocalKind={p.isLocalKind}
          telescopeName={p.telescopeName}
          hostname={p.hostname}
          localPath={p.localPath}
          autoImportInterval={p.autoImportInterval}
          importJpg={p.importJpg}
          importFits={p.importFits}
          importSubFrames={p.importSubFrames}
          prefetchCatalogAssets={p.prefetchCatalogAssets}
          testStatus={p.testStatus}
          finishError={p.finishError}
          isDark={p.isDark}
          onEdit={p.onEdit}
        />
      );
    default: {
      // A sixth step must render something; without this it would silently
      // render nothing at all.
      const _exhaustive: never = p.step;
      void _exhaustive;
      return null;
    }
  }
}
