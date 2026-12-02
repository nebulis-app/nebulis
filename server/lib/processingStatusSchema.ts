import { z } from 'zod';
import { PROCESSING_STATUSES } from './library/objects.js';

/** Body of PUT /library/objects/:id/processing-status. The Mac app sends it too, so it is held by the wire contract. */
export const ProcessingStatusBodySchema = z.object({
  status: z.enum(PROCESSING_STATUSES),
});
