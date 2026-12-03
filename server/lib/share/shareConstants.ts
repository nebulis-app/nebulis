/** The blocks the owner can show or hide on a share page. The image itself is always there. */
export const SHARE_BLOCKS = ['acquisition', 'gear', 'about', 'sky', 'processing'] as const;
export type ShareBlock = (typeof SHARE_BLOCKS)[number];

/** The picture offered: `screen` is at most 2048 px on its long edge, `full` the image's own size, re-encoded. */
export const SHARE_IMAGE_SIZES = ['screen', 'full'] as const;
export type ShareImageSize = (typeof SHARE_IMAGE_SIZES)[number];

/** The languages a share page is written in, as the app's own. */
export const SHARE_LANGS = ['en', 'fr', 'de', 'nl', 'es'] as const;
export type ShareLang = (typeof SHARE_LANGS)[number];
