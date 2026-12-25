import { useEffect, useReducer, useState } from 'react';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { registerUser } from '../lib/api/auth';
import { setAuthToken } from '../lib/api/client';
import { createTelescope, scanForDevices, testTelescopeConnection, type ConnectionType, type FoundDevice } from '../lib/api/telescopes';
import { updateSettings } from '../lib/api/settings';
import { createSite, updateSite } from '../lib/api/sites';
import {
  TELESCOPE_PRESETS,
  DEFAULT_COLOR_BY_KIND,
  kindForFound,
  isDwarfKind as isDwarfTelescopeKind,
  type TelescopeKind,
} from '../lib/telescopePresets';
import { useTheme } from '../hooks/useTheme';
import { stepReducer, initialStepState } from './onboarding/stepReducer';
import { DEFAULT_IMPORT_INTERVAL_MINUTES } from './onboarding/importInterval';
import { hostAddressError } from '../lib/hostAddress';
import { OnboardingChrome } from './onboarding/OnboardingChrome';
import { OnboardingSteps } from './onboarding/OnboardingSteps';
import type { TestStatus } from './onboarding/OnboardingStep2';
import type { OnboardingPlace } from './onboarding/OnboardingStepLocation';
import { browserTimeZone } from '../lib/timeZones';

const TRANSITION_MS = 150;

/**
 * A fresh install's schedules run in the zone of the browser that sets it up, unless
 * one is already set (the container's TZ, taken at install). Without it, a Docker
 * server would run every schedule in UTC. Changed later in Settings → General.
 */
function scheduleTimeZoneDefault(queryClient: QueryClient): { scheduleTimeZone?: string } {
  const current = queryClient.getQueryData<{ scheduleTimeZone?: string }>(['settings']);
  if (current?.scheduleTimeZone) return {};
  const zone = browserTimeZone();
  return zone ? { scheduleTimeZone: zone } : {};
}

export function OnboardingModal({ onComplete }: { onComplete: () => void }) {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();

  const [stepState, stepDispatch] = useReducer(stepReducer, initialStepState);
  const { step, transitioning } = stepState;

  // Step 1, user
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [userError, setUserError] = useState('');

  // Step 3, observing location. The site is saved as soon as Continue is pressed (the account's session
  // exists by then), so "Set up later" on the telescope step cannot lose it. Going back and changing the
  // place updates that same site rather than adding a second one.
  const [place, setPlace] = useState<OnboardingPlace | null>(null);
  const [siteName, setSiteName] = useState('');
  const [siteId, setSiteId] = useState<string | null>(null);

  // Step 4, connection
  const [kind, setKind] = useState<TelescopeKind | ''>('');
  // Transport mode lets the user pick between the vendor's network transport
  // and USB. The network option is FTP for Dwarf (its only network interface)
  // and SMB for everything else.
  const [transportMode, setTransportMode] = useState<ConnectionType>('smb');
  const isLocalKind = transportMode === 'local';
  const isFtpMode = transportMode === 'ftp';
  const [telescopeName, setTelescopeName] = useState('');
  const [hostname, setHostname] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [smbShareName, setSmbShareName] = useState('');
  const [smbUsername, setSmbUsername] = useState('');
  const [smbPassword, setSmbPassword] = useState('');
  const [testStatus, setTestStatus] = useState<TestStatus>('idle');
  const [testMessage, setTestMessage] = useState('');

  const deviceScan = useMutation({ mutationFn: scanForDevices });

  const preset = kind ? TELESCOPE_PRESETS[kind] : null;

  // Steps 2 and 4, storage and import
  const [autoImportInterval, setAutoImportInterval] = useState(DEFAULT_IMPORT_INTERVAL_MINUTES);
  const [importJpg, setImportJpg] = useState(true);
  const [importFits, setImportFits] = useState(true);
  const [importSubFrames, setImportSubFrames] = useState(false);
  const [prefetchCatalogAssets, setPrefetchCatalogAssets] = useState(true);

  // Inputs are 40px tall with a 12px radius, and helper text is slate-500, the faintest step that still
  // reads on a card (slate-600 did not).
  const inputClass = `h-10 w-full rounded-xl border px-3.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${
    isDark
      ? 'bg-slate-800 border-slate-700 text-slate-200 placeholder-slate-500 focus:border-accent-500/50'
      : 'bg-white border-slate-200 text-slate-800 placeholder-slate-400 focus:border-accent-400'
  }`;
  const labelClass = `mb-1.5 block text-sm font-medium ${isDark ? 'text-slate-300' : 'text-slate-700'}`;
  const helperClass = `mt-1.5 text-xs ${isDark ? 'text-slate-500' : 'text-slate-500'}`;

  const createUserMutation = useMutation({
    mutationFn: () => registerUser({ username, password, displayName: username, email: '' }),
    onSuccess: data => {
      if (data?.token) setAuthToken(data.token);
      setUserError('');
      stepDispatch({ type: 'BEGIN_FORWARD' });
    },
    onError: err => setUserError(err instanceof Error ? err.message : t('onboarding.createUserFailed')),
  });

  const saveLocationMutation = useMutation({
    mutationFn: () => {
      if (!place) throw new Error(t('onboarding.saveSettingsFailed'));
      const data = {
        name: siteName.trim() || place.label,
        latitude: place.latitude,
        longitude: place.longitude,
        ...(place.timezone ? { timezone: place.timezone } : {}),
      };
      return siteId ? updateSite(siteId, data) : createSite({ ...data, isDefault: true });
    },
    onSuccess: site => {
      setSiteId(site.id);
      queryClient.invalidateQueries({ queryKey: ['sites'] });
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      stepDispatch({ type: 'BEGIN_FORWARD' });
    },
  });
  const locationError = saveLocationMutation.isError
    ? (saveLocationMutation.error instanceof Error ? saveLocationMutation.error.message : t('onboarding.saveSettingsFailed'))
    : '';

  const finishMutation = useMutation({
    mutationFn: async () => {
      const autoImportOn = autoImportInterval > 0;
      const hasConnection = isLocalKind ? localPath.trim().length > 0 : hostname.trim().length > 0;
      if (hasConnection && preset && kind) {
        await createTelescope({
          name: telescopeName.trim() || preset.label,
          model: preset.model,
          hostname: isLocalKind ? '' : hostname.trim(),
          // FTP has no share concept and the storage root is auto-detected.
          shareName: isLocalKind || isFtpMode ? '' : smbShareName.trim(),
          username: isLocalKind ? '' : smbUsername.trim(),
          password: isLocalKind ? '' : smbPassword,
          kind,
          color: DEFAULT_COLOR_BY_KIND[kind],
          autoImportEnabled: autoImportOn,
          autoImportInterval: autoImportOn ? autoImportInterval : 60,
          connectionType: transportMode,
          localPath: isLocalKind ? localPath.trim() : '',
          // The importer reads these from the telescope, not from the settings saved below.
          importJpg,
          importFits,
          importSubFrames,
        });
      }
      return updateSettings({
        autoImportInterval: autoImportOn ? autoImportInterval : 60,
        importJpg,
        importFits,
        importSubFrames,
        prefetchCatalogAssets,
        onboardingCompleted: true,
        ...scheduleTimeZoneDefault(queryClient),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      queryClient.invalidateQueries({ queryKey: ['auth-status'] });
      queryClient.invalidateQueries({ queryKey: ['telescopes'] });
      onComplete();
    },
  });

  // After the fade-out window elapses, commit the new step and fade back in.
  useEffect(() => {
    if (!transitioning) return;
    const id = setTimeout(() => stepDispatch({ type: 'COMMIT' }), TRANSITION_MS);
    return () => clearTimeout(id);
  }, [transitioning]);

  function handleStep1Next() {
    // The step-1 inputs fire this on Enter and aren't disabled while pending,
    // so without this guard holding Enter creates several admin accounts on the
    // "no users yet" path and the last token to land (not the first account)
    // wins.
    if (createUserMutation.isPending) return;
    setUserError('');
    if (!username.trim()) return setUserError(t('onboarding.usernameRequired'));
    if (username.trim().length < 3) return setUserError(t('onboarding.usernameTooShort'));
    if (!password) return setUserError(t('onboarding.passwordRequired'));
    if (password.length < 6) return setUserError(t('onboarding.passwordTooShort'));
    if (password !== confirmPassword) return setUserError(t('onboarding.passwordMismatch'));
    createUserMutation.mutate();
  }

  async function handleTestConnection() {
    if (!kind) return;
    setTestStatus('testing');
    try {
      const result = await testTelescopeConnection({
        kind,
        hostname: hostname.trim(),
        shareName: smbShareName.trim(),
        username: smbUsername.trim(),
        password: smbPassword,
        connectionType: transportMode,
      });
      if (result.connected) {
        setTestStatus('success');
        setTestMessage(t('onboarding.connectionTested', { count: result.objectCount || 0 }));
      } else {
        setTestStatus('error');
        setTestMessage(result.error || t('onboarding.connectionFailed'));
      }
    } catch (err) {
      setTestStatus('error');
      setTestMessage(err instanceof Error ? err.message : t('onboarding.connectionFailed'));
    }
  }

  // "Set up later" on the telescope step. It keeps what the earlier steps decided (the catalog download
  // choice; the library location is saved as soon as a drive is picked) and leaves the telescope and
  // import settings at their defaults. It saves a setting, so it needs the session the account step
  // just created, and says so if the save fails rather than doing nothing.
  const skipMutation = useMutation({
    mutationFn: () =>
      updateSettings({
        onboardingCompleted: true,
        prefetchCatalogAssets,
        ...scheduleTimeZoneDefault(queryClient),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      onComplete();
    },
  });
  const skipError = skipMutation.isError
    ? (skipMutation.error instanceof Error ? skipMutation.error.message : t('onboarding.saveSettingsFailed'))
    : '';

  function handleKindChange(newKind: TelescopeKind | '') {
    setKind(newKind);
    if (newKind) {
      const newPreset = TELESCOPE_PRESETS[newKind];
      setSmbShareName(newPreset.shareName);
      setSmbUsername(newPreset.username);
      // The address field is never auto-filled, even for Dwarf's fixed AP-mode
      // IP: the placeholder (see the address input) hints at it, but the user
      // must type it themselves so a wrong/stale address is never silently
      // submitted.
      // Default Dwarf to FTP (its only network interface); Seestar and ASIAIR
      // both publish an SMB share, so everything else defaults to SMB.
      if (isDwarfTelescopeKind(newKind)) setTransportMode('ftp');
      else setTransportMode('smb');
    } else {
      setSmbShareName('');
      setSmbUsername('');
    }
    setTestStatus('idle');
  }

  function handlePickFound(device: FoundDevice) {
    const found = kindForFound(kind, device.kind);
    if (found !== kind) handleKindChange(found);
    setHostname(device.host);
    setTestStatus('idle');
  }

  const finishError = finishMutation.isError
    ? (finishMutation.error instanceof Error ? finishMutation.error : new Error(t('onboarding.saveSettingsFailed')))
    : null;

  return (
    <OnboardingChrome
      step={step}
      transitioning={transitioning}
      isDark={isDark}
      telescopeIncomplete={!kind || (isLocalKind
        ? !localPath.trim()
        : (!hostname.trim() || !!hostAddressError(hostname)))}
      locationIncomplete={!place}
      isSavingLocation={saveLocationMutation.isPending}
      isCreatingUser={createUserMutation.isPending}
      isFinishing={finishMutation.isPending}
      isSkipping={skipMutation.isPending}
      finishFailed={finishMutation.isError}
      onSkip={() => skipMutation.mutate()}
      onBack={() => stepDispatch({ type: 'BEGIN_BACK' })}
      onContinue={() => stepDispatch({ type: 'BEGIN_FORWARD' })}
      onSaveLocation={() => saveLocationMutation.mutate()}
      onFinish={() => finishMutation.mutate()}
      onSubmitStep1={handleStep1Next}
    >
      <OnboardingSteps
        step={step}
        isDark={isDark}
        inputClass={inputClass}
        labelClass={labelClass}
        helperClass={helperClass}
        username={username}
        password={password}
        confirmPassword={confirmPassword}
        userError={userError}
        onUsernameChange={v => { setUsername(v); setUserError(''); }}
        onPasswordChange={v => { setPassword(v); setUserError(''); }}
        onConfirmPasswordChange={v => { setConfirmPassword(v); setUserError(''); }}
        onSubmitStep1={handleStep1Next}
        place={place}
        savedPlaceLabel={siteId && place ? (siteName.trim() || place.label) : ''}
        siteName={siteName}
        locationError={locationError}
        onPlaceChange={p => { setPlace(p); saveLocationMutation.reset(); }}
        onSiteNameChange={setSiteName}
        kind={kind}
        isLocalKind={isLocalKind}
        transportMode={transportMode}
        onTransportModeChange={mode => { setTransportMode(mode); setTestStatus('idle'); }}
        telescopeName={telescopeName}
        hostname={hostname}
        localPath={localPath}
        smbShareName={smbShareName}
        smbUsername={smbUsername}
        smbPassword={smbPassword}
        testStatus={testStatus}
        testMessage={testMessage}
        skipError={skipError}
        onKindChange={handleKindChange}
        onTelescopeNameChange={setTelescopeName}
        onHostnameChange={v => { setHostname(v); setTestStatus('idle'); }}
        onLocalPathChange={setLocalPath}
        onSmbShareNameChange={v => { setSmbShareName(v); setTestStatus('idle'); }}
        onSmbUsernameChange={v => { setSmbUsername(v); setTestStatus('idle'); }}
        onSmbPasswordChange={v => { setSmbPassword(v); setTestStatus('idle'); }}
        onTestConnection={handleTestConnection}
        deviceScan={deviceScan}
        onPickFound={handlePickFound}
        autoImportInterval={autoImportInterval}
        importJpg={importJpg}
        importFits={importFits}
        importSubFrames={importSubFrames}
        prefetchCatalogAssets={prefetchCatalogAssets}
        onAutoImportIntervalChange={setAutoImportInterval}
        onImportJpgChange={setImportJpg}
        onImportFitsChange={setImportFits}
        onImportSubFramesChange={setImportSubFrames}
        onPrefetchCatalogAssetsChange={setPrefetchCatalogAssets}
        finishError={finishError}
        onEdit={to => stepDispatch({ type: 'BEGIN_GOTO', to })}
      />
    </OnboardingChrome>
  );
}
