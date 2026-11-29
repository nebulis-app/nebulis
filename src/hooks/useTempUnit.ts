import { useQuery } from '@tanstack/react-query';
import { getSettings } from '../lib/api/settings';

/** The temperature unit chosen in Settings. Same query and fallback as the Forecast page, so every screen agrees. */
export function useTempUnit(): 'celsius' | 'fahrenheit' {
  const { data } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  return data?.temperatureUnit === 'celsius' ? 'celsius' : 'fahrenheit';
}
