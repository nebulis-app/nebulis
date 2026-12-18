import { fetchJSON } from './client';
import type { ProcessedImage } from './library';

/** The first match wins on the server: finished, planning, collecting, ready, stacked, needsSubs. */
export type ProjectStatus = 'finished' | 'planning' | 'collecting' | 'needsSubs' | 'ready' | 'stacked';

export interface GoalFigures {
  goalSec: number;
  doneSec: number;
  leftSec: number;
}

export interface ProjectSummary {
  id: string;
  objectId: string;
  objectName: string;
  name: string;
  status: ProjectStatus;
  finishedAt: string | null;
  includeNewNights: boolean;
  /** The included nights, newest first. */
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
  /** Every night of the object, in or out of the project. */
  objectNights: ProjectNight[];
  pictures: ProcessedImage[];
}

export interface LooseObject {
  objectId: string;
  objectName: string;
  nights: string[];
  subFrames: number;
  exposureSec: number;
  goals: { filter: string | null; goalSec: number; doneSec: number }[];
  projects: { id: string; name: string }[];
}

export interface ProjectPatch {
  name?: string;
  notes?: string;
  includeNewNights?: boolean;
  finalImageId?: string | null;
  finished?: boolean;
}

/** Root of every projects query, so one invalidation refreshes the list, the pages and the object's own list. */
export const PROJECTS_QUERY_KEY = ['projects'] as const;

const path = (id: string) => `/projects/${encodeURIComponent(id)}`;

export const listProjects = (objectId?: string) =>
  fetchJSON<{ projects: ProjectSummary[] }>(objectId ? `/projects?objectId=${encodeURIComponent(objectId)}` : '/projects')
    .then(r => r.projects);
export const listLooseObjects = (limit: number) =>
  fetchJSON<{ total: number; objects: LooseObject[] }>(`/projects/unassigned?limit=${limit}`);
export const getProject = (id: string) => fetchJSON<ProjectDetail>(path(id));
export const createProject = (body: { objectId: string; name?: string; includeNewNights?: boolean; nights?: string[] }) =>
  fetchJSON<ProjectDetail>('/projects', { method: 'POST', body: JSON.stringify(body) });
export const updateProject = (id: string, body: ProjectPatch) =>
  fetchJSON<ProjectDetail>(path(id), { method: 'PATCH', body: JSON.stringify(body) });
export const setProjectNights = (id: string, dates: string[], included: boolean) =>
  fetchJSON<ProjectDetail>(`${path(id)}/nights`, { method: 'PUT', body: JSON.stringify({ dates, included }) });
export const deleteProject = (id: string) => fetchJSON<{ deleted: boolean }>(path(id), { method: 'DELETE' });
