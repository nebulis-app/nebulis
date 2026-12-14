import { describe, it, expect } from 'vitest';
import {
  imagedOfCatalog, newBookHref, parseBookStart,
  DEFAULT_PRINT_SHOP, blankPagesToAdd, parsePrintShop, printShopToParams, printedDpi, sheetOf,
  appendIds, bookIndex, catalogPrefix, firstNights, nightYears, objectsOfYear, orderBookObjects, paginate, paragraphs, startPages,
} from '../../src/lib/book';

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
    expect(shop).toEqual({ bleedMm: 3, marks: true, even: true, part: 'inside' });
    expect(printShopToParams(shop).toString()).toBe('bleed=3&marks=1&even=1&part=inside');
    expect(printShopToParams(DEFAULT_PRINT_SHOP).toString()).toBe('');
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
    expect(href.startsWith('/catalogs/books/new?')).toBe(true);
    const start = parseBookStart(new URLSearchParams(href.split('?')[1]));
    expect(start).toEqual({ title: 'Messier', subtitle: undefined, objectIds: ['M 1', 'M,31'], order: 'catalog', coverObjectId: 'M,31' });
  });

  it('leaves a bare address bare, and ignores what it does not know', () => {
    expect(newBookHref({ objectIds: [] })).toBe('/catalogs/books/new');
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
