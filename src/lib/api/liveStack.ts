import { BASE, fetchBinary, fetchJSON } from './client';
import type { AnnotationData } from './annotate';

/** Mirrors LiveStackStatus in server/lib/liveStack/session.ts. */
export interface LiveStackStatus {
  running: boolean;
  /** Paused on purpose by an admin; it stays off, for everyone, until resumed. */
  paused: boolean;
  /** A picture is ready to fetch. */
  hasImage: boolean;
  /** When the picture last changed. Null with a picture means its age is not known. */
  imageAt: string | null;
  startedAt: string | null;
  width: number | null;
  height: number | null;
  /** Changes whenever the picture does. */
  version: number;
  error: string | null;
}

/** How bright the sky is drawn: `seestar` matches the Seestar app. */
export type LiveStackBrightness = 'darker' | 'seestar' | 'brighter';

/** The telephoto's stack, the wide-angle camera, or the telephoto's live frame with no stacking. */
export type LiveStackCamera = 'main' | 'wide' | 'view';

const base = (id: string) => `/telescopes/${encodeURIComponent(id)}/live-stack`;
const cameraQuery = (camera: LiveStackCamera) => (camera === 'main' ? '' : `?camera=${camera}`);

const post = (id: string, path: string, camera: LiveStackCamera) =>
  fetchJSON<LiveStackStatus>(`${base(id)}${path}${cameraQuery(camera)}`, { method: 'POST', body: JSON.stringify({}) });

/** Where the catalog objects are in the picture on show: an estimate from the telescope's own solve or pointing. */
export const getLiveStackAnnotations = (id: string, camera: LiveStackCamera = 'main') =>
  fetchJSON<AnnotationData>(`${base(id)}/annotate${cameraQuery(camera)}`);

export const getLiveStackStatus = (id: string, camera: LiveStackCamera = 'main') =>
  fetchJSON<LiveStackStatus>(`${base(id)}/status${cameraQuery(camera)}`);
/** A page opened: start fetching unless it was paused. Open to every signed-in user. */
export const watchLiveStack = (id: string, camera: LiveStackCamera = 'main') => post(id, '/watch', camera);
/** Resume after a pause (admin). */
export const startLiveStack = (id: string, camera: LiveStackCamera = 'main') => post(id, '/start', camera);
/** Pause on purpose (admin). */
export const stopLiveStack = (id: string, camera: LiveStackCamera = 'main') => post(id, '/stop', camera);

/** The stack as a JPEG, as a blob (the request carries the login, which an <img> src could not). */
export async function fetchLiveStackPreview(id: string, brightness: LiveStackBrightness, width = 1080, camera: LiveStackCamera = 'main'): Promise<Blob> {
  const bytes = await fetchBinary(`${BASE}${base(id)}/preview.jpg?brightness=${brightness}&width=${width}${camera === 'main' ? '' : `&camera=${camera}`}`);
  return new Blob([bytes], { type: 'image/jpeg' });
}

/** The telescope's own live view, started where it points so the live picture has frames when nothing is being imaged. */
export const getLivePreview = (id: string) => fetchJSON<{ previewing: boolean }>(`${base(id)}/view`);
export const startLivePreview = (id: string) => fetchJSON<{ previewing: boolean }>(`${base(id)}/view/start`, { method: 'POST', body: JSON.stringify({}) });
export const stopLivePreview = (id: string) => fetchJSON<{ previewing: boolean }>(`${base(id)}/view/stop`, { method: 'POST', body: JSON.stringify({}) });
