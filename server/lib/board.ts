/**
 * The board: every project in a column of the processing flow, and the data no project holds yet. A project's column
 * comes from what Nebulis knows of it (its nights, goals, pictures, whether it is finished, whether a picture is
 * published); the owner can drag it elsewhere, and that choice holds until something later in the flow happens.
 */
import db from './db.js';
import { finishProject, reopenProject, listLooseObjects, listProjectDetails, summaryOf, ProjectError, type LooseObject, type ProjectDetail, type ProjectSummary } from './projects.js';
import type { ProcessedImagePublication } from './library/processed.js';

/** The columns, in the order of the flow. `new` holds the data no project holds yet; `paused` sits apart. */
export const BOARD_STAGES = ['new', 'collecting', 'ready', 'processing', 'review', 'publish', 'published', 'paused'] as const;
export type BoardStage = typeof BOARD_STAGES[number];
/** The columns a project can be put in by hand. `new` is for data that is in no project. */
export const PROJECT_STAGES = BOARD_STAGES.filter((s): s is Exclude<BoardStage, 'new'> => s !== 'new');

const RANK: Record<BoardStage, number> = { new: 0, collecting: 1, ready: 2, processing: 3, review: 4, publish: 5, published: 6, paused: -1 };

export interface BoardProject extends ProjectSummary {
  stage: BoardStage;
  /** Where the board would put it by itself. */
  autoStage: BoardStage;
  /** Set when the owner put it in its column by hand, and when. */
  movedAt: string | null;
  /** The published picture's addresses: the final picture's, else the latest published one of the project. */
  publication: ProcessedImagePublication | null;
  /** Nights of the project newer than its first publication: something a new version could use. */
  nightsSincePublished: number;
}

export interface Board {
  stages: readonly BoardStage[];
  projects: BoardProject[];
  /** The data no project holds yet, newest first, as the Projects page lists it. */
  loose: { total: number; objects: LooseObject[] };
}

interface StoredStage { projectId: string; stage: string; movedAt: string }

const stmts = {
  all: db.prepare<[], StoredStage>('SELECT projectId, stage, movedAt FROM projectBoardStages'),
  put: db.prepare(`INSERT INTO projectBoardStages (projectId, stage, movedAt) VALUES (?, ?, ?)
    ON CONFLICT(projectId) DO UPDATE SET stage = excluded.stage, movedAt = excluded.movedAt`),
  clear: db.prepare('DELETE FROM projectBoardStages WHERE projectId = ?'),
};

function isStage(value: string): value is BoardStage {
  return (BOARD_STAGES as readonly string[]).includes(value);
}

const at = (p: ProcessedImagePublication) => [p.astrobinAt, p.redditAt].filter((d): d is string => !!d).sort()[0] ?? null;
const hasAddress = (p: ProcessedImagePublication | null | undefined): p is ProcessedImagePublication => !!p && !!(p.astrobinUrl || p.redditUrl);

/** What the board knows of a project, and when each thing happened. */
export interface ProjectFacts {
  status: ProjectSummary['status'];
  finishedAt: string | null;
  /** When the newest picture was added, if any. */
  pictureAt: string | null;
  /** When it was first published, if it is. */
  publishedAt: string | null;
}

/** The column the board picks by itself. Published and finished first: a picture online is the end of the flow. */
export function autoStageOf(f: ProjectFacts): BoardStage {
  if (f.publishedAt) return 'published';
  if (f.finishedAt) return 'publish';
  if (f.status === 'stacked') return 'review';
  if (f.status === 'ready' || f.status === 'needsSubs') return 'ready';
  return 'collecting';
}

/** When the thing that put it in `stage` by itself happened; null when the board cannot tell. */
function eventAt(stage: BoardStage, f: ProjectFacts): string | null {
  if (stage === 'published') return f.publishedAt;
  if (stage === 'publish') return f.finishedAt;
  if (stage === 'review') return f.pictureAt;
  return null;
}

/**
 * The column a project shows in. A hand-picked column holds until something later in the flow happens after the
 * move (a picture added, the project finished, a picture published); Paused holds until moved again.
 */
export function stageOf(f: ProjectFacts, stored: { stage: BoardStage; movedAt: string } | null): BoardStage {
  const auto = autoStageOf(f);
  if (!stored) return auto;
  if (stored.stage === 'paused') return 'paused';
  const when = eventAt(auto, f);
  return RANK[auto] > RANK[stored.stage] && when !== null && when > stored.movedAt ? auto : stored.stage;
}

function factsOf(p: ProjectDetail): { facts: ProjectFacts; publication: ProcessedImagePublication | null } {
  const published = p.pictures.filter(pic => hasAddress(pic.publication));
  const final = p.pictures.find(pic => pic.id === p.finalImageId);
  const publication = (final && hasAddress(final.publication) ? final.publication : null)
    ?? [...published].sort((a, b) => (at(b.publication!) ?? '').localeCompare(at(a.publication!) ?? ''))[0]?.publication
    ?? null;
  const publishedAt = published.map(pic => at(pic.publication!)).filter((d): d is string => !!d).sort()[0] ?? null;
  const pictureAt = p.pictures.map(pic => pic.uploadedAt).filter(Boolean).sort().at(-1) ?? null;
  return { facts: { status: p.status, finishedAt: p.finishedAt, pictureAt, publishedAt }, publication };
}

/** When the card's picture first went online, if the board knows. */
const publishedAtOf = (c: BoardProject): string | null => (c.publication ? at(c.publication) : null);

function toCard(p: ProjectDetail, stored: StoredStage | undefined): BoardProject {
  const { facts, publication } = factsOf(p);
  const hand = stored && isStage(stored.stage) ? { stage: stored.stage, movedAt: stored.movedAt } : null;
  const publishedDay = facts.publishedAt?.slice(0, 10) ?? null;
  return {
    ...summaryOf(p),
    stage: stageOf(facts, hand),
    autoStage: autoStageOf(facts),
    movedAt: hand?.movedAt ?? null,
    publication,
    nightsSincePublished: publishedDay ? p.nights.filter(d => d > publishedDay).length : 0,
  };
}

/** The whole board. `looseLimit` caps the New nights column as the Projects page caps its list. */
export async function getBoard(looseLimit = 500): Promise<Board> {
  const stored = new Map(stmts.all.all().map(r => [r.projectId, r]));
  let projects = (await listProjectDetails()).map(p => toCard(p, stored.get(p.id)));
  // A project the board found published is finished, from the day its picture went online.
  const finished = projects.filter(c => c.stage === 'published' && !c.finishedAt)
    .filter(c => finishProject(c.id, publishedAtOf(c) ?? new Date().toISOString()));
  if (finished.length > 0) projects = (await listProjectDetails()).map(p => toCard(p, stored.get(p.id)));
  projects.sort((a, b) => (b.nights[0] ?? b.updatedAt).localeCompare(a.nights[0] ?? a.updatedAt) || a.name.localeCompare(b.name));
  return { stages: BOARD_STAGES, projects, loose: await listLooseObjects(looseLimit) };
}

/** Put a project in a column by hand, or give it back to the board (null). Answers its card as it now shows. */
export async function moveProject(id: string, stage: Exclude<BoardStage, 'new'> | null, now = new Date()): Promise<BoardProject> {
  const project = (await listProjectDetails()).find(p => p.id === id);
  if (!project) throw new ProjectError('NOT_FOUND', 'Project not found');
  if (stage === null) stmts.clear.run(id);
  else stmts.put.run(id, stage, now.toISOString());
  const row = stmts.all.all().find(r => r.projectId === id);
  const card = toCard(project, row);
  // The board is the project's state: To publish and Published finish it, a column before them opens it again.
  let changed = false;
  if (card.stage === 'publish' || card.stage === 'published') {
    const at = card.stage === 'published' && stage !== 'published' ? publishedAtOf(card) : null;
    changed = finishProject(id, at ?? now.toISOString());
  } else if (card.stage !== 'paused' && card.finishedAt) {
    changed = reopenProject(id);
  }
  if (!changed) return card;
  const again = (await listProjectDetails()).find(p => p.id === id)!;
  return toCard(again, stmts.all.all().find(r => r.projectId === id));
}

/** The columns work on an object moves its projects to (PixInsight's download, a picture or a project sent back). */
export type WorkStage = 'processing' | 'review';

/**
 * Moves the object's projects forward to `to`: only those before it, never back, and never a paused one. Answers
 * the ids moved. Best effort for its callers: the work itself has already happened.
 */
export async function advanceObjectProjects(objectId: string, to: WorkStage, now = new Date()): Promise<string[]> {
  const stored = new Map(stmts.all.all().map(r => [r.projectId, r]));
  const moved: string[] = [];
  for (const p of await listProjectDetails()) {
    if (p.objectId !== objectId) continue;
    const { stage } = toCard(p, stored.get(p.id));
    if (stage === 'paused' || RANK[stage] >= RANK[to]) continue;
    stmts.put.run(p.id, to, now.toISOString());
    moved.push(p.id);
  }
  return moved;
}

/** After a project was finished or opened again from its page, keeps its card in a column that says so. */
export async function syncBoardWithFinished(id: string, finished: boolean, now = new Date()): Promise<void> {
  const project = (await listProjectDetails()).find(p => p.id === id);
  if (!project) return;
  const { stage } = toCard(project, stmts.all.all().find(r => r.projectId === id));
  const done = stage === 'publish' || stage === 'published';
  // Finished: the board already puts it in To publish from finishedAt, unless a hand move came later.
  if (finished && !done && stage !== 'paused') stmts.put.run(id, 'publish', now.toISOString());
  // Opened again: out of the done columns, or the board would find it published and finish it again.
  if (!finished && done) stmts.put.run(id, 'review', now.toISOString());
}
