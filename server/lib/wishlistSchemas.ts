/**
 * Request bodies of the wishlist routes. They live in lib, not in routes/wishlist.ts, so the
 * wire contract (WIRE_REQUEST_SCHEMAS in routes/planner.ts) can register them without one route
 * importing another.
 */
import { z } from 'zod';
import { WISHLIST_PRIORITIES } from './wishlist.js';

export const WishlistPostBodySchema = z.object({
  objectId: z.string().min(1),
  name: z.string().min(1),
  type: z.string().optional(),
  // The client sends an explicit `null` (not just an absent key) for any
  // catalog entry missing these fields — a lot of clusters/nebulae have no
  // recorded magnitude, for instance. `.optional()` alone only tolerates
  // `undefined` and rejects a literal `null` with a 422, which made adding
  // those objects to the wishlist silently fail.
  constellation: z.string().nullable().optional(),
  magnitude: z.number().nullable().optional(),
  majorAxisArcmin: z.number().nullable().optional(),
  priority: z.enum(WISHLIST_PRIORITIES).default('medium'),
  notes: z.string().default(''),
});

export const WishlistPatchBodySchema = z.object({
  priority: z.enum(WISHLIST_PRIORITIES).optional(),
  notes: z.string().optional(),
});
