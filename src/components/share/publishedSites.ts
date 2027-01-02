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

/** When the picture was first published, on whichever site came first: an ISO time, or null when no site has a day. */
export function firstPublishedAt(publication: ProcessedImagePublication | null | undefined): string | null {
  const days = publishedSites(publication).map(p => p.at).filter((at): at is string => !!at).sort();
  return days[0] ?? null;
}
