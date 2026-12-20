/**
 * Stacked previews (jjmartres/nebulis#105): an object's kept frames, over one night or several, aligned on their stars
 * and averaged by the server, one picture per group (a filter, a camera, a mosaic panel), to see what the nights add
 * up to before any stacking software. A mono camera's filters also compose in color (RGB, LRGB, SHO, HOO).
 * Starting one is an admin action (minutes of CPU); anyone sees one that is made. Hidden when nothing can be stacked.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Layers } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import {
  composeStackPreviews, getStackPreviews, startStackPreviews, stackPreviewImageUrl,
  type CompositeOption, type CompositePreset, type StackGroupState, type StackPreviewReport,
} from '../../lib/api/frameAnalysis';

const P = 'observationDetail.stackPreview';
/** Names astronomers use as they are, in every language. */
const PRESET_LABEL: Record<CompositePreset, string> = { lrgb: 'LRGB', rgb: 'RGB', sho: 'SHO', hoo: 'HOO' };

export function StackPreview({ objectId, night, includeVariants = false, isAdmin }: {
  objectId: string;
  /** On a night's page: that night only. Left out on the object page, which picks its nights. */
  night?: string;
  includeVariants?: boolean;
  isAdmin: boolean;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  // null = every night of the object.
  // The choice belongs to the page it was made on: another object or night starts from its default again.
  const owner = `${objectId}|${night ?? ''}`;
  const [choice, setChoice] = useState<{ owner: string; nights: string[] | null }>({ owner, nights: night ? [night] : null });
  const picked = choice.owner === owner ? choice.nights : (night ? [night] : null);
  const setPicked = (nights: string[] | null) => setChoice({ owner, nights });
  const key = ['stack-preview', objectId, includeVariants, picked?.join(',') ?? 'all'];
  const { data } = useQuery<StackPreviewReport>({
    queryKey: key,
    queryFn: () => getStackPreviews(objectId, picked, includeVariants),
    staleTime: 10_000,
    retry: false,
    refetchInterval: q => (q.state.data?.groups?.some(g => g.state === 'running' || g.state === 'queued') ? 2_000 : false),
  });
  const groups = useMemo(() => (Array.isArray(data?.groups) ? data.groups : []), [data]);
  const [selected, setSelected] = useState<string | null>(null);
  const current = groups.find(g => g.group === selected) ?? groups[0] ?? null;
  const start = useMutation({
    mutationFn: (ids: string[]) => startStackPreviews(objectId, picked, ids, includeVariants),
    onSuccess: report => queryClient.setQueryData(key, report),
  });

  if (!data || groups.length === 0) return null;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const chip = (on: boolean) => `rounded-lg border px-2.5 py-1 text-xs transition ${on
    ? (isDark ? 'border-amber-400/60 bg-amber-400/10 text-amber-200' : 'border-amber-600/50 bg-amber-50 text-amber-800')
    : (isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-white')}`;
  const notReady = groups.filter(g => g.state === 'none' || g.state === 'failed');
  const twins = ambiguous(groups, t);

  return (
    <section
      aria-labelledby={`stack-preview-${objectId}-${night ?? 'all'}`}
      className={`mt-3 rounded-xl border p-3 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Layers className={`h-4 w-4 ${muted}`} aria-hidden />
        <h3 id={`stack-preview-${objectId}-${night ?? 'all'}`} className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t(`${P}.title`)}</h3>
        {!night && data.available.length > 1 && (
          <NightPicker available={data.available} picked={picked} onChange={setPicked} isDark={isDark} />
        )}
        {isAdmin && notReady.length > 1 && (
          <button type="button" onClick={() => start.mutate(notReady.map(g => g.group))} disabled={start.isPending} className={`ml-auto ${chip(false)}`}>
            {t(`${P}.makeAll`, { count: notReady.length })}
          </button>
        )}
      </div>

      {groups.length > 1 && (
        <div role="tablist" aria-label={t(`${P}.groupsLabel`)} className="mt-2 flex flex-wrap gap-1.5">
          {groups.map(g => (
            <button key={g.group} type="button" role="tab" aria-selected={g === current} onClick={() => setSelected(g.group)} className={chip(g === current)}>
              {groupName(g, t, twins.has(g.group))}
              <span className={`ml-1.5 ${muted}`}>{g.state === 'ready' ? '✓' : g.state === 'running' || g.state === 'queued' ? '…' : t(`${P}.groupFrames`, { count: g.frames })}</span>
            </button>
          ))}
        </div>
      )}

      {current && <GroupView g={current} withCamera={twins.has(current.group)} isAdmin={isAdmin} onStart={() => start.mutate([current.group])} starting={start.isPending} single={groups.length === 1} isDark={isDark} />}

      <Composites objectId={objectId} nights={picked} includeVariants={includeVariants} options={data.composites ?? []} isDark={isDark} chip={chip} />
    </section>
  );
}

function groupName(g: StackGroupState, t: (k: string, o?: Record<string, unknown>) => string, withCamera = false): string {
  const filter = g.band ?? (g.filter ? g.filter.replace(/^\w/, c => c.toUpperCase()) : t(`${P}.noFilter`));
  return [filter, g.panel ? t(`${P}.panel`, { panel: g.panel }) : null, withCamera ? g.camera : null].filter(Boolean).join(' · ');
}

/** Groups whose names would read the same (one filter through two cameras) also say their camera. */
function ambiguous(groups: StackGroupState[], t: (k: string, o?: Record<string, unknown>) => string): Set<string> {
  const seen = new Map<string, number>();
  for (const g of groups) seen.set(groupName(g, t), (seen.get(groupName(g, t)) ?? 0) + 1);
  return new Set(groups.filter(g => (seen.get(groupName(g, t)) ?? 0) > 1).map(g => g.group));
}

function NightPicker({ available, picked, onChange, isDark }: {
  available: string[]; picked: string[] | null; onChange: (n: string[] | null) => void; isDark: boolean;
}) {
  const { t } = useTranslation('observations');
  const on = (n: string) => picked === null || picked.includes(n);
  const toggle = (n: string) => {
    const base = picked ?? available;
    const next = base.includes(n) ? base.filter(x => x !== n) : [...base, n];
    onChange(next.length === 0 || next.length === available.length ? null : next);
  };
  return (
    <details className="relative">
      <summary className={`cursor-pointer list-none rounded-lg border px-2.5 py-1 text-xs ${isDark ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>
        {picked === null ? t(`${P}.nightsAll`, { count: available.length }) : t(`${P}.nightsSome`, { count: picked.length, total: available.length })}
      </summary>
      <div className={`absolute z-20 mt-1 max-h-64 w-48 overflow-auto rounded-lg border p-2 shadow-lg ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}>
        {available.map(n => (
          <label key={n} className={`flex items-center gap-2 py-0.5 text-xs ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
            <input type="checkbox" checked={on(n)} onChange={() => toggle(n)} />
            {n}
          </label>
        ))}
      </div>
    </details>
  );
}

function GroupView({ g, withCamera, isAdmin, onStart, starting, single, isDark }: {
  g: StackGroupState; withCamera: boolean; isAdmin: boolean; onStart: () => void; starting: boolean; single: boolean; isDark: boolean;
}) {
  const { t } = useTranslation('observations');
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const busy = g.state === 'running' || g.state === 'queued';
  const p = g.progress;
  const share = p && p.total > 0 ? ((p.phase === 'align' ? 0 : 0.5) + 0.5 * (p.done / p.total)) : 0;
  const facts = [
    t(`${P}.frames`, { count: g.frames }),
    g.nights.length > 1 ? t(`${P}.groupNights`, { count: g.nights.length }) : null,
    g.exposures.length ? g.exposures.join(', ') : null,
    g.rejected > 0 ? t(`${P}.rejected`, { count: g.rejected }) : null,
    g.capped > 0 ? t(`${P}.capped`, { count: g.capped }) : null,
  ].filter(Boolean).join(' · ');
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-xs ${muted}`}>{single ? `${groupName(g, t, withCamera)} · ${facts}` : facts}</span>
        {isAdmin && g.state !== 'ready' && (
          <button
            type="button"
            onClick={onStart}
            disabled={busy || starting}
            className={`ml-auto rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
              isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-white'
            }`}
          >
            {g.state === 'failed' ? t(`${P}.retry`) : t(`${P}.make`)}
          </button>
        )}
      </div>
      {g.state === 'none' && <p className={`mt-2 text-xs ${muted}`}>{isAdmin ? t(`${P}.explain`) : t(`${P}.explainViewer`)}</p>}
      {busy && (
        <div className="mt-3" role="status">
          <div className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
            <div className={`h-full rounded-full transition-[width] ${isDark ? 'bg-amber-400' : 'bg-amber-600'}`} style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
          <p className={`mt-1 text-xs ${muted}`}>
            {p ? t(p.phase === 'align' ? `${P}.aligning` : `${P}.stacking`, { done: p.done, total: p.total }) : t(`${P}.queued`)}
          </p>
        </div>
      )}
      {g.state === 'failed' && <p role="alert" className={`mt-2 text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{t(`${P}.failed`, { reason: g.error ?? '' })}</p>}
      {g.state === 'ready' && g.preview && (
        <figure className="mt-3">
          <a href={stackPreviewImageUrl(g.preview.key)} target="_blank" rel="noreferrer">
            <img src={stackPreviewImageUrl(g.preview.key)} alt={t(`${P}.alt`, { count: g.preview.used })} width={g.preview.width} height={g.preview.height} className="h-auto w-full rounded-lg bg-black" />
          </a>
          <figcaption className={`mt-1.5 text-xs ${muted}`}>
            {t(`${P}.caption`, { count: g.preview.used, reference: g.preview.reference })}
            {g.preview.skipped > 0 ? ` ${t(`${P}.skipped`, { count: g.preview.skipped })}` : ''}
          </figcaption>
        </figure>
      )}
    </div>
  );
}

function Composites({ objectId, nights, includeVariants, options, isDark, chip }: {
  objectId: string; nights: string[] | null; includeVariants: boolean; options: CompositeOption[];
  isDark: boolean; chip: (on: boolean) => string;
}) {
  const { t } = useTranslation('observations');
  const [shown, setShown] = useState<{ option: CompositeOption; key: string; width: number; height: number } | null>(null);
  const make = useMutation({
    mutationFn: (o: CompositeOption) => composeStackPreviews(objectId, nights, o.family, o.preset, includeVariants).then(r => ({ option: o, ...r })),
    onSuccess: setShown,
  });
  if (options.length === 0) return null;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const names = (o: CompositeOption) => Object.keys(o.groups).join(', ');
  // Two cameras (or mosaic panels) each with their filters: each palette says whose it is.
  const several = new Set(options.map(o => o.family)).size > 1;
  const label = (o: CompositeOption) => [PRESET_LABEL[o.preset], several ? o.camera : null, several && o.panel ? t(`${P}.panel`, { panel: o.panel }) : null].filter(Boolean).join(' · ');
  return (
    <div className={`mt-4 border-t pt-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`mr-1 text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t(`${P}.color`)}</span>
        {options.map(o => (
          <button
            key={`${o.family}|${o.preset}`}
            type="button"
            disabled={!o.ready || make.isPending}
            onClick={() => make.mutate(o)}
            title={o.ready ? names(o) : t(`${P}.colorNeeds`, { filters: names(o) })}
            className={`${chip(shown?.option === o)} disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {label(o)}
          </button>
        ))}
      </div>
      {!options.some(o => o.ready) && <p className={`mt-1.5 text-xs ${muted}`}>{t(`${P}.colorHint`)}</p>}
      {make.isError && <p role="alert" className={`mt-1.5 text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{t(`${P}.failed`, { reason: make.error instanceof Error ? make.error.message : '' })}</p>}
      {shown && (
        <figure className="mt-3">
          <a href={stackPreviewImageUrl(shown.key)} target="_blank" rel="noreferrer">
            <img src={stackPreviewImageUrl(shown.key)} alt={t(`${P}.colorAlt`, { preset: PRESET_LABEL[shown.option.preset] })} width={shown.width} height={shown.height} className="h-auto w-full rounded-lg bg-black" />
          </a>
          <figcaption className={`mt-1.5 text-xs ${muted}`}>
            {t(`${P}.colorCaption`, { preset: PRESET_LABEL[shown.option.preset], filters: names(shown.option) })}
          </figcaption>
        </figure>
      )}
    </div>
  );
}
