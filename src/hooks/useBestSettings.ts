import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getBestSettings, saveBestSettings, type BestSettings, type BestSettingsResponse } from '../lib/api/planner';

export const BEST_SETTINGS_KEY = ['best-settings'];

/** This account's Best targets choices. A choice saves at once, shows at once, and goes back if the save fails. */
export function useBestSettings() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: BEST_SETTINGS_KEY, queryFn: getBestSettings, staleTime: 60_000, retry: false });
  const save = useMutation({
    mutationFn: saveBestSettings,
    onMutate: async (patch: Partial<BestSettings>) => {
      await queryClient.cancelQueries({ queryKey: BEST_SETTINGS_KEY });
      const before = queryClient.getQueryData<BestSettingsResponse>(BEST_SETTINGS_KEY);
      if (before) queryClient.setQueryData(BEST_SETTINGS_KEY, { ...before, settings: { ...before.settings, ...patch } });
      return { before };
    },
    onError: (_error, _patch, context) => queryClient.setQueryData(BEST_SETTINGS_KEY, context?.before),
    // Every ranked list follows these choices.
    onSuccess: () => queryClient.invalidateQueries(),
  });
  return { data: query.data, save: save.mutate, saveFailed: save.isError };
}
