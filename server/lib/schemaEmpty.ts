import { z } from 'zod';

/**
 * An optional request field that the apps may send empty: depending on the app and its model, an empty field
 * arrives as null or not at all, and both must be accepted. `.nullable().optional()`, with null read as absent,
 * so the handlers see `undefined` either way ("not given": nothing changes).
 */
export function emptyable<T extends z.ZodType>(schema: T) {
  return schema.nullable().optional().transform((v): z.output<T> | undefined => (v === null ? undefined : v));
}
