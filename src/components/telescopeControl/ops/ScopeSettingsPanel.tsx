/**
 * The telescope's own settings as it reports them. The ones that matter to imaging come first, with plain names; the rest are grouped
 * under the firmware's own headings and keep its names, since they are the names the Seestar app's help uses.
 *
 * A few are writable (the allowlist in `src/lib/scopeSettings.ts`); everything else is shown read-only.
 */
import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Loader2, SlidersHorizontal } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { inputClasses } from '../styles';
import { SettingRow, Switch } from './settingsKit';
import { formatNumber } from '../../../lib/formatLocale';
import { setScopeSetting } from '../../../lib/api/seestarControl';
import { SETTING_RANGES, SETTING_VALUES, WRITABLE_SETTINGS } from '../../../lib/scopeSettings';
import type { ScopeTelemetry } from '../../../lib/api/seestarScope';
import { Select } from '../../ui/Select';

type Setting = ScopeTelemetry['settings'][number];

/**
 * Settings with a plain name, in sections, in the order they are shown. The key is the firmware's, with dots turned to underscores for
 * the locale file. The dew heater and the dark library are left out: the Arm and Dew heater cards have their real controls.
 */
const SECTIONS = [
  { id: 'goto', keys: ['auto_af', 'stack_after_goto', 'plan_target_af', 'viewplan_gohome'] },
  { id: 'saving', keys: ['stack.save_discrete_frame', 'stack.save_discrete_ok_frame', 'stack.dbe', 'stack.drizzle2x', 'auto_master_dark'] },
  { id: 'telescope', keys: ['auto_power_off', 'beep_volume', 'light_brightness', 'expert_mode', 'connect_lock', 'guest_mode'] },
] as const;

/** Shown elsewhere on this page, so not repeated here. */
const SHOWN_ELSEWHERE = ['heater_enable', 'enable_dark_library'];

const GROUPS = ['preview', 'stack', 'timelapse', 'motion_monitor', 'mosaic', 'sequence'] as const;

function groupOf(key: string): string {
  const head = key.split('.')[0];
  return (GROUPS as readonly string[]).includes(head) ? head : 'other';
}

/** Starts collapsed: these rows rarely matter once a telescope is set up. `defaultOpen` is for tests and callers that want them showing. */
export function ScopeSettingsPanel({ isDark, id, settings: all, canEdit, defaultOpen = false }: { isDark: boolean; id: string; settings: ScopeTelemetry['settings']; canEdit: boolean; defaultOpen?: boolean }) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(defaultOpen);
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // The telescope still reports an ASCOM switch (`alpaca_enable`). Nebulis never uses that interface, so the switch is not shown.
  const settings = all.filter(s => s.key !== 'alpaca_enable' && !SHOWN_ELSEWHERE.includes(s.key));
  const o = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.settings.${key}`, options);
  const byKey = new Map(settings.map(s => [s.key, s]));

  const save = useMutation({
    mutationFn: ({ key, value }: { key: string; value: boolean | number | string }) => setScopeSetting(id, key, value),
    onSuccess: next => {
      queryClient.setQueryData(['seestar-telemetry', id], next);
      setDrafts({});
    },
  });
  const error = save.error instanceof Error ? save.error.message : null;

  const value = (s: Setting): string => {
    if (typeof s.value === 'boolean') return t(`telescopeControl.ops.${s.value ? 'on' : 'off'}`);
    if (typeof s.value === 'number') return formatNumber(s.value);
    return s.value === '' ? '-' : s.value;
  };
  const label = (key: string) => t(`telescopeControl.ops.settings.labels.${key.replace(/\./g, '_')}`, { defaultValue: key });

  const write = (key: string, next: boolean | number | string) => save.mutate({ key, value: next });

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  /** One line: the name on the left, and on the right a control or a reading, in one fixed column so the right edge is straight. */
  const line = (s: Setting, control: ReactNode) => <SettingRow key={s.key} isDark={isDark} label={label(s.key)}>{control}</SettingRow>;

  /** A writable setting becomes a switch, a list or a box; everything else is a plain reading. */
  const row = (s: Setting) => {
    const type = WRITABLE_SETTINGS[s.key];
    if (!type || !canEdit) {
      if (typeof s.value === 'boolean') {
        return line(s, (
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.value ? 'bg-accent-500/15 text-accent-500' : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
            {value(s)}
          </span>
        ));
      }
      return line(s, <span className={`font-display tabular-nums ${muted}`}>{value(s)}</span>);
    }
    if (type === 'boolean') {
      const on = s.value === true;
      return line(s, (
        <Switch isDark={isDark} label={label(s.key)} checked={on} disabled={save.isPending} onChange={next => write(s.key, next)} />
      ));
    }
    if (type === 'string') {
      const values = SETTING_VALUES[s.key] ?? [String(s.value)];
      return line(s, (
        <Select
          aria-label={label(s.key)}
          value={String(s.value)}
          disabled={save.isPending}
          onChange={e => write(s.key, e.target.value)}
          isDark={isDark} size="sm"
        >
          {values.map(v => <option key={v} value={v}>{v}</option>)}
        </Select>
      ));
    }
    const draft = drafts[s.key] ?? String(s.value);
    const commit = () => {
      const typed = Number(draft);
      if (!Number.isFinite(typed)) return;
      // Clamp like settingsKit's NumberField: the telescope gets a value in
      // range, not whatever was typed into the box.
      const range = SETTING_RANGES[s.key];
      const n = range ? Math.min(range.max, Math.max(range.min, Math.round(typed))) : typed;
      if (n === s.value) return;
      write(s.key, n);
    };
    return line(s, (
      <input
        type="number"
        aria-label={label(s.key)}
        value={draft}
        disabled={save.isPending}
        onChange={e => setDrafts(prev => ({ ...prev, [s.key]: e.target.value }))}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDrafts(prev => ({ ...prev, [s.key]: String(s.value) }));
        }}
        className={`${inputClasses(isDark)} w-full text-right font-mono tabular-nums`}
      />
    ));
  };

  const box = `divide-y rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`;
  const sections = SECTIONS
    .map(section => ({ id: section.id, items: section.keys.map(k => byKey.get(k)).filter((s): s is Setting => s !== undefined) }))
    .filter(section => section.items.length > 0);
  const shown = new Set<string>(sections.flatMap(section => section.items.map(s => s.key)));
  const rest = settings.filter(s => !shown.has(s.key));
  const grouped = new Map<string, Setting[]>();
  for (const s of rest) {
    const group = groupOf(s.key);
    grouped.set(group, [...(grouped.get(group) ?? []), s]);
  }
  const order = [...GROUPS, 'other'].filter(g => grouped.has(g));

  return (
    <SessionPanel
      title={o('title')}
      icon={SlidersHorizontal}
      className={open ? '' : '[&>div:first-child]:mb-0'}
      aside={(
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(v => !v)}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ${muted} hover:text-accent-500`}
        >
          {o(open ? 'collapse' : 'expand')}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      )}
    >
      {open && <div className="space-y-5">
        <p className={`text-xs ${muted}`}>{canEdit ? o('editable') : o('readOnly')}</p>
        {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
        {save.isPending && <p className="flex items-center gap-1.5 text-xs opacity-70"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{o('saving')}</p>}
        {settings.length === 0 && <p className="text-sm opacity-70">{o('none')}</p>}
        {sections.map(section => (
          <section key={section.id} aria-label={o(`sections.${section.id}`)}>
            <h3 className={`mb-1.5 px-1 text-xs font-semibold ${muted}`}>{o(`sections.${section.id}`)}</h3>
            <div className={box}>{section.items.map(row)}</div>
          </section>
        ))}
        {order.length > 0 && (
          <div className="space-y-2">
            {order.map(group => (
              <details key={group} className={`group rounded-xl border ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                <summary className="flex cursor-pointer select-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium">
                  <span>{o(`groups.${group}`)}</span>
                  <span className={`text-xs font-normal ${muted}`}>{grouped.get(group)?.length}</span>
                </summary>
                <div className={`${box} rounded-t-none border-x-0 border-b-0`}>{(grouped.get(group) ?? []).map(row)}</div>
              </details>
            ))}
          </div>
        )}
      </div>}
    </SessionPanel>
  );
}
