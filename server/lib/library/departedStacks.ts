/** The telescope stacks that left an object when their night was moved. See the `departedStacks` table in db.ts. */
import db from '../db.js';
import { isDeviceRestackName, parseFilename } from '../telescopeFiles.js';

export interface DepartedStack {
  night: string;
  fileName: string;
  telescopeId: string | null;
}

const listStmt = db.prepare<[string], DepartedStack>('SELECT night, fileName, telescopeId FROM departedStacks WHERE objectId = ? ORDER BY night, fileName');
const addStmt = db.prepare<[string, string, string, string | null]>(
  'INSERT OR REPLACE INTO departedStacks (objectId, night, fileName, telescopeId) VALUES (?, ?, ?, ?)');
const removeStmt = db.prepare<[string, string, string]>('DELETE FROM departedStacks WHERE objectId = ? AND night = ? AND fileName = ?');

export function departedStacks(objectId: string): DepartedStack[] {
  return listStmt.all(objectId);
}

/** Notes a night's files going from one object to another. Only ordinary stacks matter: a re-stack adds to them. */
export function recordDepartedStacks(from: string, to: string, night: string, files: readonly { fileName: string; telescopeId: string | null }[]): void {
  for (const { fileName, telescopeId } of files) {
    const parsed = parseFilename(fileName);
    if (parsed.type === 'sub' || parsed.isThumbnail || !parsed.frameCount || isDeviceRestackName(fileName)) continue;
    removeStmt.run(to, night, fileName);
    addStmt.run(from, night, fileName, telescopeId);
  }
}
