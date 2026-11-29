import { fetchJSON } from './client';

const base = (id: string) => `/telescopes/${encodeURIComponent(id)}/control`;
const post = <T>(url: string, body: unknown = {}) => fetchJSON<T>(url, { method: 'POST', body: JSON.stringify(body) });

/** Mirrors AutofocusState in server/lib/seestar/controlTypes.ts. */
export interface AutofocusState {
  running: boolean;
  phase: 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
  outcome: 'focused' | 'unchanged' | 'no-stars' | 'cancelled' | 'no-minimum' | null;
  samples: Array<{ position: number; fwhm: number | null; stars: number }>;
  startPosition: number | null;
  finalPosition: number | null;
  fwhmBefore: number | null;
  fwhmAfter: number | null;
  durationS: number | null;
  startedAt: string | null;
  message: string | null;
}

export const getAutofocus = (id: string) => fetchJSON<AutofocusState | null>(`${base(id)}/autofocus`);
export const startAutofocus = (id: string) => post<AutofocusState>(`${base(id)}/autofocus`);
export const cancelAutofocus = (id: string) => post<AutofocusState | null>(`${base(id)}/autofocus/cancel`);
