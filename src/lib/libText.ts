/**
 * Text written by plain functions in src/lib (and other code with no hook to call), from the `lib` group of
 * common.json. A component re-renders when the language changes, so a value read during a render stays current:
 * call these inside a function, never at module load.
 *
 * tests/frontend/i18nKeys.test.ts checks every literal key passed here.
 */
import i18n from '../i18n';

export function libText(key: string, values: Record<string, unknown> = {}): string {
  return i18n.t(`lib.${key}`, { ns: 'common', ...values });
}

/** Why an import left files out. The server sends its English wording as `label`, which covers a reason newer than this page. */
export function skipReasonText(skip: { reason: string; label: string }): string {
  return i18n.t(`skippedNotice.reasons.${skip.reason}`, { ns: 'library', defaultValue: skip.label });
}
