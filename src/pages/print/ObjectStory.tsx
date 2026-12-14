import type { CSSProperties, ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Printer } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { getAllProcessedImagesForObject, getIntegrationByFilter, getLibraryObjects } from '../../lib/api/library';
import { getCatalogEntry } from '../../lib/api/catalog';
import { getObservationDetail, getObservations } from '../../lib/api/observations';
import { listTelescopes } from '../../lib/api/telescopes';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import {
  PAPERS, STORY_PARTS, nightMoonPercent, parseStoryOptions, pickStoryPicture, printableImages, printableUrl,
  NIGHTS_LISTED_ONE_BY_ONE, storyNights, storyOptionsToParams, storyYears, type StoryOptions, type StoryPart,
} from '../../lib/objectStory';

const nightLabel = (night: string) => formatDate(dateFromKey(night), { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * One object on paper, as a page to keep: its picture as large as the page allows, what the catalog says about it, and
 * the nights spent on it with their Moon and weather. The options live in the address, so the same link prints the same
 * page. Nothing printed says where the pictures were taken.
 */
export function ObjectStory() {
  const { objectId = '' } = useParams<{ objectId: string }>();
  const [params, setParams] = useSearchParams();
  const options = parseStoryOptions(params);
  const { t } = useTranslation('observations');
  const { t: tc } = useTranslation('common');
  const navigate = useNavigate();
  const update = (patch: Partial<StoryOptions>) => setParams(storyOptionsToParams({ ...options, ...patch }), { replace: true });
  const shows = (p: StoryPart) => options.parts.includes(p);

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

  const pictures = printableImages(images.data ?? []);
  const picture = pickStoryPicture(images.data ?? [], object?.galleryImage, options.picture);
  const paper = PAPERS.find(p => p.id === options.paper) ?? PAPERS[0];
  const dark = options.tone === 'dark';
  // A dark page is dark to the edge of every sheet, past the end of the text too.
  const pageCss = `@media print { @page { size: ${paper.css}; margin: 0; }${dark ? ' html, body { background: #020617 !important; }' : ''} }`;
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
  const loading = objects.isLoading || observations.isLoading;
  const name = object?.name ?? objectId;
  const aka = (catalog.data?.alsoKnownAs ?? object?.aliases ?? []).filter(a => a !== name && a !== object?.catalogId);

  return (
    <div className="space-y-4">
      {/* The page's own paper: its size, and no margin so a dark page is dark to the edge. */}
      <style>{pageCss}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" />
          {tc('print.back')}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {pictures.length > 1 && (
            <Select size="sm" className="w-auto" aria-label={t('objectStory.options.picture')} value={picture?.id ?? ''} onChange={e => update({ picture: e.target.value || null })}>
              {pictures.map(p => (
                <option key={p.id} value={p.id}>{p.date ? nightLabel(p.date) : formatDate(new Date(p.uploadedAt), { day: 'numeric', month: 'short', year: 'numeric' })}</option>
              ))}
            </Select>
          )}
          <Select size="sm" className="w-auto" aria-label={t('objectStory.options.paper')} value={options.paper} onChange={e => update({ paper: e.target.value as StoryOptions['paper'] })}>
            {PAPERS.map(p => <option key={p.id} value={p.id}>{t(`objectStory.paper.${p.id}`)}</option>)}
          </Select>
          <Select size="sm" className="w-auto" aria-label={t('objectStory.options.tone')} value={options.tone} onChange={e => update({ tone: e.target.value as StoryOptions['tone'] })}>
            <option value="light">{t('objectStory.tone.light')}</option>
            <option value="dark">{t('objectStory.tone.dark')}</option>
          </Select>
          <span className="text-xs text-slate-500">{tc('print.hint')}</span>
          <Button onClick={() => window.print()} disabled={loading}>
            <Printer className="h-4 w-4" />
            {tc('print.print')}
          </Button>
        </div>
      </div>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm print:hidden">
        <legend className="sr-only">{t('objectStory.options.parts')}</legend>
        {STORY_PARTS.map(p => (
          <label key={p} className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={shows(p)}
              onChange={e => update({ parts: e.target.checked ? [...options.parts, p] : options.parts.filter(x => x !== p) })}
            />
            {t(`objectStory.parts.${p}`)}
          </label>
        ))}
      </fieldset>

      <article
        data-print-document
        data-tone={options.tone}
        style={{ '--paper-w': `${paper.widthMm}mm`, '--paper-h': `${paper.heightMm}mm` } as CSSProperties}
        className={`mx-auto max-w-[var(--paper-w)] min-h-[var(--paper-h)] rounded-lg px-[12mm] py-[12mm] text-[10.5pt] leading-snug shadow-xl print:min-h-0 print:max-w-none print:rounded-none print:shadow-none print:[-webkit-box-decoration-break:clone] print:[box-decoration-break:clone] ${
          dark ? 'bg-[#020617] text-slate-100' : 'bg-white text-slate-900'
        }`}
      >
        {loading ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : (
          <>
            <header className="mb-4">
              <h1 className="text-[22pt] font-bold leading-tight">{name}</h1>
              <p className={`mt-1 text-[10pt] ${dark ? 'text-slate-400' : 'text-slate-600'}`}>
                {[object?.catalogId !== name ? object?.catalogId : null, object?.type, object?.constellation].filter(Boolean).join(' · ')}
              </p>
            </header>

            {shows('picture') && (
              picture ? (
                <figure className="mb-5 break-inside-avoid">
                  <img
                    src={printableUrl(picture)}
                    alt={name}
                    className="mx-auto max-h-[55vh] w-full object-contain print:max-h-[150mm]"
                  />
                </figure>
              ) : (
                <p className={`mb-5 text-[9pt] italic ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{t('objectStory.noPicture')}</p>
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
                    <thead>
                      <tr className={`border-b text-left text-[8pt] uppercase tracking-wide ${dark ? 'border-slate-700 text-slate-400' : 'border-slate-300 text-slate-500'}`}>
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
                        <tr key={y.year} className={`break-inside-avoid border-b align-top ${dark ? 'border-slate-800' : 'border-slate-100'}`}>
                          <td className="py-1 pr-3">{y.year}</td>
                          <td className="py-1 pr-3 tabular-nums">{formatNumber(y.nights)}</td>
                          <td className="py-1 pr-3">{y.telescopeIds.map(scopeName).filter(Boolean).join(', ') || '–'}</td>
                          <td className="py-1 pr-3 tabular-nums">
                            {y.exposureSec ? formatDuration(y.exposureSec) : '–'}
                            {y.filters.length > 1 && <span className={dark ? 'text-slate-400' : 'text-slate-500'}> ({filterList(y.filters)})</span>}
                          </td>
                          {shows('conditions') && <td className="py-1 pr-3 tabular-nums">{y.moonPercent != null ? `${y.moonPercent} %` : '–'}</td>}
                          {shows('conditions') && <td className="py-1 pr-3 tabular-nums">{y.cloudPercent != null ? `${y.cloudPercent} %` : '–'}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="mt-3 w-full border-collapse text-[9.5pt]">
                    <thead>
                      <tr className={`border-b text-left text-[8pt] uppercase tracking-wide ${dark ? 'border-slate-700 text-slate-400' : 'border-slate-300 text-slate-500'}`}>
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
                          <tr key={n.date} className={`break-inside-avoid border-b align-top ${dark ? 'border-slate-800' : 'border-slate-100'}`}>
                            <td className="py-1 pr-3 whitespace-nowrap">{nightLabel(n.date)}</td>
                            <td className="py-1 pr-3">{scopeName(n.telescopeId) ?? '–'}</td>
                            <td className="py-1 pr-3 tabular-nums">
                              {n.exposureSec ? formatDuration(n.exposureSec) : '–'}
                              {n.filters.length > 1 && (
                                <span className={dark ? 'text-slate-400' : 'text-slate-500'}>
                                  {' '}({n.filters.map(f => `${f.filter ?? t('objectStory.noFilter')} ${formatDuration(f.exposureSec)}`).join(', ')})
                                </span>
                              )}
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
                  <div key={n.date} className="mb-2 break-inside-avoid">
                    <p className={`text-[8pt] uppercase tracking-wide ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{nightLabel(n.date)}</p>
                    <p className="whitespace-pre-line">{n.text}</p>
                  </div>
                ))}
              </StorySection>
            )}

            <footer className={`mt-6 border-t pt-2 text-[8pt] ${dark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-500'}`}>
              Nebulis
            </footer>
          </>
        )}
      </article>
    </div>
  );
}

function StorySection({ title, dark, children }: { title: string; dark: boolean; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className={`mb-1.5 break-after-avoid text-[12pt] font-semibold ${dark ? 'text-slate-200' : 'text-slate-800'}`}>{title}</h2>
      {children}
    </section>
  );
}

function StoryFacts({ facts, dark }: { facts: [string, ReactNode][]; dark: boolean }) {
  const shown = facts.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (shown.length === 0) return null;
  return (
    <dl className="grid break-inside-avoid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4 print:grid-cols-4">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt className={`text-[8pt] uppercase tracking-wide ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{label}</dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
