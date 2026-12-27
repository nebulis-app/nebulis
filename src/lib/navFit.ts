/** A tab's box, shared with the ruler so what is measured is what is drawn. */
export const navTabSize = (compact: boolean) => (compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm');
export const navStripGap = (compact: boolean) => (compact ? 'gap-0.5' : 'gap-1');

/** Extra room full-size labels keep before the right-hand cluster. Compact ones do without: the strip's own margin still
 *  parts them, and the next step after them is to move a tab out of the bar. */
const FULL_CLEARANCE = 24;

export interface NavLabelWidths {
  /** Width of each tab, in bar order. */
  tabs: number[];
  /** Width of the More button. */
  more: number;
  /** Space between two neighbors. */
  gap: number;
}

export interface NavFit {
  compact: boolean;
  /** How many tabs stay in the bar. The rest go under More. */
  shown: number;
}

const total = (widths: number[], gap: number) => widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);

/** Full-size labels when they fit, then smaller ones, and only when those do not fit either, as many as do with the rest under More. */
export function fitNav(full: NavLabelWidths, compact: NavLabelWidths, room: number): NavFit {
  const count = full.tabs.length;
  if (total(full.tabs, full.gap) + FULL_CLEARANCE <= room) return { compact: false, shown: count };
  if (total(compact.tabs, compact.gap) <= room) return { compact: true, shown: count };
  let shown = count - 1;
  while (shown > 0 && total([...compact.tabs.slice(0, shown), compact.more], compact.gap) > room) shown--;
  return { compact: true, shown: Math.max(0, shown) };
}
