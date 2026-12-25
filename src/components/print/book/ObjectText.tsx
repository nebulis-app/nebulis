import { useTranslation } from 'react-i18next';
import { useObjectStory } from '../../../hooks/useObjectStory';
import { useOpeningLine } from '../../../hooks/useOpeningLine';
import { lookOf, type BookDesign } from '../../../lib/bookDesign';
import { formatDuration } from '../../../lib/captureMetrics';
import { formatNumber } from '../../../lib/formatLocale';
import { nightLabel } from '../../../lib/objectStory';
import { NightsChart } from '../NightsChart';
import { NightsTable } from '../NightsTable';

/**
 * The words of an object, on the page that faces its picture: its name, the opening line, the story, its nights if the
 * book lists them, and at the foot of the page the facts asked for. Runs over to more pages when it has to.
 */
export function ObjectText({ objectId, design, name, contentMm, caption }: {
  objectId: string; design: BookDesign; name: string; contentMm: number;
  /** Words written for the picture facing this page, which has no room for them itself. */
  caption?: string | null;
}) {
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const look = lookOf(design, objectId);
  const own = design.objects[objectId];
  const story = useObjectStory(objectId, { details: look.moon || look.weather || look.notes });
  const { nights, totalSec, span, facts } = story;
  const lastYear = Number(nights[nights.length - 1]?.date.slice(0, 4)) || new Date().getFullYear();
  const line = useOpeningLine(story.object?.distanceLy, lastYear);
  const opening = look.opening ? own?.openingText || line : null;
  const words = look.story ? own?.storyText || story.about : null;
  const photo = design.style === 'photo';
  const quiet = 'text-[var(--paper-quiet)]';
  const shown = look.facts.map(f => facts[f]).filter((f): f is [string, string] => !!f[1]);
  const list = (look.nights === 'list' || look.nights === 'chart') && nights.length > 0;

  return (
    // As tall as the page's own area less the room text is counted with, so the facts stand at its foot (see BookColophon).
    <div className={`flex min-h-[calc(var(--paper-h)_-_42mm)] flex-col ${photo ? 'pt-[10mm]' : ''}`}>
      <h1 data-keep className={`break-inside-avoid break-words text-balance font-display font-bold ${photo ? 'text-[calc(46pt*var(--book-scale))] leading-none' : 'text-[24pt] leading-tight'}`}>{name}</h1>
      {opening && (
        <p data-keep data-book-opening className={`break-inside-avoid text-pretty ${photo ? 'mt-[11mm] max-w-[150mm] text-[calc(21pt*var(--book-scale))] font-light leading-[1.28]' : 'mt-4 text-[14pt] leading-snug'}`}>{opening}</p>
      )}
      {words && (
        <div className={`max-w-[118mm] ${photo ? 'mt-[9mm] text-[11.5pt] leading-[1.6]' : 'mt-5 text-[11pt] leading-relaxed'}`}>
          {words.split(/\n\s*\n/).map((p, i) => <p key={i} className={`whitespace-pre-line text-pretty ${i > 0 ? 'mt-3' : ''}`}>{p.trim()}</p>)}
          {!own?.storyText && story.aboutFromWikipedia && <p className={`mt-1 text-[7.5pt] ${quiet}`}>{to('objectStory.wikipediaCredit')}</p>}
        </div>
      )}
      {caption && <p data-keep data-facing-caption className={`mt-[7mm] max-w-[118mm] text-[10pt] italic ${quiet}`}>{caption}</p>}
      {look.nights === 'summary' && nights.length > 0 && (
        <p data-keep className={`mt-[8mm] max-w-[118mm] ${photo ? 'italic' : ''}`}>
          {totalSec > 0
            ? t('books.nightsLine', { count: nights.length, n: formatNumber(nights.length), time: formatDuration(totalSec), span })
            : t('books.nightsLineNoTime', { count: nights.length, n: formatNumber(nights.length), span })}
        </p>
      )}
      {list && (
        <section className="mt-[8mm]">
          <h2 data-keep="next" className="break-after-avoid font-display text-[12pt] font-semibold">{to('objectStory.facts.nights')}</h2>
          {look.nights === 'list'
            ? <NightsTable story={story} moon={look.moon} weather={look.weather} fixedHead />
            : <NightsChart rows={[{ name: null, nights }]} moon={look.moon} widthMm={contentMm} rowMm={34} />}
        </section>
      )}
      {look.notes && story.notes.length > 0 && (
        <section className="mt-[8mm]">
          <h2 data-keep="next" className="mb-1.5 break-after-avoid font-display text-[12pt] font-semibold">{to('objectStory.notes')}</h2>
          {story.notes.map(n => (
            <div key={n.date} className="mb-2 max-w-[118mm] break-inside-avoid" data-keep>
              <p className={`text-[8.5pt] ${quiet}`}>{nightLabel(n.date)}</p>
              <p className="whitespace-pre-line">{n.text}</p>
            </div>
          ))}
        </section>
      )}
      {shown.length > 0 && (
        <dl data-keep className="mt-auto grid break-inside-avoid grid-cols-[auto_1fr] gap-x-5 gap-y-1 pt-[8mm] text-[9.5pt]">
          {shown.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className={quiet}>{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
