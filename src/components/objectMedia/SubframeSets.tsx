/**
 * The Subframes tab cut by setting instead of by night (#189): one row per setting, over every night of the object, the
 * way a stacking program such as WBPP groups the frames (filter, exposure, gain, camera and train, frame size, mosaic
 * panel). A setting opens the same review list as a night, holding that setting's frames from every night.
 *
 * A set is the comparison set the frames were judged in, night by night, so the list never mixes frames that were not
 * compared with each other, and each frame keeps the verdict its own night gave it. Only measured frames have a set:
 * a night still being measured adds its frames here as they are read.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getFrameSets } from '../../lib/api/frameAnalysis';
import { setQueue, setTitle } from '../../lib/frameReview/sets';
import { FrameReview } from '../frameReview/FrameReview';
import { NightQueueChip } from './NightQueueChip';

export function SubframeSets({ objectId, objectName, dates, isAdmin, onFramesDeleted }: {
  objectId: string;
  objectName: string;
  /** The object's nights with frames, as the night list has them. */
  dates: string[];
  isAdmin: boolean;
  onFramesDeleted?: () => void;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [open, setOpen] = useState<string | null>(null);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  const query = useQuery({
    // Under the object's `frame-analysis` key, so a decision or a delete anywhere refreshes the counts here too.
    queryKey: ['frame-analysis', objectId, 'sets', dates],
    queryFn: ({ signal }) => getFrameSets(objectId, dates, { includeVariants: true, signal }),
    enabled: dates.length > 0,
    staleTime: 0,
  });
  const sets = useMemo(() => query.data?.sets ?? [], [query.data]);
  const current = open ? sets.find(s => s.key === open) : undefined;

  if (open) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="button"
            onClick={() => setOpen(null)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
              isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {t('objectMedia.sets.back')}
          </button>
          {current && (
            <h3 className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
              {setTitle(current, t)}
              <span className={`ml-2 text-xs font-normal ${muted}`}>
                {t('objectMedia.sets.nights', { count: current.nights.length })}
              </span>
            </h3>
          )}
        </div>
        <FrameReview
          objectId={objectId}
          objectName={objectName}
          date=""
          includeVariants
          isAdmin={isAdmin}
          onFramesDeleted={onFramesDeleted}
          set={{ key: open, dates: current?.nights ?? dates }}
        />
      </div>
    );
  }

  if (query.isPending && dates.length > 0) {
    return (
      <p role="status" className={`flex items-center gap-1.5 text-sm ${muted}`}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        {t('objectMedia.sets.loading')}
      </p>
    );
  }
  if (query.isError) {
    return <p role="status" className={`text-sm ${isDark ? 'text-red-300' : 'text-red-600'}`}>{t('objectMedia.sets.failed')}</p>;
  }
  if (sets.length === 0) {
    return <p role="status" className={`text-sm ${muted}`}>{t('objectMedia.sets.empty')}</p>;
  }

  return (
    <div className="space-y-3">
      <p className={`text-xs ${muted}`}>{t('objectMedia.sets.hint')}</p>
      <ul
        aria-label={t('objectMedia.sets.listLabel')}
        className={`divide-y overflow-hidden rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`}
      >
        {sets.map(set => (
          <li key={set.key} className={isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}>
            <button
              type="button"
              onClick={() => setOpen(set.key)}
              className="flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500"
            >
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{setTitle(set, t)}</span>
                <span className={`block truncate text-xs ${muted}`}>
                  {[
                    set.camera,
                    `${set.width}×${set.height}`,
                    t('objectMedia.sets.nights', { count: set.nights.length }),
                    t('objectMedia.group.frames', { count: set.frames.length }),
                  ].filter(Boolean).join(' · ')}
                </span>
              </span>
              <NightQueueChip queue={setQueue(set)} />
              <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${isDark ? 'text-accent-400' : 'text-accent-600'}`}>
                {t('objectMedia.subNights.open')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
