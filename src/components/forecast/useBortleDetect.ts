/**
 * The site's Bortle class and the satellite lookup that fills it in, shared by the Forecast and
 * Planner pill and the Home widget.
 */
import { useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lookupSiteBortle, updateSite, type ObservingSite } from '../../lib/api/sites';
import { useAuth } from '../../contexts/AuthContext';

/** Sites already looked up on their own this visit, so a failure is not retried on every mount. The button is the retry. */
const attempted = new Set<string>();

export function useBortleDetect(site: ObservingSite | null) {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();

  const siteId = site?.id ?? null;
  const bortleClass = site?.bortleClass ?? null;
  const hasCoords = site != null && site.latitude != null && site.longitude != null;

  const detect = useMutation({
    mutationFn: async () => {
      // Every trigger is gated on a site being present; this narrows siteId.
      if (siteId === null) throw new Error('No observing site selected');
      const result = await lookupSiteBortle(siteId);
      // Written straight back to the site so Settings, the native clients and
      // every later page load see the same value without a second lookup.
      await updateSite(siteId, { bortleClass: result.bortleClass });
      return result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sites'] });
      queryClient.invalidateQueries({ queryKey: ['active-site'] });
    },
  });

  // Fill the class in automatically, once per site, for an admin whose site has
  // coordinates and nothing recorded yet. The server caches the answer for a
  // day, so this is at most one upstream request per site per day.
  const { mutate } = detect;
  useEffect(() => {
    if (!isAdmin || siteId == null || !hasCoords || bortleClass != null) return;
    if (attempted.has(siteId)) return;
    attempted.add(siteId);
    mutate();
  }, [isAdmin, siteId, hasCoords, bortleClass, mutate]);

  return { bortleClass, hasCoords, canDetect: isAdmin && hasCoords, detect };
}
