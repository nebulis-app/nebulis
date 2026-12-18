/**
 * Writes a float FITS a rectangle at a time. The file is made at its full length first, so several workers can each
 * write their own part of it. Synchronous on purpose: it only runs in the stacking workers and around them.
 */
import fs from 'fs';
import { StackingError, type FitsCard, type Rect } from './types.js';

const BLOCK = 2880;
/** Blank cards left in the header for what is only known at the end (the sky solution). */
const SPARE_CARDS = 16;
const BLANK = ' '.repeat(80);

/** FITS headers are plain ASCII, and a card is 80 bytes: one accented letter written as two would shift every card after it. */
const ascii = (s: string): string => Array.from(s, c => (c >= ' ' && c <= '~' ? c : '?')).join('');

function cardText([key, value, comment]: FitsCard): string {
  if (key === 'HISTORY' || key === 'COMMENT') return ascii(`${key} ${String(value)}`).slice(0, 80).padEnd(80);
  let v: string;
  if (typeof value === 'string') {
    // Short enough that the closing quote always fits on the card, and never cut in the middle of a doubled quote.
    let body = '';
    for (const c of ascii(value)) {
      const next = c === "'" ? "''" : c;
      if (body.length + next.length > 60) break;
      body += next;
    }
    v = `'${body.padEnd(8)}'`.padEnd(20);
  } else if (typeof value === 'boolean') v = (value ? 'T' : 'F').padStart(20);
  else v = (Number.isInteger(value) ? String(value) : value.toExponential(12).toUpperCase()).padStart(20);
  return `${key.padEnd(8)}= ${v}${comment ? ` / ${ascii(comment)}` : ''}`.slice(0, 80).padEnd(80);
}

const failed = (err: unknown): StackingError => {
  if (err instanceof StackingError) return err;
  const code = err instanceof Error && 'code' in err ? err.code : null;
  return new StackingError(code === 'ENOSPC' || code === 'EDQUOT' ? 'noSpace' : 'writeFailed', err instanceof Error ? err.message : String(err));
};

export function createFloatFits(file: string, size: { width: number; height: number; planes: 1 | 3 }, cards: FitsCard[]): void {
  const all: FitsCard[] = [
    ['SIMPLE', true], ['BITPIX', -32], ['NAXIS', size.planes > 1 ? 3 : 2], ['NAXIS1', size.width], ['NAXIS2', size.height],
    ...(size.planes > 1 ? [['NAXIS3', size.planes] satisfies FitsCard] : []),
    ...cards,
  ];
  const text = all.map(cardText).join('') + BLANK.repeat(SPARE_CARDS) + 'END'.padEnd(80);
  const header = Buffer.from(text.padEnd(Math.ceil(text.length / BLOCK) * BLOCK), 'latin1');
  const data = size.width * size.height * size.planes * 4;
  try {
    const fd = fs.openSync(file, 'w');
    try {
      fs.writeSync(fd, header, 0, header.length, 0);
      fs.ftruncateSync(fd, header.length + Math.ceil(data / BLOCK) * BLOCK);
    } finally { fs.closeSync(fd); }
  } catch (err) { throw failed(err); }
}

/** Where END is and where the pixels start, plus the picture's size. */
function layout(fd: number): { end: number; data: number; width: number; height: number } {
  const block = Buffer.alloc(BLOCK);
  let width = 0, height = 0;
  for (let at = 0; fs.readSync(fd, block, 0, BLOCK, at) === BLOCK; at += BLOCK) {
    for (let c = 0; c < BLOCK; c += 80) {
      const key = block.toString('latin1', c, c + 8);
      if (key === 'NAXIS1  ') width = Number(block.toString('latin1', c + 10, c + 30));
      else if (key === 'NAXIS2  ') height = Number(block.toString('latin1', c + 10, c + 30));
      else if (key === 'END     ') return { end: at + c, data: at + BLOCK, width, height };
    }
  }
  throw new StackingError('writeFailed', 'the result has no header');
}

export interface FloatFits { writeRect(plane: number, rect: Rect, data: Float32Array): void; close(): void }

export function openFloatFits(file: string): FloatFits {
  let fd: number;
  let at: ReturnType<typeof layout>;
  try {
    fd = fs.openSync(file, 'r+');
    at = layout(fd);
  } catch (err) { throw failed(err); }
  return {
    writeRect(plane, rect, data) {
      const row = Buffer.alloc(rect.width * 4);
      try {
        for (let y = 0; y < rect.height; y++) {
          for (let x = 0; x < rect.width; x++) row.writeFloatBE(data[y * rect.width + x], x * 4);
          const position = at.data + ((plane * at.height + rect.y + y) * at.width + rect.x) * 4;
          for (let done = 0; done < row.length;) done += fs.writeSync(fd, row, done, row.length - done, position + done);
        }
      } catch (err) { throw failed(err); }
    },
    close() { fs.closeSync(fd); },
  };
}

/** Puts cards in the spare space before END. Throws when they do not fit, leaving the file as it was. */
export function writeCards(file: string, cards: FitsCard[]): void {
  try {
    const fd = fs.openSync(file, 'r+');
    try {
      const { end } = layout(fd);
      const room = Buffer.alloc(SPARE_CARDS * 80);
      fs.readSync(fd, room, 0, room.length, end - room.length);
      const spare = room.toString('latin1');
      let used = 0;
      for (let i = 0; i < SPARE_CARDS; i++) if (spare.slice(i * 80, (i + 1) * 80) !== BLANK) used = i + 1;
      if (cards.length > SPARE_CARDS - used) throw new StackingError('writeFailed', 'no room left in the header');
      const bytes = Buffer.from(cards.map(cardText).join(''), 'latin1');
      fs.writeSync(fd, bytes, 0, bytes.length, end - room.length + used * 80);
    } finally { fs.closeSync(fd); }
  } catch (err) { throw failed(err); }
}
