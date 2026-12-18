/**
 * Projects (see routes/projects.ts): a named set of nights of one object, for one picture. A project holds no files and
 * keeps no figures. Which frames are kept, the goals and the pictures all belong to the object, so this reads them and
 * stores only the choice of nights, a name, a note and the final picture.
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import { isDiscTarget } from './discTargets.js';
import { getIntegrationBreakdownAsync, getIntegrationGoals, listSubFrames } from './library/integration.js';
import { stmts as objectStmts } from './library/objects.js';
import { getAllProcessedImagesForObject, type ProcessedImageRecord } from './library/processed.js';
import type { ProjectPatchBody, ProjectPostBody } from './projectSchemas.js';

/** The first match wins: finished, planning (no nights), collecting (goals not met), ready (a night to stack), stacked.
 *  What is left has nights but no sub-frames here and no picture. */
export type ProjectStatus = 'finished' | 'planning' | 'collecting' | 'needsSubs' | 'ready' | 'stacked';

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
  subFrames: number;
  exposureSec: number;
  unstackedNights: number;
  goal: GoalFigures | null;
  pictureUrl: string | null;
  updatedAt: string;
}

export interface ProjectNight {
  date: string;
  included: boolean;
  subFrames: number;
  exposureSec: number;
  filters: string[];
  pictured: boolean;
}

export interface ProjectDetail extends ProjectSummary {
  notes: string;
  finalImageId: string | null;
  objectNights: ProjectNight[];
  pictures: ProcessedImageRecord[];
}

export interface LooseObject {
  objectId: string;
  objectName: string;
  nights: string[];
  subFrames: number;
  exposureSec: number;
  goals: FilterGoal[];
  projects: { id: string; name: string }[];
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
  save: db.prepare(`UPDATE projects SET name = @name, notes = @notes, includeNewNights = @includeNewNights,
    finalImageId = @finalImageId, finishedAt = @finishedAt, updatedAt = @updatedAt WHERE id = @id`),
  remove: db.prepare('DELETE FROM projects WHERE id = ?'),
  removeNights: db.prepare('DELETE FROM projectNights WHERE projectId = ?'),
  nights: db.prepare<[string], { date: string; included: number }>('SELECT date, included FROM projectNights WHERE projectId = ?'),
  setNight: db.prepare(`INSERT INTO projectNights (projectId, date, included) VALUES (?, ?, ?)
    ON CONFLICT(projectId, date) DO UPDATE SET included = excluded.included`),
  sessionDates: db.prepare<[string], { date: string }>('SELECT date FROM librarySessions WHERE objectId = ?'),
  objectsWithData: db.prepare<[], { objectId: string }>(
    `SELECT objectId FROM libraryObjects WHERE deleted = 0 AND (
       objectId IN (SELECT objectId FROM librarySessions) OR objectId IN (SELECT objectId FROM objectIntegrationGoals))`,
  ),
};

const NIGHT = /^\d{4}-\d{2}-\d{2}$/;

/** The object, unless it is gone, deleted, or one with no sub-frames to speak of (Sun, Moon, planets). */
function liveObject(objectId: string): { objectName: string } | null {
  const row = objectStmts.getObject.get(objectId);
  if (!row || row.deleted || isDiscTarget(objectId)) return null;
  return { objectName: row.objectName || objectId };
}

/** Sub-frames per night. From the library index, so an indexed object costs no disk reads. */
function subFramesByNight(objectId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const { night } of listSubFrames(objectId)) {
    if (NIGHT.test(night)) out.set(night, (out.get(night) ?? 0) + 1);
  }
  return out;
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

/** Everything a project shows that belongs to its object. Hours and goals come from the same stored totals as the
 *  object page, so the two agree. */
async function objectFacts(objectId: string): Promise<ObjectFacts> {
  const breakdown = await getIntegrationBreakdownAsync(objectId);
  const subs = subFramesByNight(objectId);
  const pictures = getAllProcessedImagesForObject(objectId);
  const pictured = picturedNights(pictures);
  const deleted = new Set(objectStmts.getDeletedSessions.all(objectId).map(r => r.date));

  const exposure = new Map<string, { sec: number; filters: Set<string> }>();
  for (const f of breakdown.filters) {
    for (const n of f.nights) {
      const night = exposure.get(n.date) ?? { sec: 0, filters: new Set<string>() };
      night.sec += n.exposureSec;
      if (f.filter) night.filters.add(f.filter);
      exposure.set(n.date, night);
    }
  }
  const dates = new Set([...subs.keys(), ...exposure.keys(), ...stmts.sessionDates.all(objectId).map(r => r.date)]);
  const nights = [...dates]
    .filter(d => NIGHT.test(d) && !deleted.has(d))
    .sort((a, b) => b.localeCompare(a))
    .map(date => ({
      date,
      subFrames: subs.get(date) ?? 0,
      exposureSec: exposure.get(date)?.sec ?? 0,
      filters: [...(exposure.get(date)?.filters ?? [])].sort(),
      pictured: pictured.has(date),
    }));

  const goaled = breakdown.filters.flatMap(f => (f.goalSec === null ? [] : [{ goalSec: f.goalSec, have: f.exposureSec }]));
  const goal = goaled.length === 0 ? null : {
    goalSec: goaled.reduce((s, f) => s + f.goalSec, 0),
    doneSec: goaled.reduce((s, f) => s + Math.min(f.have, f.goalSec), 0),
    leftSec: goaled.reduce((s, f) => s + Math.max(0, f.goalSec - f.have), 0),
  };
  const goals = breakdown.filters.flatMap(f => (f.goalSec === null ? [] : [{ filter: f.filter, goalSec: f.goalSec, doneSec: f.exposureSec }]));
  return { nights, goal, goals, pictures };
}

function projectNights(row: Row, facts: ObjectFacts): ProjectNight[] {
  const chosen = new Map(stmts.nights.all(row.id).map(n => [n.date, n.included === 1]));
  return facts.nights.map(n => ({ ...n, included: chosen.get(n.date) ?? row.includeNewNights === 1 }));
}

function statusOf(row: Row, included: ProjectNight[], unstacked: number, goal: GoalFigures | null): ProjectStatus {
  if (row.finishedAt) return 'finished';
  if (included.length === 0) return 'planning';
  if (goal && goal.leftSec > 0) return 'collecting';
  if (unstacked > 0) return 'ready';
  return included.some(n => n.pictured) ? 'stacked' : 'needsSubs';
}

function build(row: Row, objectName: string, facts: ObjectFacts): ProjectDetail {
  const objectNights = projectNights(row, facts);
  const included = objectNights.filter(n => n.included);
  const dates = new Set(included.map(n => n.date));
  const final = facts.pictures.find(p => p.id === row.finalImageId) ?? null;
  const pictures = facts.pictures.filter(p => p === final || [p.date, ...(p.runDates ?? [])].some(d => d !== null && dates.has(d)));
  // A JPG or PNG has no thumbnail of its own: its preview is the small copy.
  const shown = (p: ProcessedImageRecord) => p.thumbUrl ?? p.previewUrl;
  const newest = [...pictures].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)).find(shown);
  const unstacked = included.filter(n => n.subFrames > 0 && !n.pictured).length;
  return {
    id: row.id,
    objectId: row.objectId,
    objectName,
    name: row.name,
    status: statusOf(row, included, unstacked, facts.goal),
    finishedAt: row.finishedAt,
    includeNewNights: row.includeNewNights === 1,
    nights: included.map(n => n.date),
    subFrames: included.reduce((s, n) => s + n.subFrames, 0),
    exposureSec: included.reduce((s, n) => s + n.exposureSec, 0),
    unstackedNights: unstacked,
    goal: facts.goal,
    pictureUrl: (final && shown(final)) ?? (newest && shown(newest)) ?? null,
    updatedAt: row.updatedAt,
    notes: row.notes,
    finalImageId: final?.id ?? null,
    objectNights,
    pictures,
  };
}

function summaryOf(d: ProjectDetail): ProjectSummary {
  return {
    id: d.id, objectId: d.objectId, objectName: d.objectName, name: d.name, status: d.status, finishedAt: d.finishedAt,
    includeNewNights: d.includeNewNights, nights: d.nights, subFrames: d.subFrames, exposureSec: d.exposureSec,
    unstackedNights: d.unstackedNights, goal: d.goal, pictureUrl: d.pictureUrl, updatedAt: d.updatedAt,
  };
}

/** Projects of live objects, newest activity first. */
export async function listProjects(objectId?: string): Promise<ProjectSummary[]> {
  const rows = objectId === undefined ? stmts.all.all() : stmts.forObject.all(objectId);
  const facts = new Map<string, ObjectFacts>();
  const out: ProjectSummary[] = [];
  for (const row of rows) {
    const object = liveObject(row.objectId);
    if (!object) continue;
    let known = facts.get(row.objectId);
    if (!known) facts.set(row.objectId, known = await objectFacts(row.objectId));
    out.push(summaryOf(build(row, object.objectName, known)));
  }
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
  })();
  return getProject(id);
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
    stmts.removeNights.run(id);
    return stmts.remove.run(id).changes > 0;
  })();
}

/** Objects with sub-frames no project holds, or a goal still short and no project. Newest data first. */
export async function listLooseObjects(limit: number): Promise<{ total: number; objects: LooseObject[] }> {
  const projects = new Map<string, Row[]>();
  for (const row of stmts.all.all()) projects.set(row.objectId, [...projects.get(row.objectId) ?? [], row]);

  const found: { objectId: string; objectName: string; loose: Map<string, number>; rows: Row[] }[] = [];
  for (const { objectId } of stmts.objectsWithData.all()) {
    const object = liveObject(objectId);
    if (!object) continue;
    const rows = projects.get(objectId) ?? [];
    const loose = subFramesByNight(objectId);
    for (const row of rows) {
      const chosen = new Map(stmts.nights.all(row.id).map(n => [n.date, n.included === 1]));
      for (const date of [...loose.keys()]) if (chosen.get(date) ?? row.includeNewNights === 1) loose.delete(date);
    }
    // A goal alone lists an object only while nothing is being made of it.
    const goalOnly = rows.length === 0 && getIntegrationGoals(objectId).length > 0;
    if (loose.size > 0 || goalOnly) found.push({ objectId, objectName: object.objectName, loose, rows });
  }
  const newest = (nights: Map<string, number>) => [...nights.keys()].sort().at(-1) ?? '';
  found.sort((a, b) => newest(b.loose).localeCompare(newest(a.loose)) || a.objectName.localeCompare(b.objectName));

  const objects: LooseObject[] = [];
  let total = found.length;
  // Hours and goal progress are worked out for the rows shown only.
  for (const item of found) {
    if (objects.length >= limit) break;
    const facts = await objectFacts(item.objectId);
    if (item.loose.size === 0 && (!facts.goal || facts.goal.leftSec <= 0)) { total--; continue; }
    const nights = facts.nights.filter(n => item.loose.has(n.date));
    objects.push({
      objectId: item.objectId,
      objectName: item.objectName,
      nights: nights.map(n => n.date),
      subFrames: nights.reduce((s, n) => s + n.subFrames, 0),
      exposureSec: nights.reduce((s, n) => s + n.exposureSec, 0),
      goals: facts.goals,
      projects: item.rows.filter(r => !r.finishedAt).map(r => ({ id: r.id, name: r.name })),
    });
  }
  return { total, objects };
}
