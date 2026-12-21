import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getPluginSlots, runPluginAction, PLUGIN_UI_QUERY_KEY, type PluginActionResult, type PluginContext, type PluginSlot, type PluginSlotEntry } from '../../lib/api/pluginUi';

/** The panels or actions plugins put in this slot. Empty while loading, on error, or with no plugin. */
export function usePluginEntries(slot: PluginSlot): PluginSlotEntry[] {
  const { data } = useQuery({ queryKey: PLUGIN_UI_QUERY_KEY, queryFn: getPluginSlots, staleTime: 60_000, retry: false });
  return (data ?? []).filter(e => e.slot === slot);
}

export interface PluginMenuAction {
  key: string;
  label: string;
  pluginName: string;
  disabled: boolean;
  running: boolean;
  run: () => void;
}

/** The last action run and what came back (null while it runs). */
export interface LastPluginAction { entry: PluginSlotEntry; outcome: PluginActionResult | null }

/** The actions plugins put in a menu, the last one run, and a way to dismiss its result. */
export function usePluginActions(slot: PluginSlot, context: PluginContext): { actions: PluginMenuAction[]; last: LastPluginAction | null; clear: () => void } {
  const entries = usePluginEntries(slot).filter(e => e.kind === 'action');
  const [last, setLast] = useState<LastPluginAction | null>(null);
  const run = useMutation({
    mutationFn: (entry: PluginSlotEntry) => runPluginAction(entry, context),
    onMutate: entry => setLast({ entry, outcome: null }),
    onSuccess: (outcome, entry) => setLast({ entry, outcome }),
    onError: (_e, entry) => setLast({ entry, outcome: { ok: false, reason: 'request failed' } }),
  });
  const actions = entries.map(e => ({
    key: `${e.pluginId}/${e.id}`,
    label: e.title,
    pluginName: e.pluginName,
    disabled: !e.allowed || run.isPending,
    running: run.isPending && run.variables?.id === e.id && run.variables?.pluginId === e.pluginId,
    run: () => run.mutate(e),
  }));
  return { actions, last, clear: () => setLast(null) };
}
