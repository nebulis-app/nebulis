import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Star, TriangleAlert, X } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Tip } from '../ui/Tip';
import { ReferenceLabel } from '../ui/ReferenceLabel';
import { getLibraryFileThumbnailUrl, getLibraryObjectThumbnailUrl } from '../../lib/api/library';
import { parseBuiltinSentinel, parseSourceSentinel } from '../../lib/catalogImage';
import { DWARF_STARTRAILS_OBJECT_TYPE } from '../../lib/dwarfStartrails';
import { smallPicture, type PictureState } from '../../hooks/useBookContent';
import { usePictureSize } from '../../hooks/usePictureSize';
import type { Paper, StoryPicture } from '../../lib/objectStory';
import { frameOf, lookOf, type BookDesign } from '../../lib/bookDesign';
import { BOOK_SOFT_DPI, layoutDpi } from '../../lib/book';
import type { AstroObject } from '../../types';
import { isSameName } from '../../lib/sameName';

interface Props {
  objectIds: string[];
  byId: Map<string, AstroObject>;
  coverObjectId: string | null;
  onCover: (objectId: string | null) => void;
  onMove: (index: number, by: -1 | 1) => void;
  onRemove: (objectId: string) => void;
  /** How the objects print and with which main picture, for the resolution check. */
  print: { paper: Paper; design: BookDesign; pictureOf: (objectId: string) => StoryPicture | null; stateOf: (objectId: string) => PictureState };
}

/** An icon-only button with its name as a tooltip as well (docs/DESIGN.md, "Tooltips"). */
function IconButton({ label, className, disabled, pressed, onClick, children }: {
  label: string; className: string; disabled?: boolean; pressed?: boolean; onClick: () => void; children: ReactNode;
}) {
  return (
    <Tip text={label} describe={false} className="inline-flex">
      <button type="button" className={className} disabled={disabled} aria-pressed={pressed} aria-label={label} onClick={onClick}>{children}</button>
    </Tip>
  );
}

/** Glass control on a photograph (docs/DESIGN.md, "Overlay chrome on photos"). */
const GLASS = 'flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm hover:bg-black/60';

/**
 * A label on the tile when the chapter's picture (the same one the print view takes) prints soft on this paper. Says
 * nothing until the picture's size is known, and nothing when it prints well.
 */
function SoftPicture({ objectId, print }: { objectId: string; print: Props['print'] }) {
  const { t } = useTranslation('catalogs');
  const picture = print.pictureOf(objectId);
  const size = usePictureSize(picture);
  if (!size || !picture) return null;
  const dpi = layoutDpi(size, print.paper, lookOf(print.design, objectId).layout, frameOf(print.design, objectId, picture.id));
  if (dpi === null || dpi >= BOOK_SOFT_DPI) return null;
  return (
    <Tip text={t('books.resolution.chapter', { dpi, soft: BOOK_SOFT_DPI })} focusable className="absolute bottom-2 right-2 inline-flex">
      <span data-soft-picture className="on-dark inline-flex items-center gap-1 rounded-full bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-white ring-1 ring-inset ring-white/15">
        <TriangleAlert className="h-3 w-3 text-amber-300" aria-hidden="true" />
        {/* A phone's tile has no room for the words beside the Cover label. */}
        <span className="max-sm:sr-only">{t('books.resolution.low')}</span>
      </span>
    </Tip>
  );
}

/**
 * What a tile shows: the picture that prints, which is always the user's own, and only without one the catalog's photo.
 * Null while their pictures are still being asked for, so a tile does not change under the reader.
 */
function tilePicture(o: AstroObject, print: Props['print']): { src: string; isReference: boolean } | null {
  const state = print.stateOf(o.id);
  if (state === 'pending') return null;
  const printed = print.pictureOf(o.id);
  if (printed) return { src: smallPicture(printed, 320), isReference: false };
  const cover = o.galleryImage ?? null;
  const isCatalog = !cover || !!parseSourceSentinel(cover);
  if (!isCatalog && !o.galleryImageUserSet && !parseBuiltinSentinel(cover)) return { src: getLibraryFileThumbnailUrl(cover, 320, 320), isReference: false };
  return {
    src: getLibraryObjectThumbnailUrl(o.id, 320, 320, o.galleryImageVersion ?? cover),
    isReference: isCatalog && state === 'known' && o.type !== DWARF_STARTRAILS_OBJECT_TYPE,
  };
}

/**
 * The objects in a book as picture tiles, in book order. The star on a tile puts that object's picture on the cover;
 * pressing it again leaves the cover without a picture. The arrows move a tile one place earlier or later.
 */
export function BookObjectTiles({ objectIds, byId, coverObjectId, onCover, onMove, onRemove, print }: Props) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const ghost = `flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-30 ${isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`;

  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]">
      {objectIds.map((oid, i) => {
        const o = byId.get(oid);
        const name = o?.name ?? oid;
        const isCover = coverObjectId === oid;
        const picture = o ? tilePicture(o, print) : null;
        return (
          <li key={oid} className={`flex flex-col overflow-hidden rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}>
            <div className={`relative aspect-square ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
              {picture && <img src={picture.src} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />}
              <span className="absolute left-2 top-2 rounded-full bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white ring-1 ring-inset ring-white/15">{i + 1}</span>
              <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] flex-wrap gap-1">
                {isCover && <span className="on-dark rounded-full bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-white ring-1 ring-inset ring-white/15">{t('books.preview.badge')}</span>}
                {picture?.isReference && <ReferenceLabel />}
              </div>
              {o && <SoftPicture objectId={oid} print={print} />}
              <div className="absolute right-2 top-2 flex gap-1">
                {o && (
                  <IconButton className={GLASS} pressed={isCover} label={t('books.preview.useAsCover', { name })} onClick={() => onCover(isCover ? null : oid)}>
                    <Star className={`h-4 w-4 ${isCover ? 'fill-accent-400 text-accent-400' : ''}`} aria-hidden="true" />
                  </IconButton>
                )}
                <IconButton className={GLASS} label={t('books.remove', { name })} onClick={() => onRemove(oid)}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              </div>
            </div>
            <p className={`truncate px-3 pt-2 text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`} title={name}>{name}</p>
            <div className="flex items-center gap-1 pb-1 pl-3 pr-1">
              <p className={`min-w-0 flex-1 truncate font-display text-xs ${quiet}`}>
                {o ? (isSameName(o.catalogId, o.name) ? '' : o.catalogId) : t('books.missing')}
              </p>
              <IconButton className={ghost} disabled={i === 0} onClick={() => onMove(i, -1)} label={t('books.moveEarlier', { name })}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </IconButton>
              <IconButton className={ghost} disabled={i === objectIds.length - 1} onClick={() => onMove(i, 1)} label={t('books.moveLater', { name })}>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
