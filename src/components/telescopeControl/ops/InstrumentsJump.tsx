/** A row of links to the sections of the Instruments tab, for a screen where the tab runs long. */
import { useTranslation } from 'react-i18next';
import { instrumentsAnchor } from './helpers';

export function InstrumentsJump({ isDark, paneKey = '', compact = false }: { isDark: boolean; paneKey?: string; compact?: boolean }) {
  const { t } = useTranslation('settings');
  const sections = [
    ['pointing', t('telescopeControl.ops.pointing.title')],
    ['health', t('telescopeControl.ops.system.title')],
    ['hardware', t('telescopeControl.ops.hardware.title')],
    ['events', t('telescopeControl.ops.events.title')],
  ] as const;
  return (
    // From lg up the whole tab is about one screen, so the row only appears where it earns its place: a phone, a tablet, a narrow pane.
    <nav aria-label={t('telescopeControl.ops.jump.label')} className={`flex flex-wrap gap-1.5 ${compact ? '' : 'lg:hidden'}`}>
      {sections.map(([section, label]) => (
        <button
          key={section}
          type="button"
          onClick={() => document.getElementById(instrumentsAnchor(section, paneKey))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
