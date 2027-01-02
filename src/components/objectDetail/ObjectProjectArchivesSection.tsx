import { useRef, useState } from 'react';
import { usePanelHalfOpen } from './usePanelHalfOpen';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileArchive, Download, Trash2, Loader2, ChevronRight, ChevronDown, Plus, FolderOpen } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getProjectArchives, deleteProjectArchive } from '../../lib/api/library';
import { formatBytes } from '../../lib/utils';
import { formatDate } from '../../lib/formatLocale';
import { UploadProjectArchiveModal } from '../UploadProjectArchiveModal';
import { ConfirmModal } from '../ConfirmModal';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';
import { ProjectArchiveContentsView } from './ProjectArchiveContentsView';

/**
 * Object-level list of uploaded processing-project archives — the working
 * Siril/PixInsight project (process icons, masters, logs) behind a finished
 * processed image, zipped up so it can be revisited or resumed later. Sits
 * right below ObjectProcessedSection: the deliverable picture lives there,
 * the project that produced it lives here.
 *
 * Same collapsed-when-empty convention as ObjectProcessedSection, so an
 * object with nothing archived yet doesn't take up permanent vertical space.
 */
export function ObjectProjectArchivesSection({
  objectId,
  isAdmin,
  openClassName = '',
  closedClassName = '',
  bare = false,
  alwaysOpen = false,
}: {
  objectId: string;
  isAdmin: boolean;
  /** Drop the card's own border and surface, for a section that sits inside
   *  ObjectProjectPanel's shared card. */
  bare?: boolean;
  /** Shown inside a tab of its own: no collapsing, the list or the dropzone is always there. */
  alwaysOpen?: boolean;
  /** Classes for the card when open (e.g. to fill what is left of its
   *  column); the collapsed card is styled by closedClassName. */
  openClassName?: string;
  /** Classes for the card when collapsed (e.g. `self-start` in a stretched
   *  grid row, so a closed card keeps its own height). */
  closedClassName?: string;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();

  const { data: archives = [] } = useQuery({
    queryKey: ['project-archives', objectId],
    queryFn: () => getProjectArchives(objectId),
    enabled: !!objectId,
  });

  const [uploadOpen, setUploadOpen] = useState(false);
  // Set by the empty-state dropzone below so the modal opens with that file
  // already loaded, instead of asking the user to drop or browse again.
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // One archive open at a time: each can hold a full report and log.
  const [openContentsId, setOpenContentsId] = useState<string | null>(null);

  const hasArchives = archives.length > 0;
  // Same null-means-follow-default / reset-on-object-change pattern as
  // ObjectProcessedSection — see its own comment for the react.dev rationale.
  const [manualOpen, setOwnOpen] = useState<boolean | null>(null);
  const [prevObjectId, setPrevObjectId] = useState(objectId);
  if (objectId !== prevObjectId) {
    setPrevObjectId(objectId);
    setOwnOpen(null);
  }
  const { isOpen: panelOpen, setOpen: setManualOpen } = usePanelHalfOpen('archives', hasArchives, [manualOpen, setOwnOpen]);
  const isOpen = alwaysOpen || panelOpen;
  const compactEmpty = alwaysOpen && !hasArchives;

  const handleDelete = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    try {
      await deleteProjectArchive(objectId, id);
      await queryClient.invalidateQueries({ queryKey: ['project-archives', objectId] });
    } catch { /* best-effort */ }
    finally { setDeletingId(null); }
  };

  return (
    <div className={bare
      ? 'flex min-w-0 flex-col'
      : `flex flex-col rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'} ${
        isOpen ? openClassName : closedClassName
      }`}>
      {/* An empty tab is one message with its button. A heading over it would say the tab's name and "None yet" again. */}
      {!compactEmpty && <div className={`flex items-center gap-2 p-4 min-h-[68px] ${isOpen ? `border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}` : ''}`}>
        <button
          type="button"
          onClick={() => setManualOpen(!isOpen)}
          aria-expanded={isOpen}
          disabled={alwaysOpen}
          className="flex items-center gap-2 flex-1 min-w-0 text-left disabled:cursor-default"
        >
          {alwaysOpen ? null : isOpen
            ? <ChevronDown className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
            : <ChevronRight className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />}
          <FileArchive className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
          <span className={`text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
            {t('objectDetail.projectArchivesSection.heading')}
          </span>
          <span className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {hasArchives
              ? t('objectDetail.projectArchivesSection.countArchived', { count: archives.length })
              : t('objectDetail.projectArchivesSection.noneYet')}
          </span>
        </button>
        {isOpen && isAdmin && (
          <button
            type="button"
            onClick={() => { setPendingFile(null); setUploadOpen(true); }}
            className={`shrink-0 inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg transition ${
              bare
                ? isDark ? 'bg-accent-500/15 text-accent-400 hover:bg-accent-500/25' : 'bg-action text-action-ink hover:bg-action-hover'
                : isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            {t('objectDetail.projectArchivesSection.add')}
          </button>
        )}
      </div>}

      {isOpen && (
        <>
          {!hasArchives && (
            <div className={compactEmpty ? '' : 'p-4'}>
              <EmptyArchives onFile={isAdmin ? file => { setPendingFile(file); setUploadOpen(true); } : null} />
            </div>
          )}

          {hasArchives && (
            <div className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
              {archives.map(archive => (
                <div key={archive.id}>
                  <div className="flex items-start gap-3 p-4">
                    <div className={`p-2 rounded-lg shrink-0 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                      <FileArchive className={`w-4 h-4 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className={`text-sm font-medium truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                          {archive.title || archive.originalName}
                        </p>
                        {archive.software && (
                          <span className={`text-[0.625rem] font-semibold tracking-wide px-1.5 py-0.5 rounded-full ${
                            isDark ? 'bg-accent-500/10 text-accent-400' : 'bg-accent-50 text-accent-600'
                          }`}>
                            {archive.software}
                          </span>
                        )}
                      </div>
                      {archive.title && (
                        <p className={`text-xs truncate ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                          {archive.originalName}
                        </p>
                      )}
                      {archive.notes && (
                        <p className={`text-xs mt-1 whitespace-pre-wrap ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                          {archive.notes}
                        </p>
                      )}
                      <p className={`text-[0.6875rem] mt-1 ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
                        {formatBytes(archive.size)} · {formatDate(new Date(archive.uploadedAt), { month: 'short', day: 'numeric', year: 'numeric' })}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {/\.zip$/i.test(archive.filename) && (
                        <Tip text={t(openContentsId === archive.id ? 'objectDetail.archiveContents.hide' : 'objectDetail.archiveContents.show')} describe={false} className="inline-flex">
                          <button
                            type="button"
                            onClick={() => setOpenContentsId(openContentsId === archive.id ? null : archive.id)}
                            aria-expanded={openContentsId === archive.id}
                            className={`p-2 rounded-lg transition ${
                              openContentsId === archive.id
                                ? isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'
                                : isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
                            }`}
                            aria-label={t(openContentsId === archive.id ? 'objectDetail.archiveContents.hide' : 'objectDetail.archiveContents.show')}
                          >
                            <FolderOpen className="w-4 h-4" />
                          </button>
                        </Tip>
                      )}
                      <Tip text={t('objectDetail.projectArchivesSection.download')} describe={false} className="inline-flex">
                        <a
                          href={archive.url}
                          download={archive.originalName}
                          aria-label={t('objectDetail.projectArchivesSection.download')}
                          className={`p-2 rounded-lg transition ${isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'}`}
                        >
                          <Download className="w-4 h-4" />
                        </a>
                      </Tip>
                      {isAdmin && (
                        <Tip text={t('objectDetail.projectArchivesSection.delete')} describe={false} className="inline-flex">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(archive.id)}
                            disabled={!!deletingId}
                            aria-label={t('objectDetail.projectArchivesSection.delete')}
                            className={`p-2 rounded-lg transition disabled:opacity-50 ${isDark ? 'text-slate-400 hover:bg-red-500/10 hover:text-red-400' : 'text-slate-500 hover:bg-red-50 hover:text-red-600'}`}
                          >
                            {deletingId === archive.id
                              ? <Loader2 className="w-4 h-4 animate-spin" />
                              : <Trash2 className="w-4 h-4" />}
                          </button>
                        </Tip>
                      )}
                    </div>
                  </div>
                  {openContentsId === archive.id && <ProjectArchiveContentsView archive={archive} isDark={isDark} />}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <UploadProjectArchiveModal
        isOpen={uploadOpen}
        onClose={() => { setUploadOpen(false); setPendingFile(null); }}
        objectId={objectId}
        initialFile={pendingFile}
      />

      {confirmDeleteId && (
        <ConfirmModal
          title={t('objectDetail.projectArchivesSection.confirmDeleteTitle')}
          message={t('objectDetail.projectArchivesSection.confirmDeleteMessage')}
          confirmLabel={t('objectDetail.projectArchivesSection.confirmDeleteConfirmLabel')}
          onCancel={() => setConfirmDeleteId(null)}
          onConfirm={() => {
            const id = confirmDeleteId;
            setConfirmDeleteId(null);
            void handleDelete(id);
          }}
        />
      )}
    </div>
  );
}

/**
 * Nothing here yet: what the files are for and one button, the whole block taking a dropped .zip. The title, software
 * and notes still need the dialog's form, so the file is handed up rather than uploaded from here.
 */
function EmptyArchives({ onFile }: { onFile: ((file: File) => void) | null }) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  return (
    <div
      className={`rounded-2xl px-5 py-8 text-center transition ${onFile ? 'border-2 border-dashed' : ''} ${
        isDragging
          ? isDark ? 'border-accent-500/60 bg-accent-500/10' : 'border-accent-400 bg-accent-50'
          : isDark ? 'border-slate-700' : 'border-slate-200'
      }`}
      onDragOver={onFile ? e => { e.preventDefault(); setIsDragging(true); } : undefined}
      onDragLeave={() => setIsDragging(false)}
      onDrop={onFile ? e => {
        e.preventDefault();
        setIsDragging(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      } : undefined}
    >
      <p className={`text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
        {t('objectDetail.projectArchivesSection.emptyTitle')}
      </p>
      <p className={`mx-auto mt-1 max-w-lg text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
        {t(onFile ? 'objectDetail.projectArchivesSection.emptyHint' : 'objectDetail.projectArchivesSection.adminOnlyUpload')}
      </p>
      {onFile && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
          <Button variant="quiet" onClick={() => fileInputRef.current?.click()}>
            {t('objectDetail.projectArchivesSection.choose')}
          </Button>
          <span className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('objectDetail.projectArchivesSection.orDrop')}</span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }}
          />
        </div>
      )}
    </div>
  );
}
