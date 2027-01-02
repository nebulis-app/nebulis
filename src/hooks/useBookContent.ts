import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { getAllProcessedImagesForObject, getLibraryFileThumbnailUrl, getLibraryObjects, getStackedImages } from '../lib/api/library';
import { getObservationDetail, getObservations } from '../lib/api/observations';
import { listTelescopes } from '../lib/api/telescopes';
import type { Book } from '../lib/api/books';
import { designOf, lookOf } from '../lib/bookDesign';
import { bookFacts, chapterPictures, firstNights, orderBookObjects, paragraphs } from '../lib/book';
import { backPages, frontPages, groupObjects, objectPieces, sectionOf, type ObjectPictures } from '../lib/bookPlan';
import { PAPERS, chosenCover, pickStoryPicture, printRendering, storyPictures, type StoryPicture } from '../lib/objectStory';
import { baseIdLookup, familyIds } from '../lib/variantFamily';
import { usePictureTints } from './usePictureTints';

export type BookDraft = Omit<Book, 'id' | 'createdAt' | 'updatedAt'>;

export type PictureState = 'pending' | 'known' | 'failed';

/** A small copy of a picture, for a strip of pages or a tint. A FITS file has its own preview. */
export const smallPicture = (p: StoryPicture, px = 200): string =>
  (p.url.includes('-thumbnail?') ? p.url.replace(/([?&]size=)print\b/, '$1preview') : getLibraryFileThumbnailUrl(p.path, px, px));

/** One unstacked frame of an object, from the night with the most of them. */
export interface SingleFrame { url: string; exposure: string | null }

/**
 * A book ready to draw: its objects in order with their pictures, and its pieces (lib/bookPlan.ts). The print view and
 * the editor's preview both draw from this, so what the editor shows is what prints.
 */
export function useBookContent(book: BookDraft | undefined) {
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });

  const design = useMemo(() => (book ? designOf(book) : null), [book]);
  // The cover's object may have left the book; its pictures are still the cover's.
  const ids = [...new Set([...(book?.objectIds ?? []), ...(book?.coverObjectId ? [book.coverObjectId] : [])])];
  const processed = useQueries({ queries: ids.map(id => ({ queryKey: ['processed-images-all', id], queryFn: () => getAllProcessedImagesForObject(id) })) });
  const stacks = useQueries({ queries: ids.map(id => ({ queryKey: ['stacked-images', id], queryFn: () => getStackedImages(id) })) });
  const picturesOf = new Map(ids.map((id, i) => [id, storyPictures(processed[i]?.data ?? [], stacks[i]?.data ?? [])]));
  // Until each list's first answer, good or bad (see useStoryPictures).
  const picturesPending = processed.some(q => !q.isFetched) || stacks.some(q => !q.isFetched);

  const pictureStates = new Map(ids.map((id, i): [string, PictureState] => {
    const lists = [processed[i], stacks[i]];
    return [id, lists.some(q => !q?.isFetched) ? 'pending' : lists.some(q => q.data === undefined) ? 'failed' : 'known'];
  }));

  // Nights filed under a mosaic or another of an object's folders are that object's, as its pages count them.
  const nightsSeen = useMemo(() => {
    const baseId = baseIdLookup(objects.data);
    return (observations.data ?? []).filter(o => o.hasPicture !== false).map(o => ({ ...o, objectId: baseId(o.objectId) }));
  }, [objects.data, observations.data]);
  const first = useMemo(() => firstNights(nightsSeen), [nightsSeen]);
  const chapters = useMemo(() => {
    if (!book || !design) return [];
    const ordered = orderBookObjects(book.objectIds, objects.data ?? [], book.order, first);
    return groupObjects(ordered.map(object => ({ object, group: sectionOf(design.sections, object, first.get(object.id)) })));
  }, [book, design, objects.data, first]);

  const frameNights = chapters.map(({ object }) => {
    if (!design || !lookOf(design, object.id).compare) return null;
    const family = familyIds(objects.data, object.id);
    return (observations.data ?? []).filter(o => family.includes(o.objectId) && o.subFrameCount > 0)
      .reduce<{ objectId: string; date: string; subFrameCount: number } | null>((a, o) => (o.subFrameCount > (a?.subFrameCount ?? 0) ? o : a), null);
  });
  const frameDetails = useQueries({
    queries: frameNights.map(n => ({
      queryKey: ['observation', n?.objectId, n?.date],
      queryFn: () => getObservationDetail(n!.objectId, n!.date),
      enabled: !!n,
      staleTime: 5 * 60 * 1000,
    })),
  });
  const singleFrames = new Map<string, SingleFrame>();
  chapters.forEach(({ object }, i) => {
    if (!frameNights[i]) return;
    const subs = (frameDetails[i]?.data?.files ?? []).filter(f => f.fileType === 'sub' && f.previewable !== false && (f.previewUrl || f.type === 'image'));
    const mid = subs[Math.floor(subs.length / 2)];
    if (mid) singleFrames.set(object.id, { url: mid.previewUrl ? printRendering(mid.previewUrl) : mid.downloadUrl, exposure: mid.exposure });
  });

  const pictures = new Map<string, ObjectPictures>(chapters.map(({ object }) => {
    const id = object.id;
    return [id, chapterPictures(
      picturesOf.get(id) ?? [], chosenCover(object), book?.objectImageIds?.[id] ?? null, design ? lookOf(design, id).pictures : 1, book?.objectPictureIds?.[id],
    )];
  }));

  const coverObject = objects.data?.find(o => o.id === book?.coverObjectId) ?? null;
  const coverPictures = (book?.coverObjectId && picturesOf.get(book.coverObjectId)) || [];
  const coverPicture = coverObject ? pickStoryPicture(coverPictures, chosenCover(coverObject), book?.coverImageId ?? null) : null;

  const facts = bookFacts(book?.objectIds ?? [], nightsSeen);
  const contents = {
    hasIntro: paragraphs(book?.introduction ?? null).length > 0,
    hasNights: chapters.some(c => first.has(c.object.id)),
    hasIndex: !!book && book.index !== 'none',
  };
  const tinted = !!design?.tint && book?.tone === 'dark';
  const tints = usePictureTints(!tinted ? [] : [...[...pictures.values()].map(p => p.main), coverPicture].flatMap(p => (p ? [smallPicture(p)] : [])));
  const tintFor = (p: StoryPicture | null | undefined) => (p ? tints.get(smallPicture(p)) ?? null : null);

  return {
    design,
    paper: PAPERS.find(p => p.id === book?.paper) ?? PAPERS[0],
    objects,
    observations,
    chapters: chapters.map(c => c.object),
    front: design ? frontPages(design, contents) : [],
    planned: design ? chapters.map(({ object, group }) => ({
      id: object.id, group, pieces: objectPieces(design, object.id, pictures.get(object.id) ?? { main: null, extras: [] }, singleFrames.has(object.id)),
    })) : [],
    back: design ? backPages(design, contents) : [],
    pictures,
    /** Every picture an object has, printed or not. */
    allPictures: picturesOf,
    singleFrames,
    firstNights: first,
    coverObject,
    coverPictures,
    coverPicture,
    facts,
    telescopeNames: new Map(facts.telescopeIds.flatMap(id => { const s = telescopes.data?.find(x => x.id === id); return s ? [[id, s.name] as const] : []; })),
    nightsSeen,
    /** The page color for an object's pages, or for the book's own pages when none is given. Null for the plain paper. */
    tint: (objectId?: string) => (tinted ? tintFor(objectId ? pictures.get(objectId)?.main : coverPicture) : null),
    nameOf: (id: string) => design?.objects[id]?.name || objects.data?.find(o => o.id === id)?.name || id,
    /** Whether an object's pictures are known yet: still being asked for, answered, or the question failed. */
    pictureState: (id: string): PictureState => pictureStates.get(id) ?? 'pending',
    isLoading: objects.isLoading || observations.isLoading || (ids.length > 0 && picturesPending),
  };
}

export type BookContent = ReturnType<typeof useBookContent>;
