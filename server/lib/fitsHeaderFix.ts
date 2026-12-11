/**
 * The FILTER and IMAGETYP cards of a FITS copy handed out for stacking, under the names Nebulis uses
 * (nebulis-app/nebulis#153).
 *
 * WBPP groups frames by FILTER and sorts them by IMAGETYP. A DWARF 3 wrote `FILTER = 'Duo-Band'` before a
 * firmware update and `'HO'` after it, so one filter came out as two; its CALI_FRAME flats carry no FILTER and
 * no IMAGETYP at all, so WBPP matched them to nothing. Nebulis already knows the right names (the user's filter
 * aliases, the DWARF renames, the flat's `ir_<n>` filter): a copy it hands out for stacking takes them.
 *
 * Only the copy changes, never the library's file, and the copy keeps the original's exact size: a card is
 * rewritten in place, and a new one goes into the blank room the header's last 2880-byte block already has.
 * When there is no room, the card is not added. So a download's size check and its resume (Range) still hold.
 * A CHECKSUM card no longer matches an edited header, so it becomes a COMMENT; DATASUM (the data) still holds.
 */
import fs from 'fs';
import { Readable } from 'stream';
import { LIBRARY_SERVE_IO_TIMEOUT_MS, TimeoutError, withTimeout } from './libraryPath.js';

export type StackingFrameType = 'light' | 'dark' | 'flat' | 'bias' | 'flatDark';

export interface FitsHeaderFix {
  /** The frame's kind: its IMAGETYP when the header has none. An IMAGETYP already there is kept. */
  frameType?: StackingFrameType | null;
  /** The filter Nebulis groups the frame under: FILTER takes it. Only for lights and flats. */
  filter?: string | null;
}

/** IMAGETYP values WBPP reads; a flat dark is a dark at the flats' exposure for it. */
const IMAGETYP: Record<StackingFrameType, string> = {
  light: 'Light Frame',
  dark: 'Dark Frame',
  flat: 'Flat Field',
  bias: 'Bias Frame',
  flatDark: 'Dark Frame',
};

const CARD = 80;
const BLOCK = 2880;
/** A header longer than this (a very long HISTORY) is served as it is. */
const MAX_HEADER_BYTES = BLOCK * 40;

/** Whether a file is plain FITS by its name. Compressed (`.fz`) and XISF files are served as they are. */
export function isPlainFits(name: string): boolean {
  return /\.(?:fits?|fts)$/i.test(name);
}

const keyOf = (card: string) => card.slice(0, 8).trimEnd();

/** A string value as FITS writes it: quoted, quotes doubled, at least 8 characters inside the quotes. */
function stringCard(key: string, value: string, comment: string): string {
  const quoted = `'${value.replace(/'/g, "''").padEnd(8)}'`;
  const card = `${key.padEnd(8)}= ${quoted.padEnd(20)} / ${comment}`;
  return card.slice(0, CARD).padEnd(CARD);
}

/** A card's string value, or null when it has none. */
function stringValue(card: string): string | null {
  const m = /^.{8}= *'((?:[^']|'')*)'/.exec(card);
  return m ? m[1].replace(/''/g, "'").trimEnd() : null;
}

/** A value a FITS string card can hold: printable ASCII, short enough for one card. */
function writable(value: string): boolean {
  return value.trim().length > 0 && value.length <= 60 && /^[\x20-\x7e]*$/.test(value);
}

/**
 * The header with the fix applied, the same number of bytes as `header` up to and including its END block, or
 * null when nothing changes (or `head` is not a FITS header). `head` is the start of the file: at least the
 * whole primary header, or what there is of it.
 */
export function fixFitsHeader(head: Buffer, fix: FitsHeaderFix): Buffer | null {
  const text = head.toString('latin1');
  if (!text.startsWith('SIMPLE  =')) return null;
  const cards: string[] = [];
  let end = -1;
  for (let at = 0; at + CARD <= text.length; at += CARD) {
    const card = text.slice(at, at + CARD);
    if (keyOf(card) === 'END') { end = cards.length; break; }
    cards.push(card);
  }
  if (end < 0) return null;
  const headerBytes = Math.ceil((end + 1) * CARD / BLOCK) * BLOCK;
  const room = headerBytes / CARD - (end + 1);

  let changed = false;
  const added: string[] = [];
  const indexOf = (key: string) => cards.findIndex(c => keyOf(c) === key);

  const filter = fix.filter?.trim() ?? null;
  if (filter !== null && writable(filter) && (fix.frameType === 'light' || fix.frameType === 'flat')) {
    const at = indexOf('FILTER');
    const card = stringCard('FILTER', filter, 'Filter, as Nebulis names it');
    if (at >= 0) {
      if (stringValue(cards[at])?.trim() !== filter) { cards[at] = card; changed = true; }
    } else {
      added.push(card);
    }
  }
  if (fix.frameType && indexOf('IMAGETYP') < 0) {
    added.push(stringCard('IMAGETYP', IMAGETYP[fix.frameType], 'Type of frame, as Nebulis files it'));
  }
  const fits = added.slice(0, room);
  if (fits.length > 0) { cards.push(...fits); changed = true; }
  if (!changed) return null;

  const checksum = indexOf('CHECKSUM');
  if (checksum >= 0) cards[checksum] = 'COMMENT CHECKSUM left out: Nebulis edited this header (FILTER, IMAGETYP)'.padEnd(CARD);

  const out = Buffer.alloc(headerBytes, ' ', 'latin1');
  out.write(cards.join('') + 'END'.padEnd(CARD), 0, 'latin1');
  return out;
}

async function readHead(abs: string): Promise<Buffer> {
  const file = await fs.promises.open(abs, 'r');
  try {
    const head = Buffer.alloc(MAX_HEADER_BYTES);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/**
 * The fixed header of a file on disk, or null when it is served as it is. Never a synchronous read: the library can
 * be on a network share, and a wedged one must not stop the server. Throws `TimeoutError` when it does not answer.
 */
export async function fixedHeaderOf(abs: string, fix: FitsHeaderFix | null | undefined): Promise<Buffer | null> {
  if (!fix || (!fix.frameType && !fix.filter) || !isPlainFits(abs)) return null;
  try {
    return fixFitsHeader(await withTimeout(readHead(abs), LIBRARY_SERVE_IO_TIMEOUT_MS), fix);
  } catch (err) {
    if (err instanceof TimeoutError) throw err;
    return null;
  }
}

/** The file with its header fixed, as a stream for a ZIP: read only when the archive gets to it. */
export function fixedFitsStream(abs: string, fix: FitsHeaderFix): Readable {
  return Readable.from((async function* () {
    const header = await fixedHeaderOf(abs, fix);
    if (header) yield header;
    yield* fs.createReadStream(abs, { start: header ? header.length : 0 });
  })());
}
