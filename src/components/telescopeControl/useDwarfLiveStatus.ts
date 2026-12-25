/**
 * A DWARF's live status (server/lib/dwarfSchedule/liveStatus.ts), asked every 2 s while the page is in view. Shared by the overlay on
 * the picture and the controls under it. Null until the DWARF answers, and for an answer without the expected shape (an older
 * server), so the panel never reads a field that is not there.
 */
import { useEffect, useState } from 'react';
import { fetchDwarfLiveStatus, type DwarfLiveStatus } from '../../lib/api/plannedSessions';

const ASK_EVERY_MS = 2_000;

function isStatus(value: unknown): value is DwarfLiveStatus {
  const s = value as Partial<DwarfLiveStatus> | null;
  return typeof s === 'object' && s !== null && typeof s.connected === 'boolean'
    && typeof s.cameras === 'object' && s.cameras !== null && 'tele' in s.cameras && 'wide' in s.cameras;
}

export function useDwarfLiveStatus(telescopeId: string, visible: boolean): DwarfLiveStatus | null {
  const [status, setStatus] = useState<DwarfLiveStatus | null>(null);
  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      try {
        const next = await fetchDwarfLiveStatus(telescopeId, abort.signal);
        if (!abort.signal.aborted) setStatus(isStatus(next) ? next : null);
      } catch {
        if (!abort.signal.aborted) setStatus(null);
      }
      if (!abort.signal.aborted) timer = setTimeout(() => void ask(), ASK_EVERY_MS);
    };
    void ask();
    return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [telescopeId, visible]);
  return status;
}
