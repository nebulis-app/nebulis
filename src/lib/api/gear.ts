import { fetchJSON } from './client';

/** Mirrors server/lib/gear.ts. Only what the app uses so far: a telescope's hardware and its optical configurations' reducers. */
export type GearKind =
  | 'ota' | 'filter' | 'filterWheel' | 'camera' | 'focuser' | 'rotator' | 'lens' | 'reducer' | 'mount' | 'tripod' | 'dewHeater' | 'power' | 'computer' | 'accessory' | 'other';

export interface GearItem {
  id: string;
  kind: GearKind;
  name: string;
  brand: string;
  model: string;
  specs: Record<string, number | string | boolean>;
  telescopeId: string | null;
  notes: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GearItemInput {
  kind: GearKind;
  name: string;
  brand?: string;
  model?: string;
  specs?: Record<string, number | string | boolean>;
  telescopeId?: string | null;
}

export const listGear = () => fetchJSON<GearItem[]>('/gear');
export const createGear = (input: GearItemInput) => fetchJSON<GearItem>('/gear', { method: 'POST', body: JSON.stringify(input) });
export const updateGear = (id: string, patch: Partial<GearItemInput>) =>
  fetchJSON<GearItem>(`/gear/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(patch) });

/** "Antlia 3nm Ha", from the name the owner gave and, when it adds anything, the brand. */
export function gearLabel(item: Pick<GearItem, 'name' | 'brand'>): string {
  return item.brand && !item.name.toLowerCase().includes(item.brand.toLowerCase()) ? `${item.brand} ${item.name}` : item.name;
}
