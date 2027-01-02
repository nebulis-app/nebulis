import type { CSSProperties } from 'react';
import { Checkbox } from '../../components/ui/Checkbox';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Printer } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Tip } from '../../components/ui/Tip';
import { Select } from '../../components/ui/Select';
import { StoryChapter } from '../../components/print/StoryChapter';
import { getLibraryObjects } from '../../lib/api/library';
import { getObservations } from '../../lib/api/observations';
import { useStoryPictures } from '../../hooks/useStoryPictures';
import { failedQueries } from '../../lib/failedQuery';
import { QueryFailure } from '../../components/ui/QueryFailure';
import {
  PAPERS, STORY_PARTS, parseStoryOptions, chosenCover, pickStoryPicture, pictureChoices, storyOptionsToParams, type StoryOptions, type StoryPart,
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
  const { pictures, isLoading: picturesLoading, queries: pictureQueries } = useStoryPictures(objectId);
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });

  const picture = pickStoryPicture(pictures, chosenCover(object), options.picture);
  const paper = PAPERS.find(p => p.id === options.paper) ?? PAPERS[0];
  const pageCss = `@media print { @page { size: ${paper.css}; margin: 0; } }`;
  const loading = objects.isLoading || observations.isLoading || picturesLoading;
  const needs = [objects, observations, ...pictureQueries];
  const failed = failedQueries(needs).length > 0;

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
              {pictureChoices(pictures, when => t('objectStory.stackPicture', { when })).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </Select>
          )}
          <Select size="sm" className="w-auto" aria-label={t('objectStory.options.paper')} value={options.paper} onChange={e => update({ paper: e.target.value as StoryOptions['paper'] })}>
            {PAPERS.map(p => <option key={p.id} value={p.id}>{t(`objectStory.paper.${p.id}`)}</option>)}
          </Select>
          <Select size="sm" className="w-auto" aria-label={t('objectStory.options.tone')} value={options.tone} onChange={e => update({ tone: e.target.value as StoryOptions['tone'] })}>
            <option value="light">{t('objectStory.tone.light')}</option>
            <option value="dark">{t('objectStory.tone.dark')}</option>
          </Select>
          <Tip text={tc('print.hint')} className="inline-flex">
            <Button onClick={() => window.print()} disabled={loading || failed}>
              <Printer className="h-4 w-4" />
              {tc('print.print')}
            </Button>
          </Tip>
        </div>
      </div>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm print:hidden">
        <legend className="sr-only">{t('objectStory.options.parts')}</legend>
        {STORY_PARTS.map(p => (
          <Checkbox
            key={p}
            className="!min-h-0 !gap-1.5"
            checked={shows(p)}
            onChange={on => update({ parts: on ? [...options.parts, p] : options.parts.filter(x => x !== p) })}
          >
            {t(`objectStory.parts.${p}`)}
          </Checkbox>
        ))}
      </fieldset>

      {failed ? <QueryFailure queries={needs} /> : (
      <article
        data-print-document
        data-tone={options.tone}
        style={{ '--paper-w': `${paper.widthMm}mm`, '--paper-h': `${paper.heightMm}mm` } as CSSProperties}
        className="mx-auto max-w-[var(--paper-w)] min-h-[var(--paper-h)] rounded-lg px-[12mm] py-[12mm] text-[10.5pt] leading-snug shadow-xl print:min-h-0 print:max-w-none print:rounded-none print:shadow-none print:[-webkit-box-decoration-break:clone] print:[box-decoration-break:clone] bg-[var(--paper-bg)] text-[var(--paper-ink)]"
      >
        {loading ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : (
          <>
            <StoryChapter objectId={objectId} parts={options.parts} picture={options.picture} />

            <footer className="mt-6 border-t border-[var(--paper-rule)] pt-2 text-[8pt] text-[var(--paper-quiet)]">
              Nebulis
            </footer>
          </>
        )}
      </article>
      )}
    </div>
  );
}

