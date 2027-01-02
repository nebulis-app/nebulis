/** Processing a linear FITS picture (server/routes/imageEdits.ts). */
import { authHeaders, BASE, errorMessage, fetchJSON } from './client';

export interface Recipe {
  crop: { left: number; top: number; right: number; bottom: number } | null;
  background: { method: 'native' | 'graxpert'; smoothing: number } | null;
  color: { neutralSky: boolean; starBalance: boolean; greenCast: boolean; greenFull: boolean; catalog: [number, 1, number] | null } | null;
  /** With StarNet, `putBack` stretches the stars on their own and puts them back over the stretched starless picture; null stretches both together. */
  stars: { reduce: number; method: 'native' | 'starnet'; putBack: number | null } | null;
  /** The blur undone, for the object and for the stars, 0 none to 1 the most. */
  sharpen: { objects: number; stars: number } | null;
  denoise: { method: 'native' | 'graxpert'; strength: number; sky: number } | null;
  /** Null for a picture that is already stretched. */
  stretch: { background: number; blackSigma: number; linked: boolean; lift: number; shoulder: number; coreProtect: number; coreCurve: boolean; coreDetail: number } | null;
  adjust: { brightness: number; contrast: number; saturation: number; localContrast: number; veil: number; skyCut: number; skyDark: number; starColor: number; gasColor: number };
}

export type StretchProfileId = 'standard' | 'galaxy' | 'faintNebula' | 'brightNebula' | 'cluster';

export interface ImageEdit {
  imageId: string;
  objectId: string;
  objectName: string;
  name: string;
  width: number;
  height: number;
  color: boolean;
  linear: boolean;
  recipe: Recipe;
  autoRecipe: Recipe;
  /** What Auto sets with the Vivid look. */
  vividRecipe: Recipe;
  /** The stretch profile Auto chose for this object, and the numbers of every profile. */
  profile: StretchProfileId;
  profiles: Record<StretchProfileId, { background: number; blackSigma: number; lift: number; shoulder: number; coreProtect: number; coreCurve: boolean; coreDetail: number }>;
  /** Whether GraXpert can do the background and the noise on this server. */
  graxpert: boolean;
  starnet: boolean;
  /** What went into one of Nebulis's own stacks. Null for any other picture. */
  stack: {
    exposureSec: number;
    framesUsed: number;
    framesTotal: number;
    filter: string | null;
    fwhmPx: number | null;
    solved: boolean;
    missing: ('dark' | 'flat' | 'bias')[];
  } | null;
  /** A telescope's own stack, as its file name describes it. Null for any other picture. */
  capture: { integrationSec: number; frames: number; filter: string | null } | null;
}

/** A part of the cropped picture, in shares of its width and height from the top left. */
export interface Region { x: number; y: number; width: number; height: number }

export const getStageThumbs = (imageId: string, recipe: Recipe) =>
  fetchJSON<Record<string, string>>(`${url(imageId)}/stages`, { method: 'POST', body: JSON.stringify({ recipe }) });

export interface ProcessingTools {
  tools: {
    id: 'graxpert' | 'starnet';
    found: boolean;
    version: string | null;
    path: string | null;
    source: 'environment' | 'saved' | 'installed' | null;
    savedPath: string | null;
  }[];
  solverReady: boolean;
  /** Whether star colors may be looked up online (the Gaia catalog) to match a picture's colors. */
  starColorLookup: boolean;
}

export const getProcessingTools = () => fetchJSON<ProcessingTools>('/image-edits/tools');
export const checkProcessingTools = () => fetchJSON<ProcessingTools>('/image-edits/tools/check', { method: 'POST' });
export const saveToolPath = (tool: string, path: string | null) =>
  fetchJSON<ProcessingTools>(`/image-edits/tools/${tool}`, { method: 'PUT', body: JSON.stringify({ path }) });

export const setStarColorLookup = (enabled: boolean) =>
  fetchJSON<ProcessingTools>('/image-edits/tools/color-lookup', { method: 'PUT', body: JSON.stringify({ enabled }) });

/** What matching a picture's stars to the Gaia catalog gave: gains for the color step, or why it could not. */
export type CatalogColor =
  | { ok: true; gains: [number, 1, number]; matched: number; spread: number; fromCache: boolean }
  | { ok: false; reason: 'off' | 'mono' | 'not-installed' | 'no-solution' | 'offline' | 'few-stars' };

const url = (imageId: string) => `/image-edits/${encodeURIComponent(imageId)}`;

export const matchCatalogColor = (imageId: string) =>
  fetchJSON<CatalogColor>(`${url(imageId)}/catalog-color`, { method: 'POST' });

/** The id to process a FITS picture under while it is still among its night's files. */
export const imageIdForFile = (path: string) =>
  fetchJSON<{ imageId: string }>('/image-edits/from-file', { method: 'POST', body: JSON.stringify({ path }) });

export const getImageEdit = (imageId: string) => fetchJSON<ImageEdit>(url(imageId));

export const saveImageEdit = (imageId: string, recipe: Recipe) =>
  fetchJSON<{ saved: boolean }>(url(imageId), { method: 'PUT', body: JSON.stringify({ recipe }) });

export const exportImageEdit = (imageId: string, recipe: Recipe, format: 'jpeg' | 'png' | 'tiff') =>
  fetchJSON<{ id: string; originalName: string }>(`${url(imageId)}/export`, { method: 'POST', body: JSON.stringify({ recipe, format }) });

/** A tool the server is still running for this picture (null if it did not say which): ask again. */
export interface PreviewWaiting { tool: 'GraXpert' | 'StarNet' | null }

/** A drawn preview. `notRun` names a tool that a step of it needs and that was not started, so that step is left out. */
export interface PreviewPicture { blob: Blob; notRun: PreviewWaiting['tool'] }

/** `startTools` false draws what there is without running GraXpert or StarNet. */
export async function previewImageEdit(imageId: string, recipe: Recipe, size: number, { signal, region, startTools }: { signal?: AbortSignal; region?: Region; startTools: boolean }): Promise<PreviewPicture | PreviewWaiting> {
  const res = await fetch(`${BASE}${url(imageId)}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ recipe, size, region, startTools }),
    signal,
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new Error(errorMessage(body, `HTTP ${res.status}`));
  }
  if (res.status !== 202) {
    const tool = res.headers.get('X-Nebulis-Not-Run');
    return { blob: await res.blob(), notRun: tool === 'GraXpert' || tool === 'StarNet' ? tool : null };
  }
  const body = await res.json().catch(() => null) as { data?: { tool?: PreviewWaiting['tool'] } } | null;
  return { tool: body?.data?.tool ?? null };
}

/** Ends the tools at work on a picture as its page is left. `keepalive` lets it go out while the browser closes the page. */
export function stopImageTools(imageId: string): void {
  void fetch(`${BASE}${url(imageId)}/stop-tools`, { method: 'POST', headers: authHeaders(), keepalive: true }).catch(() => {});
}

export interface EditSnapshot { id: string; imageId: string; name: string; recipe: Recipe; createdAt: string }
export const getSnapshots = (imageId: string) => fetchJSON<EditSnapshot[]>(`${url(imageId)}/snapshots`);
export const addSnapshot = (imageId: string, name: string, recipe: Recipe) =>
  fetchJSON<EditSnapshot>(`${url(imageId)}/snapshots`, { method: 'POST', body: JSON.stringify({ name, recipe }) });
export const deleteSnapshot = (imageId: string, id: string) =>
  fetchJSON<{ deleted: boolean }>(`${url(imageId)}/snapshots/${encodeURIComponent(id)}`, { method: 'DELETE' });

export interface BatchItem { imageId: string; name: string; state: 'waiting' | 'working' | 'done' | 'failed'; error?: string; savedId?: string }
export interface BatchJob { id: string; objectId: string; format: 'jpeg' | 'png' | 'tiff'; items: BatchItem[]; finished: boolean }
export const startBatch = (objectId: string, use: 'auto' | 'vivid' | { snapshotId: string }, format: 'jpeg' | 'png' | 'tiff', imageIds?: string[]) =>
  fetchJSON<BatchJob>('/image-edits/batch', { method: 'POST', body: JSON.stringify({ objectId, use, format, imageIds }) });
export const getBatch = (jobId: string) => fetchJSON<BatchJob>(`/image-edits/batch/${encodeURIComponent(jobId)}`);
