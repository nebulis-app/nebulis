import type { AlbumSummary, ShareLinkView } from '../../lib/api/shares';
import { formatDate } from '../../lib/formatLocale';

/** The date a link runs out, in the app's language; the year only when it is not this one. */
export function formatShareExpiry(expires: Date, now = new Date()): string {
  return formatDate(expires, { month: 'short', day: 'numeric', ...(expires.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export type AlbumShareState = 'none' | 'live' | 'changed' | 'broken' | 'expired';

export const SHARE_DOT: Record<AlbumShareState, string> = {
  none: 'bg-slate-500',
  live: 'bg-emerald-500',
  changed: 'bg-accent-500',
  broken: 'bg-red-500',
  expired: 'bg-red-500',
};

export interface AlbumShare {
  state: AlbumShareState;
  /** The link the card acts on: the newest live one, else the newest. */
  link: ShareLinkView | null;
  /** Unexpired links to publish again: the page is older than the album, or gone. */
  stale: ShareLinkView[];
}

/** `links` arrives newest first from the server. */
export function albumShare(album: Pick<AlbumSummary, 'id' | 'updatedAt'>, links: ShareLinkView[], now: number): AlbumShare {
  const own = links.filter(link => link.albumId === album.id);
  const live = own.filter(link => link.expiresAt > now);
  const stale = live.filter(link => link.pageMissing || link.changed || (link.publishedAt ?? 0) < album.updatedAt);
  const working = live.filter(link => !link.pageMissing);
  if (own.length === 0) return { state: 'none', link: null, stale };
  if (live.length === 0) return { state: 'expired', link: own[0], stale };
  if (working.length === 0) return { state: 'broken', link: live[0], stale };
  return { state: stale.length > 0 ? 'changed' : 'live', link: working[0], stale };
}
