/** What a book's pages show and in what order (lib/bookDesign.ts, lib/bookPlan.ts), and the marks on its nights chart. */
import { describe, it, expect } from 'vitest';
import * as client from '../../src/lib/bookDesign';
import * as server from '../../server/lib/bookDesign';
import { BOOK_STYLES, designOf, isWholeFrame, lightAge, lookOf, moved, newDesign, withObject, withStyle } from '../../src/lib/bookDesign';
import { backPages, bookIssues, frontPages, gridRows, groupObjects, objectPieces, placePieces, sectionOf, type PlannedObject } from '../../src/lib/bookPlan';
import { coverDpi, layoutDpi } from '../../src/lib/book';
import { moonPhases, nightsAxis } from '../../src/lib/nightsAxis';
import { skyTint } from '../../src/hooks/usePictureTints';
import { PAPERS, type StoryPicture } from '../../src/lib/objectStory';

const picture = (id: string) => ({ id, path: id, url: id, kind: 'stack', date: null, addedAt: null }) as StoryPicture;
const pictures = (n: number) => ({ main: picture('p0'), extras: Array.from({ length: n - 1 }, (_, i) => picture(`p${i + 1}`)) });
const a4 = PAPERS.find(p => p.id === 'a4')!;
const LEGACY = { design: null, parts: ['picture', 'about', 'work', 'notes'] as const, picturesPerObject: 4, pictureLayout: 'mosaic' as const, chapterLayout: 'detailed' as const };

describe('a design', () => {
  it('has the same choices on the server', () => {
    for (const list of ['BOOK_STYLES', 'BOOK_OBJECT_LAYOUTS', 'BOOK_NIGHTS', 'BOOK_FACTS', 'BOOK_FRONT_PAGES', 'BOOK_BACK_PAGES', 'BOOK_COVER_TITLES', 'BOOK_CONTENTS', 'BOOK_SECTIONS', 'BOOK_MARGINS', 'BOOK_BLEEDS_MM', 'BOOK_PRINT_PARTS', 'BOOK_BINDINGS'] as const) {
      expect(client[list], list).toEqual(server[list]);
    }
  });

  it.each(BOOK_STYLES)('of the %s style is one the server takes', style => {
    expect(server.BookDesignSchema.safeParse(newDesign(style)).success).toBe(true);
  });

  it('starts a photo book with print bleed and another style without it', () => {
    expect(newDesign('photo').production).toMatchObject({ bleedMm: 3, binding: 'perfect', part: 'all' });
    expect(newDesign('record').production).toMatchObject({ bleedMm: 0, binding: 'perfect', part: 'all' });
  });

  it('keeps the look of a book saved before designs', () => {
    const d = designOf({ ...LEGACY, parts: [...LEGACY.parts] });
    expect(d).toMatchObject({ style: 'record', tint: false, margins: 'normal', coverTitle: 'below', front: ['title', 'contents', 'introduction'], back: ['index', 'colophon'] });
    expect(d.look).toMatchObject({ layout: 'details', pictures: 4, arrange: 'mosaic', story: true, nights: 'list', moon: false, weather: false, notes: true });
    expect(designOf({ ...LEGACY, parts: ['about'] }).look).toMatchObject({ layout: 'words', nights: 'none', notes: false });
    expect(designOf({ ...LEGACY, parts: ['picture'], chapterLayout: 'picture' }).look.layout).toBe('whole');
  });

  it('changes one object only, and drops it once nothing differs', () => {
    const d = withObject(newDesign('photo'), 'M31', { layout: 'grid', captions: false });
    expect(lookOf(d, 'M31')).toMatchObject({ layout: 'grid', captions: false, story: true });
    expect(lookOf(d, 'M42').layout).toBe('page');
    const back = withObject(d, 'M31', { layout: undefined, captions: undefined });
    expect(back.objects).toEqual({});
  });

  it('keeps words, crops and sections when the style changes', () => {
    const d = { ...withObject(newDesign('photo'), 'M31', { storyText: 'Mine' }), coverAuthor: 'A. Stargazer', sections: 'season' as const };
    expect(withStyle(d, 'album')).toMatchObject({ style: 'album', coverAuthor: 'A. Stargazer', sections: 'season', objects: { M31: { storyText: 'Mine' } }, look: { layout: 'grid' } });
  });

  it('moves a page one place, and never off the end', () => {
    expect(moved(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });

  it('says when the light set out only as closely as the distance is known', () => {
    expect(lightAge(1344, 2026)).toEqual({ kind: 'year', year: 680 });
    expect(lightAge(5700, 2026)).toEqual({ kind: 'years', years: 5700 });
    expect(lightAge(2_537_000, 2026)).toEqual({ kind: 'millions', millions: 2.5 });
    expect(lightAge(null, 2026)).toBeNull();
    expect(lightAge(0.00001, 2026)).toBeNull();
  });

  it('knows an uncropped picture', () => {
    expect(isWholeFrame({ x: 50, y: 50, zoom: 1, turn: 0 })).toBe(true);
    expect(isWholeFrame({ x: 50, y: 50, zoom: 1, turn: 90 })).toBe(false);
  });
});

describe('the pages of an object', () => {
  const kinds = (d: client.BookDesign, n = 1, frame = false) => objectPieces(d, 'M31', pictures(n), frame).map(p => p.kind);
  const look = (patch: Partial<client.BookLook>) => { const d = newDesign('photo'); return { ...d, look: { ...d.look, ...patch } }; };

  it('follow the layout', () => {
    expect(kinds(look({ layout: 'page' }))).toEqual(['picture', 'text']);
    expect(kinds(look({ layout: 'spread' }))).toEqual(['picture', 'picture', 'text']);
    expect(kinds(look({ layout: 'page', pictures: 0 }), 6)).toEqual(['picture', 'text', 'grid', 'grid']);
    expect(kinds(look({ layout: 'grid' }), 5)).toEqual(['grid', 'grid', 'text']);
    expect(kinds(look({ layout: 'details' }))).toEqual(['details']);
    expect(kinds(look({ layout: 'words' }))).toEqual(['details']);
  });

  it('name the picture itself when there is no page of words', () => {
    const d = look({ opening: false, story: false, facts: [] });
    expect(objectPieces(d, 'M31', pictures(1), false)).toMatchObject([{ kind: 'picture', named: true, key: 'M31' }]);
  });

  it('add one frame beside the finished picture only when there is a frame', () => {
    expect(kinds(look({ compare: true }))).not.toContain('compare');
    expect(kinds(look({ compare: true }), 1, true)).toContain('compare');
  });

  it('without a picture are words alone', () => {
    expect(objectPieces(newDesign('photo'), 'M31', { main: null, extras: [] }, false).map(p => p.kind)).toEqual(['details']);
  });
});

describe('putting the pages in order', () => {
  const plan = (d: client.BookDesign, ids: string[], group: string | null = null): PlannedObject[] =>
    ids.map(id => ({ id, group, pieces: objectPieces(d, id, pictures(1), false) }));

  it('starts a picture facing its words on a left-hand page', () => {
    const d = newDesign('photo');
    const placed = placePieces(d, [], plan(d, ['M31', 'M42']), [], () => 1, 3);
    expect(placed.map(p => [p.piece.key, p.page])).toEqual([['blank:M31', 3], ['M31', 4], ['M31~1', 5], ['M42', 6], ['M42~1', 7]]);
  });

  it('puts the words first when that lands a two-page picture on the left', () => {
    const d = newDesign('photo');
    d.look.layout = 'spread';
    const placed = placePieces(d, [], plan(d, ['M31']), [], () => 1, 3);
    expect(placed.map(p => [p.piece.kind, p.page])).toEqual([['text', 3], ['picture', 4], ['picture', 5]]);
  });

  it('opens each section with a page and counts its objects', () => {
    const d = { ...newDesign('record'), sections: 'type' as const };
    const placed = placePieces(d, [], [...plan(d, ['M31', 'M33'], 'galaxies'), ...plan(d, ['M42'], 'nebulae')], [], () => 1, 2);
    expect(placed.map(p => p.piece.key)).toEqual(['section:galaxies', 'M31', 'M33', 'section:nebulae', 'M42']);
    expect(placed[0].piece).toMatchObject({ count: 2 });
  });

  it('leaves out pages with nothing on them', () => {
    const d = { ...newDesign('photo'), dedication: ' ', closingText: null };
    expect(frontPages(d, { hasIntro: false, hasNights: false, hasIndex: false }).map(p => p.key)).toEqual(['title', 'contents']);
    expect(backPages(d, { hasIntro: false, hasNights: false, hasIndex: false }).map(p => p.key)).toEqual(['colophon']);
  });

  it('sorts objects into groups without changing their order inside one', () => {
    expect(sectionOf('type', { type: 'Spiral Galaxy', constellation: 'Andromeda' }, undefined)).toBe('galaxies');
    expect(sectionOf('type', { type: 'Cluster + Nebula', constellation: '' }, undefined)).toBe('nebulae');
    expect(sectionOf('type', { type: 'Globular Cluster', constellation: '' }, undefined)).toBe('clusters');
    expect(sectionOf('season', { type: '', constellation: '' }, '2026-12-20')).toBe('winter');
    expect(sectionOf('season', { type: '', constellation: '' }, '2026-09-01')).toBe('fall');
    expect(sectionOf('season', { type: '', constellation: '' }, undefined)).toBe('other');
    expect(groupObjects([{ n: 1, group: 'a' }, { n: 2, group: 'b' }, { n: 3, group: 'a' }]).map(o => o.n)).toEqual([1, 3, 2]);
  });
});

describe('a grid of pictures', () => {
  it('fits the page and crops nothing', () => {
    for (const aspects of [[0.56], [0.56, 0.56], [1.78, 0.56, 1], [0.56, 0.56, 0.56, 1.5]]) {
      const rows = gridRows(aspects, 186, 270, 4, 7);
      expect(rows.flatMap(r => r.items)).toEqual(aspects.map((_, i) => i));
      const tall = rows.reduce((s, r) => s + r.height + 7, 0) + 4 * (rows.length - 1);
      expect(tall).toBeLessThanOrEqual(270.01);
      for (const r of rows) expect(r.items.reduce((s, i) => s + aspects[i] * r.height, 0) + 4 * (r.items.length - 1)).toBeLessThanOrEqual(186.01);
    }
  });

  it('sets two tall pictures side by side rather than one above the other', () => {
    expect(gridRows([0.56, 0.56], 186, 270, 4).map(r => r.items)).toEqual([[0, 1]]);
  });
});

describe('sharpness on paper', () => {
  const px = { width: 1080, height: 1920 };
  const whole = client.WHOLE_FRAME;
  it('falls with the layout, a crop and a turn', () => {
    const page = layoutDpi(px, a4, 'page', whole)!;
    expect(layoutDpi(px, a4, 'spread', whole)!).toBeLessThan(page);
    expect(layoutDpi(px, a4, 'page', { ...whole, zoom: 2 })).toBe(Math.round(page / 2));
    expect(layoutDpi(px, a4, 'page', { ...whole, turn: 90 })!).toBeLessThan(page);
    expect(layoutDpi(px, a4, 'grid', whole)).toBeNull();
    expect(coverDpi(px, a4, 'bottom', whole)).toBeLessThanOrEqual(coverDpi(px, a4, 'below', whole));
  });
});

describe('the print check', () => {
  const check = (title: string, printedPages: number, bleedMm = 3) => {
    const d = newDesign('photo');
    const objects = [{ id: 'M31', group: null, pieces: objectPieces(d, 'M31', pictures(1), false) }];
    return bookIssues({ design: d, title, defaultTitle: 'My book', placed: placePieces(d, [], objects, [], () => 1, 2), nameOf: id => id, bleedMm, printedPages }).map(i => i.kind);
  };
  it('finds a missing title, too few pages, an odd count and a missing bleed', () => {
    expect(check('Winter', 24)).toEqual([]);
    expect(check('My book', 24)).toEqual(['title']);
    expect(check('Winter', 9)).toEqual(['fewPages', 'oddPages']);
    expect(check('Winter', 24, 0)).toEqual(['bleed']);
  });

  it('asks for a bleed on a dark book even when no picture runs to the page edge', () => {
    const d = newDesign('record');
    d.look = { ...d.look, layout: 'words', facts: [] };
    const objects = [{ id: 'M31', group: null, pieces: objectPieces(d, 'M31', { main: null, extras: [] }, false) }];
    const kinds = bookIssues({
      design: d, title: 'Winter', defaultTitle: 'My book', placed: placePieces(d, [], objects, [], () => 1, 2),
      nameOf: id => id, bleedMm: 0, printedPages: 24, dark: true,
    }).map(i => i.kind);
    expect(kinds).toContain('bleed');
  });
});

describe('the nights chart', () => {
  it('marks months for a season and years for a long run', () => {
    const season = nightsAxis(['2026-10-05', '2026-12-20'])!;
    expect(season.by).toBe('month');
    expect(season.marks.map(m => m.month)).toEqual([10, 11]);
    expect(nightsAxis(['2022-01-05', '2026-12-20'])!.by).toBe('year');
    expect(nightsAxis([])).toBeNull();
  });

  it('gives a single night a month of room', () => {
    const one = nightsAxis(['2026-10-05'])!;
    expect(one.to - one.from).toBeGreaterThanOrEqual(30);
  });

  it('finds the full Moon of December 2026 within a day', () => {
    // Full Moon: 2026-12-24 01:28 UTC.
    const day = Date.UTC(2026, 11, 24) / 86_400_000;
    const full = moonPhases({ from: day - 10, to: day + 10 }).filter(p => p.full);
    expect(full).toHaveLength(1);
    expect(Math.abs(full[0].day - day)).toBeLessThanOrEqual(1);
  });
});

describe('the page color from a picture', () => {
  it('stays dark, keeps a hint of the sky, and copes with black', () => {
    const fill = (r: number, g: number, b: number) => new Uint8ClampedArray(Array.from({ length: 100 }, () => [r, g, b, 255]).flat());
    expect(skyTint(fill(0, 0, 0))).toBe('rgb(17 16 18)');
    const [r, , b] = skyTint(fill(30, 20, 40)).match(/\d+/g)!.map(Number);
    expect(b).toBeGreaterThan(r);
    expect(Math.max(r, b)).toBeLessThan(30);
  });
});
