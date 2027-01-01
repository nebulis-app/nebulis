import type { ProcessedImagePublication } from '../../types';

export type PublishedSite = 'astrobin' | 'reddit';

/** The sites a picture is published on, in a fixed order, each with its address and day. */
export function publishedSites(publication: ProcessedImagePublication | null | undefined): { site: PublishedSite; url: string; at: string | null }[] {
  if (!publication) return [];
  return [
    ...(publication.astrobinUrl ? [{ site: 'astrobin' as const, url: publication.astrobinUrl, at: publication.astrobinAt }] : []),
    ...(publication.redditUrl ? [{ site: 'reddit' as const, url: publication.redditUrl, at: publication.redditAt }] : []),
  ];
}
