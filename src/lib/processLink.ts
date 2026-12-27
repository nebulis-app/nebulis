/**
 * Where Process opens a FITS picture, or null for anything else. A processed picture has a record of its own. A
 * telescope's stack is only a file of its night, so its path goes along and the page asks for an id.
 */
export function processLink(picture: { name: string; recordId?: string | null; path: string }): string | null {
  if (!/\.fits?$/i.test(picture.name)) return null;
  return picture.recordId ? `/edit/${encodeURIComponent(picture.recordId)}` : `/edit/file?path=${encodeURIComponent(picture.path)}`;
}
