import type { BookContent } from '../../hooks/useBookContent';
import { smallPicture } from '../../hooks/useBookContent';
import { pageName, sectionTitle } from '../print/book/pageNames';
import { isSameName } from '../../lib/sameName';
import { frameOf, lookOf, type BookFrame } from '../../lib/bookDesign';
import type { BookPiece } from '../../lib/bookPlan';

/** One small page of the strip: what it is called, and a sketch of what is on it. */
export interface StripPage {
  key: string;
  label: string;
  /** How the sketch lies: a picture to the edges, pictures in a grid, words with or without a picture above them. */
  face: 'cover' | 'full' | 'grid' | 'details' | 'text' | 'title';
  pictures: { src: string; frame?: BookFrame }[];
  tint: string | null;
}

/** The book's pages for the strip, in printed order. Blank pages are left out: there is nothing on them to look at. */
export function stripPages(content: BookContent, pieces: BookPiece[], withCover: boolean, t: (key: string, options?: Record<string, unknown>) => string): StripPage[] {
  const { design } = content;
  if (!design) return [];
  const cover: StripPage = {
    key: 'cover', label: t('books.pages.cover'), face: design.coverTitle === 'below' || !content.coverPicture ? 'cover' : 'full',
    pictures: content.coverPicture ? [{ src: smallPicture(content.coverPicture), frame: design.coverFrame ?? undefined }] : [], tint: content.tint(),
  };
  const pages = pieces.flatMap((p): StripPage[] => {
    if (p.kind === 'blank') return [];
    if (p.kind === 'front' || p.kind === 'back') return [{ key: p.key, label: pageName(p.page, t), face: p.page === 'title' ? 'title' : 'text', pictures: [], tint: content.tint() }];
    if (p.kind === 'section') return [{ key: p.key, label: sectionTitle(design, p.group, t), face: 'title', pictures: [], tint: content.tint() }];
    const object = content.chapters.find(c => c.id === p.objectId);
    const name = object?.catalogId && !isSameName(object.catalogId, object.name) ? object.catalogId : content.nameOf(p.objectId);
    const nth = Number(p.key.split('~')[1] ?? 0);
    const set = content.pictures.get(p.objectId);
    const all = set?.main ? [set.main, ...set.extras] : [];
    const ids = p.kind === 'picture' ? [p.pictureId] : p.kind === 'grid' ? p.pictureIds : p.kind === 'text' || (p.kind === 'details' && lookOf(design, p.objectId).layout === 'words') ? [] : all.slice(0, 1).map(x => x.id);
    return [{
      key: p.key,
      label: nth ? t('books.pages.nth', { name, n: nth + 1 }) : name,
      face: p.kind === 'picture' ? 'full' : p.kind === 'text' ? 'text' : p.kind === 'details' ? 'details' : 'grid',
      pictures: ids.flatMap(id => { const x = all.find(q => q.id === id); return x ? [{ src: smallPicture(x), frame: frameOf(design, p.objectId, id) }] : []; }),
      tint: content.tint(p.objectId),
    }];
  });
  return withCover ? [cover, ...pages] : pages;
}
