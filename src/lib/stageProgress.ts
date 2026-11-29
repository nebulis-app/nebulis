/**
 * The numbers shown over the picture while the telescope goes to a target, solves, focuses and stacks: how far it has to go, how far its
 * focuser has moved, when the next frame is due. Pure, so they are tested without a telescope.
 */

/** The angle between two sky positions, in degrees. Right ascension in hours, declination in degrees. */
export function separationDeg(raHours1: number, dec1: number, raHours2: number, dec2: number): number {
  const rad = Math.PI / 180;
  const a1 = raHours1 * 15 * rad;
  const a2 = raHours2 * 15 * rad;
  const d1 = dec1 * rad;
  const d2 = dec2 * rad;
  // The haversine form, which stays exact for the small angles of the last stretch of a slew.
  const h = Math.sin((d2 - d1) / 2) ** 2 + Math.cos(d1) * Math.cos(d2) * Math.sin((a2 - a1) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h))) / rad;
}

/** How far through a slew the mount is, 0 to 1, from the biggest distance seen so far and the distance now. */
export function slewProgress(startDeg: number, nowDeg: number): number {
  if (!(startDeg > 0.05)) return 1;
  return Math.min(1, Math.max(0, 1 - nowDeg / startDeg));
}

/** Where the focuser is along its travel, 0 to 1, or null when it did not say. */
export function focuserFraction(position: number | null | undefined, max: number | null | undefined): number | null {
  if (position == null || max == null || max <= 0) return null;
  return Math.min(1, Math.max(0, position / max));
}

/**
 * Seconds until the next frame, and how far through the exposure it is, from when the stacked count last grew. The telescope reports the
 * count about every 5 s, so the clock is an estimate that corrects itself with each frame; it never goes below 0 or past a full exposure.
 */
export function nextFrame(nowMs: number, lastFrameMs: number | null, exposureS: number | null): { seconds: number; progress: number } | null {
  if (lastFrameMs === null || exposureS === null || exposureS <= 0) return null;
  const elapsed = Math.max(0, (nowMs - lastFrameMs) / 1000);
  const into = elapsed % exposureS;
  return { seconds: Math.max(0, Math.ceil(exposureS - into)), progress: into / exposureS };
}

export type RunStep = 'arm' | 'goto' | 'solve' | 'focus' | 'stack';
export const RUN_STEPS: RunStep[] = ['arm', 'goto', 'solve', 'focus', 'stack'];

/** The step of a run the telescope is on, from what it reports; null when none of them is working. */
export function currentRunStep(input: { stage: 'slewing' | 'solving' | 'focusing' | 'darks' | 'arm' | null; stacking: boolean }): RunStep | null {
  switch (input.stage) {
    case 'arm': return 'arm';
    case 'slewing': return 'goto';
    case 'solving': return 'solve';
    case 'focusing': return 'focus';
    default: return input.stacking ? 'stack' : null;
  }
}
