/**
 * Wishlist / target queue persistence — SQLite backed.
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import { getCatalogEntry, isShippedCatalogId } from './catalogLookup.js';
import { recordFor } from '../data/dsoCatalogData.js';
import { resolveCanonicalId } from './catalogAliases.js';

// Single source of truth for the priority enum. server/routes/wishlist.ts's
// Zod schemas and openapi.ts's documented enum both derive from this.
export const WISHLIST_PRIORITIES = ['high', 'medium', 'low'] as const;
export type WishlistPriority = (typeof WISHLIST_PRIORITIES)[number];

export interface WishlistItem {
  id: string;
  objectId: string;
  name: string;
  type: string;
  constellation: string | null;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  priority: WishlistPriority;
  notes: string;
  addedAt: string;
}

// Typed prepared statements — row shape is declared once per statement and
// propagates through `.get()` / `.all()`. SQL trust boundary: column types
// are enforced by the CREATE TABLE in db.ts.
const stmts = {
  getAll: db.prepare<[], WishlistItem>('SELECT * FROM wishlist ORDER BY addedAt DESC'),
  getById: db.prepare<[string], WishlistItem>('SELECT * FROM wishlist WHERE id = ?'),
  getByObjectId: db.prepare<[string], WishlistItem>('SELECT * FROM wishlist WHERE objectId = ?'),
  insert: db.prepare(
    `INSERT INTO wishlist (id, objectId, name, type, constellation, magnitude, majorAxisArcmin, priority, notes, addedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  update: db.prepare('UPDATE wishlist SET priority = COALESCE(?, priority), notes = COALESCE(?, notes) WHERE id = ?'),
  delete: db.prepare('DELETE FROM wishlist WHERE id = ?'),
  deleteByObjectId: db.prepare('DELETE FROM wishlist WHERE objectId = ?'),
};

/**
 * A row keeps the catalog values of the day it was added. Answer with the current ones (user edits included, as the
 * object page shows them); an id the catalog does not know keeps its snapshot, under any edit the user made.
 */
function withCatalog(item: WishlistItem): WishlistItem {
  const entry = getCatalogEntry(item.objectId);
  if (!entry) return item;
  const known = isShippedCatalogId(item.objectId);
  // An override-only entry fills its blanks with placeholders ("Unknown", the bare id).
  const name = known || entry.name !== item.objectId ? entry.name : item.name;
  const type = known || entry.type !== 'Unknown' ? entry.type : item.type;
  const record = recordFor(item.objectId) ?? recordFor(resolveCanonicalId(item.objectId));
  return {
    ...item,
    name,
    type,
    constellation: entry.constellation || item.constellation,
    magnitude: known ? entry.magnitude ?? null : entry.magnitude ?? item.magnitude,
    majorAxisArcmin: record ? record.sizeArcmin : item.majorAxisArcmin,
  };
}

export function getAll(): WishlistItem[] {
  return stmts.getAll.all().map(withCatalog);
}

export function getById(id: string): WishlistItem | undefined {
  const row = stmts.getById.get(id);
  return row && withCatalog(row);
}

export function add(data: Omit<WishlistItem, 'id' | 'addedAt'>): WishlistItem {
  // Prevent duplicates
  const existing = stmts.getByObjectId.get(data.objectId);
  if (existing) return withCatalog(existing);

  const item: WishlistItem = {
    ...data,
    id: randomUUID(),
    addedAt: new Date().toISOString(),
  };
  stmts.insert.run(
    item.id, item.objectId, item.name, item.type, item.constellation,
    item.magnitude, item.majorAxisArcmin, item.priority, item.notes, item.addedAt
  );
  return item;
}

export function update(id: string, data: Partial<Pick<WishlistItem, 'priority' | 'notes'>>): WishlistItem | null {
  const existing = stmts.getById.get(id);
  if (!existing) return null;
  stmts.update.run(data.priority ?? null, data.notes ?? null, id);
  return getById(id) ?? null;
}

export function remove(id: string): boolean {
  const result = stmts.delete.run(id);
  return result.changes > 0;
}

export function removeByObjectId(objectId: string): boolean {
  const result = stmts.deleteByObjectId.run(objectId);
  return result.changes > 0;
}
