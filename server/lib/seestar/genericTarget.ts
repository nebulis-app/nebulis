/**
 * Names the telescope gives a view it was not told a target for, such as
 * "Target" while its own pipeline is still opening. They say nothing about what
 * is under the mount, so the nearest catalog object is used instead.
 *
 * One list for every reader that has to make that call: the telescope's share
 * (`nowImaging.ts`) and a run adopted after a restart (`imagingService.ts`).
 * They had drifted, and an adopted stack called "Custom" kept the placeholder.
 */
const GENERIC_TARGET_NAMES = new Set(['', 'unknown', 'none', 'custom', 'untitled', 'target']);

export function isGenericTargetName(name: string | null | undefined): boolean {
  return GENERIC_TARGET_NAMES.has((name ?? '').trim().toLowerCase());
}
