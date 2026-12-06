/**
 * The "Mark as processed?" offer, made after someone uploads a processed image to an object still marked Processing.
 * The status never changes on its own: an upload can be a draft. Only manual uploads call this, never an import or
 * an image editor save. Each object is asked about once per browser, so a run of drafts is not nagged.
 *
 * It lives outside React because the upload window that triggers it closes as the offer appears.
 */
import type { AstroObject } from '../types';
import { setUiSetting } from './uiSettings';

export interface MarkProcessedOffer {
  objectId: string;
  name: string;
}

const ASKED_KEY = 'nebulis-asked-mark-processed';

let current: MarkProcessedOffer | null = null;
const listeners = new Set<() => void>();

function publish(next: MarkProcessedOffer | null): void {
  current = next;
  for (const listener of listeners) listener();
}

function askedIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(ASKED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Call after a manual upload has succeeded. `loadObjects` must return the library objects as they are now. */
export async function offerMarkProcessed(objectId: string, loadObjects: () => Promise<AstroObject[]>): Promise<void> {
  try {
    const object = (await loadObjects()).find(o => o.id === objectId);
    const asked = askedIds();
    if (!object || object.processingStatus !== 'processing' || asked.includes(objectId)) return;
    try { setUiSetting(ASKED_KEY, JSON.stringify([...asked, objectId])); } catch { /* storage full or off */ }
    publish({ objectId, name: object.name });
  } catch {
    // The upload succeeded; failing to offer a status change must not make it look otherwise.
  }
}

export function dismissMarkProcessed(): void {
  publish(null);
}

export function markProcessedOffer(): MarkProcessedOffer | null {
  return current;
}

export function subscribeMarkProcessed(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
