/**
 * Projects (see routes/projects.ts): a named set of nights of one object, for one picture. A project holds no files and
 * keeps no figures. Which frames are kept, the goals and the pictures all belong to the object, so this reads them and
 * stores only the choice of nights, a name, a note and the final picture.
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import { isDiscTarget } from './discTargets.js';
import { isUngradedObject } from './ungradedObjects.js';
import { getIntegrationGoals } from './library/integration.js';
import { goalTime } from './library/goalTime.js';
import { objectNights, type NightRecord } from './library/nightRecord.js';
import { followProjects, stmts as objectStmts } from './library/objects.js';
import { takeTurns } from './takeTurns.js';
import { getAllProcessedImagesForObject, isFitsProcessedName, type ProcessedImageRecord } from './library/processed.js';
import type { ProjectPatchBody, ProjectPostBody } from './projectSchemas.js';

/** The first match wins: finished, planning (no nights), collecting (goals not met), ready (a night to stack), then
 *  pictureReady (the final picture is current) or stacked. What is left has nights but no sub-frames here and no picture. */
export type ProjectStatus = 'finished' | 'planning' | 'collecting' | 'needsSubs' | 'ready' | 'stacked' | 'pictureReady';

export interface GoalFigures {
  goalSec: number;
  doneSec: number;
  leftSec: number;
}

/** One goal and how far it is. `filter` is null for frames that name none. */
export interface FilterGoal {
  filter: string | null;
  goalSec: number;
  doneSec: number;
}

export interface ProjectSummary {
  id: string;
  objectId: string;
  objectName: string;
  name: string;
  status: ProjectStatus;
  finishedAt: string | null;
  includeNewNights: boolean;
  nights: string[];
  /** Frames and time shot, from the sub-frames here or the telescope's own record (library/nightRecord.ts). */
  frames: number;
  exposureSec: number;
  /** The sub-frames in the library, which are what can be stacked, and their time. */
  subFrames: number;
  subFrameSec: number;
  unstackedNights: number;
  goal: GoalFigures | null;
  pictureUrl: string | null;
  updatedAt: string;
}

export interface ProjectNight {
  date: string;
  included: boolean;
  /** Frames and time shot, from the sub-frames here or the telescope's own record (library/nightRecord.ts). */
  frames: number;
  exposureSec: number;
  /** The sub-frames in the library, which are what can be stacked, and their time. */
  subFrames: number;
  subFrameSec: number;
  filters: string[];
  pictured: boolean;
}

export interface ProjectDetail extends ProjectSummary {
  /** False for captures that are never stacked: the page offers no Stack or Export for stacking. */
  stackable: boolean;
  notes: string;
  finalImageId: string | null;
  /** The final picture is an edit (not a FITS) and no FITS stack is newer, so nothing is left to process. */
  finalIsCurrent: boolean;
  objectNights: ProjectNight[];
  pictures: ProcessedImageRecord[];
}

export interface LooseObject {
  objectId: string;
  objectName: string;
  nights: string[];
  /** Frames and time shot, from the sub-frames here or the telescope's own record (library/nightRecord.ts). */
  frames: number;
  exposureSec: number;
  /** The sub-frames in the library, which are what can be stacked, and their time. */
  subFrames: number;
  subFrameSec: number;
  goals: FilterGoal[];
  projects: { id: string; name: string }[];
}

/** An object whose loose nights have no sub-frames here. The figures are what was shot. */
export type NoSubsObject = Pick<LooseObject, 'objectId' | 'objectName' | 'nights' | 'frames' | 'exposureSec'>;

export interface LooseObjects {
  total: number;
  objects: LooseObject[];
  noSubsTotal: number;
  noSubs: NoSubsObject[];
}

export class ProjectError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'VALIDATION_ERROR', message: string) {
    super(message);
  }
}

interface Row {
  id: string;
  objectId: string;
  name: string;
  notes: string;
  includeNewNights: number;
  finalImageId: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const stmts = {
  all: db.prepare<[], Row>('SELECT * FROM projects ORDER BY updatedAt DESC, rowid DESC'),
  forObject: db.prepare<[string], Row>('SELECT * FROM projects WHERE objectId = ? ORDER BY updatedAt DESC, rowid DESC'),
  byId: db.prepare<[string], Row>('SELECT * FROM projects WHERE id = ?'),
  insert: db.prepare(`INSERT INTO projects (id, objectId, name, includeNewNights, createdAt, updatedAt)
    VALUES (@id, @objectId, @name, @includeNewNights, @now, @now)`),
  finish: db.prepare('UPDATE projects SET finishedAt = ?, updatedAt = ? WHERE id = ? AND finishedAt IS NULL'),
  reopen: db.prepare('UPDATE projects SET finishedAt = NULL, updatedAt = ? WHERE id = ? AND finishedAt IS NOT NULL'),
  save: db.prepare(`UPDATE projects SET name = @name, notes = @notes, includeNewNights = @includeNewNights,
    finalImageId = @finalImageId, finishedAt = @finishedAt, updatedAt = @updatedAt WHERE id = @id`),
  remove: db.prepare('DELETE FROM projects WHERE id = ?'),
  removeNights: db.prepare('DELETE FROM projectNights WHERE projectId = ?'),
  removeBoardStage: db.prepare('DELETE FROM projectBoardStages WHERE projectId = ?'),
  nights: db.prepare<[string], { date: string; included: number }>('SELECT date, included FROM projectNights WHERE projectId = ?'),
  setNight: db.prepare(`INSERT INTO projectNights (projectId, date, included) VALUES (?, ?, ?)
    ON CONFLICT(projectId, date) DO UPDATE SET included = excluded.included`),
  objectsWithNights: db.prepare<[], { objectId: string }>(
    'SELECT objectId FROM libraryObjects WHERE deleted = 0 AND objectId IN (SELECT objectId FROM librarySessions)',
  ),
};

const NIGHT = /^\d{4}-\d{2}-\d{2}$/;

/** The object, unless it is gone, deleted, or one with no sub-frames to speak of (Sun, Moon, planets). */
function liveObject(objectId: string): { objectName: string } | null {
  const row = objectStmts.getObject.get(objectId);
  if (!row || row.deleted || isDiscTarget(objectId)) return null;
  return { objectName: row.objectName || objectId };
}

/** The nights a project can hold: those the object page counts, which have a picture or frames here. */
function countedNights(records: readonly NightRecord[]): NightRecord[] {
  return records.filter(n => n.state === 'pictured' && NIGHT.test(n.night));
}

/** What a set of nights adds up to. */
function sumOf(nights: readonly Pick<ProjectNight, 'frames' | 'exposureSec' | 'subFrames' | 'subFrameSec'>[]) {
  const sum = (of: 'frames' | 'exposureSec' | 'subFrames' | 'subFrameSec') => nights.reduce((s, n) => s + n[of], 0);
  return { frames: sum('frames'), exposureSec: sum('exposureSec'), subFrames: sum('subFrames'), subFrameSec: sum('subFrameSec') };
}

/** The nights any picture was made from: the night it is filed under, and those of its processing run. */
function picturedNights(pictures: ProcessedImageRecord[]): Set<string> {
  const out = new Set<string>();
  // A Dwarf's own restack names no night the user chose.
  for (const p of pictures.filter(p => p.source !== 'dwarf-restack')) {
    for (const date of [p.date, ...(p.runDates ?? [])]) if (date) out.add(date);
  }
  return out;
}

interface ObjectFacts {
  nights: Omit<ProjectNight, 'included'>[];
  goal: GoalFigures | null;
  goals: FilterGoal[];
  pictures: ProcessedImageRecord[];
}

/** Everything a project shows that belongs to its object. */
async function objectFacts(objectId: string): Promise<ObjectFacts> {
  const records = await objectNights(objectId);
  const pictures = getAllProcessedImagesForObject(objectId);
  const pictured = picturedNights(pictures);

  const nights = countedNights(records).reverse().map(n => ({
    date: n.night,
    frames: n.shotFrames,
    exposureSec: n.shotSec,
    subFrames: n.hereFrames,
    subFrameSec: n.hereSec,
    filters: [...new Set(n.parts.flatMap(p => (p.filter ? [p.filter] : [])))].sort(),
    pictured: pictured.has(n.night),
  }));

  // Goals count all the object's time, also of sub-frames with no date.
  const parts = records.filter(n => n.state === 'pictured').flatMap(n => n.parts);
  const goals = getIntegrationGoals(objectId).map(g => ({
    ...g, doneSec: goalTime(parts.filter(p => p.filter === g.filter), g.goalSec).sec,
  }));
  const goal = goals.length === 0 ? null : {
    goalSec: goals.reduce((s, g) => s + g.goalSec, 0),
    doneSec: goals.reduce((s, g) => s + Math.min(g.doneSec, g.goalSec), 0),
    leftSec: goals.reduce((s, g) => s + Math.max(0, g.goalSec - g.doneSec), 0),
  };
  return { nights, goal, goals, pictures };
}

function projectNights(row: Row, facts: ObjectFacts): ProjectNight[] {
  const chosen = new Map(stmts.nights.all(row.id).map(n => [n.date, n.included === 1]));
  return facts.nights.map(n => ({ ...n, included: chosen.get(n.date) ?? row.includeNewNights === 1 }));
}

function isCurrent(final: ProcessedImageRecord | null, pictures: ProcessedImageRecord[]): boolean {
  if (!final || isFitsProcessedName(final.path)) return false;
  const added = (p: ProcessedImageRecord) => p.createdAt ?? p.uploadedAt;
  return !pictures.some(p => isFitsProcessedName(p.path) && added(p) > added(final));
}

function statusOf(row: Row, included: ProjectNight[], unstacked: number, goal: GoalFigures | null, finalIsCurrent: boolean, stackable: boolean): ProjectStatus {
  if (row.finishedAt) return 'finished';
  if (included.length === 0) return 'planning';
  if (goal && goal.leftSec > 0) return 'collecting';
  if (unstacked > 0) return 'ready';
  // Without a picture there is nothing to do but collect: sub-frames would not help what cannot be stacked.
  if (!included.some(n => n.pictured)) return stackable ? 'needsSubs' : 'collecting';
  return finalIsCurrent ? 'pictureReady' : 'stacked';
}

function build(row: Row, objectName: string, facts: ObjectFacts): ProjectDetail {
  const objectNights = projectNights(row, facts);
  const included = objectNights.filter(n => n.included);
  const dates = new Set(included.map(n => n.date));
  const final = facts.pictures.find(p => p.id === row.finalImageId) ?? null;
  // A picture filed under no night (uploaded as it is, with no processing run) belongs to every project of its object:
  // without it, it could not be chosen as the final picture, nor its publication found by the board.
  const noNight = (p: ProcessedImageRecord) => !p.date && !(p.runDates?.length);
  const pictures = facts.pictures.filter(p => p === final || noNight(p) || [p.date, ...(p.runDates ?? [])].some(d => d !== null && dates.has(d)));
  // The preview, not `thumbUrl`: a FITS thumbnail is 256 px, a blur across a card.
  const shown = (p: ProcessedImageRecord) => p.previewUrl;
  // A JPG or PNG is usually the finished edit and a FITS a stack still to be processed, so a FITS is the last resort.
  const byAge = pictures.filter(shown).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  const newest = byAge.find(p => !isFitsProcessedName(p.path)) ?? byAge[0];
  // Wide captures (Star Trails, Milky Way, Meteors) are never stacked, whatever frames they hold.
  const stackable = !isUngradedObject(row.objectId);
  const unstacked = stackable ? included.filter(n => n.subFrames > 0 && !n.pictured).length : 0;
  const finalIsCurrent = isCurrent(final, pictures);
  return {
    id: row.id,
    objectId: row.objectId,
    objectName,
    name: row.name,
    status: statusOf(row, included, unstacked, facts.goal, finalIsCurrent, stackable),
    finishedAt: row.finishedAt,
    includeNewNights: row.includeNewNights === 1,
    nights: included.map(n => n.date),
    ...sumOf(included),
    unstackedNights: unstacked,
    goal: facts.goal,
    pictureUrl: (final && shown(final)) ?? (newest && shown(newest)) ?? null,
    updatedAt: row.updatedAt,
    notes: row.notes,
    finalImageId: final?.id ?? null,
    finalIsCurrent,
    stackable,
    objectNights,
    pictures,
  };
}

export function summaryOf(d: ProjectDetail): ProjectSummary {
  return {
    id: d.id, objectId: d.objectId, objectName: d.objectName, name: d.name, status: d.status, finishedAt: d.finishedAt,
    includeNewNights: d.includeNewNights, nights: d.nights, frames: d.frames, exposureSec: d.exposureSec,
    subFrames: d.subFrames, subFrameSec: d.subFrameSec,
    unstackedNights: d.unstackedNights, goal: d.goal, pictureUrl: d.pictureUrl, updatedAt: d.updatedAt,
  };
}

/** Every project of a live object (or of one object), with its nights and pictures, in no set order. */
export async function listProjectDetails(objectId?: string): Promise<ProjectDetail[]> {
  const rows = objectId === undefined ? stmts.all.all() : stmts.forObject.all(objectId);
  const facts = new Map<string, ObjectFacts>();
  const out: ProjectDetail[] = [];
  for (const row of rows) {
    const object = liveObject(row.objectId);
    if (!object) continue;
    let known = facts.get(row.objectId);
    if (!known) facts.set(row.objectId, known = await objectFacts(row.objectId));
    out.push(build(row, object.objectName, known));
  }
  return out;
}

/** Projects of live objects, newest activity first. */
export async function listProjects(objectId?: string): Promise<ProjectSummary[]> {
  const out = (await listProjectDetails(objectId)).map(summaryOf);
  const activity = (p: ProjectSummary) => [p.updatedAt.slice(0, 10), p.nights[0] ?? ''].sort()[1];
  return out.sort((a, b) => activity(b).localeCompare(activity(a)) || b.updatedAt.localeCompare(a.updatedAt));
}

function find(id: string): { row: Row; objectName: string } {
  const row = stmts.byId.get(id);
  const object = row && liveObject(row.objectId);
  if (!row || !object) throw new ProjectError('NOT_FOUND', 'Project not found');
  return { row, objectName: object.objectName };
}

export async function getProject(id: string): Promise<ProjectDetail> {
  const { row, objectName } = find(id);
  return build(row, objectName, await objectFacts(row.objectId));
}

export async function createProject(body: ProjectPostBody): Promise<ProjectDetail> {
  const object = liveObject(body.objectId);
  if (!object) throw new ProjectError('VALIDATION_ERROR', 'A project needs an object in the library, other than the Sun, the Moon or a planet');
  const facts = await objectFacts(body.objectId);
  const known = new Set(facts.nights.map(n => n.date));
  const unknown = body.nights?.find(d => !known.has(d));
  if (unknown) throw new ProjectError('VALIDATION_ERROR', `This object has no night ${unknown}`);
  const chosen = body.nights ? new Set(body.nights) : known;
  const id = randomUUID();
  db.transaction(() => {
    stmts.insert.run({
      id, objectId: body.objectId, name: body.name ?? object.objectName,
      includeNewNights: body.includeNewNights === false ? 0 : 1, now: new Date().toISOString(),
    });
    // Every night there is now gets a row, so the switch only ever decides nights that arrive later.
    for (const date of known) stmts.setNight.run(id, date, chosen.has(date) ? 1 : 0);
    followProjects(body.objectId);
  })();
  return getProject(id);
}

export async function updateProject(id: string, patch: ProjectPatchBody): Promise<ProjectDetail> {
  const { row } = find(id);
  const facts = await objectFacts(row.objectId);
  if (patch.finalImageId && !facts.pictures.some(p => p.id === patch.finalImageId)) {
    throw new ProjectError('VALIDATION_ERROR', 'The final picture must be one of this object\'s pictures');
  }
  const now = new Date().toISOString();
  db.transaction(() => {
    // Nights that arrived since the project was made are written down under the old setting first, so flipping the
    // switch changes none of the nights already there.
    if (patch.includeNewNights !== undefined && patch.includeNewNights !== (row.includeNewNights === 1)) {
      for (const night of projectNights(row, facts)) stmts.setNight.run(id, night.date, night.included ? 1 : 0);
    }
    stmts.save.run({
      id,
      name: patch.name ?? row.name,
      notes: patch.notes ?? row.notes,
      includeNewNights: patch.includeNewNights === undefined ? row.includeNewNights : patch.includeNewNights ? 1 : 0,
      finalImageId: patch.finalImageId === undefined ? row.finalImageId : patch.finalImageId,
      finishedAt: patch.finished === undefined ? row.finishedAt : patch.finished ? row.finishedAt ?? now : null,
      updatedAt: now,
    });
    if (patch.finished === false) followProjects(row.objectId);
  })();
  return getProject(id);
}

/**
 * Marks a project finished at `at`, unless it already is. The board calls it when a project reaches Published, so a
 * picture online ends the project here too. Answers whether anything changed.
 */
export function finishProject(id: string, at: string): boolean {
  return stmts.finish.run(at, new Date().toISOString(), id).changes > 0;
}

/** Opens a finished project again (the board moved it back before To publish). Answers whether anything changed. */
export function reopenProject(id: string): boolean {
  return stmts.reopen.run(new Date().toISOString(), id).changes > 0;
}

export async function setProjectNights(id: string, dates: string[], included: boolean): Promise<ProjectDetail> {
  const { row } = find(id);
  const known = new Set((await objectFacts(row.objectId)).nights.map(n => n.date));
  const unknown = dates.find(d => !known.has(d));
  if (unknown) throw new ProjectError('VALIDATION_ERROR', `This object has no night ${unknown}`);
  db.transaction(() => {
    for (const date of dates) stmts.setNight.run(id, date, included ? 1 : 0);
    stmts.save.run({ ...row, updatedAt: new Date().toISOString() });
  })();
  return getProject(id);
}

/** Removes the project only. The frames, pictures, stacks and goals are the object's and stay. */
export function deleteProject(id: string): boolean {
  return db.transaction(() => {
    const row = stmts.byId.get(id);
    if (!row) return false;
    stmts.removeNights.run(id);
    stmts.removeBoardStage.run(id);
    stmts.remove.run(id);
    followProjects(row.objectId);
    return true;
  })();
}

/**
 * Objects with sub-frames here on nights no project holds, newest first. Those whose loose nights have no sub-frames
 * here cannot be stacked, so they are listed apart in `noSubs`. `limit` applies to each list.
 */
export async function listLooseObjects(limit: number): Promise<LooseObjects> {
  const projects = new Map<string, Row[]>();
  for (const row of stmts.all.all()) projects.set(row.objectId, [...projects.get(row.objectId) ?? [], row]);

  const found: { objectId: string; objectName: string; loose: Set<string>; rows: Row[] }[] = [];
  const noSubs: NoSubsObject[] = [];
  const turn = takeTurns();
  for (const { objectId } of stmts.objectsWithNights.all()) {
    const object = liveObject(objectId);
    if (!object) continue;
    const rows = projects.get(objectId) ?? [];
    let loose = countedNights(await objectNights(objectId)).filter(n => n.shotFrames > 0);
    // The first time after a change reads the object's files, so other requests get a turn between objects.
    await turn();
    for (const row of rows) {
      const chosen = new Map(stmts.nights.all(row.id).map(n => [n.date, n.included === 1]));
      loose = loose.filter(n => !(chosen.get(n.night) ?? row.includeNewNights === 1));
    }
    const here = loose.filter(n => n.hereFrames > 0);
    if (here.length > 0) {
      found.push({ objectId, objectName: object.objectName, loose: new Set(here.map(n => n.night)), rows });
    } else if (loose.length > 0) {
      noSubs.push({
        objectId,
        objectName: object.objectName,
        nights: loose.map(n => n.night).sort().reverse(),
        frames: loose.reduce((s, n) => s + n.shotFrames, 0),
        exposureSec: loose.reduce((s, n) => s + n.shotSec, 0),
      });
    }
  }
  const newest = (nights: Iterable<string>) => [...nights].sort().at(-1) ?? '';
  found.sort((a, b) => newest(b.loose).localeCompare(newest(a.loose)) || a.objectName.localeCompare(b.objectName));
  noSubs.sort((a, b) => newest(b.nights).localeCompare(newest(a.nights)) || a.objectName.localeCompare(b.objectName));

  const objects: LooseObject[] = [];
  // Hours and goal progress are worked out for the rows shown only.
  for (const item of found.slice(0, limit)) {
    const facts = await objectFacts(item.objectId);
    const nights = facts.nights.filter(n => item.loose.has(n.date));
    objects.push({
      objectId: item.objectId,
      objectName: item.objectName,
      nights: nights.map(n => n.date),
      ...sumOf(nights),
      goals: facts.goals,
      projects: item.rows.filter(r => !r.finishedAt).map(r => ({ id: r.id, name: r.name })),
    });
  }
  return { total: found.length, objects, noSubsTotal: noSubs.length, noSubs: noSubs.slice(0, limit) };
}
