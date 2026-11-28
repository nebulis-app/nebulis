/** `2:05`, or `1:02:05` from an hour up: seconds as a clock reading, for integration time, elapsed time and time left. */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** Arcseconds as arcminutes with one decimal and the prime mark: `3.2′`. */
export const arcmin = (arcsec: number): string => `${(arcsec / 60).toFixed(1)}′`;
