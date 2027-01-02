import { useLayoutEffect, useState } from 'react';

const MAX_GROWTH = 1.4;
/** A card narrower than this many units keeps small rows, so names are not cut short. */
const ROW_WIDTH = 380;
const PROBE_UNITS = 160;

/**
 * How much larger than normal a list's rows can be and still fit its card: 1 when the card is full, up to 1.4 with room to spare.
 * Worked out against a probe of known size in the same card, not with container units: Home is zoomed, and WebKit counts the
 * zoom into `cqh` where Chrome does not. `units` is the height of all rows in sixteenths of a rem.
 */
export function useRowGrowth(units: number, enabled: boolean) {
  const [list, setList] = useState<HTMLElement | null>(null);
  const [probe, setProbe] = useState<HTMLElement | null>(null);
  const [growth, setGrowth] = useState(1);

  useLayoutEffect(() => {
    if (!list || !probe || !enabled) return;
    const measure = () => {
      const unit = probe.offsetHeight / PROBE_UNITS;
      if (!unit) return;
      const fits = Math.min(list.clientHeight / units, list.clientWidth / ROW_WIDTH) / unit;
      setGrowth(Math.floor(Math.min(MAX_GROWTH, Math.max(1, fits)) * 100) / 100);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [list, probe, units, enabled]);

  return { setList, setProbe, growth: enabled ? growth : 1 };
}
