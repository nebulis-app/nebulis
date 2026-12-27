import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { frameOf, isWholeFrame, type BookDesign } from '../../../lib/bookDesign';
import { gridRows, type BookPiece } from '../../../lib/bookPlan';
import type { Paper, StoryPicture } from '../../../lib/objectStory';
import { formatDuration } from '../../../lib/captureMetrics';
import { pictureCaption } from '../../../lib/pictureCaption';
import { useImageAspects } from '../../../hooks/useImageAspects';
import { smallPicture, type SingleFrame } from '../../../hooks/useBookContent';
import { BookPicture } from './BookPicture';

/** Kept clear round a picture that does not run to the edge, in mm. */
const EDGE_MM = 12;
const GAP_MM = 4;
const CAPTION_MM = 7;
const NAME_MM = 22;

/** The trimmed page inside a sheet that may carry a bleed. */
const Trimmed = ({ children }: { children: ReactNode }) => <div className="absolute inset-[var(--bleed)]">{children}</div>;

/** Pictures in rows that fill the page without cropping any, each with its caption, centered in the room left. */
function Rows({ items, paper, name }: { items: { key: string; src: string; small: string; alt: string; caption: string; design?: BookDesign; objectId?: string }[]; paper: Paper; name: string | null }) {
  const raw = useImageAspects(items.map(i => i.small));
  const frames = items.map(i => (i.design && i.objectId ? frameOf(i.design, i.objectId, i.key) : undefined));
  const aspects = raw.map((a, i) => (frames[i] && frames[i].turn % 180 !== 0 ? 1 / a : a));
  const under = items.some(i => i.caption) ? CAPTION_MM : 0;
  const top = name ? NAME_MM : 0;
  const rows = gridRows(aspects, paper.widthMm - 2 * EDGE_MM, paper.heightMm - 2 * EDGE_MM - top, GAP_MM, under);
  return (
    <Trimmed>
      <div className="flex h-full flex-col justify-center" style={{ padding: `${EDGE_MM}mm` }}>
        {name && <h1 className="font-display text-[22pt] font-bold leading-tight" style={{ height: `${NAME_MM}mm` }}>{name}</h1>}
        <div className="flex flex-col" style={{ gap: `${GAP_MM}mm` }}>
          {rows.map(row => (
            <div key={items[row.items[0]].key} className="flex justify-center" style={{ gap: `${GAP_MM}mm` }}>
              {row.items.map(i => {
                const item = items[i];
                return (
                  <figure key={item.key} style={{ width: `${row.height * aspects[i]}mm` }}>
                    <div className="relative" style={{ height: `${row.height}mm` }}><BookPicture src={item.src} alt={item.alt} frame={frames[i]} /></div>
                    {under > 0 && <figcaption className="truncate pt-[1.5mm] text-[8.5pt] leading-none text-[var(--paper-quiet)]" style={{ height: `${under}mm` }}>{item.caption}</figcaption>}
                  </figure>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </Trimmed>
  );
}

/** One sheet of pictures of an object. Fills the sheet, bleed included. */
export function ObjectPlate({ piece, design, paper, pictures, name, frame }: {
  piece: Extract<BookPiece, { kind: 'picture' | 'grid' | 'compare' }>;
  design: BookDesign;
  paper: Paper;
  /** The object's printed pictures, the main one first. */
  pictures: StoryPicture[];
  name: string;
  /** One single frame, for the page that sets it beside the finished picture. */
  frame: SingleFrame | undefined;
}) {
  const { t } = useTranslation('catalogs');
  const caption = pictureCaption(design, piece.objectId);
  const find = (id: string) => pictures.find(p => p.id === id);

  if (piece.kind === 'grid') {
    return (
      <Rows paper={paper} name={piece.named ? name : null}
        items={piece.pictureIds.flatMap(id => { const p = find(id); return p ? [{ key: id, src: p.url, small: smallPicture(p), alt: name, caption: caption(p), design, objectId: piece.objectId }] : []; })}
      />
    );
  }
  if (piece.kind === 'compare') {
    const main = pictures[0];
    if (!main || !frame) return null;
    return (
      <Rows paper={paper} name={null} items={[
        { key: 'frame', src: frame.url, small: frame.url.replace(/([?&]size=)print\b/, '$1preview'), alt: name, caption: frame.exposure ? t('books.compare.frameOf', { exposure: frame.exposure }) : t('books.compare.frame') },
        { key: main.id, src: main.url, small: smallPicture(main), alt: name, caption: main.stackedSec ? t('books.compare.finishedOf', { time: formatDuration(main.stackedSec) }) : t('books.compare.finished'), design, objectId: piece.objectId },
      ]} />
    );
  }
  const picture = find(piece.pictureId);
  if (!picture) return null;
  const framing = frameOf(design, piece.objectId, picture.id);
  if (piece.view === 'whole') {
    // Shown whole unless it was cropped by hand, then the crop fills the same place.
    return (
      <Trimmed>
        <div className="flex h-full flex-col" style={{ padding: `${EDGE_MM}mm` }}>
          <div className="relative min-h-0 flex-1"><BookPicture src={picture.url} alt={name} frame={framing} fit={isWholeFrame({ ...framing, turn: 0 }) ? 'contain' : 'cover'} /></div>
          {(piece.named || caption(picture)) && (
            <p className="pt-[4mm] text-center text-[9pt] text-[var(--paper-quiet)]">
              {piece.named && <span className="block font-display text-[16pt] font-bold text-[var(--paper-ink)]">{name}</span>}
              {caption(picture)}
            </p>
          )}
        </div>
      </Trimmed>
    );
  }
  // Two pages: each sheet shows its half of one picture laid over both, out to the bleed at the outer edges.
  const across = piece.view === 'page' ? undefined : {
    width: `calc(${2 * paper.widthMm}mm + 2 * var(--bleed))`, left: piece.view === 'left' ? 0 : `-${paper.widthMm}mm`,
  };
  return (
    <>
      <div className={`absolute inset-y-0 ${across ? '' : 'inset-x-0'}`} style={across}><BookPicture src={picture.url} alt={name} frame={framing} /></div>
      {piece.named && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-[calc(var(--bleed)_+_14mm)] pb-[calc(var(--bleed)_+_12mm)] pt-[30mm] text-[#f7f6f2]">
          <h1 className="font-display text-[24pt] font-bold leading-tight">{name}</h1>
          {caption(picture) && <p className="mt-1 text-[9pt]">{caption(picture)}</p>}
        </div>
      )}
    </>
  );
}
