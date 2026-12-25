/** The "I shoot narrowband" box in Plan my night. The block colors read it too, so both judge the Moon alike. */
export const NARROWBAND_KEY = 'planner.narrowbandCapable';

export function shootsNarrowband(): boolean {
  try { return localStorage.getItem(NARROWBAND_KEY) === '1'; } catch { return false; }
}
