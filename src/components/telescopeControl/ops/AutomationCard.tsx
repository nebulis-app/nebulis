/**
 * One card for an automatic guard's numbers (the focus guard, the dew heater): a short intro, a summary line that folds the numbers away,
 * the numbers in labeled groups, and a way back to the defaults. Each number saves as soon as it is changed. The panels own the data;
 * this owns the look, so both guards open, fold and read the same way.
 */
import type { ReactNode } from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { buttonClasses } from '../styles';
import { NumberField, SettingRow } from './settingsKit';

export interface AutomationData<K extends string> {
  config: Record<K, number>;
  defaults: Record<K, number>;
  limits: Record<K, { min: number; max: number }>;
}

interface Props<K extends string> {
  isDark: boolean;
  canEdit: boolean;
  title: string;
  icon: LucideIcon;
  intro: string;
  /** The one line shown while the numbers are folded away. */
  summary: string | null;
  sections: ReadonlyArray<{ id: string; heading: string; keys: ReadonlyArray<K> }>;
  data: AutomationData<K> | undefined;
  labelOf: (key: K) => string;
  hintOf: (key: K) => string;
  unitOf: (key: K) => string;
  /** Small text under a field, such as a Fahrenheit conversion. */
  helperOf?: (key: K, value: number) => string | undefined;
  /** The saved numbers are still on their way. */
  isLoading: boolean;
  isPending: boolean;
  error: string | null;
  viewOnlyText: string;
  loadingText: string;
  resetText: string;
  adjustText: string;
  hideText: string;
  onSave: (key: K, value: number) => void;
  onReset: () => void;
  /** Shown above the intro inside the card (the dew heater's own switch). */
  lead?: ReactNode;
}

export function AutomationCard<K extends string>(props: Props<K>) {
  const { isDark, canEdit, title, icon, intro, summary, sections, data, labelOf, hintOf, unitOf, helperOf, isLoading, isPending, error, viewOnlyText, loadingText, resetText, adjustText, hideText, onSave, onReset, lead } = props;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const box = `divide-y rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`;
  const atDefaults = data !== undefined && (Object.keys(data.defaults) as K[]).every(k => data.config[k] === data.defaults[k]);

  const body = (
    <div className="space-y-4">
      {lead}
      <p className={`text-xs ${muted}`}>{intro}</p>
      {!canEdit && <p className={`text-xs ${muted}`}>{viewOnlyText}</p>}
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {isLoading && <p className="flex items-center gap-1.5 text-xs opacity-70"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{loadingText}</p>}
      {data && (
        <details className="group space-y-4">
          <summary className={`flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm ${isDark ? 'border-slate-800 hover:bg-slate-800/60' : 'border-slate-200 hover:bg-slate-50'}`}>
            <span>{summary}</span>
            <span className={`shrink-0 text-xs ${muted}`}>
              <span className="group-open:hidden">{adjustText}</span>
              <span className="hidden group-open:inline">{hideText}</span>
            </span>
          </summary>
          {sections.map(section => (
            <section key={section.id} aria-label={section.heading}>
              <h3 className={`mb-1.5 px-1 text-xs font-semibold ${muted}`}>{section.heading}</h3>
              <div className={box}>
                {section.keys.map(key => (
                  <SettingRow key={key} isDark={isDark} label={labelOf(key)} hint={hintOf(key)}>
                    <NumberField
                      isDark={isDark}
                      label={labelOf(key)}
                      value={data.config[key]}
                      min={data.limits[key].min}
                      max={data.limits[key].max}
                      unit={unitOf(key)}
                      helper={helperOf?.(key, data.config[key])}
                      disabled={!canEdit || isPending}
                      onCommit={next => onSave(key, next)}
                    />
                  </SettingRow>
                ))}
              </div>
            </section>
          ))}
          {canEdit && (
            <div className="flex items-center gap-3">
              <button type="button" className={buttonClasses(isDark)} disabled={isPending || atDefaults} onClick={onReset}>{resetText}</button>
              {isPending && <Loader2 className="h-4 w-4 animate-spin opacity-70" aria-hidden="true" />}
            </div>
          )}
        </details>
      )}
    </div>
  );
  return <SessionPanel title={title} icon={icon}>{body}</SessionPanel>;
}
