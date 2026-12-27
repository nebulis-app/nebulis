/** Named copies of a recipe, kept while processing one picture so the owner can try something and come back. */
import { randomUUID } from 'crypto';
import db from '../db.js';
import { RecipeSchema, type Recipe } from './schemas.js';

export interface Snapshot { id: string; imageId: string; name: string; recipe: Recipe; createdAt: string }

/** The most kept for one picture, so the list stays usable. */
export const MAX_SNAPSHOTS = 30;

interface Row { id: string; imageId: string; name: string; recipe: string; createdAt: string }

const stmts = {
  list: db.prepare<[string], Row>('SELECT id, imageId, name, recipe, createdAt FROM imageEditSnapshots WHERE imageId = ? ORDER BY createdAt DESC, rowid DESC'),
  one: db.prepare<[string], Row & { objectId: string }>('SELECT id, imageId, objectId, name, recipe, createdAt FROM imageEditSnapshots WHERE id = ?'),
  add: db.prepare('INSERT INTO imageEditSnapshots (id, imageId, objectId, name, recipe, createdAt) VALUES (?, ?, ?, ?, ?, ?)'),
  remove: db.prepare('DELETE FROM imageEditSnapshots WHERE id = ? AND imageId = ?'),
  count: db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM imageEditSnapshots WHERE imageId = ?'),
};

function read(row: Row): Snapshot | null {
  const recipe = RecipeSchema.safeParse(JSON.parse(row.recipe));
  return recipe.success ? { id: row.id, imageId: row.imageId, name: row.name, recipe: recipe.data, createdAt: row.createdAt } : null;
}

export function listSnapshots(imageId: string): Snapshot[] {
  return stmts.list.all(imageId).map(read).filter((s): s is Snapshot => s !== null);
}

/** One snapshot by id, whichever picture it belongs to (a batch applies one to the others). */
export function getSnapshot(id: string): Snapshot | null {
  const row = stmts.one.get(id);
  return row ? read(row) : null;
}

/** Null when the picture already has the most it can keep. */
export function addSnapshot(imageId: string, objectId: string, name: string, recipe: Recipe): Snapshot | null {
  if ((stmts.count.get(imageId)?.n ?? 0) >= MAX_SNAPSHOTS) return null;
  const snapshot = { id: randomUUID(), imageId, name, recipe, createdAt: new Date().toISOString() };
  stmts.add.run(snapshot.id, imageId, objectId, name, JSON.stringify(recipe), snapshot.createdAt);
  return snapshot;
}

export function deleteSnapshot(imageId: string, id: string): boolean {
  return stmts.remove.run(id, imageId).changes > 0;
}
