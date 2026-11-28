/** True for the Sun's library object. Its captures are made in daylight, so pages that say "Nights" say "Days" for it. */
export function isSunObject(objectId: string): boolean {
  const key = objectId.toLowerCase().replace(/[^a-z]/g, '');
  return key === 'sun' || key === 'solar';
}

/** Names and folder names the Sun, Moon and planets are filed under, as letters only. */
const DISC_TARGET_KEYS = new Set([
  'sun', 'thesun', 'sol', 'solar',
  'moon', 'themoon', 'luna', 'lunar',
  'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'planetary',
]);

/**
 * The Sun, Moon and planets: no star field, so no sub-frame grades and no suggested goals. A copy of
 * `server/lib/discTargets.ts`; change them together.
 */
export function isDiscTarget(objectId: string): boolean {
  // The telescope's capture-mode folders count with their target: "lunar_video" is the Moon.
  const name = objectId.toLowerCase().replace(/_(photo|video)s?$/, '');
  return DISC_TARGET_KEYS.has(name.replace(/[^a-z]/g, ''));
}
