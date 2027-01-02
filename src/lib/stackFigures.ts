/**
 * Frames and integration time for the run card and the picture overlay. While this server follows a run, only the telescope's own stack
 * count is shown: the share's total covers every frame of the target tonight, earlier runs included, so before the first count it read
 * minutes or hours over. Imaging started elsewhere has no stack count here, and the share is what there is.
 */
export function stackFigures({ running, stacked, exposureS, session }: {
  running: boolean;
  stacked: number | null;
  exposureS: number | null;
  session: { frames: number; integrationS: number } | null;
}): { frames: number | null; integrationS: number | null } {
  if (stacked !== null && exposureS !== null) return { frames: stacked, integrationS: stacked * exposureS };
  if (running) return { frames: stacked, integrationS: null };
  return { frames: session?.frames ?? null, integrationS: session?.integrationS ?? null };
}
