import { useQuery } from '@tanstack/react-query';
import { getSettings } from '../lib/api/settings';

/** The wind speed unit chosen in Settings. Same query as the temperature unit, so every screen agrees. */
export function useWindUnit(): 'mph' | 'kmh' {
  const { data } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  return data?.windSpeedUnit === 'kmh' ? 'kmh' : 'mph';
}
