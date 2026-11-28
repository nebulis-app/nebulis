/**
 * Whether the telescope focuses after it goes to a target. One rule for every client: the web page, the iPhone and the Mac each had their
 * own default for the per-run box (the plan box started off on one of them, the web box is a per-browser memory), and a start from a client
 * that says "no" left the telescope soft with nothing on screen to explain it. The setting (Settings, Telescopes) is on unless turned off,
 * and while it is on it decides; the per-run box only matters when it is off.
 */
import { getSettingsData } from '../telescopes.js';

/** True while "Autofocus after going to a target" is on, which is the default. */
export const alwaysAutofocus = (): boolean => getSettingsData().autofocusAfterGoto !== false;

/** What a start or a plan send should do: autofocus when the client asked for it, or when the setting says it always happens. */
export const shouldAutofocus = (requested: boolean): boolean => requested || alwaysAutofocus();
