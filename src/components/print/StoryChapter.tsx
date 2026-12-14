import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueries, useQuery } from '@tanstack/react-query';
import { getAllProcessedImagesForObject, getIntegrationByFilter, getLibraryObjects } from '../../lib/api/library';
import { getCatalogEntry } from '../../lib/api/catalog';
import { getObservationDetail, getObservations } from '../../lib/api/observations';
import { listTelescopes } from '../../lib/api/telescopes';
import { formatDuration } from '../../lib/captureMetrics';
import { formatNumber } from '../../lib/formatLocale';
import {
  nightLabel, nightMoonPercent, pickStoryPicture, printableUrl, NIGHTS_LISTED_ONE_BY_ONE, storyNights, storyYears, type StoryPart,
} from '../../lib/objectStory';

interface Props {
  objectId: string;
  parts: StoryPart[];
  dark: boolean;
  /** The processed image picked by hand; null for the object's cover picture. */
  picture: string | null;
  /**
   * Set in a book: the picture's largest height in mm, the same on screen and on paper so the page count measured on
   * screen holds in print, and table headings that do not repeat on each page (the count does not include them).
   */
  inBook?: { pictureMaxMm: number };
}

/**
 * One object's chapter: its name, its picture, what the catalog says about it, and the nights spent on it with their
 * Moon and weather. Printed alone (pages/print/ObjectStory.tsx) or as a chapter of a book (pages/print/BookPrint.tsx).
 *
 * The blocks that must not be cut across two pages carry `data-keep` (`data-keep="next"` for a heading that stays with
 * what follows), so a book can count the pages each chapter takes (lib/book.ts paginate). Nothing printed says where the
 * pictures were taken.
 */
export function StoryChapter({ objectId, parts, dark, picture: pictureId, inBook }: Props) {
  const { t } = useTranslation('observations');
  const shows = (p: StoryPart) => parts.includes(p);

  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const object = objects.data?.find(o => o.id === objectId);
  const catalog = useQuery({
    queryKey: ['catalog', object?.catalogId],
    queryFn: () => getCatalogEntry(object!.catalogId),
    enabled: !!object?.catalogId,
    retry: false,
  });
  const images = useQuery({ queryKey: ['processed-images-all', objectId], queryFn: () => getAllProcessedImagesForObject(objectId) });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const integration = useQuery({ queryKey: ['integration-filters', objectId], queryFn: () => getIntegrationByFilter(objectId) });
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });

  const nights = storyNights(observations.data ?? [], objectId, integration.data);
  // Each night's detail carries its weather and its note; only read when a part that uses them is shown.
  const needDetails = shows('conditions') || shows('notes');
  const details = useQueries({
    queries: nights.map(n => ({
      queryKey: ['observation', objectId, n.date],
      queryFn: () => getObservationDetail(objectId, n.date),
      enabled: needDetails,
      staleTime: 5 * 60 * 1000,
    })),
  });
  const detailOf = (date: string) => details[nights.findIndex(n => n.date === date)]?.data;

  const picture = pickStoryPicture(images.data ?? [], object?.galleryImage, pictureId);
  const scopeName = (id: string | null) => telescopes.data?.find(s => s.id === id)?.name ?? null;

  const totalSec = nights.reduce((s, n) => s + n.exposureSec, 0) || integration.data?.totalExposureSec || 0;
  const totalFrames = nights.reduce((s, n) => s + n.frames, 0) || integration.data?.totalFrames || 0;
  const rigs = [...new Set(nights.map(n => scopeName(n.telescopeId)).filter((n): n is string => !!n))];
  const conditionsOf = (date: string) => {
    const d = detailOf(date);
    if (!d) return undefined;
    return { moonPercent: nightMoonPercent(date, d.startTime ?? null, d.endTime ?? null), cloudPercent: d.weather?.cloudCover ?? null };
  };
  const byYear = nights.length > NIGHTS_LISTED_ONE_BY_ONE ? storyYears(nights, conditionsOf) : null;
  const filterList = (fs: { filter: string | null; exposureSec: number }[]) =>
    fs.map(f => `${f.filter ?? t('objectStory.noFilter')} ${formatDuration(f.exposureSec)}`).join(', ');
  const notes = nights
    .map(n => ({ date: n.date, text: detailOf(n.date)?.note?.notes?.trim() ?? '' }))
    .filter(n => n.text);
  const name = object?.name ?? objectId;
  const aka = (catalog.data?.alsoKnownAs ?? object?.aliases ?? []).filter(a => a !== name && a !== object?.catalogId);
  const quiet = dark ? 'text-slate-400' : 'text-slate-500';
  // In a book every page is counted from the screen, so nothing may lay out differently on paper.
  const thead = inBook ? '[display:table-row-group]' : '';
  const headRow = `border-b text-left text-[8pt] uppercase tracking-wide ${dark ? 'border-slate-700 text-slate-400' : 'border-slate-300 text-slate-500'}`;
  const bodyRow = `break-inside-avoid border-b align-top ${dark ? 'border-slate-800' : 'border-slate-100'}`;

  return (
    <>
      <header className="mb-4 break-inside-avoid" data-keep>
        <h1 className="text-[22pt] font-bold leading-tight">{name}</h1>
        <p className={`mt-1 text-[10pt] ${dark ? 'text-slate-400' : 'text-slate-600'}`}>
          {[object?.catalogId !== name ? object?.catalogId : null, object?.type, object?.constellation].filter(Boolean).join(' · ')}
        </p>
      </header>

      {shows('picture') && (
        picture ? (
          <figure className="mb-5 break-inside-avoid" data-keep>
            <img
              src={printableUrl(picture)}
              alt={name}
              style={inBook ? { maxHeight: `${inBook.pictureMaxMm}mm` } : undefined}
              className={`mx-auto w-full object-contain ${inBook ? '' : 'max-h-[55vh] print:max-h-[150mm]'}`}
            />
          </figure>
        ) : (
          <p className={`mb-5 text-[9pt] italic ${quiet}`}>{t('objectStory.noPicture')}</p>
        )
      )}

      {shows('about') && (
        <StorySection title={t('objectStory.about')} dark={dark}>
          <StoryFacts dark={dark} facts={[
            [t('objectStory.facts.type'), object?.type],
            [t('objectStory.facts.constellation'), object?.constellation],
            [t('objectStory.facts.magnitude'), object?.magnitude != null ? formatNumber(object.magnitude, { maximumFractionDigits: 1 }) : null],
            [t('objectStory.facts.size'), catalog.data?.size ?? null],
            [t('objectStory.facts.distance'), object?.distanceLy ? t('objectStory.lightYears', { value: formatNumber(object.distanceLy, { maximumFractionDigits: 0 }) }) : null],
            [t('objectStory.facts.ra'), object?.ra],
            [t('objectStory.facts.dec'), object?.dec],
            [t('objectStory.facts.alsoKnownAs'), aka.length ? aka.join(', ') : null],
          ]} />
          {object?.description && <p className="mt-3 whitespace-pre-line">{object.description}</p>}
        </StorySection>
      )}

      {shows('work') && nights.length > 0 && (
        <StorySection title={t('objectStory.work')} dark={dark}>
          <StoryFacts dark={dark} facts={[
            [t('objectStory.facts.nights'), formatNumber(nights.length)],
            [t('objectStory.facts.integration'), totalSec ? formatDuration(totalSec) : null],
            [t('objectStory.facts.frames'), totalFrames ? formatNumber(totalFrames) : null],
            [t('objectStory.facts.span'), nights.length > 1 ? `${nightLabel(nights[0].date)} – ${nightLabel(nights[nights.length - 1].date)}` : nightLabel(nights[0].date)],
            [t('objectStory.facts.rig'), rigs.length ? rigs.join(', ') : null],
            [t('objectStory.facts.filters'), integration.data?.filters.length
              ? integration.data.filters.map(f => `${f.filter ?? t('objectStory.noFilter')} ${formatDuration(f.exposureSec)}`).join(' · ')
              : null],
          ]} />
          {byYear ? (
            <table className="mt-3 w-full border-collapse text-[9.5pt]">
              <thead className={thead}>
                <tr className={`${headRow} break-after-avoid`} data-keep="next">
                  <th className="py-1 pr-3 font-medium">{t('objectStory.table.year')}</th>
                  <th className="py-1 pr-3 font-medium">{t('objectStory.table.nights')}</th>
                  <th className="py-1 pr-3 font-medium">{t('objectStory.table.rig')}</th>
                  <th className="py-1 pr-3 font-medium">{t('objectStory.table.integration')}</th>
                  {shows('conditions') && <th className="py-1 pr-3 font-medium">{t('objectStory.table.moonMean')}</th>}
                  {shows('conditions') && <th className="py-1 pr-3 font-medium">{t('objectStory.table.cloudsMean')}</th>}
                </tr>
              </thead>
              <tbody>
                {byYear.map(y => (
                  <tr key={y.year} className={bodyRow} data-keep>
                    <td className="py-1 pr-3">{y.year}</td>
                    <td className="py-1 pr-3 tabular-nums">{formatNumber(y.nights)}</td>
                    <td className="py-1 pr-3">{y.telescopeIds.map(scopeName).filter(Boolean).join(', ') || '–'}</td>
                    <td className="py-1 pr-3 tabular-nums">
                      {y.exposureSec ? formatDuration(y.exposureSec) : '–'}
                      {y.filters.length > 1 && <span className={quiet}> ({filterList(y.filters)})</span>}
                    </td>
                    {shows('conditions') && <td className="py-1 pr-3 tabular-nums">{y.moonPercent != null ? `${y.moonPercent} %` : '–'}</td>}
                    {shows('conditions') && <td className="py-1 pr-3 tabular-nums">{y.cloudPercent != null ? `${y.cloudPercent} %` : '–'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="mt-3 w-full border-collapse text-[9.5pt]">
              <thead className={thead}>
                <tr className={`${headRow} break-after-avoid`} data-keep="next">
                  <th className="py-1 pr-3 font-medium">{t('objectStory.table.night')}</th>
                  <th className="py-1 pr-3 font-medium">{t('objectStory.table.rig')}</th>
                  <th className="py-1 pr-3 font-medium">{t('objectStory.table.integration')}</th>
                  {shows('conditions') && <th className="py-1 pr-3 font-medium">{t('objectStory.table.moon')}</th>}
                  {shows('conditions') && <th className="py-1 pr-3 font-medium">{t('objectStory.table.weather')}</th>}
                </tr>
              </thead>
              <tbody>
                {nights.map(n => {
                  const d = detailOf(n.date);
                  const moon = nightMoonPercent(n.date, d?.startTime ?? null, d?.endTime ?? null);
                  const w = d?.weather;
                  const weather = w ? [
                    w.cloudCover != null ? t('objectStory.clouds', { percent: Math.round(w.cloudCover) }) : null,
                    w.temperature != null ? `${formatNumber(w.temperature, { maximumFractionDigits: 0 })} °C` : null,
                    w.humidity != null ? t('objectStory.humidity', { percent: Math.round(w.humidity) }) : null,
                  ].filter(Boolean).join(', ') : '';
                  return (
                    <tr key={n.date} className={bodyRow} data-keep>
                      <td className="py-1 pr-3 whitespace-nowrap">{nightLabel(n.date)}</td>
                      <td className="py-1 pr-3">{scopeName(n.telescopeId) ?? '–'}</td>
                      <td className="py-1 pr-3 tabular-nums">
                        {n.exposureSec ? formatDuration(n.exposureSec) : '–'}
                        {n.filters.length > 1 && <span className={quiet}>{' '}({filterList(n.filters)})</span>}
                      </td>
                      {shows('conditions') && <td className="py-1 pr-3 tabular-nums">{moon != null ? `${moon} %` : '–'}</td>}
                      {shows('conditions') && <td className="py-1 pr-3">{weather || '–'}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </StorySection>
      )}

      {shows('notes') && notes.length > 0 && (
        <StorySection title={t('objectStory.notes')} dark={dark}>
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

function StorySection({ title, dark, children }: { title: string; dark: boolean; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className={`mb-1.5 break-after-avoid text-[12pt] font-semibold ${dark ? 'text-slate-200' : 'text-slate-800'}`} data-keep="next">{title}</h2>
      {children}
    </section>
  );
}

function StoryFacts({ facts, dark }: { facts: [string, ReactNode][]; dark: boolean }) {
  const shown = facts.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (shown.length === 0) return null;
  return (
    <dl className="grid break-inside-avoid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4 print:grid-cols-4" data-keep>
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt className={`text-[8pt] uppercase tracking-wide ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{label}</dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
