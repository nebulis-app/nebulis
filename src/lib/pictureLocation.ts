/**
 * Takes the place a picture was taken out of its own file, for a picture shared as it is (the Mac's `PictureLocation`):
 * GPS, XMP and IPTC in a JPEG, PNG or TIFF, the site cards in every header of a FITS. The picture data is never encoded again.
 * One set of rules written twice: change it with the Mac's copy.
 */

const PLACE_CARDS = new Set([
  'SITELAT', 'SITELONG', 'SITELON', 'SITEELEV', 'OBS-LAT', 'OBS-LONG', 'OBS-ELEV', 'OBSLAT', 'OBSLONG', 'LAT-OBS', 'LONG-OBS', 'ALT-OBS',
  'LATITUDE', 'LONGITUD', 'GEOLAT', 'GEOLON', 'SITENAME', 'OBSGEO-B', 'OBSGEO-L', 'OBSGEO-H', 'OBSGEO-X', 'OBSGEO-Y', 'OBSGEO-Z',
]);
const GPS_TAG = 0x8825;
/** XMP, IPTC and Photoshop's own block, which holds IPTC again. Each can name a city. */
const CAPTION_TAGS = [700, 33723, 34377];
/** Bytes per value of each TIFF field type, by its number. */
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

const ascii = (b: Uint8Array, from: number, length: number) => String.fromCharCode(...b.subarray(from, from + length));

/** `b` is a whole TIFF, or the one inside a JPEG's Exif block. Everything stays where it is, so no offset has to be rewritten. */
function clearTiff(b: Uint8Array): void {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const little = ascii(b, 0, 2) === 'II';
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  if (u16(2) !== 42) throw new Error('Not a TIFF this can read');

  const wipeValue = (entry: number) => {
    const size = (TYPE_SIZE[u16(entry + 2)] ?? 1) * u32(entry + 4);
    if (size > 4) b.fill(0, u32(entry + 8), u32(entry + 8) + size);
  };
  const seen = new Set<number>();
  let ifd = u32(4);
  while (ifd !== 0 && !seen.has(ifd)) {
    seen.add(ifd);
    let count = u16(ifd);
    for (let i = 0; i < count;) {
      const entry = ifd + 2 + i * 12;
      const tag = u16(entry);
      if (tag !== GPS_TAG && !CAPTION_TAGS.includes(tag)) { i++; continue; }
      if (tag === GPS_TAG) {
        const gps = u32(entry + 8);
        const fields = u16(gps);
        for (let f = 0; f < fields; f++) wipeValue(gps + 2 + f * 12);
        b.fill(0, gps, gps + 2 + fields * 12);
      } else {
        wipeValue(entry);
      }
      // The entries after it, and the offset of the next directory behind them, move up into its place.
      const end = ifd + 2 + count * 12 + 4;
      b.copyWithin(entry, entry + 12, end);
      b.fill(0, end - 12, end);
      count--;
      view.setUint16(ifd, count, little);
    }
    ifd = u32(ifd + 2 + count * 12);
  }
}

function clearJpeg(b: Uint8Array): void {
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) throw new Error('Broken JPEG');
    const marker = b[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xda) return;
    const end = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
    if (end > b.length || end < at + 4) throw new Error('Broken JPEG');
    if (marker === 0xe1) {
      if (ascii(b, at + 4, 6) === 'Exif\0\0') clearTiff(b.subarray(at + 10, end));
      else b.fill(0, at + 4, end); // XMP
    } else if (marker === 0xed) {
      b.fill(0, at + 4, end); // Photoshop's block, with IPTC in it
    }
    at = end;
  }
  throw new Error('Broken JPEG');
}

function clearPng(b: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>[] {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts = [b.subarray(0, 8)];
  for (let at = 8; at + 12 <= b.length;) {
    const end = at + 12 + view.getUint32(at);
    if (end > b.length) break;
    const kind = ascii(b, at + 4, 4);
    if (!['eXIf', 'iTXt', 'tEXt', 'zTXt'].includes(kind)) parts.push(b.subarray(at, end));
    if (kind === 'IEND') return parts;
    at = end;
  }
  throw new Error('Broken PNG');
}

/**
 * A blank card is allowed anywhere in a FITS header, so the data after it does not move. Every header starts on a 2880-byte
 * block; a compressed FITS keeps the picture's own cards in its second one.
 */
function clearFits(b: Uint8Array): void {
  for (let block = 0; block < b.length; block += 2880) {
    if (block > 0 && ascii(b, block, 9) !== 'XTENSION=') continue;
    let ended = false;
    for (let at = block; at + 80 <= b.length && !ended; at += 80) {
      const name = ascii(b, at, 8).trim();
      ended = name === 'END';
      const says = ['HIERARCH', 'COMMENT', 'HISTORY'].includes(name) ? ascii(b, at + 8, 72).toUpperCase().split(/[^A-Z0-9-]+/) : [name];
      if (says.some(word => PLACE_CARDS.has(word))) b.fill(0x20, at, at + 80);
    }
    if (!ended) throw new Error('Broken FITS');
  }
}

/** Throws rather than return a file whose place could not be taken out. */
export function bytesWithoutPlace(original: Uint8Array): Uint8Array<ArrayBuffer>[] {
  const b = new Uint8Array(original);
  if (b[0] === 0xff && b[1] === 0xd8) { clearJpeg(b); return [b]; }
  if (ascii(b, 0, 8) === '\x89PNG\r\n\x1a\n') return clearPng(b);
  if (ascii(b, 0, 8) === 'SIMPLE  ') { clearFits(b); return [b]; }
  if (['II', 'MM'].includes(ascii(b, 0, 2))) { clearTiff(b); return [b]; }
  throw new Error('Not a picture file this can read');
}

export async function withoutPlace(blob: Blob): Promise<Blob> {
  return new Blob(bytesWithoutPlace(new Uint8Array(await blob.arrayBuffer())), { type: blob.type });
}
