import { useContext, useState } from 'react';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { CalendarCheck, CalendarPlus, Loader2, Star } from 'lucide-react';
import type { PlannerTarget } from '../../lib/api/planner';
import { usePlanObject } from '../explore/usePlanObject';
import { remainingGoalSec } from '../planner/planSlot';
import { formatHm } from '../../lib/timeFormat';
import { HomeNotifyContext } from './homeNotify';
import type { HomeData } from './useHomeData';

// --row-unit is set by a list whose rows grow with its card (Shoot tonight); anywhere else these are 24px and 14px.
const ICON = 'h-[calc(14*var(--row-unit,0.0625rem))] w-[calc(14*var(--row-unit,0.0625rem))]';
const BASE = 'grid h-[calc(24*var(--row-unit,0.0625rem))] w-[calc(24*var(--row-unit,0.0625rem))] pointer-coarse:h-9 pointer-coarse:w-9 shrink-0 place-items-center rounded-lg border transition disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60';

/** Wishlist star and Plan tonight for one target. Both write, so only an admin sees them. */
export function TargetActions({ data, target, onPhoto = false }: { data: HomeData; target: PlannerTarget; onPhoto?: boolean }) {
  const { t } = useTranslation('home');
  const notify = useContext(HomeNotifyContext);
  const plan = usePlanObject(data.siteId);
  const [busy, setBusy] = useState(false);
  if (!data.isAdmin) return null;

  const inWishlist = data.wishlist.idSet.has(target.id);
  const planned = (data.blocks ?? []).some(b => b.objectId === target.id);
  const idle = onPhoto
    ? 'border-white/25 bg-slate-950/70 text-white/85 hover:border-accent-400 hover:text-accent-400'
    : 'border-slate-700 text-slate-400 hover:border-accent-500 hover:text-accent-400';
  const wished = onPhoto ? 'border-white/25 bg-slate-950/70 text-accent-400' : 'border-slate-700 text-accent-400';
  const done = onPhoto ? 'on-dark border-emerald-400 bg-slate-950/70 text-emerald-400' : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400';

  const addToTonight = async () => {
    setBusy(true);
    const result = await plan({
      objectId: target.id,
      name: target.name,
      ra: target.ra,
      dec: target.dec,
      goalRemainingSec: remainingGoalSec(data.progressFor(target.id)),
    });
    setBusy(false);
    notify(result.ok
      ? t('widgets.plan.done', { name: target.name, start: formatHm(result.start, result.timeZone), end: formatHm(result.end, result.timeZone) })
      : t(`widgets.plan.${result.reason}`, { name: target.name }));
  };

  const wishLabel = inWishlist ? t('widgets.suggested.added') : t('widgets.suggested.add');
  const planLabel = planned ? t('widgets.plan.planned', { name: target.name }) : t('widgets.plan.add', { name: target.name });

  return (
    <span className="flex shrink-0 gap-1">
      <Tip text={wishLabel} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={() => data.wishlist.toggle({
            objectId: target.id,
            name: target.name,
            type: target.type,
            constellation: target.constellation,
            magnitude: target.magnitude,
            majorAxisArcmin: target.majorAxisArcmin,
          })}
          aria-pressed={inWishlist}
          aria-label={`${wishLabel}: ${target.name}`}
          className={`${BASE} ${inWishlist ? wished : idle}`}
        >
          <Star className={`${ICON} ${inWishlist ? 'fill-current' : ''}`} />
        </button>
      </Tip>
      <Tip text={planLabel} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={() => { void addToTonight(); }}
          disabled={planned || busy}
          aria-label={planLabel}
          className={`${BASE} ${planned ? done : idle}`}
        >
          {busy ? <Loader2 className={`${ICON} animate-spin`} /> : planned ? <CalendarCheck className={ICON} /> : <CalendarPlus className={ICON} />}
        </button>
      </Tip>
    </span>
  );
}
