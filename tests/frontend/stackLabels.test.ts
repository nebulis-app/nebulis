// @vitest-environment jsdom
// The words a stack's line is made of: which nights it is of, and why it was not made.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import i18n, { loadLanguage } from '../../src/i18n';
import { failureReason, nightsLabel } from '../../src/lib/stackLabels';

const t = i18n.getFixedT(null, 'observations');
const nights = (list: string[]) => nightsLabel(list, i18n.getFixedT(i18n.language, 'observations'), 2026);

beforeAll(async () => { await i18n.changeLanguage('en'); });
afterAll(async () => { await i18n.changeLanguage('en'); });

describe('nightsLabel', () => {
  it('lists up to three nights in date order and counts more', () => {
    expect(nights(['2026-12-07'])).toBe('Dec 7');
    expect(nights(['2026-12-09', '2026-12-07'])).toBe('Dec 7 and 9');
    expect(nights(['2026-12-07', '2026-12-08', '2026-12-09'])).toBe('Dec 7, 8, and 9');
    expect(nights(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'])).toBe('4 nights');
  });

  it('names each month, and the year when it is not this one', () => {
    expect(nights(['2026-11-30', '2026-12-02'])).toBe('Nov 30 and Dec 2');
    expect(nights(['2025-12-07', '2025-12-09'])).toBe('Dec 7 and 9, 2025');
    expect(nights(['2025-12-31', '2026-01-01'])).toBe('Dec 31, 2025 and Jan 1, 2026');
  });

  it.each([
    ['de', '7. und 9. Dez.', '4 Nächte'], ['es', '7 y 9 dic', '4 noches'], ['fr', '7 et 9 déc.', '4 nuits'], ['it', '7 e 9 dic', '4 notti'],
    ['nl', '7 en 9 dec', '4 nachten'], ['pl', '7 i 9 gru', '4 noce'], ['pt', '7 e 9 de dez.', '4 noites'],
  ])('reads naturally in %s', async (language, two, many) => {
    expect(await loadLanguage(language)).toBe(true);
    expect(nights(['2026-12-07', '2026-12-09'])).toBe(two);
    expect(nights(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'])).toBe(many);
    await i18n.changeLanguage('en');
  });
});

describe('failureReason', () => {
  const few = (usable: number, unreadable: number, total: number) => failureReason({ code: 'tooFewFrames', detail: null, frames: { usable, unreadable, total } }, t);

  it('says the files could not be read when that is most of what is missing', () => {
    expect(few(0, 198, 198)).toBe('198 frames could not be read.');
    expect(few(4, 1, 5)).toBe('1 frame could not be read.');
  });

  it('says how many could be used when the rest were read', () => {
    expect(few(3, 0, 28)).toBe('only 3 of 28 frames could be used.');
    expect(few(3, 4, 28)).toBe('only 3 of 28 frames could be used.');
    expect(few(0, 0, 28)).toBe('none of the frames could be used.');
  });

  it('falls back to the code for a run stored without counts', () => {
    expect(failureReason({ code: 'tooFewFrames', detail: '0 of 198' }, t)).toBe('fewer than 5 frames could be used.');
    expect(failureReason({ code: 'noSpace', detail: null }, t)).toBe('the disk ran out of free space.');
  });
});
