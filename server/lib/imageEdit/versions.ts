/** Where an edit keeps the files it made (DATA_DIR/edits/<picture id>), and how they go when the picture does. */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { DATA_DIR } from '../paths.js';

const ROOT = path.join(DATA_DIR, 'edits');

export const versionsDir = (imageId: string): string => path.join(ROOT, imageId.replace(/[^\w-]/g, '_'));

export function removeEdit(imageId: string): void {
  db.prepare('DELETE FROM imageEdits WHERE imageId = ?').run(imageId);
  db.prepare('DELETE FROM imageEditSnapshots WHERE imageId = ?').run(imageId);
  fs.rmSync(versionsDir(imageId), { recursive: true, force: true });
}

/** Removes the files of pictures that are gone, for instance after the library was reset. Each can be as large as a stack. */
export function sweepEdits(): void {
  if (!fs.existsSync(ROOT)) return;
  const known = db.prepare('SELECT 1 FROM sessionProcessedImages WHERE id = ? UNION SELECT 1 FROM imageEditSources WHERE id = ?');
  for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (entry.isDirectory() && !known.get(entry.name, entry.name)) fs.rmSync(path.join(ROOT, entry.name), { recursive: true, force: true });
  }
}
