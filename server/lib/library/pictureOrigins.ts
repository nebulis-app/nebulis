/**
 * What went into an object's finished pictures, as far as this server knows it: the integration time of the stack each
 * was made from, and the project it is the final picture of. A picture finished in another program has neither.
 */
import db from '../db.js';
import { exposureSeconds, parseFilename } from '../telescopeFiles.js';
import type { ProcessedImageRecord } from './processed.js';

export interface PictureOrigin {
  integrationSec: number | null;
  project: { id: string; name: string } | null;
}

const stmts = {
  stacks: db.prepare<[string], { processedId: string; exposureSec: number | null }>(
    `SELECT processedId, json_extract(report, '$.exposureSec') AS exposureSec FROM stackRuns
     WHERE objectId = ? AND processedId IS NOT NULL AND report IS NOT NULL`),
  finals: db.prepare<[string], { id: string; name: string; finalImageId: string }>(
    'SELECT id, name, finalImageId FROM projects WHERE objectId = ? AND finalImageId IS NOT NULL ORDER BY updatedAt'),
};

const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const nightsOf = (p: ProcessedImageRecord) => (p.runDates ?? [p.date]).join();

/** The telescope writes the frame count and exposure in its own stack's name, and a picture made from one keeps the name. */
function fromTelescopeName(name: string): number | null {
  const { type, frameCount, exposure } = parseFilename(name);
  const seconds = exposureSeconds(exposure);
  return type === 'stacked' && frameCount && seconds ? frameCount * seconds : null;
}

export function pictureOrigins(objectId: string, pictures: ProcessedImageRecord[]): Map<string, PictureOrigin> {
  const stackSec = new Map(stmts.stacks.all(objectId).flatMap(s => (s.exposureSec ? [[s.processedId, s.exposureSec] as const] : [])));
  const stacks = pictures.filter(p => stackSec.has(p.id));
  const projects = new Map(stmts.finals.all(objectId).map(p => [p.finalImageId, { id: p.id, name: p.name }]));
  return new Map(pictures.map(p => {
    let integrationSec = stackSec.get(p.id) ?? null;
    if (integrationSec === null) {
      // Process saves `<stack> edit.jpg` for the same nights. Two stacks can share a name; when their times differ, neither is claimed.
      const source = stem(p.originalName).replace(/ edit$/, '');
      const times = new Set(stacks
        .filter(s => source !== stem(p.originalName) && stem(s.originalName) === source && nightsOf(s) === nightsOf(p))
        .map(s => stackSec.get(s.id)!));
      if (times.size === 1) [integrationSec] = times;
      // One stack's name says nothing about a picture that combines several nights.
      else if (times.size === 0 && !(p.runDates && p.runDates.length > 1)) integrationSec = fromTelescopeName(`${source}.jpg`);
    }
    return [p.id, { integrationSec, project: projects.get(p.id) ?? null }];
  }));
}
