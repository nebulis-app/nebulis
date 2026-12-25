import {
  Telescope,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertCircle,
  RotateCw,
  Usb,
  Network,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  TELESCOPE_PRESETS,
  TELESCOPE_KINDS,
  toTelescopeKind,
  isDwarfKind as isDwarfTelescopeKind,
  isSeestarKind as isSeestarTelescopeKind,
  isAsiairKind as isAsiairTelescopeKind,
  type TelescopeKind,
} from '../../lib/telescopePresets';
import type { ConnectionType, FoundDevice } from '../../lib/api/telescopes';
import { FindDeviceButton, FindDeviceResults, type DeviceScan } from '../settings/FindDevice';
import { hostAddressError } from '../../lib/hostAddress';
import { DwarfLocalPathPicker } from '../ui/DwarfLocalPathPicker';
import { LocalPathPicker } from '../ui/LocalPathPicker';
import { HelpBlockText } from '../ui/HelpBlockText';
import { Select } from '../ui/Select';
import { Button } from '../ui/Button';
import { choiceSelected } from '../filters/selection';
import { InfoNote, StepHeading } from './OnboardingParts';

export type TestStatus = 'idle' | 'testing' | 'success' | 'error';

interface OnboardingStep2Props {
  kind: TelescopeKind | '';
  /** Resolved transport for this step. True when transportMode === 'local'. */
  isLocalKind: boolean;
  /** Drives which transport fields render. Optional so legacy callers
   *  (none currently) still work. Defaults to following the kind. */
  transportMode?: ConnectionType;
  telescopeName: string;
  hostname: string;
  localPath: string;
  smbShareName: string;
  smbUsername: string;
  smbPassword: string;
  testStatus: TestStatus;
  testMessage: string;
  /** Why "Set up later" did not work (the settings save failed), shown under the form. */
  skipError: string;
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  helperClass: string;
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
}

export function OnboardingStep2({
  kind,
  isLocalKind,
  transportMode,
  telescopeName,
  hostname,
  localPath,
  smbShareName,
  smbUsername,
  smbPassword,
  testStatus,
  testMessage,
  skipError,
  isDark,
  inputClass,
  labelClass,
  helperClass,
  onKindChange,
  onTransportModeChange,
  onTelescopeNameChange,
  onHostnameChange,
  onLocalPathChange,
  onSmbShareNameChange,
  onSmbUsernameChange,
  onSmbPasswordChange,
  onTestConnection,
  deviceScan,
  onPickFound,
}: OnboardingStep2Props) {
  const { t } = useTranslation('onboarding');
  const preset = kind ? TELESCOPE_PRESETS[kind] : null;
  // Same check the telescope editor and the server apply. Catching it here
  // means a first-run user who pastes "10.0.1.5/SeeStar/" is told which half
  // goes where, rather than a connection failure that blames the network.
  const hostError = isLocalKind ? null : hostAddressError(hostname);
  const isSeestarKind = kind !== '' && isSeestarTelescopeKind(kind);
  const isDwarfKind = kind !== '' && isDwarfTelescopeKind(kind);
  const isAsiairKind = kind !== '' && isAsiairTelescopeKind(kind);
  const effectiveMode: ConnectionType = transportMode ?? (isLocalKind ? 'local' : 'smb');
  const isFtpMode = effectiveMode === 'ftp';
  /** The network transport this kind offers: FTP for Dwarf, SMB otherwise. */
  const networkMode: ConnectionType = isDwarfKind ? 'ftp' : 'smb';

  const idleTransport = isDark
    ? 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
    : 'bg-slate-100 text-slate-700 hover:bg-slate-200';
  const transportClass = (selected: boolean) =>
    `flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
      selected ? choiceSelected(isDark) : idleTransport
    }`;

  return (
    <>
      <StepHeading
        icon={Telescope}
        title={t('step2.heading')}
        subtitle={isLocalKind ? t('step2.subheadingLocal') : t('step2.subheadingNetwork')}
        isDark={isDark}
      />

      <div>
        <label htmlFor="onboarding-kind" className={labelClass}>{t('step2.telescopeTypeLabel')}</label>
        <Select
          id="onboarding-kind"
          value={kind}
          onChange={e => {
            const newKind: TelescopeKind | '' = e.target.value ? toTelescopeKind(e.target.value) : '';
            onKindChange(newKind);
          }}
          isDark={isDark}
        >
          <option value="" disabled>{t('step2.selectPlaceholder')}</option>
          {TELESCOPE_KINDS.map(k => (
            <option key={k} value={k}>{TELESCOPE_PRESETS[k].label}</option>
          ))}
        </Select>
        <p className={helperClass}>{t('step2.telescopeTypeHelp')}</p>
      </div>

      {/* Transport selector. The network option is FTP for Dwarf (its only
          network interface) and SMB for Seestar. A choice that always has a value,
          so it takes the neutral selected look, not amber. */}
      {(isSeestarKind || isDwarfKind || isAsiairKind) && onTransportModeChange && (
        <div>
          <span className={labelClass}>{t('step2.connectionLabel')}</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={effectiveMode === networkMode}
              onClick={() => onTransportModeChange(networkMode)}
              className={transportClass(effectiveMode === networkMode)}
            >
              <Network className="h-4 w-4" aria-hidden="true" />
              {isDwarfKind ? t('step2.wifiFtp') : t('step2.wifiSmb')}
            </button>
            <button
              type="button"
              aria-pressed={effectiveMode === 'local'}
              onClick={() => onTransportModeChange('local')}
              className={transportClass(effectiveMode === 'local')}
            >
              <Usb className="h-4 w-4" aria-hidden="true" />
              {t('step2.usbCable')}
            </button>
          </div>
        </div>
      )}

      {isLocalKind && (
        isSeestarKind || isAsiairKind ? (
          <LocalPathPicker
            kind={isAsiairKind ? 'asiair' : 'seestar'}
            localPath={localPath}
            setLocalPath={onLocalPathChange}
            inputClass={inputClass}
            labelClass={labelClass}
            helperClass={helperClass}
            isDark={isDark}
          />
        ) : (
          <DwarfLocalPathPicker
            localPath={localPath}
            setLocalPath={onLocalPathChange}
            inputClass={inputClass}
            labelClass={labelClass}
            helperClass={helperClass}
            isDark={isDark}
          />
        )
      )}

      {!isLocalKind && (
        <>
          <div>
            <div className="mb-1.5 flex items-end justify-between gap-3">
              <label htmlFor="onboarding-host" className={`${labelClass} mb-0`}>{t('step2.hostnameLabel')}</label>
              <FindDeviceButton scan={deviceScan} size="sm" />
            </div>
            <div className="flex items-center gap-2">
              <input
                id="onboarding-host"
                type="text"
                placeholder={preset?.defaultHostname || t('step2.hostnamePlaceholder')}
                value={hostname}
                onChange={e => onHostnameChange(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && kind && hostname.trim() && onTestConnection()}
                className={`${inputClass} min-w-0 flex-1`}
                disabled={!kind}
                aria-invalid={!!hostError}
              />
              <Button
                variant="secondary"
                onClick={onTestConnection}
                disabled={testStatus === 'testing' || !hostname.trim() || !kind || !!hostError}
              >
                {testStatus === 'testing' ? (
                  <RotateCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : testStatus === 'error' ? (
                  <WifiOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Wifi className="h-4 w-4" aria-hidden="true" />
                )}
                {t('step2.testConnection')}
              </Button>
            </div>

            {isSeestarKind && !hostname.trim() && <p className={helperClass}>{t('step2.seestarAddressHint')}</p>}
            <FindDeviceResults scan={deviceScan} address={hostname} onPick={onPickFound} helperClass={helperClass} isDark={isDark} />

            {hostError && (
              <p className={`mt-1.5 text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{hostError}</p>
            )}

            {testStatus === 'success' && (
              <div
                role="status"
                className={`mt-2 flex items-start gap-3 rounded-xl p-3 ${
                  isDark ? 'border border-emerald-500/20 bg-emerald-500/10' : 'border border-emerald-200 bg-emerald-50'
                }`}
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
                <span className={`text-sm ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>{testMessage}</span>
              </div>
            )}

            {testStatus === 'error' && (
              <div
                role="alert"
                className={`mt-2 flex items-start gap-3 rounded-xl p-3 ${
                  isDark ? 'border border-danger-500/20 bg-danger-500/10' : 'border border-red-200 bg-red-50'
                }`}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-500" aria-hidden="true" />
                <span className={`text-sm ${isDark ? 'text-red-300' : 'text-red-700'}`}>{testMessage}</span>
              </div>
            )}
          </div>

          {kind === 'other' && (
            <>
              <div>
                <label htmlFor="onboarding-share" className={labelClass}>{t('step2.smbShareNameLabel')}</label>
                <input
                  id="onboarding-share"
                  type="text"
                  placeholder={t('step2.smbShareNamePlaceholder')}
                  value={smbShareName}
                  onChange={e => onSmbShareNameChange(e.target.value)}
                  className={inputClass}
                />
                {preset?.shareHelp && <HelpBlockText block={preset.shareHelp} className={helperClass} />}
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="onboarding-smb-user" className={labelClass}>{t('step2.usernameLabel')}</label>
                  <input
                    id="onboarding-smb-user"
                    type="text"
                    placeholder={t('step2.usernamePlaceholder')}
                    value={smbUsername}
                    onChange={e => onSmbUsernameChange(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="onboarding-smb-pass" className={labelClass}>{t('step2.passwordLabel')}</label>
                  <input
                    id="onboarding-smb-pass"
                    type="password"
                    placeholder={t('step2.passwordPlaceholderOptional')}
                    value={smbPassword}
                    onChange={e => onSmbPasswordChange(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
            </>
          )}

          {/* One note for the two things worth knowing: power and network, and keeping the address steady. */}
          <InfoNote isDark={isDark}>{isFtpMode ? t('step2.noteFtp') : t('step2.noteNetwork')}</InfoNote>
        </>
      )}

      <div>
        <label htmlFor="onboarding-name" className={labelClass}>
          {t('step2.displayNameLabel')}{' '}
          <span className={`font-normal ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('step2.optional')}</span>
        </label>
        <input
          id="onboarding-name"
          type="text"
          placeholder={preset?.label ?? t('step2.displayNamePlaceholder')}
          value={telescopeName}
          onChange={e => onTelescopeNameChange(e.target.value)}
          className={inputClass}
          disabled={!kind}
        />
      </div>

      {skipError && (
        <div role="alert" className="flex items-center gap-2 text-sm text-danger-500">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {skipError}
        </div>
      )}
    </>
  );
}
