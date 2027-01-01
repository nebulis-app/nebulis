import { fetchJSON } from './client';
import type { LooseObject, ProjectSummary } from './projects';
import type { ProcessedImagePublication } from '../../types';

/** The board's columns, in the order of the flow. `new` holds the data no project holds yet. */
export const BOARD_STAGES = ['new', 'collecting', 'ready', 'processing', 'review', 'publish', 'published', 'paused'] as const;
export type BoardStage = typeof BOARD_STAGES[number];
/** The columns a project can be moved to by hand. */
export type ProjectStage = Exclude<BoardStage, 'new'>;

export interface BoardProject extends ProjectSummary {
  stage: BoardStage;
  autoStage: BoardStage;
  /** When the owner put it in its column by hand; null when the board placed it. */
  movedAt: string | null;
  publication: ProcessedImagePublication | null;
  nightsSincePublished: number;
}

export interface Board {
  stages: BoardStage[];
  projects: BoardProject[];
  loose: { total: number; objects: LooseObject[] };
}

export const getBoard = () => fetchJSON<Board>('/board');
/** `null` gives the project back to the board, which places it from the project itself. */
export const moveBoardProject = (id: string, stage: ProjectStage | null) =>
  fetchJSON<BoardProject>(`/board/projects/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ stage }) });
