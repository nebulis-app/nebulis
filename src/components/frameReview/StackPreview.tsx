/**
 * A night's stacked preview (jjmartres/nebulis#105): the kept frames aligned on their stars and averaged by the
 * server, to see what the night adds up to before any stacking software. Starting one is an admin action (it is
 * minutes of CPU); anyone can see one that is made. Hidden when the night keeps no measured FITS frame.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Layers } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getStackPreview, startStackPreview, stackPreviewImageUrl, type StackPreviewState } from '../../lib/api/frameAnalysis';

const P = 'observationDetail.stackPreview';

export function StackPreview({ objectId, date, includeVariants = false, isAdmin }: {
  objectId: string;
  date: string;
  includeVariants?: boolean;
  isAdmin: boolean;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const key = ['stack-preview', objectId, date, includeVariants];
  const { data } = useQuery<StackPreviewState>({
    queryKey: key,
    queryFn: () => getStackPreview(objectId, date, includeVariants),
    staleTime: 10_000,
    retry: false,
    refetchInterval: q => (q.state.data?.state === 'running' || q.state.data?.state === 'queued' ? 2_000 : false),
  });
  const start = useMutation({
    mutationFn: () => startStackPreview(objectId, date, includeVariants),
    onSuccess: state => queryClient.setQueryData(key, state),
  });

  // An older server (or anything without a count) shows nothing.
  if (!data || typeof data.frames !== 'number' || data.frames === 0) return null;
  const busy = data.state === 'running' || data.state === 'queued';
  const p = data.progress;
  const share = p && p.total > 0 ? ((p.phase === 'align' ? 0 : 0.5) + 0.5 * (p.done / p.total)) : 0;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <section
      aria-labelledby={`stack-preview-${date}`}
      className={`mt-3 rounded-xl border p-3 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Layers className={`h-4 w-4 ${muted}`} aria-hidden />
        <h3 id={`stack-preview-${date}`} className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t(`${P}.title`)}</h3>
        <span className={`text-xs ${muted}`}>
          {t(`${P}.frames`, { count: data.frames })}{data.rejected > 0 ? ` · ${t(`${P}.rejected`, { count: data.rejected })}` : ''}
        </span>
        {isAdmin && data.state !== 'ready' && (
          <button
            type="button"
            onClick={() => start.mutate()}
            disabled={busy || start.isPending}
            className={`ml-auto rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
              isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-white'
            }`}
          >
            {data.state === 'failed' ? t(`${P}.retry`) : t(`${P}.make`)}
          </button>
        )}
      </div>

      {data.state === 'none' && (
        <p className={`mt-2 text-xs ${muted}`}>{isAdmin ? t(`${P}.explain`) : t(`${P}.explainViewer`)}</p>
      )}

      {busy && (
        <div className="mt-3" role="status">
          <div className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
            <div className={`h-full rounded-full transition-[width] ${isDark ? 'bg-amber-400' : 'bg-amber-600'}`} style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
          <p className={`mt-1 text-xs ${muted}`}>
            {p ? t(p.phase === 'align' ? `${P}.aligning` : `${P}.stacking`, { done: p.done, total: p.total }) : t(`${P}.queued`)}
          </p>
        </div>
      )}

      {data.state === 'failed' && (
        <p role="alert" className={`mt-2 text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{t(`${P}.failed`, { reason: data.error ?? '' })}</p>
      )}

      {data.state === 'ready' && data.preview && (
        <figure className="mt-3">
          <a href={stackPreviewImageUrl(objectId, date, includeVariants, data.preview.key)} target="_blank" rel="noreferrer">
            <img
              src={stackPreviewImageUrl(objectId, date, includeVariants, data.preview.key)}
              alt={t(`${P}.alt`, { count: data.preview.used })}
              width={data.preview.width}
              height={data.preview.height}
              className="h-auto w-full rounded-lg bg-black"
            />
          </a>
          <figcaption className={`mt-1.5 text-xs ${muted}`}>
            {t(`${P}.caption`, { count: data.preview.used, reference: data.preview.reference })}
            {data.preview.skipped > 0 ? ` ${t(`${P}.skipped`, { count: data.preview.skipped })}` : ''}
          </figcaption>
        </figure>
      )}
    </section>
  );
}
