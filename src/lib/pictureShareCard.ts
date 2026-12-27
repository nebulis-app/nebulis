/**
 * The words and choices of a shared picture (the Mac's `PictureShare.swift`). Pure, apart from the saved choices.
 */
import { DEFAULT_LAYOUT, SHARE_LAYOUTS, SHARE_SIZES, type ShareLayout, type ShareSize } from './pictureShareLayout';
import { setUiSetting } from './uiSettings';

export const SHARE_FACTS = ['integration', 'frames', 'filter', 'telescope', 'date', 'place', 'author'] as const;
export type ShareFact = (typeof SHARE_FACTS)[number];

/** Every one can be edited before it is shared: the library cannot know which nights went into a picture processed elsewhere. */
export interface ShareWords {
  title: string;
  subtitle: string;
  facts: Partial<Record<ShareFact, string>>;
}

export interface ShareOptions {
  size: ShareSize;
  /** The layout last used for each size. */
  layouts: Partial<Record<ShareSize, ShareLayout>>;
  shown: ShareFact[];
  showSubtitle: boolean;
  showBrand: boolean;
  author: string;
}

export interface ShareCard {
  layout: ShareLayout;
  size: ShareSize;
  title: string;
  subtitle: string;
  facts: { label: string; value: string }[];
  showBrand: boolean;
  focus: { x: number; y: number };
}

export const DEFAULT_SHARE_OPTIONS: ShareOptions = {
  size: 'post', layouts: {}, shown: ['integration', 'frames', 'filter', 'telescope'], showSubtitle: true, showBrand: true, author: '',
};

export const layoutOf = (o: ShareOptions): ShareLayout => o.layouts[o.size] ?? DEFAULT_LAYOUT[o.size];

const KEY = 'nebulis_picture_share';

const isSize = (v: unknown): v is ShareSize => SHARE_SIZES.some(s => s === v);
const isLayout = (v: unknown): v is ShareLayout => SHARE_LAYOUTS.some(l => l === v);

/**
 * The place is never among the saved choices, in either direction: it has to be asked for each time, so a picture
 * never gives away where someone observes because of a switch set months ago.
 */
export function parseShareOptions(raw: string | null): ShareOptions {
  if (!raw) return DEFAULT_SHARE_OPTIONS;
  let saved: unknown;
  try { saved = JSON.parse(raw); } catch { return DEFAULT_SHARE_OPTIONS; }
  if (typeof saved !== 'object' || saved === null) return DEFAULT_SHARE_OPTIONS;
  const s: Partial<Record<keyof ShareOptions, unknown>> = saved;
  const layouts: ShareOptions['layouts'] = {};
  if (typeof s.layouts === 'object' && s.layouts !== null) {
    for (const [size, layout] of Object.entries(s.layouts)) if (isSize(size) && isLayout(layout)) layouts[size] = layout;
  }
  const { shown } = s;
  return {
    size: isSize(s.size) ? s.size : DEFAULT_SHARE_OPTIONS.size,
    layouts,
    shown: Array.isArray(shown) ? SHARE_FACTS.filter(f => f !== 'place' && shown.includes(f)) : DEFAULT_SHARE_OPTIONS.shown,
    showSubtitle: s.showSubtitle !== false,
    showBrand: s.showBrand !== false,
    author: typeof s.author === 'string' ? s.author : '',
  };
}

export function readShareOptions(): ShareOptions {
  try { return parseShareOptions(localStorage.getItem(KEY)); } catch { return DEFAULT_SHARE_OPTIONS; }
}

export function saveShareOptions(o: ShareOptions): void {
  try { setUiSetting(KEY, JSON.stringify({ ...o, shown: o.shown.filter(f => f !== 'place') })); } catch { /* storage unavailable */ }
}

export function buildShareCard(
  words: ShareWords, options: ShareOptions, labels: Record<ShareFact, string>, focus = { x: 0.5, y: 0.5 },
): ShareCard {
  return {
    layout: layoutOf(options),
    size: options.size,
    title: words.title.trim(),
    subtitle: options.showSubtitle ? words.subtitle.trim() : '',
    facts: SHARE_FACTS.flatMap(fact => {
      const value = (fact === 'author' ? options.author : words.facts[fact] ?? '').trim();
      return value && options.shown.includes(fact) ? [{ label: labels[fact], value }] : [];
    }),
    showBrand: options.showBrand,
    focus,
  };
}

/** The same facts for a description box, such as AstroBin's. */
export function shareCardText(card: ShareCard): string {
  const facts = card.facts.map(f => `${f.label}: ${f.value}`);
  return [...[card.title, card.subtitle].filter(Boolean), ...(facts.length ? ['', ...facts] : [])].join('\n');
}

/** True when a download hands over the picture's own file, untouched. */
export const isOriginalFile = (card: ShareCard) => card.layout === 'clean' && card.size === 'original';

const FORBIDDEN = '<>:"/\\|?*';
/** A file name every system accepts, from what the person typed as the title. */
export function shareFileName(card: ShareCard, fileName: string, layoutLabel: string): string {
  const base = card.title || fileName.replace(/\.[a-z0-9]+$/i, '');
  const name = card.layout === 'clean' ? base : `${base} ${layoutLabel}`;
  const safe = [...name].map(c => (FORBIDDEN.includes(c) || c < ' ' ? '-' : c)).join('').replace(/^[. ]+|[. ]+$/g, '');
  return `${safe || 'nebulis'}.jpg`;
}
