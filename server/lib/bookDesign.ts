/**
 * How a book looks (books.design): a style, what every object's pages show, what a single object's pages do differently,
 * the cover, and the pages before and after the objects. The browser draws it (src/lib/bookDesign.ts holds the same lists
 * and the styles' starting values); the server only checks and keeps it.
 */
import { z } from 'zod';

export const BOOK_STYLES = ['photo', 'record', 'album'] as const;
/** An object's pages: a picture to the page's edges, the whole picture, one over two pages, a grid, or a picture with the details under it. */
export const BOOK_OBJECT_LAYOUTS = ['page', 'whole', 'spread', 'grid', 'details', 'words'] as const;
export const BOOK_NIGHTS = ['none', 'summary', 'list', 'chart'] as const;
export const BOOK_FACTS = [
  'type', 'constellation', 'magnitude', 'size', 'distance', 'position', 'names', 'integration', 'frames', 'dates', 'telescopes', 'filters',
] as const;
export const BOOK_FRONT_PAGES = ['title', 'dedication', 'introduction', 'contents'] as const;
export const BOOK_BACK_PAGES = ['nights', 'log', 'index', 'equipment', 'author', 'closing', 'colophon'] as const;
export const BOOK_COVER_TITLES = ['below', 'top', 'center', 'bottom'] as const;
export const BOOK_CONTENTS = ['list', 'pictures', 'picturesPlain'] as const;
export const BOOK_SECTIONS = ['none', 'type', 'season', 'constellation'] as const;
export const BOOK_MARGINS = ['normal', 'wide'] as const;
export const BOOK_BLEEDS_MM = [0, 3, 5] as const;
export const BOOK_PRINT_PARTS = ['all', 'cover', 'inside', 'wrap'] as const;
export const BOOK_BINDINGS = ['perfect', 'saddle', 'hardcover'] as const;
export const BookProductionSchema = z.object({
  bleedMm: z.union([z.literal(0), z.literal(3), z.literal(5)]).describe('Bleed outside the trim, in mm'),
  marks: z.boolean().describe('Crop marks in a white band around each sheet'),
  even: z.boolean().describe('Add a blank page when the count is odd'),
  part: z.enum(BOOK_PRINT_PARTS).describe('What one print run holds'),
  spineMm: z.number().min(0).max(80).nullable().describe('Spine width in mm, null for the estimate'),
  binding: z.enum(BOOK_BINDINGS).describe('How the pages are bound'),
});

const each = <T extends readonly [string, ...string[]]>(values: T) =>
  z.array(z.enum(values)).max(values.length).refine(v => new Set(v).size === v.length, 'Listed twice');

/** What an object's pages show. */
const look = {
  layout: z.enum(BOOK_OBJECT_LAYOUTS),
  pictures: z.number().int().min(0).max(12).describe('Pictures of the object, the main one included; 0 for all'),
  arrange: z.enum(['stacked', 'mosaic']).describe('With `details`: the other pictures two to a row, or side by side'),
  captions: z.boolean().describe('The night and time under each picture'),
  compare: z.boolean().describe('One single frame beside the finished picture'),
  opening: z.boolean().describe('The large line under the name'),
  story: z.boolean(),
  facts: each(BOOK_FACTS),
  nights: z.enum(BOOK_NIGHTS),
  moon: z.boolean(),
  weather: z.boolean(),
  notes: z.boolean(),
};

/** Which part of a picture shows, and how it is turned. */
export const BookFrameSchema = z.object({
  x: z.number().min(0).max(100).describe('Where the picture is centered, in percent from the left as shown'),
  y: z.number().min(0).max(100),
  zoom: z.number().min(1).max(4),
  turn: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).describe('Degrees clockwise'),
});

const words = (max: number) => z.string().max(max).nullable().optional();

export const BookObjectDesignSchema = z.object(look).partial().extend({
  name: words(200),
  openingText: words(600).describe('In place of the line worked out from the distance'),
  storyText: words(20000).describe("In place of the catalog's text"),
  frames: z.record(z.string().min(1), BookFrameSchema).optional().describe("By picture (a processed image's id or a stack's library path)"),
  captionTexts: z.record(z.string().min(1), z.string().max(600)).optional(),
});

export const BookDesignSchema = z.object({
  style: z.enum(BOOK_STYLES),
  tint: z.boolean().describe("On a dark book, color each object's pages from its picture's sky"),
  margins: z.enum(BOOK_MARGINS),
  look: z.object(look),
  coverTitle: z.enum(BOOK_COVER_TITLES),
  coverFrame: BookFrameSchema.nullable().optional(),
  coverAuthor: words(200),
  front: each(BOOK_FRONT_PAGES).describe('The pages before the objects, in order; one left out is not printed'),
  back: each(BOOK_BACK_PAGES).describe('The pages after them, in order'),
  contents: z.enum(BOOK_CONTENTS),
  dedication: words(2000),
  authorText: words(5000),
  closingText: words(1000),
  backText: words(2000).describe('Words on the back cover of the cover for binding'),
  spineText: words(200).describe('Words on the spine; empty prints the title'),
  sections: z.enum(BOOK_SECTIONS).describe('Groups the objects, with a page before each group'),
  sectionTitles: z.record(z.string(), z.string().max(200)).optional(),
  production: BookProductionSchema.optional().describe('Print-shop settings saved with the book'),
  objects: z.record(z.string().min(1), BookObjectDesignSchema).describe('By object id: only what differs from `look`'),
});

export type BookDesign = z.infer<typeof BookDesignSchema>;
