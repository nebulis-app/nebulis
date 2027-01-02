import { BestTag } from '../best/BestTag';
import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { Check, CalendarPlus, Crosshair, Plus, Sparkles, Telescope } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatObjectName } from '../../lib/utils';
import { monthLabel } from '../../lib/exploreFormat';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import type { ExploreRow } from '../../lib/api/explore';
import { VisibilityChip } from './VisibilityChip';
import { FitBadge } from '../FitBadge';
import { ObjectIdentity } from '../ui/ObjectIdentity';
import { fitDisplayStrings } from '../../lib/telescopeFov';

interface Props {
  row: ExploreRow;
  isDark: boolean;
  /** Overrides row.isInWishlist so a just-added card flips before a refetch. */
  inWishlist: boolean;
  onOpen: () => void;
  onAdd: () => void;
  onPlanTonight: () => void;
  /** Opens the Planner on the night Explore is looking at, with this object searched for. */
  onOpenPlanner: () => void;
  /** "Up tonight", or "Up on Sat, Oct 11" when Explore is showing another night. */
  upLabel?: string;
  /** Disabled while a plan request for this card is in flight. */
  planning?: boolean;
  /** Short result shown in place of the plan button after it ran. */
  planNote?: string | null;
  /** The block this object already has tonight ("22:30–00:00"), so the card
   *  keeps saying it is planned and the action reads "Add another". */
  scheduledLabel?: string;
  /** "Sat, Oct 11" when the card plans for another night than tonight: the button and its texts name that night. */
  planDate?: string | null;
  /** Compact variant for horizontal rails. */
  compact?: boolean;
}

/**
 * The large Explore card: picture first, with the name over it, then one line
 * of facts, the visibility chip and two actions. Clicking the picture opens
 * the full object sheet; the buttons act without leaving the page.
 */
export function ExploreCard({ row, isDark, inWishlist, onOpen, onAdd, onPlanTonight, onOpenPlanner, upLabel, planning = false, planNote, scheduledLabel, compact = false, planDate }: Props) {
  const { t, i18n } = useTranslation('catalogs');
  const displayName = formatObjectName(row.id, row.name);
  const title = row.name.trim() && row.name.trim().toLowerCase() !== row.id.toLowerCase()
    ? row.name
    : (row.designation || row.id);
  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';
  const fit = row.fit ? fitDisplayStrings(row.fit, t) : null;
  // A picture that was never cached and cannot be fetched (no internet) 404s.
  // Say so quietly instead of leaving a black box with a broken-image icon.
  const [imageFailed, setImageFailed] = useState(false);
  const canPlanTonight = row.visibility?.kind === 'tonight';
  // One amber action per row was a field of five identical fills. The tint
  // keeps the primary ranked above Wishlist; the fill arrives on the card
  // under the pointer or keyboard focus, so amber stays a signal.
  const planQuiet = planning || !canPlanTonight;
  // Once a block is on tonight's plan, the same action still adds a second one —
  // say so, instead of reverting to "Plan tonight" as if nothing happened.
  const planTitle = !canPlanTonight
    ? (planDate ? t('explore.card.notUpOn', { date: planDate }) : t('explore.card.notUpTonight'))
    : scheduledLabel ? (planDate ? t('explore.card.addAnotherOnTitle', { date: planDate }) : t('explore.card.addAnotherTitle')) : undefined;
  const scheduledText = !scheduledLabel ? null
    : planDate ? t('explore.card.scheduledOn', { date: planDate, range: scheduledLabel }) : t('explore.card.scheduledAt', { range: scheduledLabel });
  const facts = [
    row.type,
    row.constellation,
  ].filter(Boolean).join(' · ');
  const vis = row.visibility;
  const alt = vis ? Math.round(vis.kind === 'tonight' && vis.tonightMaxAlt != null ? vis.tonightMaxAlt : vis.maxAlt) : null;
  const altTone = alt == null ? '' : alt >= 60 ? (isDark ? 'text-emerald-400' : 'text-emerald-700') : alt >= 30 ? (isDark ? 'text-amber-400' : 'text-amber-700') : (isDark ? 'text-danger-500' : 'text-red-700');
  const best = vis?.bestFrom && vis.bestTo
    ? vis.bestFrom === vis.bestTo
      ? monthLabel(vis.bestFrom, i18n.language)
      : `${monthLabel(vis.bestFrom, i18n.language)}–${monthLabel(vis.bestTo, i18n.language)}`
    : null;
  const stats: { label: string; value: string; tone?: string }[] = [];
  if (alt != null) stats.push({ label: t('explore.card.maxAlt'), value: `${alt}°`, tone: altTone });
  if (best) stats.push({ label: t('explore.card.best'), value: best });
  if (row.magnitude != null) stats.push({ label: t('explore.card.magLabel'), value: row.magnitude.toFixed(1) });

  return (
    <div className={`group flex flex-col overflow-hidden rounded-2xl border ${
      isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
    } ${compact ? 'w-60 shrink-0' : ''}`}>
      <button
        type="button"
        onClick={onOpen}
        className="relative block aspect-[4/3] w-full overflow-hidden bg-slate-950 text-left"
        aria-label={t('explore.card.open', { name: displayName })}
      >
        {imageFailed ? (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-900 to-slate-950 text-white/30" aria-hidden>
            <Sparkles className="h-10 w-10" />
          </div>
        ) : (
          <img
            src={getCatalogThumbnailUrl(row.id, row.majorAxisArcmin)}
            alt=""
            loading="lazy"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
        <div className="absolute left-2.5 top-2.5 flex max-w-[75%] flex-wrap gap-1">
          <VisibilityChip visibility={row.visibility} isDark={isDark} onImage upLabel={upLabel} />
          {scheduledText && (
            <Tip text={scheduledText} describe={false} className="inline-flex">
              <span className="on-dark inline-flex items-center gap-1 rounded-full bg-slate-950/70 px-2 py-0.5 text-[0.6875rem] font-medium text-emerald-300 ring-1 ring-inset ring-white/15 backdrop-blur-sm">
                <Check className="h-3 w-3" strokeWidth={3} />
                {scheduledLabel}
              </span>
            </Tip>
          )}
        </div>
        <div className="absolute right-2.5 top-2.5 flex gap-1">
          {row.isImaged && (
            <Tip text={t('explore.card.imaged')} describe={false} className="inline-flex">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-950/70 text-white/90 ring-1 ring-inset ring-white/15 backdrop-blur-sm">
                <Telescope className="h-3 w-3" />
              </span>
            </Tip>
          )}
          {inWishlist && (
            <Tip text={t('explore.card.onWishlist')} describe={false} className="inline-flex">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-950/70 text-white/90 ring-1 ring-inset ring-white/15 backdrop-blur-sm">
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
              </span>
            </Tip>
          )}
        </div>
        <div className="absolute inset-x-3 bottom-2.5">
          <ObjectIdentity
            as="div"
            designation={row.designation}
            name={title}
            meta={row.aliases[0]}
            onImage
            size="lg"
            designationClassName="text-white/75"
            metaClassName="text-white/75"
            title={displayName}
          />
        </div>
      </button>

      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-center gap-2">
          <div className={`min-w-0 flex-1 truncate text-xs ${subtle}`}>{facts}</div>
          {row.fit && fit && <FitBadge tag={row.fit.tag} label={fit.short} title={fit.label} isDark={isDark} className="shrink-0" />}
        </div>
        {stats.length > 0 && (
          <dl className={`grid gap-x-3 border-t pt-2 ${isDark ? 'border-slate-800' : 'border-slate-200'} ${
            stats.length === 3 ? 'grid-cols-3' : stats.length === 2 ? 'grid-cols-2' : 'grid-cols-1'
          }`}>
            {stats.map((st) => (
              <div key={st.label} className="min-w-0">
                <dt className="truncate text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-slate-500">{st.label}</dt>
                <dd className={`font-display truncate text-xs font-semibold tabular-nums ${st.tone ?? (isDark ? 'text-slate-100' : 'text-slate-800')}`}>{st.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="empty:hidden"><BestTag best={row.best} /></div>
        {/* The badge on the picture is not read out with the image button's own
            label, so the same news is announced here when a block lands. */}
        {scheduledText && (
          <span className="sr-only" role="status">{scheduledText}</span>
        )}
        <div className="mt-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAdd}
            disabled={inWishlist}
            className={`flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 py-1.5 text-xs font-medium ring-1 ring-inset transition ${
              inWishlist
                ? isDark
                  ? 'cursor-default bg-emerald-500/10 text-emerald-400 ring-emerald-500/20'
                  : 'cursor-default bg-emerald-600/10 text-emerald-700 ring-emerald-600/20'
                : isDark
                  ? 'text-slate-300 ring-slate-700 hover:bg-slate-800 hover:text-slate-100'
                  : 'text-slate-600 ring-slate-200 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {inWishlist ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {inWishlist ? t('explore.card.added') : t('explore.card.add')}
          </button>
          {planNote ? (
            <span className={`flex-1 truncate text-center text-xs ${subtle}`} role="status">{planNote}</span>
          ) : (
            <Tip text={planTitle} describe={false} className="inline-flex min-w-0 flex-[1.4]">
              <button
                type="button"
                onClick={onPlanTonight}
                disabled={planning || !canPlanTonight}
                className={`flex w-full min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 py-1.5 text-xs font-semibold transition ${
                  planQuiet
                    ? 'cursor-not-allowed bg-transparent text-slate-500 ring-1 ring-inset ring-slate-400/40'
                    : `bg-action/10 ${isDark ? 'text-action' : 'text-accent-600'} ring-1 ring-inset ring-action/30 hover:bg-action hover:text-action-ink hover:ring-transparent group-hover:bg-action group-hover:text-action-ink group-hover:ring-transparent group-focus-within:bg-action group-focus-within:text-action-ink group-focus-within:ring-transparent`
                }`}
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                {scheduledLabel ? t('explore.card.addAnother') : planDate ? t('explore.card.planOn', { date: planDate }) : t('explore.card.planTonight')}
              </button>
            </Tip>
          )}
          <Tip text={t('explore.card.openPlanner')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={onOpenPlanner}
              aria-label={t('explore.card.openPlannerNamed', { name: displayName })}
              className={`flex items-center justify-center rounded-xl p-1.5 transition ${
                isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5" />
            </button>
          </Tip>
        </div>
      </div>
    </div>
  );
}
