import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueries } from '@tanstack/react-query';
import type { BookContent, BookDraft } from '../../../hooks/useBookContent';
import { smallPicture } from '../../../hooks/useBookContent';
import { getIntegrationByFilter } from '../../../lib/api/library';
import { bookIndex, chapterInBook, paragraphs, type BookFacts } from '../../../lib/book';
import { frameOf, lookOf, type BookDesign } from '../../../lib/bookDesign';
import type { BookPiece } from '../../../lib/bookPlan';
import { formatDuration } from '../../../lib/captureMetrics';
import { formatNumber } from '../../../lib/formatLocale';
import { filterLabel, storyNights } from '../../../lib/objectStory';
import { isSameName } from '../../../lib/sameName';
import { familyIds } from '../../../lib/variantFamily';
import { BookColophon, BookTitlePage } from '../BookEnds';
import { NightsChart } from '../NightsChart';
import { StoryChapter } from '../StoryChapter';
import { BookPicture } from './BookPicture';
import { ObjectPlate } from './ObjectPlates';
import { ObjectText } from './ObjectText';
import { pageName, partsOf, sectionTitle, sideMm } from './pageNames';
import { useOpeningLine } from '../../../hooks/useOpeningLine';

interface PageProps {
  book: BookDraft;
  content: BookContent;
  design: BookDesign;
  /** The page a part starts on, by its key; null where the pages are not counted (the editor's preview). */
  pageOf: ((key: string) => number) | null;
}

/** What one piece of the book shows, to be placed on its sheet by the print view or the editor's preview. */
export function BookPageContent({ piece, printedOn, ...props }: PageProps & { piece: BookPiece; printedOn: Date }) {
  const { book, content, design } = props;
  const contentMm = content.paper.widthMm - 2 * sideMm(content.paper, design.margins);
  switch (piece.kind) {
    case 'blank': return null;
    case 'section': return <SectionPage group={piece.group} count={piece.count} design={design} />;
    case 'picture': case 'grid': case 'compare': {
      const p = content.pictures.get(piece.objectId);
      return (
        <ObjectPlate piece={piece} design={design} paper={content.paper} pictures={p?.main ? [p.main, ...p.extras] : []}
          name={content.nameOf(piece.objectId)} frame={content.singleFrames.get(piece.objectId)} />
      );
    }
    case 'text': {
      const look = lookOf(design, piece.objectId);
      const main = content.pictures.get(piece.objectId)?.main;
      const written = look.captions && main && (look.layout === 'page' || look.layout === 'spread') ? design.objects[piece.objectId]?.captionTexts?.[main.id] : null;
      return <ObjectText objectId={piece.objectId} design={design} name={content.nameOf(piece.objectId)} contentMm={contentMm} caption={written} />;
    }
    case 'details': return <DetailsPage objectId={piece.objectId} {...props} contentMm={contentMm} />;
    case 'front':
      if (piece.page === 'title') return <BookTitlePage title={book.title} subtitle={book.subtitle} author={design.coverAuthor} facts={content.facts} photo={design.style === 'photo'} />;
      if (piece.page === 'dedication') return <Standing text={design.dedication ?? ''} center />;
      if (piece.page === 'introduction') return <Introduction text={book.introduction} photo={design.style === 'photo'} />;
      return <Contents {...props} />;
    case 'back':
      if (piece.page === 'nights') return <NightsPage content={content} contentMm={contentMm} moon={design.look.moon || design.style === 'photo'} />;
      if (piece.page === 'log') return <LogPage content={content} design={design} />;
      if (piece.page === 'index') return <IndexPage {...props} />;
      if (piece.page === 'equipment') return <EquipmentPage content={content} facts={content.facts} />;
      if (piece.page === 'author') return <AuthorPage design={design} />;
      if (piece.page === 'closing') return <Standing text={design.closingText ?? ''} />;
      return <BookColophon facts={content.facts} telescopes={[...content.telescopeNames.values()]} printedOn={printedOn} />;
  }
}

function DetailsPage({ objectId, book, content, design, contentMm }: PageProps & { objectId: string; contentMm: number }) {
  const look = lookOf(design, objectId);
  const own = design.objects[objectId];
  const object = content.chapters.find(c => c.id === objectId);
  const line = useOpeningLine(object?.distanceLy, new Date().getFullYear());
  return (
    <StoryChapter
      objectId={objectId}
      parts={partsOf(look)}
      picture={book.objectImageIds?.[objectId] ?? null}
      more={{ perObject: look.pictures, chosen: book.objectPictureIds?.[objectId], layout: look.arrange }}
      inBook={{ ...chapterInBook(content.paper, look.layout === 'details' ? 'detailed' : 'picture'), widthMm: contentMm }}
      look={look}
      words={{ name: own?.name, opening: look.opening ? own?.openingText || line : null, story: own?.storyText, captions: own?.captionTexts }}
      frames={own?.frames}
    />
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="mb-4 font-display text-[18pt] font-bold in-data-[book-style=photo]:mb-8 in-data-[book-style=photo]:mt-[10mm] in-data-[book-style=photo]:text-[34pt] in-data-[book-style=photo]:leading-none" data-keep="next">{children}</h2>
);

/** A few words alone on a page, a third of the way down. */
function Standing({ text, center = false }: { text: string; center?: boolean }) {
  return (
    <div data-keep className={`break-inside-avoid pt-[70mm] ${center ? 'text-center italic' : ''}`}>
      {paragraphs(text).map((p, i) => <p key={i} className={`max-w-[150mm] whitespace-pre-line text-pretty text-[calc(19pt*var(--book-scale))] font-light leading-[1.35] ${center ? 'mx-auto' : ''} ${i > 0 ? 'mt-5' : ''}`}>{p}</p>)}
    </div>
  );
}

function Introduction({ text, photo }: { text: string | null; photo: boolean }) {
  const { t } = useTranslation('catalogs');
  const all = paragraphs(text);
  if (!photo) {
    return (
      <>
        <Heading>{t('books.introduction')}</Heading>
        {all.map((p, i) => <p key={i} className="mb-3 whitespace-pre-line">{p}</p>)}
      </>
    );
  }
  // In a photo book the first paragraph is the way in, large; a long one reads better at the size of the rest.
  const lead = (all[0]?.length ?? 0) <= 420;
  return (
    <div className="pt-[50mm]">
      {all.map((p, i) => (i === 0 && lead
        ? <p key={i} className="mb-[10mm] max-w-[150mm] whitespace-pre-line text-pretty text-[calc(20pt*var(--book-scale))] font-light leading-[1.32]">{p}</p>
        : <p key={i} className="mb-3 max-w-[118mm] whitespace-pre-line text-pretty text-[11.5pt] leading-[1.6]">{p}</p>))}
    </div>
  );
}

function SectionPage({ group, count, design }: { group: string; count: number; design: BookDesign }) {
  const { t } = useTranslation('catalogs');
  return (
    <div data-keep className="break-inside-avoid pt-[90mm]">
      <h1 className={`font-display font-bold leading-none ${design.style === 'photo' ? 'text-[calc(56pt*var(--book-scale))]' : 'text-[34pt]'}`}>{sectionTitle(design, group, t)}</h1>
      <p className="mt-4 text-[12pt] text-[var(--paper-quiet)]">{t('books.ends.objects', { count })}</p>
    </div>
  );
}

function TocLine({ label, detail, page, small }: { label: string; detail?: string | null; page: number | null; small?: boolean }) {
  return (
    <li className={`flex items-baseline gap-2 break-inside-avoid ${small ? 'text-[9.5pt]' : ''}`} data-keep>
      <span>
        {label}
        {detail && <span className="text-[var(--paper-quiet)]"> {detail}</span>}
      </span>
      {page !== null && (
        <>
          <span className="min-w-4 flex-1 border-b border-dotted border-[var(--paper-rule)]" aria-hidden="true" />
          <span className="tabular-nums">{page}</span>
        </>
      )}
    </li>
  );
}

function Contents({ content, design, pageOf }: PageProps) {
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const at = (key: string) => (pageOf ? pageOf(key) : null);
  const front = content.front.filter(p => p.numbered && p.key !== 'contents');
  const back = content.back.filter(p => p.numbered);
  const label = (p: BookPiece) => pageName(p.kind === 'front' || p.kind === 'back' ? p.page : '', t);
  const start = (id: string, group: string | null, i: number) => design.sections !== 'none' && content.planned[i - 1]?.group !== group
    ? <li key={`group-${id}`} data-keep="next" className="break-after-avoid pt-3 font-display text-[12pt] font-semibold">{sectionTitle(design, group ?? '', t)}</li> : null;

  const pageNumber = (page: number | null) => (page !== null ? <span className="text-[10pt] tabular-nums text-[var(--paper-quiet)]">{page}</span> : <span aria-hidden="true" />);
  const textRow = (p: BookPiece) => {
    const page = at(p.key);
    return (
      <li key={p.key} data-keep className="flex break-inside-avoid items-baseline gap-2">
        <span>{label(p)}</span>
        {page !== null && <span className="min-w-4 flex-1 border-b border-dotted border-[var(--paper-rule)]" aria-hidden="true" />}
        {pageNumber(page)}
      </li>
    );
  };

  if (design.contents === 'pictures' || design.contents === 'picturesPlain') {
    const withDistances = design.contents === 'pictures';
    return (
      <>
        <Heading>{t('books.contents')}</Heading>
        {front.length > 0 && (
          <ol className="space-y-1.5">{front.map(textRow)}</ol>
        )}
        <ol>
          {content.planned.flatMap((o, i) => {
            const object = content.chapters.find(c => c.id === o.id)!;
            const main = content.pictures.get(o.id)?.main;
            const line = !withDistances ? null : object.distanceLy
              ? to('objectStory.lightYears', { value: formatNumber(object.distanceLy, { maximumFractionDigits: 0 }) })
              : object.type;
            return [start(o.id, o.group, i), (
              <li key={o.id} data-keep className="grid break-inside-avoid grid-cols-[24mm_minmax(0,1fr)_auto] items-start gap-x-[7mm] pb-[5mm]">
                <span className="relative block h-[24mm] w-[24mm] shrink-0">
                  {main && <BookPicture src={smallPicture(main, 600)} alt="" frame={frameOf(design, o.id, main.id)} />}
                </span>
                <span className="min-w-0">
                  <span className="block font-display text-[16pt] leading-tight">{content.nameOf(o.id)}</span>
                  {line && <span className="mt-1 block text-[10pt] text-[var(--paper-quiet)]">{line}</span>}
                </span>
                <span className="pt-[1mm]">{pageNumber(at(o.id))}</span>
              </li>
            )];
          })}
        </ol>
        {back.length > 0 && (
          <>
            <h3 className="mb-1.5 mt-[8mm] break-after-avoid text-[9pt] font-semibold text-[var(--paper-quiet)]" data-keep="next">{t('books.design.after')}</h3>
            <ol className="space-y-1.5">{back.map(textRow)}</ol>
          </>
        )}
      </>
    );
  }
  return (
    <>
      <Heading>{t('books.contents')}</Heading>
      <ol className="space-y-1.5">
        {front.map(p => <TocLine key={p.key} label={label(p)} page={at(p.key)} />)}
        {content.planned.flatMap((o, i) => {
          const c = content.chapters.find(x => x.id === o.id)!;
          return [start(o.id, o.group, i), <TocLine key={o.id} label={content.nameOf(o.id)} detail={isSameName(c.catalogId, c.name) ? null : c.catalogId} page={at(o.id)} />];
        })}
        {back.map(p => <TocLine key={p.key} label={label(p)} page={at(p.key)} />)}
      </ol>
    </>
  );
}

function IndexPage({ book, content, pageOf }: PageProps) {
  const { t } = useTranslation('catalogs');
  const groups = bookIndex(content.chapters.map(c => ({
    id: c.id, name: content.nameOf(c.id), catalogId: c.catalogId, constellation: c.constellation || null, page: pageOf?.(c.id) ?? 0,
  })), book.index);
  return (
    <>
      <Heading>{t('books.index')}</Heading>
      {groups.map(g => (
        <div key={g.key || '-'} className="mb-3">
          <h3 className="mb-1 break-after-avoid text-[9pt] font-semibold text-[var(--paper-quiet)]" data-keep="next">{g.key || t('books.indexOther')}</h3>
          <ol className="space-y-0.5">
            {g.entries.map(e => <TocLine key={e.id} label={e.name} detail={isSameName(e.catalogId, e.name) ? null : e.catalogId} page={pageOf ? e.page : null} small />)}
          </ol>
        </div>
      ))}
    </>
  );
}

function LogPage({ content, design }: { content: BookContent; design: BookDesign }) {
  const { t } = useTranslation('catalogs');
  return (
    <>
      <Heading>{t('books.log')}</Heading>
      {content.chapters.map(c => (
        <StoryChapter key={c.id} objectId={c.id} parts={partsOf(design.look)} picture={null} logOnly look={design.look} words={{ name: content.nameOf(c.id) }} />
      ))}
    </>
  );
}

/** The time gathered on every object of the book, night by night. */
function useBookNights(content: BookContent) {
  const integrations = useQueries({
    queries: content.chapters.map(c => ({ queryKey: ['integration-filters', c.id], queryFn: () => getIntegrationByFilter(c.id) })),
  });
  return content.chapters.map((c, i) => ({
    id: c.id,
    nights: storyNights(content.observations.data ?? [], familyIds(content.objects.data, c.id), integrations[i]?.data),
    integration: integrations[i]?.data,
  })).filter(r => r.nights.length > 0);
}

function NightsPage({ content, contentMm, moon }: { content: BookContent; contentMm: number; moon: boolean }) {
  const { t } = useTranslation('catalogs');
  const rows = useBookNights(content);
  const total = rows.reduce((s, r) => s + r.nights.reduce((n, x) => n + x.exposureSec, 0), 0);
  const { nights } = content.facts;
  return (
    <>
      <Heading>{t('books.nightsTitle', { count: nights, n: formatNumber(nights) })}</Heading>
      <p data-keep className="mb-[8mm] max-w-[118mm] text-[11pt] leading-[1.55]">
        {t('books.nightsHow')}{moon ? ` ${t('books.nightsMoon')}` : ''}{total > 0 ? ` ${t('books.nightsTotal', { time: formatDuration(total) })}` : ''}
      </p>
      <NightsChart rows={rows.map(r => ({ name: content.nameOf(r.id), nights: r.nights }))} moon={moon} widthMm={contentMm} rowMm={rows.length <= 5 ? 26 : 16} />
    </>
  );
}

function EquipmentPage({ content, facts }: { content: BookContent; facts: BookFacts }) {
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const rows = useBookNights(content);
  const filters = new Map<string, number>();
  for (const r of rows) for (const f of r.integration?.filters ?? []) {
    const name = filterLabel(f.filter, to);
    filters.set(name, (filters.get(name) ?? 0) + f.exposureSec);
  }
  const nightsWith = (id: string) => new Set(content.nightsSeen.filter(o => o.telescopeId === id && content.chapters.some(c => c.id === o.objectId)).map(o => o.date)).size;
  const line = (label: string, value: string) => (
    <li key={label} data-keep className="flex break-inside-avoid justify-between gap-6 border-b border-[var(--paper-rule)] py-1.5"><span>{label}</span><span className="tabular-nums text-[var(--paper-quiet)]">{value}</span></li>
  );
  return (
    <>
      <Heading>{pageName('equipment', t)}</Heading>
      {facts.telescopeIds.length > 0 && (
        <section className="mb-6">
          <h3 className="mb-1 font-display text-[12pt] font-semibold" data-keep="next">{t('books.ends.telescopes')}</h3>
          <ul>{facts.telescopeIds.flatMap(id => { const name = content.telescopeNames.get(id); const n = nightsWith(id); return name ? [line(name, to('objectStory.chart.nights', { count: n, n: formatNumber(n) }))] : []; })}</ul>
        </section>
      )}
      {filters.size > 0 && (
        <section>
          <h3 className="mb-1 font-display text-[12pt] font-semibold" data-keep="next">{t('books.filters')}</h3>
          <ul>{[...filters].sort((a, b) => b[1] - a[1]).map(([name, sec]) => line(name, formatDuration(sec)))}</ul>
        </section>
      )}
    </>
  );
}

function AuthorPage({ design }: { design: BookDesign }) {
  const { t } = useTranslation('catalogs');
  return (
    <>
      <Heading>{design.coverAuthor?.trim() || pageName('author', t)}</Heading>
      {paragraphs(design.authorText ?? null).map((p, i) => <p key={i} className="mb-3 max-w-[118mm] whitespace-pre-line text-[11.5pt] leading-[1.6]">{p}</p>)}
    </>
  );
}
