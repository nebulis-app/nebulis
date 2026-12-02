import type { ViewTabId } from './useObjectMedia';

export interface MediaAside {
  show: boolean;
  /** Whether this tab has the integration card at all: in the column, or under the content when there is no column. */
  card: boolean;
  /** Where the column lists the nights: at every width, only when it sits beside the content, or not at all.
   *  The integration card, where a tab has it, shows at every width. */
  nightList: 'always' | 'wide' | 'never';
}

/** The column beside an object's pictures (nights and integration), and what it holds on each tab. */
export function mediaAside({ tab, filtered, hasNights, hasIntegration }: {
  tab: ViewTabId; filtered: boolean; hasNights: boolean; hasIntegration: boolean;
}): MediaAside {
  // The Nights tab is the night list already.
  const nightList = tab === 'nights' ? 'never' : tab === 'all' && !filtered ? 'always' : 'wide';
  // Projects is for archives; the integration card there repeated what the banner and Nights already say.
  // Sub-frames is for deciding on frames one night at a time: the object-wide goal does not move with those
  // decisions, and the table needs the width.
  const card = tab !== 'sub' && tab !== 'project';
  const show = card && hasNights && (nightList !== 'never' || hasIntegration);
  return { show, card, nightList };
}
