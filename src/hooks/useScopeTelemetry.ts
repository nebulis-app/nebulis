import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from './useControlStream';
import { getScopeTelemetry, type ScopeTelemetry } from '../lib/api/seestarScope';

export const TELEMETRY_POLL_MS = 5000;
/** About ten minutes of readings at the poll rate. */
const HISTORY_LENGTH = 120;

export interface TelemetrySample {
  at: number;
  battery: number | null;
  cpuTemp: number | null;
  signal: number | null;
  freeGb: number | null;
}

function sampleOf(t: ScopeTelemetry, at: number): TelemetrySample {
  const volume = t.storage.volumes.find(v => v.name === t.storage.current) ?? t.storage.volumes[0];
  return {
    at,
    battery: t.power.batteryPercent,
    cpuTemp: t.power.cpuTempC,
    signal: t.network.signalDbm,
    freeGb: volume?.freeMb == null ? null : volume.freeMb / 1024,
  };
}

/**
 * The scope's telemetry, polled while the page is open, with a short history of the figures that trend (battery, temperature,
 * Wi-Fi signal, free space) so the page can draw them. The history lives only in the page: it starts when the page opens, and a
 * different telescope starts a fresh one.
 */
export function useScopeTelemetry(id: string, enabled: boolean) {
  const [store, setStore] = useState<{ id: string; samples: TelemetrySample[] }>({ id, samples: [] });
  const queryClient = useQueryClient();
  const streaming = useStreamLive(id);

  // A reading is recorded whenever one lands in the cache, whether a poll fetched it or the live stream wrote it there.
  useEffect(() => {
    if (!enabled) return;
    return queryClient.getQueryCache().subscribe(event => {
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      const key = event.query.queryKey;
      if (key[0] !== 'seestar-telemetry' || key[1] !== id) return;
      const sample = sampleOf(event.query.state.data as ScopeTelemetry, Date.now());
      setStore(prev => ({ id, samples: [...(prev.id === id ? prev.samples : []), sample].slice(-HISTORY_LENGTH) }));
    });
  }, [enabled, id, queryClient]);

  const query = useQuery({
    queryKey: ['seestar-telemetry', id],
    queryFn: () => getScopeTelemetry(id),
    enabled,
    refetchInterval: streaming ? STREAM_SAFETY_POLL_MS : TELEMETRY_POLL_MS,
    retry: false,
  });

  // Switched off, the cache still holds the last reading; it is no longer what the telescope says.
  return { telemetry: enabled ? query.data ?? null : null, error: enabled ? query.error : null, isPending: query.isPending && enabled, history: store.id === id ? store.samples : [] };
}
