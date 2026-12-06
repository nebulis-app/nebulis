/**
 * A night's card URL (`session.thumbnailUrl`) is a small resize made for a card. Screens that show the night's picture
 * large (Compare) want the picture itself, so this turns the card URL into the full one:
 *
 * - a JPEG is served as the original file (`/library/file`);
 * - a telescope's own `_thn` preview is swapped for the stack beside it, which has the same name without `_thn`
 *   (Seestar and Dwarf alike);
 * - a PNG or TIFF keeps going through the resize route at its largest size (2048), because the server has to convert
 *   it: a browser cannot draw a TIFF or a Dwarf's 16-bit linear PNG as it is.
 *
 * Anything that is not a card URL naming one library file (the object's catalog picture, a FITS render) is returned
 * unchanged.
 */
export function sessionPictureUrl(cardUrl: string): string {
  if (!cardUrl) return cardUrl;
  let url: URL;
  try {
    url = new URL(cardUrl, 'http://card.local');
  } catch {
    return cardUrl;
  }
  if (!/\/library\/file(?:\/thumbnail)?$/.test(url.pathname)) return cardUrl;
  const filePath = url.searchParams.get('path');
  if (!filePath) return cardUrl;

  const picture = stackOfPreview(filePath);
  const base = url.pathname.replace(/\/thumbnail$/, '');
  const version = url.searchParams.get('v');
  const suffix = version ? `&v=${encodeURIComponent(version)}` : '';
  if (/\.jpe?g$/i.test(picture)) {
    return `${base}?path=${encodeURIComponent(picture)}${suffix}`;
  }
  if (/\.(png|tiff?)$/i.test(picture)) {
    return `${base}/thumbnail?w=2048&h=2048&path=${encodeURIComponent(picture)}${suffix}`;
  }
  return cardUrl;
}

function stackOfPreview(filePath: string): string {
  const slash = filePath.lastIndexOf('/');
  const folder = filePath.slice(0, slash + 1);
  const name = filePath.slice(slash + 1);
  return folder + name.replace(/_thn(\.[^.]+)$/i, '$1');
}
