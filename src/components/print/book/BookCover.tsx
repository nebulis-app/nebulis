import type { StoryPicture } from '../../../lib/objectStory';
import { WHOLE_FRAME, type BookDesign } from '../../../lib/bookDesign';
import { BookPicture } from './BookPicture';

/**
 * The front cover. The title stands under the picture (`below`, the picture on the top 72%), or on it, at the top, the
 * middle or the bottom, over a soft shade that keeps it readable on any sky. Its box is the sheet with its bleed.
 */
export function BookCover({ title, subtitle, design, picture, objectName }: {
  title: string; subtitle: string | null; design: BookDesign; picture: StoryPicture | null; objectName: string;
}) {
  const at = picture ? design.coverTitle : 'below';
  const photo = design.style === 'photo';
  const author = design.coverAuthor?.trim();
  const image = picture && <BookPicture src={picture.url} alt={objectName} frame={design.coverFrame ?? WHOLE_FRAME} />;
  const heading = photo
    ? 'text-[calc(60pt*var(--book-scale))] leading-[0.95]'
    : 'text-[28pt] leading-tight';
  const words = (quiet: string) => (
    <div>
      <h1 className={`font-display font-bold break-words text-balance ${heading}`}>{title}</h1>
      {subtitle && <p className={`${photo ? 'mt-4 text-[14pt] leading-snug' : 'mt-2 text-[13pt]'} ${quiet}`}>{subtitle}</p>}
    </div>
  );
  if (at === 'below') {
    return (
      <>
        <div className={`relative w-full ${picture ? 'h-[72%]' : 'h-[45%] bg-[var(--paper-block)]'}`}>{image}</div>
        <div className="flex flex-1 flex-col justify-between px-[calc(var(--bleed)_+_14mm)] pb-[calc(var(--bleed)_+_12mm)] pt-[12mm]">
          {words('text-[var(--paper-quiet)]')}
          {author && <p className="text-[12pt]">{author}</p>}
        </div>
      </>
    );
  }
  const shade = { top: 'from-black/70 via-black/20 to-transparent bg-gradient-to-b', bottom: 'from-black/75 via-black/25 to-transparent bg-gradient-to-t', center: 'bg-black/35' }[at];
  const place = { top: 'justify-start', center: 'justify-center text-center', bottom: 'justify-end' }[at];
  return (
    <div className="relative flex-1 text-[#f7f6f2]">
      {image}
      <div className={`absolute inset-0 ${shade}`} aria-hidden="true" />
      <div className={`absolute inset-0 flex flex-col px-[calc(var(--bleed)_+_16mm)] py-[calc(var(--bleed)_+_18mm)] ${place}`}>
        {words('text-[#f7f6f2]/85')}
        {author && (
          <p className={at === 'bottom' ? 'mt-[10mm] text-[12pt]' : `absolute inset-x-[calc(var(--bleed)_+_16mm)] bottom-[calc(var(--bleed)_+_16mm)] text-[12pt]`}>{author}</p>
        )}
      </div>
    </div>
  );
}
