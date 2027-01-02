/** GET /forecast/verification: its query and its answer. The checks at the bottom stop compiling when a type gains a field the schema lacks. */
import { z } from 'zod';
import { VERIFICATION_MODELS, type ForecastVerification, type ModelScore, type VerifiedHour, type VerifiedNight } from './forecastVerification.js';

export const ForecastVerificationQuerySchema = z.object({
  siteId: z.string().min(1).optional(),
  /** Text in a query. An empty value is refused: read as a number it would be 0, and every forecast would count as cloudy. */
  maxCloudCover: z.string().regex(/^\d{1,3}(\.\d+)?$/).transform(Number).pipe(z.number().min(0).max(100)).optional(),
  night: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const ModelIdSchema = z.enum(VERIFICATION_MODELS);

const VerifiedHourSchema = z.object({
  hour: z.string().describe('UTC, YYYY-MM-DDTHH:00Z'),
  frames: z.number().int(),
  cloudyFrames: z.number().int().describe('Frames flagged clouds by Frame Analysis'),
  cloudy: z.boolean().describe('At least half of the hour\'s frames flagged clouds'),
  forecasts: z.partialRecord(ModelIdSchema, z.number().nullable()).describe('Day-ahead cloud cover in percent, by model id'),
});

const VerifiedNightSchema = z.object({ night: z.string(), hours: z.array(VerifiedHourSchema) });

const ModelScoreSchema = z.object({
  model: ModelIdSchema,
  hours: z.number().int(),
  nights: z.number().int(),
  hits: z.number().int().describe('Forecast cloudy, frames cloudy'),
  correctClear: z.number().int().describe('Forecast clear, frames clear'),
  misses: z.number().int().describe('Forecast clear, frames cloudy'),
  falseAlarms: z.number().int().describe('Forecast cloudy, frames clear'),
  accuracy: z.number().nullable().describe('Share of hours right, 0 to 1'),
  skill: z.number().nullable().describe('Balanced accuracy, 0.5 for no skill; null until there is enough to judge'),
  sameAs: ModelIdSchema.nullable().describe('For best_match: the model it is at this site'),
  meanCloudWhenCloudy: z.number().nullable(),
  meanCloudWhenClear: z.number().nullable(),
});

export const ForecastVerificationResponseSchema = z.object({
  maxCloudCover: z.number().describe('A forecast above this cloud cover (percent) counts as cloudy'),
  models: z.array(ModelScoreSchema),
  best: ModelIdSchema.nullable().describe('The model clearly ahead of the others, best_match left out; null while none is. `nebulis` is the average the forecast shows.'),
  nights: z.number().int().describe('Nights with hours to check'),
  night: VerifiedNightSchema.nullable().describe('The hours of the night asked for, or null'),
  nightsBeforeArchive: z.number().int().describe('Imaged nights before 2024, when the archive starts'),
  hours: z.number().int(),
  cloudyHours: z.number().int(),
  loading: z.object({ done: z.number().int(), total: z.number().int() }).nullable().describe('Days of past forecasts fetched so far, while they are being fetched'),
  fetchFailed: z.boolean().describe('The last try to fetch past forecasts failed; it is tried again half an hour later'),
  source: z.literal('open-meteo-previous-runs'),
});

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const hourDocumented: [Missing<VerifiedHour, typeof VerifiedHourSchema>] extends [never] ? true : never = true;
const nightDocumented: [Missing<VerifiedNight, typeof VerifiedNightSchema>] extends [never] ? true : never = true;
const modelDocumented: [Missing<ModelScore, typeof ModelScoreSchema>] extends [never] ? true : never = true;
const answerDocumented: [Missing<ForecastVerification, typeof ForecastVerificationResponseSchema>] extends [never] ? true : never = true;
void hourDocumented;
void nightDocumented;
void modelDocumented;
void answerDocumented;
