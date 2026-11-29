/**
 * The Sun, Moon and planets: bright discs with no star field to measure. Deep sky tools (sub-frame grading, suggested
 * integration goals) do not apply to them. Comets, asteroids and dwarf planets are not here: they are shot against
 * stars.
 *
 * The browser has the same rule in `src/lib/solarObject.ts` and the Mac app in `Services/Imaging/FrameReviewStore.swift` (`DiscTarget`). Change them
 * together; `tests/backend/discTargets.test.ts` holds this one and the browser's to one list.
 */
/** Names and folder names the Sun, Moon and planets are filed under, as letters only. */
const DISC_TARGET_KEYS = new Set([
  'sun', 'thesun', 'sol', 'solar',
  'moon', 'themoon', 'luna', 'lunar',
  'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'planetary',
]);

export function isDiscTarget(objectId: string): boolean {
  // The telescope's capture-mode folders count with their target: "lunar_video" is the Moon.
  const name = objectId.toLowerCase().replace(/_(photo|video)s?$/, '');
  return DISC_TARGET_KEYS.has(name.replace(/[^a-z]/g, ''));
}
