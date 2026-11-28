/**
 * The one runtime guard the data layer needs. A copy of `isRecord` in server/lib/typeGuards.ts
 * (identical: keep them so), because server/data imports nothing from lib.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
