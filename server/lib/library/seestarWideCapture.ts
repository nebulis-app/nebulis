/**
 * The Seestar S50 Pro's wide camera writes Star Trails, Milky Way and meteor captures to folders that do not follow the
 * `<Object>` / `<Object>_sub` layout: `Startrails_sub`, `MilkyWay_sub`, `Meteor_sub`, and the finished picture in a main folder.
 * They name no target, so the import folds each family into one shared library object, the way the Dwarf's STARTRAILS folder is.
 *
 * `Startrails_sub` is the scope's working store: its session folders hold the same meteor frames `Meteor_sub` already holds (same
 * names, same sizes, written a moment apart), plus every plain frame when the scope is set to keep them. It is not imported; the
 * result lives in `Startrails` and the meteor frames in `Meteor_sub`.
 */
import db from '../db.js';
import { normalizeObjectId } from '../telescopeFiles.js';
import { resolveCanonicalId } from '../catalogAliases.js';

export interface WideCapture {
  /** Lower-case folder stem the scope uses. */
  key: 'startrails' | 'milkyway' | 'meteor';
  objectName: string;
  objectType: string;
  description: string;
}

export const WIDE_CAPTURES: readonly WideCapture[] = [
  {
    key: 'startrails',
    objectName: 'Seestar Star Trails',
    objectType: 'Star Trails',
    description: 'Star Trails captures from the Seestar wide camera: a series of exposures combined into long arcs of stars as the Earth turns.',
  },
  {
    key: 'milkyway',
    objectName: 'Seestar Milky Way',
    objectType: 'Milky Way',
    description: 'Milky Way captures from the Seestar wide camera: timelapse and continuous frames of the Milky Way over the landscape.',
  },
  {
    key: 'meteor',
    objectName: 'Seestar Meteors',
    objectType: 'Meteors',
    description: 'Frames the Seestar wide camera kept because it detected a meteor in them.',
  },
];

const FOLDER_RE = /^(startrails|milkyway|meteor)(?:[_-]subs?)?$/i;
const SUB_RE = /[_-]subs?$/i;

/** The capture a `MyWorks` folder belongs to, and whether it is to be imported. Null for every other folder. */
export function wideCaptureForFolder(folderName: string): { capture: WideCapture; import: boolean } | null {
  const match = FOLDER_RE.exec(folderName);
  if (!match) return null;
  const key = match[1].toLowerCase();
  const capture = WIDE_CAPTURES.find(c => c.key === key);
  if (!capture) return null;
  return { capture, import: !(key === 'startrails' && SUB_RE.test(folderName)) };
}

export function getWideCaptureObjectId(capture: WideCapture): string {
  return resolveCanonicalId(normalizeObjectId(capture.objectName));
}

/** The shared object's id when `objectId` is one of the wide captures, else null. */
export function wideCaptureForObjectId(objectId: string): WideCapture | null {
  return WIDE_CAPTURES.find(c => getWideCaptureObjectId(c) === objectId) ?? null;
}

/** Writes the curated name, type and description. Safe on every import: it writes the same constants each time. */
export function patchWideCaptureObjectMeta(objectId: string): void {
  const capture = wideCaptureForObjectId(objectId);
  if (!capture) return;
  db.prepare(`UPDATE libraryObjects SET objectName = ?, objectType = ?, constellation = ?, description = ? WHERE objectId = ?`)
    .run(capture.objectName, capture.objectType, '', capture.description, objectId);
}
