import { isSameName } from '../../lib/sameName';
import type { AstroObject } from '../../types';

/** "M106 · Galaxy": what the object is, without repeating a name already shown or saying "Unknown". */
export function objectAbout(object: AstroObject | undefined, ...shown: string[]): string {
  const id = object?.catalogId;
  return [
    id && !shown.some(name => isSameName(id, name)) ? id : '',
    object?.type,
  ].filter(part => part && part !== 'Unknown').join(' · ');
}
