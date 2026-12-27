import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useObjectStory } from '../../hooks/useObjectStory';
import { useStoryPictures } from '../../hooks/useStoryPictures';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { chapterPictures, mosaicRows } from '../../lib/book';
import type { BookPictureLayout } from '../../lib/api/books';
import { useImageAspects } from '../../hooks/useImageAspects';
import { nightLabel, nightRows, chosenCover, type StoryPart, type StoryPicture } from '../../lib/objectStory';
import { BOOK_FACTS, type BookFact, type BookFrame, type BookLook } from '../../lib/bookDesign';
import { BookPicture } from './book/BookPicture';
import { NightsTable } from './NightsTable';
import { NightsChart } from './NightsChart';
import { isSameName } from '../../lib/sameName';

/** Up to this width-to-height ratio a picture stands beside the text: under it, half the page's width would stay empty. */
const UPRIGHT_ASPECT = 0.8;

const WORK_FACTS: BookFact[] = ['integration', 'frames', 'dates', 'telescopes', 'filters'];

/** Up to this many rows, an object's log never splits across two pages. */
const LOG_ROWS_KEPT_WHOLE = 25;

/** The tallest a mosaic row may be outside a book, in mm. */
const MOSAIC_MAX_ROW_MM = 150;

interface Props {
  objectId: string;
  parts: StoryPart[];
  /** The picture picked by hand; null for the one pickStoryPicture chooses. */
  picture: string | null;
  /**
   * Set in a book: the picture's largest height in mm, the same on screen and on paper so the page count measured on
   * screen holds in print, and table headings that do not repeat on each page (the count does not include them).
   * `pictureFirst` opens the chapter with the picture, its name under it (lib/book.ts chapterInBook).
   */
  inBook?: { pictureMaxMm: number; pictureFirst?: boolean; widthMm?: number };
  /** More pictures under the main one: how many in all (0 for no limit) and, if chosen, which (ids or library paths). */
  more?: { perObject: number; chosen?: string[]; layout?: BookPictureLayout };
  /** Only the object's name and its nights, for the observing log at the back of a book. */
  logOnly?: boolean;
  /** In a book: what the chapter shows beyond `parts`, and the words written for it. */
  look?: BookLook;
  words?: { name?: string | null; opening?: string | null; story?: string | null; captions?: Record<string, string> };
  /** Pictures cropped or turned by hand, by picture id. */
  frames?: Record<string, BookFrame>;
}

/**
 * One object's chapter: its name, its picture, what the catalog says about it, and the nights spent on it with their
 * Moon and weather. Printed alone (pages/print/ObjectStory.tsx) or as a chapter of a book (pages/print/BookPrint.tsx).
 *
 * Printed alone, an upright picture (a Seestar's) stands beside the name and what the catalog says, so it is as large as the
 * page allows; a wide one takes the page's whole width.
 *
 * The blocks that must not be cut across two pages carry `data-keep` (`data-keep="next"` for a heading that stays with
 * what follows), so a book can count the pages each chapter takes (lib/book.ts paginate). Nothing printed says where the
 * pictures were taken.
 */
export function StoryChapter({ objectId, parts, picture: pictureId, inBook, more, logOnly = false, look, words, frames }: Props) {
  const { t } = useTranslation('observations');
  const shows = (p: StoryPart) => parts.includes(p);
  const { pictures } = useStoryPictures(objectId);
  // Each night's detail carries its weather and its note; only read when a part that uses them is shown.
  const story = useObjectStory(objectId, { details: shows('conditions') || shows('notes') });
  const { object, nights, totalSec, rigs, notes, facts, span } = story;
  const name = words?.name || story.name;
  const about = words?.story || story.about;
  const aboutFromWikipedia = !words?.story && story.aboutFromWikipedia;
  const wanted = look?.facts ?? BOOK_FACTS;
  const listed = (keys: readonly BookFact[]) => wanted.filter(k => keys.includes(k)).map(k => facts[k]);
  const moon = look ? look.moon : shows('conditions');
  const weather = look ? look.weather : shows('conditions');
  const quiet = 'text-[var(--paper-quiet)]';

  const { main: picture, extras } = chapterPictures(pictures, chosenCover(object), pictureId, more?.perObject ?? 1, more?.chosen);
  // Picture first: the chapter opens with the main picture, the others after it.
  const opener = !!inBook?.pictureFirst && shows('picture') && !!picture;
  const mosaic = more?.layout === 'mosaic' && !!picture && extras.length > 0;
  // Side by side sets the pictures together, in rows of the same height. In a book the main picture stands alone, larger
  // than the others, which make the rows.
  const mosaicPictures = mosaic ? (inBook ? extras : [picture, ...extras]) : [];
  // After a full-page opener the other pictures stay smaller, about half a page a row at most.
  const rowMaxMm = inBook ? inBook.pictureMaxMm * (opener ? 0.55 : 0.4) : MOSAIC_MAX_ROW_MM;
  const turned = (p: StoryPicture, aspect: number) => ((frames?.[p.id]?.turn ?? 0) % 180 === 0 ? aspect : 1 / aspect);
  const mosaicAspects = useImageAspects(mosaicPictures.map(p => p.url));
  const aspects = mosaicAspects.map((a, i) => turned(mosaicPictures[i], a));
  // A picture cropped or turned by hand keeps its own shape (upright or on its side) and shows its crop inside it.
  const mainFrame = picture && inBook ? frames?.[picture.id] : undefined;
  const [framedAspect] = useImageAspects(picture && mainFrame ? [picture.url] : []);
  const framedMain = picture && mainFrame && (
    <div className="relative mx-auto" style={{ aspectRatio: turned(picture, framedAspect), width: `min(100%, ${(inBook!.pictureMaxMm * turned(picture, framedAspect)).toFixed(1)}mm)` }}>
      <BookPicture src={picture.url} alt={name} frame={mainFrame} />
    </div>
  );
  const [pictureAspect] = useImageAspects(!inBook && picture ? [picture.url] : []);
  const beside = !inBook && !mosaic && !!picture && shows('picture') && shows('about') && pictureAspect <= UPRIGHT_ASPECT;
  const mosaicLines = mosaicRows(aspects).map(row => row.map(i => ({ p: mosaicPictures[i], aspect: aspects[i] })));
  const extraRows = mosaic ? [] : Array.from({ length: Math.ceil(extras.length / 2) }, (_, i) => extras.slice(i * 2, i * 2 + 2));

  const plainHeader = (
    <header className="mb-4 break-inside-avoid" data-keep>
      <h1 className="font-display text-[22pt] font-bold leading-tight">{name}</h1>
      <p className={`mt-1 text-[10pt] ${quiet}`}>
        {[isSameName(object?.catalogId, name) ? null : object?.catalogId, object?.type, object?.constellation].filter(Boolean).join(' · ')}
      </p>
      {words?.opening && <p className="mt-3 text-[13pt] leading-snug">{words.opening}</p>}
    </header>
  );
  // The type and constellation stand under the name already. In a book the words come before the figures.
  const aboutFacts = <StoryFacts narrow={beside} facts={listed(inBook ? ['magnitude', 'size', 'distance', 'position', 'names'] : BOOK_FACTS.filter(f => !WORK_FACTS.includes(f)))} />;
  const aboutWords = (!look || look.story) && about && (
    <>
      <p className={`mt-3 whitespace-pre-line ${inBook ? 'max-w-[140mm] text-[11pt] leading-relaxed' : ''}`}>{about}</p>
      {aboutFromWikipedia && <p className={`mt-1 text-[7.5pt] ${quiet}`}>{t('objectStory.wikipediaCredit')}</p>}
    </>
  );
  const aboutSection = shows('about') && (
    <StorySection title={t('objectStory.about')}>
      {inBook ? <>{aboutWords}{aboutWords && <div className="h-3" />}{aboutFacts}</> : <>{aboutFacts}{aboutWords}</>}
    </StorySection>
  );

  // A short log is kept whole on one page, as its headings do not repeat on the next.
  const wholeLog = logOnly && (nightRows(nights.length) === 'years' || nights.length <= LOG_ROWS_KEPT_WHOLE);
  const table = <NightsTable story={story} moon={moon} weather={weather} whole={wholeLog} fixedHead={!!inBook || logOnly} />;

  if (logOnly) {
    if (nights.length === 0) return null;
    return (
      <section className={`mb-5 ${wholeLog ? 'break-inside-avoid' : ''}`} data-keep={wholeLog ? true : undefined}>
        <h3 className="break-after-avoid font-display text-[12pt] font-semibold" data-keep={wholeLog ? undefined : 'next'}>
          {name}
          {!!totalSec && <span className={`font-normal ${quiet}`}> · {formatDuration(totalSec)}</span>}
        </h3>
        {table}
      </section>
    );
  }

  return (
    <>
      {opener ? (
        <>
          {/* Held by the page's height when tall, by its width when wide; measured apart from its caption, as it prints
              at exactly this size (only text is counted with room to grow). */}
          <div className="break-inside-avoid" data-keep data-story-opener>
            {framedMain || (
              <img
                src={picture.url}
                alt={name}
                style={{ maxHeight: `${inBook!.pictureMaxMm}mm` }}
                className="mx-auto block h-auto max-w-full"
              />
            )}
          </div>
          <header className="mb-6 mt-4 break-inside-avoid" data-keep>
            <h1 className="font-display text-[22pt] font-bold leading-tight">{name}</h1>
            <p className={`mt-1 text-[10pt] ${quiet}`}>
              {[isSameName(object?.catalogId, name) ? null : object?.catalogId, object?.type, object?.constellation].filter(Boolean).join(' · ')}
            </p>
            {nights.length > 0 && (
              <p className={`mt-0.5 text-[9pt] ${quiet}`}>
                {[
                  totalSec ? formatDuration(totalSec) : null,
                  span,
                  rigs.join(', ') || null,
                ].filter(Boolean).join(' · ')}
              </p>
            )}
            {words?.opening && <p className="mt-3 text-[13pt] leading-snug">{words.opening}</p>}
          </header>
        </>
      ) : beside ? (
        // The text runs on under the picture when it is the longer of the two, as on a small page.
        <div className="mb-5 flow-root">
          <img src={picture.url} alt={name} data-story-beside className="float-left mb-[4mm] mr-[7mm] block h-auto w-1/2" />
          {plainHeader}
          {aboutSection}
        </div>
      ) : plainHeader}

      {shows('picture') && (!mosaic || inBook) && !opener && !beside && (
        picture ? (
          <figure className="mb-5 break-inside-avoid" data-keep>
            {framedMain || (
              <img
                src={picture.url}
                alt={name}
                style={inBook ? { maxHeight: `${inBook.pictureMaxMm}mm` } : undefined}
                className={`mx-auto w-full object-contain ${inBook ? '' : 'max-h-[150mm]'}`}
              />
            )}
          </figure>
        ) : (
          <p className={`mb-5 text-[9pt] italic ${quiet}`}>{t('objectStory.noPicture')}</p>
        )
      )}

      {shows('picture') && mosaic && mosaicLines.map(line => {
        const sum = line.reduce((n, x) => n + x.aspect, 0);
        return (
          // A row fills the page's width, unless that would make it taller than a picture may be: then it is narrower.
          <div key={line[0].p.id} className="mx-auto mb-[2mm] flex break-inside-avoid gap-[2mm]" data-keep data-story-mosaic
            style={{ maxWidth: `min(100%, ${(sum * rowMaxMm).toFixed(1)}mm)` }}>
            {line.map(({ p, aspect }) => (
              <figure key={p.id} style={{ flex: `${aspect} 1 0%` }} className="min-w-0">
                {frames?.[p.id]
                  ? <div className="relative w-full" style={{ aspectRatio: aspect }}><BookPicture src={p.url} alt={name} frame={frames[p.id]} /></div>
                  : <img src={p.url} alt={name} style={{ aspectRatio: aspect }} className="block h-auto w-full object-cover" />}
                {inBook && look?.captions !== false && (words?.captions?.[p.id] || p.date) && (
                  <figcaption className={`mt-1 text-center text-[8pt] ${quiet}`}>
                    {words?.captions?.[p.id] ?? [nightLabel(p.date!), p.stackedSec ? formatDuration(p.stackedSec) : null].filter(Boolean).join(' · ')}
                  </figcaption>
                )}
              </figure>
            ))}
          </div>
        );
      })}

      {shows('picture') && extraRows.map(row => (
        // A row at a time stays whole, so a long set runs over to the next page between rows.
        <div key={row[0].id} className="mb-4 grid break-inside-avoid grid-cols-2 gap-x-4" data-keep>
          {row.map(p => (
            <figure key={p.id} data-story-extra>
              {frames?.[p.id]
                ? <div className="relative h-[58mm] w-full"><BookPicture src={p.url} alt={name} frame={frames[p.id]} fit={frames[p.id].zoom > 1 ? 'cover' : 'contain'} /></div>
                : <img src={p.url} alt={name} className="h-[58mm] w-full object-contain" />}
              <figcaption className={`mt-1 text-center text-[8pt] ${quiet}`}>
                {look?.captions === false ? '' : words?.captions?.[p.id] ?? (p.date ? nightLabel(p.date) : p.addedAt ? formatDate(new Date(p.addedAt), { day: 'numeric', month: 'short', year: 'numeric' }) : '')}
              </figcaption>
            </figure>
          ))}
        </div>
      ))}

      {!beside && aboutSection}

      {shows('work') && nights.length > 0 && (
        <StorySection title={t('objectStory.work')}>
          <StoryFacts facts={[...(look && look.nights === 'none' ? [] : [[t('objectStory.facts.nights'), formatNumber(nights.length)] as [string, string]]), ...listed(WORK_FACTS)]} />
          {(!look || look.nights === 'list') && table}
          {look?.nights === 'chart' && <NightsChart rows={[{ name: null, nights }]} moon={look.moon} widthMm={inBook?.widthMm} rowMm={34} />}
        </StorySection>
      )}

      {shows('notes') && notes.length > 0 && (
        <StorySection title={t('objectStory.notes')}>
          {notes.map(n => (
            <div key={n.date} className="mb-2 break-inside-avoid" data-keep>
              <p className={`text-[8pt] uppercase tracking-wide ${quiet}`}>{nightLabel(n.date)}</p>
              <p className="whitespace-pre-line">{n.text}</p>
            </div>
          ))}
        </StorySection>
      )}
    </>
  );
}

function StorySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className="mb-1.5 break-after-avoid font-display text-[12pt] font-semibold" data-keep="next">{title}</h2>
      {children}
    </section>
  );
}

function StoryFacts({ facts, narrow = false }: { facts: [string, ReactNode][]; /** Two columns, for half a page's width. */ narrow?: boolean }) {
  const shown = facts.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (shown.length === 0) return null;
  return (
    <dl className={`grid break-inside-avoid grid-cols-2 gap-y-1.5 ${narrow ? 'gap-x-4' : 'gap-x-6 sm:grid-cols-4 print:grid-cols-4'}`} data-keep>
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt className="text-[8pt] text-[var(--paper-quiet)]">{label}</dt>
          {/* "Emission/Reflection" may break after its slash, so it never runs into the next column. */}
          <dd className="min-w-0 break-words font-medium">{typeof value === 'string' ? value.replaceAll('/', '/\u200b') : value}</dd>
        </div>
      ))}
    </dl>
  );
}
