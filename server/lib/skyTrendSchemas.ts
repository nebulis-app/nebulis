/** The answer of GET /library/sky-background. The checks at the bottom stop compiling when a type gains a field the schema lacks. */
import { z } from 'zod';
import type { SkyTrend, SkyTrendNight, SkyTrendSetup } from './frameAnalysis/skyTrend.js';

const SkyTrendNightSchema = z.object({
  night: z.string().describe('YYYY-MM-DD, the evening the night began'),
  value: z.number().describe('Median sky background in the setup\'s unit: of the moonless frames when the night has enough of them, else of all'),
  frames: z.number().int(),
  moonlessFrames: z.number().int(),
  moonless: z.boolean().describe('The value rests on frames with the Sun 18 degrees down, the Moon set and the target at 30 degrees or more'),
  moonUp: z.number().describe('Share of the frames taken with the Moon up, 0 to 1'),
  moonIllumination: z.number().nullable().describe('Lit fraction, 0 to 1'),
  targetAltitude: z.number().nullable().describe('Median altitude in degrees'),
  magnitudesBrighter: z.number().nullable().describe('Against the setup\'s darkest moonless night; null when it has none'),
});

const SkyTrendSetupSchema = z.object({
  key: z.string(),
  camera: z.string().nullable(),
  focal: z.number().nullable(),
  filter: z.string().nullable(),
  gain: z.number().nullable().describe('Null in electrons, where the gain is taken out'),
  binning: z.number().int(),
  unit: z.enum(['e/s/arcsec2', 'adu/s']),
  nights: z.array(SkyTrendNightSchema),
  darkest: z.object({ night: z.string(), value: z.number() }).nullable(),
  trend: z.object({ magnitudesPerYear: z.number(), nights: z.number().int(), days: z.number().int() }).nullable()
    .describe('Drift of the moonless nights, positive when brighter; null until they span about a year'),
});

export const SkyTrendResponseSchema = z.object({
  setups: z.array(SkyTrendSetupSchema).describe('Most nights first. A sky value compares only within one setup'),
  frames: z.number().int(),
  nights: z.number().int(),
});

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const nightDocumented: [Missing<SkyTrendNight, typeof SkyTrendNightSchema>] extends [never] ? true : never = true;
const setupDocumented: [Missing<SkyTrendSetup, typeof SkyTrendSetupSchema>] extends [never] ? true : never = true;
const trendDocumented: [Missing<SkyTrend, typeof SkyTrendResponseSchema>] extends [never] ? true : never = true;
void nightDocumented;
void setupDocumented;
void trendDocumented;
