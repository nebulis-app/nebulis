/**
 * The bodies of the Moon, Sun and planet view's controls (`POST .../control/native/planet/...`). They live here, not in the route file, so
 * `tests/backend/wireContract.test.ts` can check what each app's real encoder produces against them. `raw` is optional because Swift leaves
 * a nil out of the JSON instead of sending null.
 */
import { z } from 'zod';

export const planetCorrectionBody = z.object({ on: z.boolean() });
export const planetZoomBody = z.object({ scale: z.number() });
export const planetRecordingBody = z.object({ action: z.enum(['start', 'stop']), raw: z.boolean().optional() });
