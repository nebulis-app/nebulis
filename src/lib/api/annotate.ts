import { fetchJSON } from './client';

/** Mirrors AnnotateQuality in server/lib/annotate/annotateService.ts. */
export type AnnotateQuality = 'solved' | 'header' | 'approximate' | 'unavailable';

export interface FrameAnnotation {
  id: string;
  label: string;
  designation: string | null;
  typeCode: string;
  type: string;
  magnitude: number | null;
  /** Center and draw radius, in pixels of the `imageWidth` x `imageHeight` grid. */
  x: number;
  y: number;
  r: number;
  rTrue: number;
  /** Bigger than a ring may be on this frame: the ring marks a region. */
  oversized: boolean;
  isTarget: boolean;
  /** Absent for catalog deep-sky objects. Mirrors FrameAnnotation in server/lib/annotate/catalogQuery.ts. */
  layer?: 'notable' | 'solarSystem';
  sso?: SolarSystemDetails;
}

export interface SolarSystemDetails {
  number: number | null;
  /** SkyBoT class: `MB>Inner`, `NEA>Apollo`, `Comet>JFC`… */
  bodyClass: string;
  vmag: number | null;
  motionArcsecPerHour: number | null;
  distanceAu: number | null;
  link: string | null;
}

/** Mirrors SolarSystemStatus in server/lib/annotate/annotateService.ts. */
export type SolarSystemStatus = 'ok' | 'disabled' | 'inexact' | 'no-time' | 'unavailable';

export interface SolarSystemData {
  status: SolarSystemStatus;
  epoch: string | null;
  epochSource: 'fits' | 'file' | null;
  annotations: FrameAnnotation[];
  fainter: number;
  message: string | null;
  /** Set when `unavailable`: the service itself is failing, or the server could not connect to it. */
  failure: 'failing' | 'unreachable' | null;
}

export interface SolverStatus {
  supported: boolean;
  binaryInstalled: boolean;
  dbInstalled: boolean;
  ready: boolean;
  state: 'idle' | 'downloading' | 'extracting' | 'error';
  step: string | null;
  progress: number;
  error: string | null;
}

export interface SolveJobState {
  state: 'idle' | 'running' | 'failed';
  message: string | null;
}

export type UnavailableReason = 'mosaic' | 'no-position' | 'unknown-field' | 'no-sky' | 'edited';

export interface AnnotationData {
  quality: AnnotateQuality;
  /** Set only when `quality` is 'unavailable'. */
  reason: UnavailableReason | null;
  imageWidth: number;
  imageHeight: number;
  pixelScaleArcsec: number | null;
  annotations: FrameAnnotation[];
  solver: SolverStatus;
  solve: SolveJobState;
}

const q = (path: string) => `path=${encodeURIComponent(path)}`;

export const getAnnotations = (path: string) =>
  fetchJSON<AnnotationData>(`/annotate?${q(path)}`);

export const getSolarSystemAnnotations = (path: string) =>
  fetchJSON<SolarSystemData>(`/annotate/solar-system?${q(path)}`);

export const startAnnotationSolve = (path: string) =>
  fetchJSON<SolveJobState>(`/annotate/solve?${q(path)}`, { method: 'POST' });

export const installPlateSolver = () =>
  fetchJSON<SolverStatus>('/annotate/solver/install', { method: 'POST' });
