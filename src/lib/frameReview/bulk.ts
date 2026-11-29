import { setFrameReviews } from '../api/frameAnalysis';

/**
 * The server takes at most 500 decisions in one request. A bigger set is chunked so it still saves
 * rather than failing as a whole, which is what selecting a whole long night would otherwise do.
 */
const CHUNK = 400;

/**
 * Applies one decision to many frames. One request per chunk: the server checks every path and
 * writes the rest in one transaction, so a chunk cannot half-apply. Resolves to the paths that did
 * not save, which is empty when everything did.
 */
export async function setReviewsChunked(paths: string[], keep: boolean | null): Promise<string[]> {
  const failed: string[] = [];
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    try {
      const result = await setFrameReviews(chunk.map(path => ({ path, keep })));
      failed.push(...result.failures.map(f => f.path));
    } catch {
      // The request itself failed: nothing in this chunk was saved.
      failed.push(...chunk);
    }
  }
  return failed;
}
