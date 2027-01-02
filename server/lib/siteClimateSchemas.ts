/** GET /forecast/climate: its query and its answer. The checks at the bottom stop compiling when a type gains a field the schema lacks. */
import { z } from 'zod';
import type { ClimateDay, ClimateMonth, ClimateObjectSummary, ClimateWeek, SiteClimate } from './siteClimate.js';

/** A number in a query. An empty value is refused: read as a number it would be 0. */
const queryNumber = (min: number, max: number) => z.string().regex(/^-?\d{1,3}(\.\d+)?$/).transform(Number).pipe(z.number().min(min).max(max));

export const SiteClimateQuerySchema = z.object({
  siteId: z.string().min(1).optional(),
  maxCloudCover: queryNumber(0, 100).optional(),
  /** Hours. */
  ra: queryNumber(0, 24).optional(),
  /** Degrees. */
  dec: queryNumber(-90, 90).optional(),
}).refine(q => (q.ra === undefined) === (q.dec === undefined), 'ra and dec go together');

const share = z.number().nullable();

const ClimateWeekSchema = z.object({
  week: z.number().int().describe('0 to 51; the last days of the year are in week 51'),
  start: z.string().describe('First day of the week, MM-DD'),
  nights: z.number().int().describe('Nights with enough data, all years together'),
  clearProbability: share.describe('Share of those nights that were clear, 0 to 1'),
  clearHoursMean: share.describe('Clear hours a night in the imaging window'),
  darkHoursMean: share.describe('Length of the imaging window, hours'),
  objectHoursMean: share.optional().describe('With ra and dec: clear hours a night with the object above the minimum altitude'),
});

const ClimateMonthSchema = z.object({
  month: z.number().int().describe('1 to 12'),
  clearNightsMean: share.describe('Clear nights in a mean year'),
  clearNightsMin: share,
  clearNightsMax: share,
  minYear: z.number().int().nullable(),
  maxYear: z.number().int().nullable(),
});

const ClimateDaySchema = z.object({
  day: z.string().describe('MM-DD in a non-leap year'),
  nights: z.number().int(),
  clearProbability: share.describe('Share of clear nights from three days before to three days after, over every year'),
});

const ClimateObjectSchema = z.object({
  hoursPerYear: z.number().describe('Clear hours above the minimum altitude in a mean year'),
  bestStartWeek: z.number().int().nullable(),
  bestEndWeek: z.number().int().nullable().describe('May be before bestStartWeek: the period then runs past the end of the year'),
  bestHours: z.number(),
});

export const SiteClimateResponseSchema = z.object({
  years: z.array(z.number().int()),
  thresholds: z.object({ maxCloudCover: z.number(), minClearHours: z.number() }),
  minAlt: z.number(),
  weeks: z.array(ClimateWeekSchema),
  months: z.array(ClimateMonthSchema),
  days: z.array(ClimateDaySchema),
  clearNightsPerYear: z.number().nullable(),
  object: ClimateObjectSchema.nullable(),
  yearsWithData: z.number().int().describe('Years the statistics rest on. Short of `years` while loading, or after a failed fetch'),
  loading: z.object({ done: z.number().int(), total: z.number().int() }).nullable().describe('Years fetched so far, while they are being fetched'),
  source: z.literal('open-meteo-archive'),
});

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const weekDocumented: [Missing<ClimateWeek, typeof ClimateWeekSchema>] extends [never] ? true : never = true;
const monthDocumented: [Missing<ClimateMonth, typeof ClimateMonthSchema>] extends [never] ? true : never = true;
const dayDocumented: [Missing<ClimateDay, typeof ClimateDaySchema>] extends [never] ? true : never = true;
const objectDocumented: [Missing<ClimateObjectSummary, typeof ClimateObjectSchema>] extends [never] ? true : never = true;
const answerDocumented: [Missing<SiteClimate, typeof SiteClimateResponseSchema>] extends [never] ? true : never = true;
void weekDocumented;
void monthDocumented;
void dayDocumented;
void objectDocumented;
void answerDocumented;
