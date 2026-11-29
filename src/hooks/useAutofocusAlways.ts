import { useQuery } from '@tanstack/react-query';
import { getSettings } from '../lib/api/settings';

/**
 * True while Settings, Telescopes, "Autofocus after going to a target" is on, which is the default and what the server assumes until it is
 * told otherwise. The server applies it to every start whatever the page sends, so the per-run box shows it as on and locked instead of
 * offering a choice that would not be honored.
 */
export function useAutofocusAlways(): boolean {
  const { data } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 60_000 });
  return data?.autofocusAfterGoto !== false;
}
