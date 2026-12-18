import type { CSSProperties } from 'react';

/** The fill of a `.nebulis-range` slider. A centered one fills from its middle, so it reads as untouched there. */
export function rangeStyle(value: number, min: number, max: number, centered: boolean): CSSProperties {
  const at = ((value - min) / (max - min)) * 100;
  const lo = centered ? Math.min(50, at) : 0;
  const hi = centered ? Math.max(50, at) : at;
  return { '--range-lo': `${lo}%`, '--range-hi': `${hi}%` } as CSSProperties;
}
