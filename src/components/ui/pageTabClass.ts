import { TAB_ACTIVE } from '../filters/selection';

/** One tab in a page header's strip (Explore's Discover / Wishlist, Library's Objects / Gallery / Albums). */
export const pageTabClass = (isActive: boolean, isDark: boolean) =>
  `font-display inline-flex h-12 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-sm font-medium transition ${
    isActive ? TAB_ACTIVE : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
  }`;
