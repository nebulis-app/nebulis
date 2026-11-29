/**
 * The picture sizes a mosaic tile may ask the server for.
 *
 * 400 is the size the rest of the app already renders — the Library grid's cards, the calendar's session pictures and
 * the import prewarm all ask for it — so a wall shown at fit reuses those pictures instead of making the server decode
 * and cache another variant of every one. 96 keeps postage-stamp tiles cheap, 1024 is what the enlarged (hovered) tile
 * and a zoomed-in wall need, and 2048 is the server's ceiling, reached only by a deep zoom.
 *
 * The on-screen wall and the exported picture both pick from this list, so warming one warms the other.
 */
export const MOSAIC_PICTURE_SIZES = [96, 400, 1024, 2048];

/** The smallest listed size that covers `px` device pixels, or the largest when none does. */
export function mosaicPictureSize(px: number): number {
  return MOSAIC_PICTURE_SIZES.find(size => size >= px) ?? MOSAIC_PICTURE_SIZES[MOSAIC_PICTURE_SIZES.length - 1];
}
