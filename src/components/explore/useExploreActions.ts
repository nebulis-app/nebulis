import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWishlist } from '../../hooks/useWishlist';
import { usePlanObject, type PlanResult } from './usePlanObject';
import type { ExploreRow } from '../../lib/api/explore';
import { useIntegrationProgress } from '../../hooks/useIntegrationProgress';
import { remainingGoalSec } from '../planner/planSlot';

/**
 * The actions every Explore surface shares: add to the wishlist, plan tonight
 * or a chosen night, and the little per-card status text that follows a plan
 * attempt. One hook so the landing page, a category page and the object sheet
 * behave identically.
 */
export function useExploreActions(siteId: string | null) {
  const { t } = useTranslation('catalogs');
  const wishlist = useWishlist();
  const plan = usePlanObject(siteId);
  const progressFor = useIntegrationProgress();
  const [planning, setPlanning] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const addRow = useCallback((row: ExploreRow) => {
    wishlist.add({
      objectId: row.id,
      name: row.name,
      type: row.type,
      constellation: row.constellation,
      magnitude: row.magnitude,
      majorAxisArcmin: row.majorAxisArcmin,
    });
  }, [wishlist]);

  const planOnNight = useCallback(
    (row: ExploreRow, date?: string, durationMinutes?: number): Promise<PlanResult> =>
      plan({
        objectId: row.id, name: row.name, ra: row.ra, dec: row.dec,
        durationMinutes,
        goalRemainingSec: remainingGoalSec(progressFor(row.id)),
      }, date),
    [plan, progressFor],
  );

  /** The card's plan button. `night` is the other night Explore is showing; omitted means tonight. */
  const planTonight = useCallback(async (row: ExploreRow, night?: { date: string; label: string }) => {
    setPlanning(row.id);
    const result = await planOnNight(row, night?.date);
    setPlanning(null);
    // A successful add is shown by the card's own "planned" state, which reads
    // the sessions back from the server. Only a refusal needs a note in place of
    // the button, because nothing on the card would change to say why.
    if (!result.ok) {
      const text = result.reason !== 'noRoom' ? t('explore.card.planFailed')
        : night ? t('explore.card.noRoomOn', { date: night.label }) : t('explore.card.noRoom');
      setNotes(n => ({ ...n, [row.id]: text }));
      setTimeout(() => setNotes(n => {
        const next = { ...n };
        delete next[row.id];
        return next;
      }), 5000);
    }
  }, [planOnNight, t]);

  return { wishlist, addRow, planOnNight, planTonight, planning, notes };
}
