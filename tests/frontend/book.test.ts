import { describe, it, expect } from 'vitest';
import { withoutShortStacks,
  imagedOfCatalog, newBookHref, parseBookStart,
  DEFAULT_PRINT_SHOP, blankPagesToAdd, parsePrintShop, printShopToParams, printedDpi, sheetOf, estimateSpineMm, wrapSheetOf,
  appendIds, bookIndex, catalogPrefix, firstNights, nightYears, objectsOfYear, orderBookObjects, paginate, paragraphs, startPages, bookStartFromAlbum,
  chapterExtras, mosaicRows, pageBreaks, bookFacts, bookSheets, spreadOf, chapterPictureDpi, coverPictureDpi,
} from '../../src/lib/book';
import { pickStoryPicture } from '../../src/lib/objectStory';

const obj = (id: string, catalogId: string, constellation: string) => ({ id, catalogId, constellation });
const OBJECTS = [obj('a', 'M 101', 'Ursa Major'), obj('b', 'M 31', 'Andromeda'), obj('c', 'NGC 7000', 'Cygnus'), obj('d', 'M 1', 'Taurus')];

describe('orderBookObjects', () => {
  const first = new Map([['a', '2025-03-01'], ['b', '2024-10-02'], ['c', '2025-08-20']]);

  it('keeps the hand order and drops ids no longer in the library', () => {
    expect(orderBookObjects(['c', 'gone', 'a'], OBJECTS, 'manual', first).map(o => o.id)).toEqual(['c', 'a']);
  });

  it('sorts catalog numbers as numbers', () => {
    expect(orderBookObjects(['a', 'b', 'c', 'd'], OBJECTS, 'catalog', first).map(o => o.catalogId)).toEqual(['M 1', 'M 31', 'M 101', 'NGC 7000']);
  });

  it('sorts by first night, objects without one last in hand order', () => {
    expect(orderBookObjects(['d', 'a', 'b', 'c'], OBJECTS, 'date', first).map(o => o.id)).toEqual(['b', 'a', 'c', 'd']);
  });

  it('sorts by constellation, then catalog', () => {
    const more = [...OBJECTS, obj('e', 'M 13', 'Ursa Major'), obj('f', 'X', '')];
    expect(orderBookObjects(['f', 'a', 'e', 'b'], more, 'constellation', first).map(o => o.id)).toEqual(['b', 'e', 'a', 'f']);
  });
});

describe('firstNights', () => {
  it('keeps the earliest date of each object', () => {
    const m = firstNights([{ objectId: 'a', date: '2025-02-01' }, { objectId: 'a', date: '2024-12-01' }, { objectId: 'b', date: '2025-01-01' }]);
    expect(Object.fromEntries(m)).toEqual({ a: '2024-12-01', b: '2025-01-01' });
  });
});

describe('paginate', () => {
  it('counts one page for content that fits, however small', () => {
    expect(paginate([], 0, 100)).toBe(1);
    expect(paginate([{ top: 0, bottom: 90 }], 100, 100)).toBe(1);
  });

  it('lets plain text flow over as many pages as it needs', () => {
    expect(paginate([], 250, 100)).toBe(3);
  });

  it('moves a block that would be cut to the next page, pushing what follows', () => {
    // A 30 px row at 80 would be cut at 100: it moves to 100, and the content ends at 190 + 20 = 210, so 3 pages.
    expect(paginate([{ top: 80, bottom: 110 }], 190, 100)).toBe(3);
    // Without the push, 190 px fit on 2 pages.
    expect(paginate([{ top: 10, bottom: 40 }], 190, 100)).toBe(2);
  });

  it('cuts a block taller than a page like text', () => {
    expect(paginate([{ top: 0, bottom: 250 }], 250, 100)).toBe(3);
  });

  it('pushes each row of a long table in turn', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ top: i * 30, bottom: i * 30 + 30 }));
    // 3 rows fit on a page (90 px): 10 rows take 4 pages.
    expect(paginate(rows, 300, 100)).toBe(4);
  });
});

describe('startPages', () => {
  it('starts each part after the pages of the one before, with at least one page each', () => {
    expect(startPages([1, 3, 0, 2], 2)).toEqual([2, 3, 6, 7]);
  });
});

describe('bookIndex', () => {
  const entries = [
    { id: 'a', name: 'Pinwheel', catalogId: 'M 101', constellation: 'Ursa Major', page: 5 },
    { id: 'b', name: 'Andromeda', catalogId: 'M 31', constellation: 'Andromeda', page: 3 },
    { id: 'c', name: 'North America', catalogId: 'NGC 7000', constellation: 'Cygnus', page: 7 },
    { id: 'e', name: 'Hercules Cluster', catalogId: 'M 13', constellation: 'Hercules', page: 4 },
    { id: 'f', name: 'Mystery', catalogId: '', constellation: null, page: 9 },
  ];

  it('groups by constellation, the unnamed group last', () => {
    expect(bookIndex(entries, 'constellation').map(g => g.key)).toEqual(['Andromeda', 'Cygnus', 'Hercules', 'Ursa Major', '']);
  });

  it('groups by catalog, entries in catalog order', () => {
    const groups = bookIndex(entries, 'catalog');
    expect(groups.map(g => g.key)).toEqual(['M', 'NGC', '']);
    expect(groups[0].entries.map(e => e.catalogId)).toEqual(['M 13', 'M 31', 'M 101']);
  });

  it('has no index when none is asked', () => {
    expect(bookIndex(entries, 'none')).toEqual([]);
  });
});

describe('small helpers', () => {
  it('reads catalog prefixes', () => {
    expect(['M 31', 'NGC7000', 'Sh2-155', 'Sh 2-129', 'IC 1396', '42'].map(catalogPrefix)).toEqual(['M', 'NGC', 'Sh2', 'Sh2', 'IC', '']);
  });

  it('splits the introduction on blank lines', () => {
    expect(paragraphs('One\nstill one.\n\n  Two  \n \nThree')).toEqual(['One\nstill one.', 'Two', 'Three']);
    expect(paragraphs(null)).toEqual([]);
  });

  it('lists years newest first and the objects of a year by first night', () => {
    const obs = [
      { objectId: 'a', date: '2025-03-01' }, { objectId: 'b', date: '2025-01-05' }, { objectId: 'a', date: '2024-11-01' }, { objectId: 'b', date: '2025-09-01' },
    ];
    expect(nightYears(obs)).toEqual(['2025', '2024']);
    expect(objectsOfYear(obs, '2025')).toEqual(['b', 'a']);
  });

  it('appends ids without repeats', () => {
    expect(appendIds(['a', 'b'], ['b', 'c', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('print shop options', () => {
  it('reads and writes them, leaving the defaults out of the address', () => {
    const shop = parsePrintShop(new URLSearchParams('bleed=3&marks=1&even=1&part=inside'));
    expect(shop).toEqual({ bleedMm: 3, marks: true, even: true, part: 'inside', spineMm: null });
    expect(printShopToParams(shop).toString()).toBe('bleed=3&marks=1&even=1&part=inside');
    expect(printShopToParams(DEFAULT_PRINT_SHOP).toString()).toBe('');
  });

  it('reads saved defaults and still lets the address override one', () => {
    const saved = { bleedMm: 3 as const, marks: true, even: false, part: 'all' as const, spineMm: null };
    expect(parsePrintShop(new URLSearchParams(''), saved)).toEqual(saved);
    expect(parsePrintShop(new URLSearchParams('bleed=0&marks=0'), saved)).toEqual({ ...saved, bleedMm: 0, marks: false });
    expect(printShopToParams({ ...saved, bleedMm: 0 }, saved).toString()).toBe('bleed=0');
  });

  it('ignores values it does not know', () => {
    expect(parsePrintShop(new URLSearchParams('bleed=7&marks=yes&part=back'))).toEqual(DEFAULT_PRINT_SHOP);
  });

  it('sizes the sheet: trim, then bleed, then the band for the marks', () => {
    const a5 = { id: 'a5', css: 'A5', widthMm: 148, heightMm: 210 } as const;
    expect(sheetOf(a5, DEFAULT_PRINT_SHOP)).toEqual({ bleed: 0, slug: 0, edge: 0, width: 148, height: 210 });
    expect(sheetOf(a5, { ...DEFAULT_PRINT_SHOP, bleedMm: 3 })).toEqual({ bleed: 3, slug: 0, edge: 3, width: 154, height: 216 });
    expect(sheetOf(a5, { ...DEFAULT_PRINT_SHOP, bleedMm: 3, marks: true })).toEqual({ bleed: 3, slug: 10, edge: 13, width: 174, height: 236 });
  });

  it('adds a blank page only to an odd count, when asked', () => {
    expect(blankPagesToAdd(37, true)).toBe(1);
    expect(blankPagesToAdd(38, true)).toBe(0);
    expect(blankPagesToAdd(37, false)).toBe(0);
  });

  it('gives the printed resolution, limited by the side a cropped picture fills', () => {
    // 3000 px over 254 mm (10 in) = 300 dpi.
    expect(printedDpi(3000, 3000, 254, 254)).toBe(300);
    // A wide picture cropped into a tall box: its height sets the limit.
    expect(printedDpi(6000, 2000, 127, 254)).toBe(200);
    expect(printedDpi(100, 100, 0, 10)).toBe(Infinity);
  });
});

describe('starting a book from elsewhere', () => {
  it('writes and reads the address of a new book', () => {
    const href = newBookHref({ title: 'Messier', objectIds: ['M 1', 'M,31', 'M 1'], order: 'catalog', coverObjectId: 'M,31' });
    expect(href.startsWith('/library/books/new?')).toBe(true);
    const start = parseBookStart(new URLSearchParams(href.split('?')[1]));
    expect(start).toEqual({ title: 'Messier', subtitle: undefined, objectIds: ['M 1', 'M,31'], order: 'catalog', coverObjectId: 'M,31' });
  });

  it('leaves a bare address bare, and ignores what it does not know', () => {
    expect(newBookHref({ objectIds: [] })).toBe('/library/books/new');
    expect(parseBookStart(new URLSearchParams('order=random&cover=X&object=a&title=%20'))).toEqual({
      title: undefined, subtitle: undefined, objectIds: ['a'], order: undefined, coverObjectId: undefined,
    });
  });

  it('takes from a catalog board the objects imaged themselves, once each', () => {
    expect(imagedOfCatalog([
      { isImaged: true, libraryObjectId: 'M42', imagedVia: null },
      { isImaged: true, libraryObjectId: 'M42', imagedVia: [{ objectId: 'M42' }] }, // M43, seen in M42's frame
      { isImaged: false, libraryObjectId: null, imagedVia: null },
      { isImaged: true, libraryObjectId: 'M31', imagedVia: null },
      { isImaged: true, libraryObjectId: 'M31', imagedVia: null },
    ])).toEqual(['M42', 'M31']);
  });
});

describe('a book started from an album', () => {
  const picture = (id: string, objectId: string, kind: 'processed' | 'stacked', path: string) => ({
    id, objectId, kind, path, title: '', url: '', thumbUrl: null, previewUrl: null, uploadedAt: '', objectName: objectId,
  });
  const stackId = 'stack:0123456789abcdef:M42';
  const album = {
    id: 'a1', title: 'Winter', description: '', coverImageId: 'p2', createdAt: 1, updatedAt: 1,
    imageIds: [stackId, 'p2', 'p3'],
    images: [picture('p3', 'M31', 'processed', 'M31/p3.jpg'), picture(stackId, 'M42', 'stacked', 'M42/stack.jpg'), picture('p2', 'M31', 'processed', 'M31/p2.jpg')],
  };

  it('takes objects in album order, once each, with the first picture of each', () => {
    expect(bookStartFromAlbum(album)).toEqual({
      albumId: 'a1', title: 'Winter',
      objectIds: ['M42', 'M31'],
      // A telescope stack is named by its file in a book, not by its album id.
      objectImageIds: { M42: 'M42/stack.jpg', M31: 'p2' },
      // Every picture of each object comes along, in album order, and all of them print.
      objectPictureIds: { M42: ['M42/stack.jpg'], M31: ['p2', 'p3'] },
      picturesPerObject: 0,
      coverObjectId: 'M31', coverImageId: 'p2',
    });
  });

  it('covers with the first picture when the album has no cover of its own', () => {
    expect(bookStartFromAlbum({ ...album, coverImageId: null })).toMatchObject({ coverObjectId: 'M42', coverImageId: 'M42/stack.jpg' });
  });

  it('skips a picture the album names but no longer has', () => {
    expect(bookStartFromAlbum({ ...album, imageIds: ['gone', 'p3'], coverImageId: 'gone' })).toMatchObject({
      objectIds: ['M31'], objectImageIds: { M31: 'p3' }, coverObjectId: 'M31', coverImageId: 'p3',
    });
  });

  it('round-trips through the editor address, but for the picture lists, which travel as history state', () => {
    const start = { ...bookStartFromAlbum(album) };
    delete start.objectPictureIds;
    delete start.picturesPerObject;
    const read = parseBookStart(new URLSearchParams(newBookHref(start).split('?')[1]));
    expect(read).toEqual(start);
  });

  it('ignores picked pictures it cannot read, and ones for objects not in the book', () => {
    const p = new URLSearchParams();
    p.append('object', 'M31');
    p.append('picture', 'not json');
    p.append('picture', JSON.stringify(['M42', 'x']));
    expect(parseBookStart(p).objectImageIds).toBeUndefined();
  });
});

describe('chapterExtras', () => {
  it('prints nothing extra at one picture per object', () => {
    expect(chapterExtras(['a', 'b', 'c'], 'a', undefined, 1)).toEqual([]);
  });
  it('prints every other picture at all', () => {
    expect(chapterExtras(['a', 'b', 'c'], 'a', undefined, 0)).toEqual(['b', 'c']);
  });
  it('keeps to the pictures chosen for the object', () => {
    expect(chapterExtras(['a', 'b', 'c'], 'a', ['a', 'c'], 0)).toEqual(['c']);
  });
  it('counts the main picture in the number, and skips ones that are gone', () => {
    expect(chapterExtras(['a', 'b', 'c', 'd'], 'a', ['a', 'gone', 'c', 'd'], 2)).toEqual(['c']);
  });
  it('keeps the chosen order', () => {
    expect(chapterExtras(['a', 'b', 'c'], 'a', ['c', 'a', 'b'], 0)).toEqual(['c', 'b']);
  });
});

describe('pickStoryPicture', () => {
  const shot = (id: string, path: string) => ({ id, path, url: '/u', kind: 'processed' as const, date: null, addedAt: null });

  it('finds a stack that is now listed as the processed picture made from it', () => {
    const marked = shot('x1', 'M42/stack.jpg');
    expect(pickStoryPicture([shot('other', 'M42/other.jpg'), marked], null, 'M42/stack.jpg')).toBe(marked);
  });
});

describe('mosaicRows', () => {
  const flat = (rows: number[][]) => rows.flat();

  it('keeps every picture once, in order', () => {
    const ratios = [1.5, 0.66, 1, 1.78, 0.75, 1.33, 1, 2];
    expect(flat(mosaicRows(ratios))).toEqual(ratios.map((_, i) => i));
  });

  it('has nothing to lay out for no pictures, and one row for one', () => {
    expect(mosaicRows([])).toEqual([]);
    expect(mosaicRows([1.5])).toEqual([[0]]);
  });

  it('fills rows to about the target, so their heights match', () => {
    const rows = mosaicRows(Array(12).fill(1), 3);
    expect(rows.map(r => r.length)).toEqual([3, 3, 3, 3]);
  });

  it('puts wide pictures in fewer to a row and tall ones in more', () => {
    expect(mosaicRows([2.4, 2.4, 2.4])).toEqual([[0], [1], [2]]);
    expect(mosaicRows([0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6])[0].length).toBeGreaterThanOrEqual(4);
  });

  it('lets only the last row fall short', () => {
    const ratios = [1, 1, 1, 1, 1, 1, 1];
    const rows = mosaicRows(ratios, 3);
    const sums = rows.map(r => r.reduce((s, i) => s + ratios[i], 0));
    expect(sums.slice(0, -1).every(s => s >= 2 && s <= 4)).toBe(true);
  });
});

describe('pageBreaks', () => {
  it('starts the next page at the top of a block that moved there', () => {
    // 100 px pages; a 40 px block at 80 to 120 does not fit, so it opens page 2.
    expect(pageBreaks([{ top: 80, bottom: 120 }], 150, 100)).toEqual([80]);
  });
  it('breaks plain flowing content every page height', () => {
    expect(pageBreaks([], 250, 100)).toEqual([100, 200]);
  });
  it('counts text a little taller than it measures, so a full page of text spills over in time', () => {
    // 95 px of text on a 100 px page: grown by 8% it no longer fits.
    expect(pageBreaks([], 95, 100, 0.08)).toHaveLength(1);
    expect(pageBreaks([], 95, 100)).toHaveLength(0);
  });

  it('counts a picture at its own size: one that fits stays on the page', () => {
    // A 10 px heading, then a picture down to 98 px: only the heading grows, to 10.8, and the picture still ends by 100.
    const blocks = [{ top: 0, bottom: 10 }, { top: 12, bottom: 98, fixed: true }];
    expect(pageBreaks(blocks, 98, 100, 0.08)).toEqual([]);
    // Counted as text it would have been pushed to the next page, leaving one more page.
    expect(pageBreaks([{ top: 0, bottom: 10 }, { top: 12, bottom: 98 }], 98, 100, 0.08)).toEqual([12]);
  });

  it('gives the break of a flowing page back in screen px', () => {
    // 300 px of text grown by 10% fills 330: the first page ends where 100 grown px of it do.
    const [first] = pageBreaks([], 300, 100, 0.1);
    expect(first).toBeCloseTo(100 / 1.1, 3);
  });

  it('agrees with paginate on the count', () => {
    const blocks = [{ top: 0, bottom: 60 }, { top: 70, bottom: 130 }, { top: 140, bottom: 190 }];
    expect(paginate(blocks, 200, 100)).toBe(pageBreaks(blocks, 200, 100).length + 1);
  });
});

describe('bookFacts', () => {
  const obs = (objectId: string, date: string, telescopeId: string | null) => ({ objectId, date, telescopeId });
  it('counts each night once, spans the first to the last, and lists the telescopes by nights used', () => {
    const f = bookFacts(['M31', 'M33'], [
      obs('M31', '2026-10-02', 'a'), obs('M33', '2026-10-02', 'a'), obs('M31', '2026-11-05', 'b'), obs('M33', '2026-12-01', 'a'),
      // Not in the book.
      obs('M42', '2026-12-24', 'c'),
    ]);
    expect(f).toEqual({ objects: 2, nights: 3, first: '2026-10-02', last: '2026-12-01', telescopeIds: ['a', 'b'] });
  });
  it('has no nights for objects never imaged', () => {
    expect(bookFacts(['M31'], [])).toEqual({ objects: 1, nights: 0, first: null, last: null, telescopeIds: [] });
  });
});

describe('printed resolution', () => {
  const a4 = { id: 'a4' as const, css: 'A4', widthMm: 210, heightMm: 297 };
  const tall = { width: 1080, height: 1920 };
  const wide = { width: 1920, height: 1080 };
  it('fits a chapter picture in the text width and the height the layout allows, the side that fills it setting the dpi', () => {
    // Picture first on A4: 182 x 227 mm. Tall is held by its height (1920 px over 227 mm), wide by its width.
    expect(chapterPictureDpi(tall, a4, 'picture')).toBe(215);
    expect(chapterPictureDpi(wide, a4, 'picture')).toBe(268);
    // Detailed: at most 160 mm tall, so the tall one prints smaller and sharper.
    expect(chapterPictureDpi(tall, a4, 'detailed')).toBe(305);
  });
  it('never counts a picture first opener under 96 dpi, as it is never drawn larger than its pixels', () => {
    expect(chapterPictureDpi({ width: 200, height: 150 }, a4, 'picture')).toBe(96);
    expect(chapterPictureDpi({ width: 200, height: 150 }, a4, 'detailed')).toBe(28);
  });
  it('crops the cover picture to fill the page width and 72% of its height', () => {
    expect(coverPictureDpi(tall, a4)).toBe(131);
    expect(coverPictureDpi(wide, a4)).toBe(128);
  });
});

describe('facing pages', () => {
  it('numbers every printed page, the cover first and each part over the pages counted for it', () => {
    const sheets = bookSheets([{ key: 'title', pages: 1 }, { key: 'M42', pages: 2 }, { key: 'index', pages: 0 }], 2, true);
    expect(sheets).toEqual([
      { key: 'cover', k: 0, page: 1 },
      { key: 'title', k: 0, page: 2 },
      { key: 'M42', k: 0, page: 3 },
      { key: 'M42', k: 1, page: 4 },
      // A part not counted yet still takes a page.
      { key: 'index', k: 0, page: 5 },
    ]);
    expect(bookSheets([{ key: 'title', pages: 1 }], 2, false)).toEqual([{ key: 'title', k: 0, page: 2 }]);
  });
  it('opens the book with the cover alone on the right, then even pages on the left', () => {
    expect(spreadOf(1)).toEqual([0, 1]);
    expect(spreadOf(2)).toEqual([2, 3]);
    expect(spreadOf(3)).toEqual([2, 3]);
    expect(spreadOf(10)).toEqual([10, 11]);
  });
});

describe('the cover for binding', () => {
  const a4 = { id: 'a4' as const, css: 'A4', widthMm: 210, heightMm: 297 };
  it('keeps the spine width the printer gives in the address, to a tenth of a mm', () => {
    const shop = parsePrintShop(new URLSearchParams('part=wrap&spine=7.25'));
    expect(shop).toMatchObject({ part: 'wrap', spineMm: 7.3 });
    expect(printShopToParams(shop).toString()).toBe('part=wrap&spine=7.3');
    expect(parsePrintShop(new URLSearchParams('spine=')).spineMm).toBeNull();
    expect(parsePrintShop(new URLSearchParams('spine=-1')).spineMm).toBeNull();
    expect(parsePrintShop(new URLSearchParams('spine=200')).spineMm).toBeNull();
  });
  it('guesses the spine from the inside pages, a tenth of a mm a leaf', () => {
    expect(estimateSpineMm(16)).toBe(0.8);
    expect(estimateSpineMm(17)).toBe(0.9);
    expect(estimateSpineMm(120)).toBe(6);
  });
  it('lays back, spine and front on one sheet, with the bleed and the marks around them', () => {
    expect(wrapSheetOf(a4, { ...DEFAULT_PRINT_SHOP, part: 'wrap' }, 8)).toMatchObject({ width: 428, height: 297, edge: 0 });
    expect(wrapSheetOf(a4, { ...DEFAULT_PRINT_SHOP, part: 'wrap', bleedMm: 3, marks: true }, 8)).toMatchObject({ width: 454, height: 323, edge: 13 });
  });
});

describe('withoutShortStacks', () => {
  it('leaves out a test exposure far shorter than the longest stack, and keeps pictures of unknown length', () => {
    const pictures = [{ id: 'long', stackedSec: 7200 }, { id: 'test', stackedSec: 30 }, { id: 'processed' }, { id: 'unknown', stackedSec: 0 }];
    expect(withoutShortStacks(pictures).map(p => p.id)).toEqual(['long', 'processed', 'unknown']);
  });
});
