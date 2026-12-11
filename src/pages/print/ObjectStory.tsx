import type { CSSProperties } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Printer } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { StoryChapter } from '../../components/print/StoryChapter';
import { getAllProcessedImagesForObject, getLibraryObjects } from '../../lib/api/library';
import { getObservations } from '../../lib/api/observations';
import { formatDate } from '../../lib/formatLocale';
import {
  PAPERS, STORY_PARTS, nightLabel, parseStoryOptions, pickStoryPicture, printableImages, storyOptionsToParams, type StoryOptions, type StoryPart,
} from '../../lib/objectStory';

/**
 * One object on paper, as a page to keep: its picture as large as the page allows, what the catalog says about it, and
 * the nights spent on it with their Moon and weather (components/print/StoryChapter.tsx). The options live in the
 * address, so the same link prints the same page. Nothing printed says where the pictures were taken.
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
  const images = useQuery({ queryKey: ['processed-images-all', objectId], queryFn: () => getAllProcessedImagesForObject(objectId) });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });

  const pictures = printableImages(images.data ?? []);
  const picture = pickStoryPicture(images.data ?? [], object?.galleryImage, options.picture);
  const paper = PAPERS.find(p => p.id === options.paper) ?? PAPERS[0];
  const dark = options.tone === 'dark';
  // A dark page is dark to the edge of every sheet, past the end of the text too.
  const pageCss = `@media print { @page { size: ${paper.css}; margin: 0; }${dark ? ' html, body { background: #020617 !important; }' : ''} }`;
  const loading = objects.isLoading || observations.isLoading;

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
            <StoryChapter objectId={objectId} parts={options.parts} dark={dark} picture={options.picture} />

            <footer className={`mt-6 border-t pt-2 text-[8pt] ${dark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-500'}`}>
              Nebulis
            </footer>
          </>
        )}
      </article>
    </div>
  );
}

