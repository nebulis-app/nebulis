import { startNativeImaging, type NativeImagingState } from '../../lib/api/seestarControl';
import type { PlannerTarget } from '../../lib/api/planner';
import { bandForObjectType } from '../../lib/filterBands';
import { storedNativeSettings } from './nativeImagingOptions';
import type { ImageNowMosaic } from './ControlObjectModal';

/** "Image now" from a list or a popup: a run with the saved exposure and options, on this object. */
export function imageTargetNow(id: string, target: PlannerTarget, mosaic?: ImageNowMosaic): Promise<NativeImagingState> {
  const { exposure, options } = storedNativeSettings();
  // The LP filter follows the object's kind, exactly as the mission card does; the stored choice is only the fallback.
  const recommended = bandForObjectType(target.type);
  return startNativeImaging(id, {
    target: { name: target.id, ra: target.ra, dec: target.dec },
    exposureS: exposure,
    mosaic: mosaic ? { scale: mosaic.scale, angle: mosaic.angle, starMapAngle: mosaic.starMapAngle } : undefined,
    autofocus: options.autofocus,
    focusGuard: options.focusGuard,
    dewHeater: options.dewHeater,
    lightPollutionFilter: recommended === null ? options.lightPollution : recommended === 'narrowband',
  });
}
