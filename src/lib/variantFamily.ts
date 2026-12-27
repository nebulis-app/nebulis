import type { AstroObject } from '../types';

type Grouped = Pick<AstroObject, 'id' | 'variants'>;

/**
 * One object can be stored in several folders: M42 and its mosaic, or a night shot under another name. The server folds
 * them into one library entry (`variants`), and everything that counts objects or lists an object's nights has to do
 * the same, or two pages give two answers.
 */

/** Every folder id that belongs to the object, the object itself first. Just the id while the library is unknown. */
export function familyIds(objects: readonly Grouped[] | undefined, objectId: string): string[] {
  const base = objects?.find(o => o.id === objectId || o.variants?.some(v => v.objectId === objectId));
  return base ? [base.id, ...(base.variants ?? []).map(v => v.objectId)] : [objectId];
}

/** Folder id to the id of the object it is shown under. An id the library does not list stands for itself. */
export function baseIdLookup(objects: readonly Grouped[] | undefined): (objectId: string) => string {
  const base = new Map<string, string>();
  for (const o of objects ?? []) for (const v of o.variants ?? []) base.set(v.objectId, o.id);
  return id => base.get(id) ?? id;
}
