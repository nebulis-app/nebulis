/**
 * The Milky Way, by hand.
 *
 * The Seestar's wide camera writes a `MilkyWay_sub` folder, and other sources or a person's own folders can
 * name an object "MilkyWay" too. That is not a catalog target, so the name went to Wikipedia as a search term,
 * and Wikipedia redirects the title `MilkyWay` to the manga "Kirarin Revolution". The description, the link
 * and the cover picture all came from that article.
 *
 * An object whose name reads "Milky Way" therefore gets a description, a link and a picture that ship with
 * the app, and never goes to Wikipedia for them. The picture is only the default: choosing another one in the
 * gallery picker or the picture editor stands, like it does for every other object.
 *
 * Pure on purpose (no database, no paths), so both the enrichment code and the cache code can import it.
 * "Seestar Milky Way", the wide-camera object, is a different id and has its own curated text.
 */
import { MILKY_WAY_JPEG_BASE64 } from '../data/milkyWayImage.js';

/** Letters only, lower case, so "MilkyWay", "Milky Way" and "milky_way" are one name. */
const NAME_KEYS: ReadonlySet<string> = new Set(['milkyway', 'themilkyway', 'milkywaygalaxy']);

export function isMilkyWayName(nameOrId: string): boolean {
  return NAME_KEYS.has(nameOrId.toLowerCase().replace(/[^a-z]/g, ''));
}

export const MILKY_WAY_DESCRIPTION =
  'The Milky Way is the galaxy that contains our Solar System. From Earth it shows as a hazy band of light '
  + 'across the night sky, made of billions of stars and dark dust lanes too far away to tell apart by eye. '
  + 'The brightest part lies toward the galactic center in Sagittarius and is best placed for imaging in summer.';

export const MILKY_WAY_WIKI_URL = 'https://en.wikipedia.org/wiki/Milky_Way';

/** The bundled picture (credit in CREDITS.md). Decoded once, on first use. */
let picture: Buffer | null = null;
export function milkyWayPicture(): Buffer {
  picture ??= Buffer.from(MILKY_WAY_JPEG_BASE64, 'base64');
  return picture;
}
