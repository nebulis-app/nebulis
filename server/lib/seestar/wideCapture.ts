/**
 * What the wide camera is doing, read from the scope's own state. Its view reports plain `star` mode however it is used, so Star Trails
 * is told apart by the capture type the scope has set for that camera, while the wide view is in its Stack stage.
 */
import type { ScopeTelemetry } from './telemetry.js';

export interface WideRun {
  /** `startrails` when the scope's capture type for that camera says so; `wide` for any other mode that stacks on it. */
  kind: 'startrails' | 'wide';
  /** Seconds since the wide view started, when the scope says. */
  elapsedS: number | null;
}

/** Whether the wide camera's own view is stacking right now, whatever it is stacking. */
export function wideIsStacking(telemetry: Pick<ScopeTelemetry, 'activity'>): boolean {
  const wide = telemetry.activity.secondView;
  return wide?.state === 'working' && (wide.stages.includes('Stack') || wide.fields.stage === 'Stack');
}

export function wideRunOf(telemetry: Pick<ScopeTelemetry, 'activity' | 'settings'>): WideRun | null {
  if (!wideIsStacking(telemetry)) return null;
  const type = telemetry.settings.find(s => s.key === 'second_camera.stack.capt_type')?.value;
  const lapse = telemetry.activity.secondView?.fields.lapse_ms;
  return { kind: type === 'startrails' ? 'startrails' : 'wide', elapsedS: typeof lapse === 'number' ? Math.round(lapse / 1000) : null };
}
