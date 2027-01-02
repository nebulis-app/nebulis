import { useQuery } from '@tanstack/react-query';
import { getSettings } from '../lib/api/settings';

/**
 * Whether Nebulis's own stacking and processing are offered (Settings → Library → Stacking and processing). Both count as
 * on until the settings answer, so a button never blinks away on a page load.
 */
export function useBuiltInTools(): { stacking: boolean; processing: boolean } {
  const { data } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 60_000 });
  return { stacking: data?.stackingEnabled !== false, processing: data?.processingEnabled !== false };
}
