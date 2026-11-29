import type { ViewTabId } from './useObjectMedia';

export interface MediaAside {
  show: boolean;
  /** Where the column lists the nights: at every width, only when it sits beside the content, or not at all.
   *  The integration card is in the column at every width. */
  nightList: 'always' | 'wide' | 'never';
}

/** The column beside an object's pictures (nights and integration), and what it holds on each tab. */
export function mediaAside({ tab, filtered, hasNights, hasIntegration }: {
  tab: ViewTabId; filtered: boolean; hasNights: boolean; hasIntegration: boolean;
}): MediaAside {
  // The Nights tab is the night list already.
  const nightList = tab === 'nights' ? 'never' : tab === 'all' && !filtered ? 'always' : 'wide';
  // Projects is for archives; the integration card there repeated what the banner and Nights already say.
  const show = tab !== 'project' && hasNights && (nightList !== 'never' || hasIntegration);
  return { show, nightList };
}
