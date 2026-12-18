import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Image as ImageIcon, Loader2, ChevronRight, ChevronDown, AlertTriangle } from 'lucide-react';
import { getProjectArchiveContents, projectArchiveEntryUrl } from '../../lib/api/library';
import type { ProjectArchive, ProjectArchiveContents, ProcessingReportStage } from '../../types';
import { formatBytes } from '../../lib/utils';
import { formatDate } from '../../lib/formatLocale';
import { Tip } from '../ui/Tip';

/**
 * What a zip processing archive holds, opened under its row in
 * ObjectProjectArchivesSection: the finals, the stage-by-stage report, the
 * log and the file list. Everything comes from a file someone else's tool
 * wrote, so all of it is rendered as React text: no HTML from the archive
 * reaches the page, and the archive's own documentation page is only
 * offered as a download.
 */
export function ProjectArchiveContentsView({ archive, isDark }: { archive: ProjectArchive; isDark: boolean }) {
  const { t } = useTranslation('library');
  const { data, isPending, error } = useQuery({
    queryKey: ['project-archive-contents', archive.id],
    queryFn: () => getProjectArchiveContents(archive.id),
    // The archive never changes once uploaded; only a new upload does.
    staleTime: Infinity,
    retry: false,
  });

  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const body = isDark ? 'text-slate-300' : 'text-slate-700';
  const heading = `text-xs font-semibold uppercase tracking-wide ${isDark ? 'text-slate-400' : 'text-slate-500'}`;

  if (isPending) {
    return (
      <div className={`flex items-center gap-2 px-4 pb-4 text-xs ${muted}`}>
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        {t('objectDetail.archiveContents.loading')}
      </div>
    );
  }
  if (error || !data) {
    return (
      <p className={`px-4 pb-4 text-xs ${isDark ? 'text-amber-400' : 'text-amber-700'}`} data-testid="archive-contents-error">
        {t('objectDetail.archiveContents.loadFailed', { error: error instanceof Error ? error.message : '' })}
      </p>
    );
  }

  return (
    <div className="space-y-5 px-4 pb-4" data-testid="archive-contents">
      <FinalsBlock archive={archive} data={data} isDark={isDark} heading={heading} muted={muted} />
      <ReportBlock archive={archive} data={data} isDark={isDark} heading={heading} muted={muted} body={body} />
      {data.log && (
        <section>
          <div className="flex items-center gap-2 mb-2">
            <h4 className={heading}>{t('objectDetail.archiveContents.log')}</h4>
            <span className={`text-xs truncate ${muted}`}>{data.log.path}</span>
            <Tip text={t('objectDetail.archiveContents.downloadFile')} describe={false} className="ml-auto inline-flex shrink-0">
              <a
                href={projectArchiveEntryUrl(archive.id, data.log.path, true)}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
                aria-label={t('objectDetail.archiveContents.downloadFile')}
              >
                <Download className="w-3.5 h-3.5" />
              </a>
            </Tip>
          </div>
          <pre
            data-testid="archive-log"
            className={`max-h-72 overflow-auto rounded-lg p-3 text-[0.6875rem] leading-relaxed whitespace-pre-wrap break-words font-mono ${
              isDark ? 'bg-slate-950 text-slate-300' : 'bg-slate-50 text-slate-700'
            }`}
          >
            {data.log.text}
          </pre>
          {data.log.truncated && (
            <p className={`mt-1 text-xs ${muted}`}>{t('objectDetail.archiveContents.logTruncated', { size: formatBytes(data.log.size) })}</p>
          )}
        </section>
      )}
      <FilesBlock archive={archive} data={data} isDark={isDark} heading={heading} muted={muted} />
    </div>
  );
}

interface BlockProps {
  archive: ProjectArchive;
  data: ProjectArchiveContents;
  isDark: boolean;
  heading: string;
  muted: string;
}

function FinalsBlock({ archive, data, isDark, heading, muted }: BlockProps) {
  const { t } = useTranslation('library');
  return (
    <section>
      <h4 className={`${heading} mb-2`}>{t('objectDetail.archiveContents.finals')}</h4>
      {data.finals.length === 0 ? (
        <p className={`text-xs ${muted}`}>{t('objectDetail.archiveContents.noFinals')}</p>
      ) : (
        <ul className="grid gap-3 grid-cols-2 sm:grid-cols-3">
          {data.finals.map(f => {
            const src = f.previewable ? projectArchiveEntryUrl(archive.id, f.path) : f.processedImage?.thumbUrl ?? null;
            const name = f.path.slice(f.path.lastIndexOf('/') + 1);
            return (
              <li key={f.path} className={`min-w-0 rounded-lg border overflow-hidden ${isDark ? 'border-slate-800' : 'border-slate-200'}`} data-testid="archive-final">
                <div className={`aspect-square flex items-center justify-center ${isDark ? 'bg-slate-950' : 'bg-slate-50'}`}>
                  {src
                    ? <img src={src} alt={f.title ?? name} loading="lazy" className="h-full w-full object-cover" />
                    : <ImageIcon className={`w-6 h-6 ${muted}`} />}
                </div>
                <div className="flex items-start gap-1 p-2">
                  <div className="min-w-0 flex-1">
                    <p className={`text-xs font-medium truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`} title={f.path}>{f.title ?? name}</p>
                    <p className={`text-[0.6875rem] truncate ${muted}`}>{formatBytes(f.size)}</p>
                    {f.processedImage && (
                      <p className={`text-[0.6875rem] truncate ${isDark ? 'text-accent-400' : 'text-accent-600'}`} title={f.processedImage.title}>
                        {t('objectDetail.archiveContents.matchesProcessed', { title: f.processedImage.title })}
                      </p>
                    )}
                  </div>
                  <Tip text={t('objectDetail.archiveContents.downloadFile')} describe={false} className="inline-flex shrink-0">
                    <a
                      href={projectArchiveEntryUrl(archive.id, f.path, true)}
                      aria-label={t('objectDetail.archiveContents.downloadFile')}
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  </Tip>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ReportBlock({ archive, data, isDark, heading, muted, body }: BlockProps & { body: string }) {
  const { t } = useTranslation('library');
  const report = data.report;
  if (!report && !data.reportError) return null;
  return (
    <section>
      <h4 className={`${heading} mb-2`}>{t('objectDetail.archiveContents.report')}</h4>
      {data.reportError && (
        <p className={`flex items-start gap-1.5 text-xs ${isDark ? 'text-amber-400' : 'text-amber-700'}`} data-testid="archive-report-error">
          <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />
          <span>{t('objectDetail.archiveContents.reportInvalid', { reason: data.reportError })}</span>
        </p>
      )}
      {report && (
        <div className="space-y-3">
          <p className={`text-xs ${muted}`}>
            {[
              report.tool.version ? `${report.tool.name} ${report.tool.version}` : report.tool.name,
              report.target?.name,
              report.createdAt && !Number.isNaN(Date.parse(report.createdAt))
                ? formatDate(new Date(report.createdAt), { month: 'short', day: 'numeric', year: 'numeric' })
                : null,
            ].filter(Boolean).join(' · ')}
          </p>
          {report.summary && <p className={`text-sm whitespace-pre-wrap ${body}`}>{report.summary}</p>}
          <ol className="space-y-3">
            {report.stages.map((stage, i) => (
              <StageItem key={i} index={i} stage={stage} archive={archive} isDark={isDark} muted={muted} body={body} />
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

const DECISION_STYLE: Record<NonNullable<ProcessingReportStage['decision']>, { dark: string; light: string }> = {
  accepted: { dark: 'bg-emerald-500/10 text-emerald-400', light: 'bg-emerald-50 text-emerald-700' },
  adjusted: { dark: 'bg-sky-500/10 text-sky-400', light: 'bg-sky-50 text-sky-700' },
  rejected: { dark: 'bg-red-500/10 text-red-400', light: 'bg-red-50 text-red-700' },
  skipped: { dark: 'bg-slate-700/50 text-slate-400', light: 'bg-slate-100 text-slate-600' },
};

function StageItem({ index, stage, archive, isDark, muted, body }: {
  index: number;
  stage: ProcessingReportStage;
  archive: ProjectArchive;
  isDark: boolean;
  muted: string;
  body: string;
}) {
  const { t } = useTranslation('library');
  const label = (key: string) => `${t(key)} `;
  return (
    <li className={`rounded-lg border p-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`} data-testid="archive-stage">
      <div className="flex gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-xs tabular-nums ${muted}`}>{index + 1}.</span>
            <span className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{stage.name}</span>
            {stage.decision && (
              <span className={`text-[0.625rem] font-semibold tracking-wide px-1.5 py-0.5 rounded-full ${isDark ? DECISION_STYLE[stage.decision].dark : DECISION_STYLE[stage.decision].light}`}>
                {t(`objectDetail.archiveContents.decision.${stage.decision}`)}
              </span>
            )}
          </div>
          {stage.measurements.length > 0 && (
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {stage.measurements.map((m, j) => (
                <div key={j} className="flex gap-1">
                  <dt className={muted}>{m.label}</dt>
                  <dd className={`tabular-nums ${body}`}>{m.unit ? `${m.value} ${m.unit}` : String(m.value)}</dd>
                </div>
              ))}
            </dl>
          )}
          {stage.proposal && (
            <p className={`text-xs whitespace-pre-wrap ${body}`}>
              <span className={muted}>{label('objectDetail.archiveContents.proposal')}</span>
              {stage.proposal}
            </p>
          )}
          {stage.decisionNote && (
            <p className={`text-xs whitespace-pre-wrap ${body}`}>
              <span className={muted}>{label('objectDetail.archiveContents.decisionNote')}</span>
              {stage.decisionNote}
            </p>
          )}
        </div>
        {stage.preview && (
          <a href={projectArchiveEntryUrl(archive.id, stage.preview)} target="_blank" rel="noreferrer" className="shrink-0">
            <img
              src={projectArchiveEntryUrl(archive.id, stage.preview)}
              alt={t('objectDetail.archiveContents.stagePreview', { stage: stage.name })}
              loading="lazy"
              className={`h-20 w-20 rounded-lg object-cover ${isDark ? 'bg-slate-950' : 'bg-slate-50'}`}
            />
          </a>
        )}
      </div>
    </li>
  );
}

function FilesBlock({ archive, data, isDark, heading, muted }: BlockProps) {
  const { t } = useTranslation('library');
  // A run can hold hundreds of masters and icons; the list stays one click away.
  const [open, setOpen] = useState(false);
  return (
    <section>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex items-center gap-1 text-left"
        >
          {open ? <ChevronDown className={`w-3.5 h-3.5 ${muted}`} /> : <ChevronRight className={`w-3.5 h-3.5 ${muted}`} />}
          <h4 className={heading}>{t('objectDetail.archiveContents.files', { count: data.entries.length })}</h4>
        </button>
        <a
          href={archive.url}
          download={archive.originalName}
          className={`ml-auto inline-flex h-9 items-center gap-1 text-xs font-medium px-3 rounded-lg ${
            isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <Download className="w-3.5 h-3.5" />
          {t('objectDetail.archiveContents.downloadArchive')}
        </a>
      </div>
      {data.documents.length > 0 && (
        <p className={`mt-1 text-xs ${muted}`}>{t('objectDetail.archiveContents.documentsHint')}</p>
      )}
      {open && (
        <ul className={`mt-2 max-h-80 overflow-auto divide-y text-xs ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`} data-testid="archive-files">
          {data.entries.map(e => (
            <li key={e.path} className="flex items-center gap-2 py-1.5">
              <FileText className={`w-3.5 h-3.5 shrink-0 ${muted}`} />
              <span className={`min-w-0 flex-1 truncate ${isDark ? 'text-slate-300' : 'text-slate-700'}`} title={e.path}>{e.path}</span>
              <span className={`shrink-0 tabular-nums ${muted}`}>{formatBytes(e.size)}</span>
              {e.readable ? (
                <Tip text={t('objectDetail.archiveContents.downloadFile')} describe={false} className="inline-flex shrink-0">
  <a
                    href={projectArchiveEntryUrl(archive.id, e.path, true)}
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
                    aria-label={t('objectDetail.archiveContents.downloadNamed', { name: e.path })}
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                  </Tip>
              ) : (
                <span className={`shrink-0 ${muted}`} title={t('objectDetail.archiveContents.unreadable')}>—</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {(data.skipped > 0 || data.truncated) && (
        <p className={`mt-1 text-xs ${muted}`}>
          {[
            data.skipped > 0 ? t('objectDetail.archiveContents.skipped', { count: data.skipped }) : null,
            data.truncated ? t('objectDetail.archiveContents.truncated') : null,
          ].filter(Boolean).join(' ')}
        </p>
      )}
    </section>
  );
}
