import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Download, ImageOff, Wand2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useStacks } from '../../hooks/useStacks';
import type { ProjectDetail } from '../../lib/api/projects';
import type { StackRun } from '../../lib/api/stacks';
import { formatDate } from '../../lib/formatLocale';
import { canProcess } from '../../lib/projectPictures';
import { dateFromKey } from '../../lib/nightWindow';
import { StackReportView } from '../stacking/StackReport';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/buttonClass';

/** Everything made from at least one of the project's nights. */
export function ProjectPicturesTab({ project, isAdmin, pending, onSetFinal }: {
  project: ProjectDetail;
  isAdmin: boolean;
  pending: boolean;
  onSetFinal: (id: string | null) => void;
}) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { runs } = useStacks(project.objectId);
  const [report, setReport] = useState<StackRun | null>(null);
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const day = (date: string) => formatDate(dateFromKey(date), { day: 'numeric', month: 'short', year: 'numeric' });

  if (project.pictures.length === 0) return <p className={`text-sm ${quiet}`}>{t('detail.noPictures')}</p>;

  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        {project.pictures.map(p => {
          const final = p.id === project.finalImageId;
          const run = runs.find(r => r.processedId === p.id && r.report);
          const nights = p.runDates?.length ? p.runDates : p.date ? [p.date] : [];
          const full = p.previewUrl ?? p.url;
          const small = p.thumbUrl ?? p.previewUrl;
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
                  <p className={`text-xs tabular-nums ${quiet}`}>{nights.map(day).join(', ')}</p>
                  {final && <p className={`text-xs font-medium ${isDark ? 'text-accent-400' : 'text-accent-700'}`}>{t('detail.isFinal')}</p>}
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  {/* The file as it is, not the preview: a stack stays linear, ready to stretch elsewhere. */}
                  <a href={p.url} download={p.originalName} className={buttonClass('secondary', 'sm', isDark)}>
                    <Download className="h-3.5 w-3.5" />
                    {t('detail.download')}
                  </a>
                  {isAdmin && canProcess(p) && (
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
                  {run && <Button variant="ghost" size="sm" onClick={() => setReport(run)}>{t('detail.report')}</Button>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {report && <StackReportView run={report} onClose={() => setReport(null)} />}
    </>
  );
}
