/**
 * The Setup tab: the cards grouped into labeled sections, each section a grid row so the cards in it share a height. One line says why
 * the buttons wait while the telescope is busy.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import type { ScopeTelemetry } from '../../../lib/api/seestarScope';
import { ArmPowerPanel } from './ArmPowerPanel';
import { AutofocusPanel } from './AutofocusPanel';
import { DewHeaterPanel } from './DewHeaterPanel';
import { FocusGuardPanel } from './FocusGuardPanel';
import { KeyManager } from './KeyManager';
import { LogSettingsPanel } from './LogSettingsPanel';
import { PolarAlignPanel } from './PolarAlignPanel';
import { PowerStrip } from './PowerStrip';
import { ScopeSettingsPanel } from './ScopeSettingsPanel';
import { StoragePanel } from './StoragePanel';
import { setupAnchor, type SetupSection } from './helpers';

interface Props {
  isDark: boolean;
  id: string;
  paneKey: string;
  /** A narrow pane (two telescopes side by side): one column. */
  compact: boolean;
  telemetry: ScopeTelemetry | null;
  /** A capture, centering or plan is using the telescope. */
  busy: boolean;
  /** An admin may change the saved numbers. */
  canEdit: boolean;
  /** The telescope's own settings may be written: an admin, and the telescope idle. */
  settingsEditable: boolean;
  /** What stands in for the telescope's cards until it answers. */
  noTelemetry: ReactNode;
  /** The readiness list, when the gauge in the status card was opened. */
  readiness: ReactNode;
}

export function SetupTab({ isDark, id, paneKey, compact, telemetry, busy, canEdit, settingsEditable, noTelemetry, readiness }: Props) {
  const { t } = useTranslation('settings');
  const heading = (section: SetupSection) => t(`telescopeControl.ops.setup.sections.${section}`);
  const grid = `grid items-stretch gap-4 [&>section]:h-full [&>section]:min-w-0 ${compact ? '' : 'xl:grid-cols-2'}`;

  const section = (name: SetupSection, children: ReactNode) => (
    <section id={setupAnchor(name, paneKey)} aria-labelledby={`${setupAnchor(name, paneKey)}-title`} className="space-y-3">
      <h2 id={`${setupAnchor(name, paneKey)}-title`} className={`px-1 text-[0.6875rem] font-medium uppercase tracking-[0.12em] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{heading(name)}</h2>
      {children}
    </section>
  );

  return (
    <div className="space-y-6">
      {readiness}

      {busy && (
        <p role="status" className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${isDark ? 'border-slate-800 bg-slate-900 text-slate-300' : 'border-slate-200 bg-white text-slate-600'}`}>
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t('telescopeControl.ops.setup.locked')}
        </p>
      )}

      {section('telescope', (
        <div className={grid}>
          {telemetry ? <ArmPowerPanel isDark={isDark} id={id} telemetry={telemetry} busy={busy} canEdit={canEdit} /> : noTelemetry}
          <DewHeaterPanel isDark={isDark} id={id} canEdit={canEdit} telemetry={telemetry} />
        </div>
      ))}

      {section('alignment', (
        <div className={grid}>
          {telemetry && <PolarAlignPanel isDark={isDark} id={id} telemetry={telemetry} busy={busy} />}
          <FocusGuardPanel isDark={isDark} id={id} canEdit={canEdit} />
          <AutofocusPanel isDark={isDark} canEdit={canEdit} />
        </div>
      ))}

      {section('storage', (
        <div className="space-y-4">
          <div className={grid}>
            <StoragePanel isDark={isDark} id={id} canEdit={canEdit} />
            <LogSettingsPanel isDark={isDark} id={id} canEdit={canEdit} />
          </div>
          <div className={grid}>
            <KeyManager isDark={isDark} />
            {telemetry && <ScopeSettingsPanel isDark={isDark} id={id} settings={telemetry.settings} canEdit={settingsEditable} />}
          </div>
        </div>
      ))}

      {telemetry && section('power', <PowerStrip isDark={isDark} id={id} busy={busy} />)}
    </div>
  );
}
