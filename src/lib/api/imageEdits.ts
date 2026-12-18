/** Processing a linear FITS picture (server/routes/imageEdits.ts). */
import { authHeaders, BASE, errorMessage, fetchJSON } from './client';

export interface Recipe {
  crop: { left: number; top: number; right: number; bottom: number } | null;
  background: { method: 'native' | 'graxpert'; smoothing: number } | null;
  color: { neutralSky: boolean; starBalance: boolean } | null;
  denoise: { method: 'native' | 'graxpert'; strength: number } | null;
  /** Null for a picture that is already stretched. */
  stretch: { background: number; blackSigma: number; linked: boolean } | null;
  adjust: { brightness: number; contrast: number; saturation: number };
}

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
  /** Whether GraXpert can do the background and the noise on this server. */
  graxpert: boolean;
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
}

export const getProcessingTools = () => fetchJSON<ProcessingTools>('/image-edits/tools');
export const checkProcessingTools = () => fetchJSON<ProcessingTools>('/image-edits/tools/check', { method: 'POST' });
export const saveToolPath = (tool: string, path: string | null) =>
  fetchJSON<ProcessingTools>(`/image-edits/tools/${tool}`, { method: 'PUT', body: JSON.stringify({ path }) });

const url = (imageId: string) => `/image-edits/${encodeURIComponent(imageId)}`;

export const getImageEdit = (imageId: string) => fetchJSON<ImageEdit>(url(imageId));

export const saveImageEdit = (imageId: string, recipe: Recipe) =>
  fetchJSON<{ saved: boolean }>(url(imageId), { method: 'PUT', body: JSON.stringify({ recipe }) });

export const exportImageEdit = (imageId: string, recipe: Recipe, format: 'jpeg' | 'tiff') =>
  fetchJSON<{ id: string; originalName: string }>(`${url(imageId)}/export`, { method: 'POST', body: JSON.stringify({ recipe, format }) });

/** Null while GraXpert is still working on the picture: ask again. */
export async function previewImageEdit(imageId: string, recipe: Recipe, size: number, signal?: AbortSignal, region?: Region): Promise<Blob | null> {
  const res = await fetch(`${BASE}${url(imageId)}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ recipe, size, region }),
    signal,
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new Error(errorMessage(body, `HTTP ${res.status}`));
  }
  return res.status === 202 ? null : res.blob();
}
