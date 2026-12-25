import { describe, it, expect } from 'vitest';
import {
  BookPatchBodySchema, BookPostBodySchema, BOOK_INDEXES, BOOK_MAX_OBJECTS, BOOK_ORDERS, BOOK_PAPERS, BOOK_PARTS,
} from '../../server/lib/bookSchemas';
import { BOOK_INDEXES as clientIndexes, BOOK_ORDERS as clientOrders } from '../../src/lib/api/books';
import { PAPERS, STORY_PARTS } from '../../src/lib/objectStory';
import { newDesign } from '../../src/lib/bookDesign';

const OPTIONAL = {
  subtitle: 'Year one',
  introduction: 'First nights.\n\nThen more.',
  coverObjectId: 'obj-1',
  coverImageId: 'img-1',
  objectIds: ['obj-1', 'obj-2'],
  order: 'catalog',
  index: 'catalog',
  paper: 'a5',
  tone: 'dark',
  parts: ['picture', 'work'],
  design: newDesign('photo'),
};

describe('BookPostBodySchema', () => {
  it('accepts a title alone (every other field missing)', () => {
    expect(BookPostBodySchema.safeParse({ title: 'Messier' }).success).toBe(true);
  });

  it('accepts every optional field as null', () => {
    const nulls = Object.fromEntries(Object.keys(OPTIONAL).map(k => [k, null]));
    expect(BookPostBodySchema.safeParse({ title: 'Messier', ...nulls }).success).toBe(true);
  });

  it('accepts every optional field set', () => {
    const parsed = BookPostBodySchema.safeParse({ title: 'Messier', ...OPTIONAL });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ title: 'Messier', ...OPTIONAL });
  });

  it('refuses a missing or blank title', () => {
    expect(BookPostBodySchema.safeParse({}).success).toBe(false);
    expect(BookPostBodySchema.safeParse({ title: '   ' }).success).toBe(false);
    expect(BookPostBodySchema.safeParse({ title: null }).success).toBe(false);
  });

  it('refuses values outside their lists', () => {
    expect(BookPostBodySchema.safeParse({ title: 'x', order: 'random' }).success).toBe(false);
    expect(BookPostBodySchema.safeParse({ title: 'x', paper: 'a3' }).success).toBe(false);
    expect(BookPostBodySchema.safeParse({ title: 'x', parts: ['cover'] }).success).toBe(false);
    expect(BookPostBodySchema.safeParse({ title: 'x', objectIds: Array.from({ length: BOOK_MAX_OBJECTS + 1 }, (_, i) => `o${i}`) }).success).toBe(false);
  });
});

describe('BookPatchBodySchema', () => {
  it('accepts an empty body, every field null, and every field set', () => {
    expect(BookPatchBodySchema.safeParse({}).success).toBe(true);
    const nulls = Object.fromEntries(Object.keys(OPTIONAL).map(k => [k, null]));
    expect(BookPatchBodySchema.safeParse(nulls).success).toBe(true);
    expect(BookPatchBodySchema.safeParse({ title: 'New', ...OPTIONAL }).success).toBe(true);
  });

  it('refuses a null or blank title (a book always has one)', () => {
    expect(BookPatchBodySchema.safeParse({ title: null }).success).toBe(false);
    expect(BookPatchBodySchema.safeParse({ title: '' }).success).toBe(false);
  });
});

describe('the values the web offers', () => {
  it('are the ones the server accepts', () => {
    expect(clientOrders).toEqual(BOOK_ORDERS);
    expect(clientIndexes).toEqual(BOOK_INDEXES);
    expect(STORY_PARTS).toEqual(BOOK_PARTS);
    expect(PAPERS.map(p => p.id)).toEqual(BOOK_PAPERS);
  });
});
