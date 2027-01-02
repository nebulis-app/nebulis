import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Info, Sparkles } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { listTelescopes } from '../../lib/api/telescopes';
import { listGear } from '../../lib/api/gear';
import { filterTypeOf, frameNameOf, rigGear } from '../../lib/opticalGear';
import type { FilterType } from '../../lib/filterBands';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';
import { builtInFiltersFor } from '../../lib/builtInFilters';
import {
  filterLine,
  suggestIntegration,
  MOON_PLANS,
  GOAL_TIERS,
  MAX_TOTAL_HOURS,
  type GoalTier,
  type MoonPlan,
  type RigKit,
  type SuggestedFilter,
  type SuggestionRig,
} from '../../lib/integrationSuggestion';
import { Select } from '../ui/Select';
import { setUiSetting, type UiSettingKey } from '../../lib/uiSettings';

const TELESCOPE_KEY = 'nebulis.integrationSuggest.telescope';

function readStored(key: string): string | null {
  try { return localStorage.getItem(key) || null; } catch { return null; }
}

function writeStored(key: UiSettingKey, value: string): void {
  try { setUiSetting(key, value); } catch { /* a remembered pick is a convenience only */ }
}

/**
 * What the suggestion needs to know about the object and the site. Kept as one
 * prop so the caller either has enough to suggest (a catalog type) or passes
 * nothing and the panel is not offered.
 */
export interface SuggestionTarget {
  objectType: string;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  minorAxisArcmin: number | null;
  /** Bortle class of the active observing site; null when not set. */
  bortleClass: number | null;
}

/**
 * Suggested goal hours for one object (`src/lib/integrationSuggestion.ts`,
 * explained in the private integration-goals notes). Rendering and the three
 * choices the model cannot know (rig, Moon plan, quality tier) only. It never
 * saves: Apply hands the hours to the goal editor, and Save stays the user's.
 *
 * The whole reasoning sits behind one disclosure: the answer is a number and a
 * filter, and the sum that produced it is reference material, not the headline.
 */
export function IntegrationSuggestionPanel({
  target,
  objectFilters,
  onApply,
  onClose,
}: {
  target: SuggestionTarget;
  /** Filter names on the object's own frames. They never decide the advice, only what its filter is called. */
  objectFilters: readonly string[];
  onApply: (filters: SuggestedFilter[]) => void;
  onClose: () => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const [pickedRig, setRig] = useState<SuggestionRig>(
    // Single lines and colors (Ha, L, R) mean a filter wheel. A dual-band or cut filter (LP, IRCUT) does not.
    () => (objectFilters.some(f => filterLine(f) !== null) ? 'mono' : 'color'),
  );
  const [moon, setMoon] = useState<MoonPlan>('mixed');
  const [tier, setTier] = useState<GoalTier>('standard');

  const { data: allTelescopes = [] } = useQuery({
    queryKey: ['telescopes'],
    queryFn: listTelescopes,
    staleTime: 5 * 60 * 1000,
  });
  const telescopes = useMemo(() => allTelescopes.filter(tel => tel.archivedAt === null), [allTelescopes]);
  // A remembered pick that no longer exists, or none with several telescopes, means "not specified"; a
  // single telescope is the obvious answer.
  const [pickedTelescope, setPickedTelescope] = useState<string | null>(() => readStored(TELESCOPE_KEY));
  const telescope = telescopes.find(tel => tel.id === pickedTelescope)
    ?? (telescopes.length === 1 ? telescopes[0] : undefined);

  // SeeStar and Dwarf are color cameras with fixed hardware, so nothing is asked and the filters are the ones
  // built in. A custom rig (other, asiair) says for itself in Settings.
  const isSmart = telescope !== undefined && telescope.kind !== 'other' && telescope.kind !== 'asiair';
  const customRig = telescope && !isSmart ? telescope.rig : undefined;
  const rig: SuggestionRig = isSmart ? 'color' : customRig?.sensorType ?? pickedRig;
  const rigIsFixed = isSmart || !!customRig?.sensorType;
  const { data: gear } = useQuery({ queryKey: ['gear'], queryFn: listGear, enabled: telescope !== undefined && !isSmart });
  const kit = useMemo<RigKit | null>(() => {
    if (!telescope) return { filters: objectFilters, inventory: false };
    if (isSmart) return { filters: telescope.usedFilters ?? [], inventory: false, builtIn: builtInFiltersFor(telescope.kind) };
    // The server names a rig's filter by what the frames call it, else by its own name (getRig in telescopeRig.ts).
    // Read from the gear itself, so a filter just added in Settings counts at once.
    const types: Record<string, FilterType> = {};
    const owned = rigGear(telescope.id, Array.isArray(gear) ? gear : []).filters;
    for (const f of owned) {
      const type = filterTypeOf(f);
      if (type) types[frameNameOf(f) ?? f.name] = type;
    }
    const names = [...new Set(owned.map(f => frameNameOf(f) ?? f.name))];
    return { filters: names.length > 0 ? names : customRig?.filters ?? [], inventory: true, types };
  }, [telescope, isSmart, customRig, objectFilters, gear]);

  // The suggestion for every Moon plan and tier, so each choice can show what it costs before it is picked.
  const run = useMemo(() => (m: MoonPlan, q: GoalTier) => suggestIntegration({
    objectType: target.objectType,
    magnitude: target.magnitude,
    majorAxisArcmin: target.majorAxisArcmin,
    minorAxisArcmin: target.minorAxisArcmin,
    bortle: target.bortleClass,
    rig,
    kit,
    moon: m,
    tier: q,
  }), [target, rig, kit]);
  const suggestion = useMemo(() => run(moon, tier), [run, moon, tier]);

  const { basis } = suggestion;
  const p = 'objectDetail.integrationSection.suggest';
  const hoursHint = (s: ReturnType<typeof run>) =>
    t(s.basis.capped ? `${p}.chipHoursCapped` : `${p}.chipHours`, { hours: s.totalHours });
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const prose = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-200' : 'text-slate-800';
  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const labelCls = `w-16 shrink-0 text-[0.6875rem] font-medium ${muted}`;

  const brightnessName = t(`${p}.class.${basis.brightness}`);
  const brightnessText = basis.brightnessSource === 'surface-brightness'
    ? t(`${p}.basisSurface`, { sb: basis.surfaceBrightness?.toFixed(1), brightness: brightnessName })
    : basis.brightnessSource === 'type-narrowband'
      ? t(`${p}.basisNarrowband`, { sb: basis.surfaceBrightness?.toFixed(1), brightness: brightnessName })
      : t(`${p}.basisType`, { brightness: brightnessName });

  // The sum behind the total, one term per factor that is in play.
  const terms: Array<{ value: string; label: string }> = [
    { value: `${basis.factors.base} ${t('objectDetail.integrationSection.hoursUnit')}`, label: t(`${p}.eqBase`, { brightness: brightnessName }) },
    ...(basis.factors.type !== 1 ? [{ value: `× ${basis.factors.type}`, label: t(`${p}.eqStellar`) }] : []),
    {
      value: `× ${(basis.factors.sky * basis.factors.moon).toFixed(2)}`,
      label: t(`${p}.eqSky`, { bortle: basis.bortle, band: t(`${p}.bands.${basis.band}`) }),
    },
    ...(basis.factors.tier !== 1 ? [{ value: `× ${basis.factors.tier}`, label: t(`${p}.tiers.${tier}`) }] : []),
  ];
  const single = suggestion.filters.length === 1;

  /** A narrowband bucket with no name is the dual-band filter the plan assumes,
   *  never "no filter": the sky line under the list says narrowband too. */
  const bucketLabel = (filter: string | null) =>
    filter ?? (basis.dualBandUnnamed
      ? t(`${p}.dualBand`)
      : t('objectDetail.integrationSection.noFilter'));

  // Why this filter, behind the (i). A kit that fell back explains itself under "Why these hours".
  const only = suggestion.filters[0].filter;
  const filterWhy = rig !== 'color' || basis.fellBack
    ? null
    : basis.band === 'broadband'
      ? t(`${p}.filterWhyBroadband`)
      : only !== null && filterLine(only) !== null
        ? null
        : t(`${p}.filterWhyDualBand`, { filter: bucketLabel(only) });

  return (
    <div className={`rounded-xl border p-3 ${isDark ? 'border-slate-700/60 bg-slate-800/30' : 'border-slate-200 bg-slate-50'}`}>
      <div className="flex items-center gap-2">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
        <p className={`flex-1 text-[0.6875rem] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          {t(`${p}.title`)}
        </p>
        <button
          type="button"
          onClick={onClose}
          className={`text-[0.6875rem] font-medium transition-colors ${muted} hover:underline underline-offset-2`}
        >
          {t(`${p}.hide`)}
        </button>
      </div>

      <div className="mt-3 space-y-1.5">
        {telescopes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="suggest-telescope" className={labelCls}>{t(`${p}.shootWith`)}</label>
            <Select
              id="suggest-telescope"
              value={telescope?.id ?? ''}
              onChange={e => { setPickedTelescope(e.target.value || null); writeStored(TELESCOPE_KEY, e.target.value); }}
              isDark={isDark} size="sm" className="w-auto min-w-0 max-w-full"
            >
              <option value="">{t(`${p}.shootAny`)}</option>
              {telescopes.map(tel => <option key={tel.id} value={tel.id}>{tel.name}</option>)}
            </Select>
            {rigIsFixed && <span className={`text-[0.6875rem] ${muted}`}>{t(`${p}.rigs.${rig}`)}</span>}
          </div>
        )}
        {!rigIsFixed && (
          <Segmented
            label={t(`${p}.rig`)}
            value={rig}
            options={(['color', 'mono'] as const).map(v => ({ value: v, label: t(`${p}.rigs.${v}`) }))}
            onChange={setRig}
            isDark={isDark}
          />
        )}
        <Segmented
          label={t(`${p}.moon`)}
          value={moon}
          options={MOON_PLANS.map(v => ({ value: v, label: t(`${p}.moons.${v}`), hint: hoursHint(run(v, tier)) }))}
          onChange={setMoon}
          isDark={isDark}
        />
        <Segmented
          label={t(`${p}.tier`)}
          value={tier}
          options={GOAL_TIERS.map(v => ({ value: v, label: t(`${p}.tiers.${v}`), hint: hoursHint(run(moon, v)) }))}
          onChange={setTier}
          isDark={isDark}
        />
      </div>

      <div className={`mt-3 border-t pt-2.5 ${isDark ? 'border-slate-700/60' : 'border-slate-200'}`}>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className={`font-display text-lg font-semibold leading-none tracking-tight tabular-nums ${strong}`}>
            {t(`${p}.chipHours`, { hours: suggestion.totalHours })}
          </span>
          {single && <span className={`text-sm ${subtle}`}>· {bucketLabel(only)}</span>}
          {filterWhy && (
            <Tip text={filterWhy} className="inline-flex self-center">
              <button
                type="button"
                aria-label={t(`${p}.filterWhyLabel`)}
                className={`rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${muted} ${isDark ? 'hover:text-slate-200' : 'hover:text-slate-700'}`}
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </Tip>
          )}
          {basis.capped && (
            <span className={`rounded-full px-1.5 py-0.5 text-[0.625rem] font-medium ${isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-200/70 text-slate-600'}`}>
              {t(`${p}.cappedBadge`)}
            </span>
          )}
        </div>
        {!single && (
          <ul className="mt-1 space-y-0.5">
            {suggestion.filters.map(f => (
              <li key={f.filter ?? '\u0000none'} className="flex items-baseline gap-2 text-xs">
                <span className={`min-w-0 flex-1 truncate ${subtle}`}>{bucketLabel(f.filter)}</span>
                <span className={`tabular-nums ${strong}`}>
                  {f.hours} {t('objectDetail.integrationSection.hoursUnit')}
                </span>
              </li>
            ))}
          </ul>
        )}

        <details className="group mt-2">
          <summary className={`flex w-fit cursor-pointer list-none items-center gap-1 text-[0.6875rem] font-medium transition-colors ${muted} hover:underline underline-offset-2 [&::-webkit-details-marker]:hidden`}>
            <ChevronRight className="h-3 w-3 shrink-0 transition-transform group-open:rotate-90" />
            {t(`${p}.why`)}
          </summary>
          <div className={`mt-1.5 space-y-1 pl-4 text-[0.6875rem] leading-relaxed ${prose}`}>
            <p className="flex flex-wrap gap-x-1.5">
              {terms.map(term => (
                <span key={term.label} className="whitespace-nowrap">
                  <span className={`font-medium tabular-nums ${subtle}`}>{term.value}</span> {term.label}
                </span>
              ))}
            </p>
            <ul className="space-y-1">
              {basis.capped && (
                <li>
                  {t(basis.skyCapped
                    ? (basis.band === 'narrowband' ? `${p}.cappedSkyNarrowband` : `${p}.cappedSky`)
                    : `${p}.cappedTotal`, { bortle: basis.bortle, max: MAX_TOTAL_HOURS })}
                </li>
              )}
              <li>{brightnessText}</li>
              {basis.dualBandUnnamed && <li>{t(`${p}.unnamedDualBand`)}</li>}
              {basis.fellBack && <li>{t(`${p}.fellBack`, { missing: basis.missing.join(', ') })}</li>}
              {!basis.fellBack && basis.missing.length > 0 && (
                <li>{t(`${p}.missing`, { missing: basis.missing.join(', ') })}</li>
              )}
              {telescope && !isSmart && !customRig?.sensorType && (
                <li>
                  {t(`${p}.setRigHint`)}{' '}
                  <Link to="/settings?tab=hardware" className="underline underline-offset-2">{t(`${p}.setRigLink`)}</Link>
                </li>
              )}
              {basis.bortleAssumed && <li>{t(`${p}.bortleAssumed`, { bortle: basis.bortle })}</li>}
              <li>{t(`${p}.disclaimer`)}</li>
            </ul>
          </div>
        </details>
      </div>

      <div className="mt-3 flex justify-end">
        <Button
          size="sm"
          variant="quiet"
          onClick={() => onApply(suggestion.filters.map(f => (
            f.filter === null && basis.dualBandUnnamed ? { ...f, filter: t(`${p}.dualBand`) } : f
          )))}
        >
          {t(`${p}.apply`)}
        </Button>
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  isDark,
}: {
  label: string;
  value: T;
  /** `hint` is a quiet second line of text on the chip: what picking it would cost. */
  options: ReadonlyArray<{ value: T; label: string; hint?: string }>;
  onChange: (v: T) => void;
  isDark: boolean;
}) {
  return (
    <div className="flex items-start gap-2" role="group" aria-label={label}>
      <span className={`w-16 shrink-0 text-[0.6875rem] font-medium ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1">
        {options.map(o => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(o.value)}
              className={`inline-flex items-baseline gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
                active
                  ? isDark
                    ? 'bg-accent-500/15 text-accent-300 ring-accent-500/40'
                    : 'bg-accent-100 text-accent-700 ring-accent-300'
                  : isDark
                    ? 'text-slate-400 ring-slate-700 hover:bg-slate-800/60 hover:text-slate-200'
                    : 'text-slate-600 ring-slate-200 hover:bg-white hover:text-slate-900'
              }`}
            >
              {o.label}
              {o.hint && <span className="text-[0.625rem] font-normal tabular-nums opacity-60">{o.hint}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
