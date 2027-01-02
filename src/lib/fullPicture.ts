/**
 * The viewers open on a copy of at most 2048 px, because a stack can be a hundred megabytes. These say what the copy
 * stands for: how large the file really is, and where to get its own pixels once someone zooms in far enough to need them.
 */
export interface Size { w: number; h: number }

/** The size to measure zoom by: the file's, once known. An answer of another shape is not this picture, so the copy's stays. */
export function trueSize(copy: Size | null, file: Size | null | undefined): Size | null {
  if (!copy || !file || file.w <= 0 || file.h <= 0) return copy;
  const off = (file.w / file.h) / (copy.w / copy.h);
  return off > 0.98 && off < 1.02 ? file : copy;
}

/** Whether the zoom asks for more pixels than the copy has. Never at Fit, so opening a picture stays quick. */
export function needsFullPicture(copy: Size, file: Size, zoom: number, isFit: boolean, density: number): boolean {
  return !isFit && copy.w < file.w && file.w * zoom * density > copy.w * 1.02;
}

/** Where the file's own pixels are, for an `<img>`; null when there is nothing better than the copy. */
export function fullSrcFor(name: string, fileUrl: string, previewUrl: string | null | undefined): string | null {
  if (/\.(jpe?g|png)$/i.test(name)) return fileUrl;
  // No browser draws a TIFF. The server's drawing for print is up to 4096 px, twice the copy.
  if (/\.tiff?$/i.test(name) && previewUrl?.includes('/tiff-thumbnail') && previewUrl.includes('size=preview')) return previewUrl.replace('size=preview', 'size=print');
  return null;
}
