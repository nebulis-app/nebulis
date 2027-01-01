import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ImagePlus, Download, ImageOff, SquareStack, Trash2, Wand2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useBuiltInTools } from '../../hooks/useBuiltInTools';
import { stacksKey, useStacks } from '../../hooks/useStacks';
import { PROJECTS_QUERY_KEY, type ProjectDetail } from '../../lib/api/projects';
import { deleteObjectProcessedImage } from '../../lib/api/library';
import type { StackRun } from '../../lib/api/stacks';
import { formatDate } from '../../lib/formatLocale';
import { canProcess } from '../../lib/projectPictures';
import { dateFromKey } from '../../lib/nightWindow';
import { ConfirmModal } from '../ConfirmModal';
import { FrameMoreMenu, type FrameMoreItem } from '../frameReview/FrameMoreMenu';
import { StackReportView } from '../stacking/StackReport';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/buttonClass';

/** Everything made from at least one of the project's nights, and the object's pictures filed under no night. */
export function ProjectPicturesTab({ project, isAdmin, pending, onSetFinal, onAdd }: {
  project: ProjectDetail;
  isAdmin: boolean;
  pending: boolean;
  onSetFinal: (id: string | null) => void;
  /** Adds a picture made in another program. Only given while stacking in Nebulis is off. */
  onAdd?: () => void;
}) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const { runs } = useStacks(project.objectId);
  const { processing } = useBuiltInTools();
  const [report, setReport] = useState<StackRun | null>(null);
  const [toDelete, setToDelete] = useState<ProjectDetail['pictures'][number] | null>(null);
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const day = (date: string) => formatDate(dateFromKey(date), { day: 'numeric', month: 'short', year: 'numeric' });

  const remove = useMutation({
    mutationFn: (picture: ProjectDetail['pictures'][number]) => deleteObjectProcessedImage(project.objectId, picture.id),
    onSuccess: (_data, picture) => {
      setToDelete(null);
      if (report?.processedId === picture.id) setReport(null);
      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['processed-images-all', project.objectId] });
      void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
      void queryClient.invalidateQueries({ queryKey: stacksKey(project.objectId) });
    },
    onError: () => setToDelete(null),
  });

  const addBar = onAdd && (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button variant="secondary" size="sm" onClick={onAdd}>
        <ImagePlus className="h-4 w-4" />
        {t('detail.addPicture')}
      </Button>
      <p className={`text-xs ${quiet}`}>{t('detail.addPictureHint')}</p>
    </div>
  );

  if (project.pictures.length === 0) return <>{addBar}<p className={`text-sm ${quiet}`}>{t('detail.noPictures')}</p></>;

  return (
    <>
      {addBar}
      {remove.isError && (
        <p role="alert" className={`text-sm ${isDark ? 'text-red-400' : 'text-red-600'}`}>
          {remove.error instanceof Error ? remove.error.message : t('detail.deletePictureFailed')}
        </p>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        {project.pictures.map(p => {
          const final = p.id === project.finalImageId;
          const run = runs.find(r => r.processedId === p.id && r.report);
          const nights = p.runDates?.length ? p.runDates : p.date ? [p.date] : [];
          const full = p.previewUrl ?? p.url;
          const small = p.thumbUrl ?? p.previewUrl;
          const menu: FrameMoreItem[] = [];
          if (run) menu.push({ id: 'report', label: t('detail.report'), icon: SquareStack, onSelect: () => setReport(run) });
          if (isAdmin) {
            menu.push({
              id: 'delete', label: t('detail.deletePicture'), icon: Trash2, danger: true,
              disabled: remove.isPending, onSelect: () => setToDelete(p),
            });
          }
          return (
            <li key={p.id} className={`flex flex-col overflow-hidden rounded-2xl border ${final ? 'border-accent-500' : isDark ? 'border-slate-800' : 'border-slate-200'} ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
              <a href={full} target="_blank" rel="noreferrer" aria-label={t('detail.openPicture')} className={`flex aspect-video items-center justify-center ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`}>
                {small
                  ? <img src={small} alt="" loading="lazy" className="h-full w-full object-contain" />
                  : <ImageOff className={`h-6 w-6 ${quiet}`} />}
              </a>
              <div className="flex flex-1 flex-col gap-2 p-3">
                <div>
                  <p className="break-words text-sm font-medium">{p.title || p.originalName}</p>
                  <p className={`text-xs tabular-nums ${quiet}`}>{nights.length > 0 ? nights.map(day).join(', ') : t('detail.noNight')}</p>
                  {final && <p className={`text-xs font-medium ${isDark ? 'text-accent-400' : 'text-accent-700'}`}>{t('detail.isFinal')}</p>}
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  {/* The file as it is, not the preview: a stack stays linear, ready to stretch elsewhere. */}
                  <a href={p.url} download={p.originalName} className={buttonClass('secondary', 'sm', isDark)}>
                    <Download className="h-3.5 w-3.5" />
                    {t('detail.download')}
                  </a>
                  {isAdmin && processing && canProcess(p) && (
                    <Link to={`/edit/${encodeURIComponent(p.id)}`} state={{ back: `/projects/${project.id}` }} className={buttonClass('primary', 'sm', isDark)}>
                      <Wand2 className="h-3.5 w-3.5" />
                      {t('detail.process')}
                    </Link>
                  )}
                  {isAdmin && (
                    <Button variant="secondary" size="sm" disabled={pending} onClick={() => onSetFinal(final ? null : p.id)}>
                      {final ? t('detail.clearFinal') : t('detail.useFinal')}
                    </Button>
                  )}
                  <FrameMoreMenu label={t('detail.pictureMenu', { name: p.title || p.originalName })} items={menu} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {report && <StackReportView run={report} onClose={() => setReport(null)} />}
      {toDelete && (
        <ConfirmModal
          title={t('detail.deletePictureTitle')}
          message={t('detail.deletePictureMessage', { name: toDelete.title || toDelete.originalName })}
          confirmLabel={t('detail.deletePicture')}
          pending={remove.isPending}
          onConfirm={() => remove.mutate(toDelete)}
          onCancel={() => setToDelete(null)}
        />
      )}
    </>
  );
}
