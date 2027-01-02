import { z } from 'zod';

/** The fields of POST /library/manual-observations (multipart) that need more than the route's own checks. */
export const ManualObservationBodySchema = z.object({
  existingObjectId: z.string().min(1).optional().describe(
    'Sent by the page of an object that is in the library. The save is refused when that object has since been deleted.',
  ),
});
