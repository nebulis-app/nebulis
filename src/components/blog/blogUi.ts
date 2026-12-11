import { Camera, FileText, Moon } from 'lucide-react';
import type { BlogPostKind } from '../../lib/api/blog';

/** The icon of each kind of post, in the list and the editor. */
export const KIND_ICON: Record<BlogPostKind, typeof Camera> = { picture: Camera, night: Moon, note: FileText };

/** Where a post lives on the built blog, before and after its slug. */
export const POST_PATH = { before: '/posts/', after: '/' } as const;

/** An exposure time: "45 min", "3 h 05". */
export function hoursMinutes(sec: number): string {
  const min = Math.round(sec / 60);
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
}
