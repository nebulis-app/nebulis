import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Clock, Download, Loader2, Trash2, Undo2, X } from 'lucide-react';
import {
  deleteImageVersion,
  fetchImageHistory,
  imageVersionFileUrl,
  imageVersionThumbnailUrl,
  restoreImageVersion,
  type ImageVersionSummary,
} from '../../lib/api/library';
import { ApiRequestError } from '../../lib/api/client';
import { formatBytes } from '../../lib/utils';
import { useTheme } from '../../hooks/useTheme';
import { Modal } from '../ui/Modal';
import { invalidatePictureQueries } from '../../lib/pictureQueries';

interface ImageHistoryPanelProps {
  /** The picture whose history this is: the same kind+key pair the editor preview takes. */
  owner: { kind: 'telescope' | 'processed'; key: string };
  /** Names the download files, and says which picture the panel is about. */
  fileName: string;
  onClose: () => void;
}

/** One row of the history list. */
function VersionRow({
  version,
  fileName,
  isDark,
  onRestore,
  restoring,
  confirmDelete,
  askDelete,
  cancelDelete,
  deleting,
  onDelete,
}: {
  version: ImageVersionSummary;
  fileName: string;
  isDark: boolean;
  onRestore: (confirmLinked: boolean) => void;
  restoring: boolean;
  confirmDelete: boolean;
  askDelete: () => void;
  cancelDelete: () => void;
  deleting: boolean;
  onDelete: () => void;
}) {
  const { t } = useTranslation('library');
  const stem = fileName.replace(/\.[^.]+$/, '');
  const ext = (fileName.match(/\.[^.]+$/) ?? ['.jpg'])[0];
  const when = new Date(version.createdAt);
  const dateLabel = when.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const timeLabel = when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  return (
    <li className={`flex flex-wrap items-center gap-3 rounded-xl p-2.5 ${isDark ? 'bg-slate-800/60' : 'bg-slate-100'}`}>
      <img
        src={imageVersionThumbnailUrl(version.id)}
        alt=""
        loading="lazy"
        className="h-14 w-14 shrink-0 rounded-lg object-cover"
      />
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
          {version.isOriginal ? t('imageHistoryPanel.original') : t('imageHistoryPanel.state')}
        </p>
        <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {dateLabel} · {timeLabel} · {formatBytes(version.bytes)}
        </p>
      </div>
      {/* A line of their own on a phone: beside the text they squeeze it to a word per line. */}
      <div className="flex w-full shrink-0 items-center justify-end gap-1.5 sm:w-auto">
        <Tip text={t('imageHistoryPanel.download')} describe={false} className="inline-flex">
          <a
            href={imageVersionFileUrl(version.id)}
            download={`${stem} ${version.isOriginal ? 'original' : `version-${version.id}`}${ext}`}
            aria-label={t('imageHistoryPanel.download')}
            className={`grid h-8 w-8 place-items-center rounded-lg transition ${
              isDark ? 'text-slate-400 hover:bg-slate-700' : 'text-slate-500 hover:bg-slate-200'
            }`}
          >
            <Download className="h-4 w-4" />
          </a>
        </Tip>
        {!version.isOriginal && (
          confirmDelete ? (
            <>
              <button
                onClick={onDelete}
                disabled={deleting}
                className="h-8 rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : t('imageHistoryPanel.deleteConfirm')}
              </button>
              <button
                onClick={cancelDelete}
                disabled={deleting}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium transition disabled:opacity-50 ${
                  isDark ? 'bg-slate-700 text-slate-200 hover:bg-slate-600' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                }`}
              >
                {t('imageHistoryPanel.deleteCancel')}
              </button>
            </>
          ) : (
            <Tip text={t('imageHistoryPanel.delete')} describe={false} className="inline-flex">
              <button
                onClick={askDelete}
                aria-label={t('imageHistoryPanel.delete')}
                className={`grid h-8 w-8 place-items-center rounded-lg transition ${
                  isDark ? 'text-slate-400 hover:bg-slate-700 hover:text-red-400' : 'text-slate-500 hover:bg-slate-200 hover:text-red-500'
                }`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </Tip>
          )
        )}
        {/* The Original restores like any other state — the web app has no other revert
            path, so this row is the one people need most. It only never offers a delete. */}
        {/* Restoring the state already on screen would do nothing, so that row says so instead. */}
        {version.isCurrent ? (
          <span className={`inline-flex h-8 min-w-24 items-center justify-center gap-1.5 px-2.5 text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            {t('imageHistoryPanel.current')}
          </span>
        ) : (
          <button
            onClick={() => onRestore(false)}
            disabled={restoring}
            className="inline-flex h-8 min-w-24 items-center justify-center gap-1.5 rounded-lg bg-action px-2.5 text-xs font-semibold text-action-ink hover:bg-action-hover disabled:opacity-50"
          >
            {restoring ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />}
            {t('imageHistoryPanel.restore')}
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * The prior states of one picture: what every in-place overwrite preserved, newest
 * first. Restoring pushes the displaced current state into the history first, so the
 * panel's own list grows by exactly what the person just stopped looking at; the
 * untouched Original is listed with its own marker and can never be deleted.
 */
export function ImageHistoryPanel({ owner, fileName, onClose }: ImageHistoryPanelProps) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [linkedAsk, setLinkedAsk] = useState<string | null>(null);
  const [deleteAsk, setDeleteAsk] = useState<string | null>(null);
  const [error, setError] = useState('');

  const historyKey = ['image-history', owner.kind, owner.key] as const;
  const history = useQuery({
    queryKey: historyKey,
    queryFn: () => fetchImageHistory(owner.kind, owner.key),
  });

  const restore = useMutation({
    mutationFn: (args: { id: string; confirmLinked: boolean }) =>
      restoreImageVersion(args.id, { confirmLinked: args.confirmLinked }),
    onSuccess: (_data, args) => {
      setLinkedAsk(null);
      setError('');
      // A restore rewrites the bytes, so every list behind the viewer refetches its stamps (the history too).
      invalidatePictureQueries(queryClient);
      if (args.confirmLinked) setDeleteAsk(null);
    },
    onError: (err, args) => {
      // A linked folder's file asks before it is rewritten, exactly the way the editor does.
      if (err instanceof ApiRequestError && err.code === 'LINKED_REPLACE_UNCONFIRMED') {
        setLinkedAsk(args.id);
      } else {
        setError(err instanceof Error ? err.message : t('imageHistoryPanel.restoreFailed'));
      }
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteImageVersion(id),
    onSuccess: () => {
      setDeleteAsk(null);
      setError('');
      void queryClient.invalidateQueries({ queryKey: ['image-history'] });
    },
    onError: err => {
      setDeleteAsk(null);
      setError(err instanceof Error ? err.message : t('imageHistoryPanel.deleteFailed'));
    },
  });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('imageHistoryPanel.title', { fileName })}
      className={`w-full max-w-xl max-h-[85vh] flex flex-col rounded-2xl ${isDark ? 'bg-slate-900' : 'bg-white'}`}
    >
      <div className={`flex items-center justify-between p-4 border-b shrink-0 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div className="flex items-center gap-3">
          <Clock className="w-5 h-5 text-accent-400" />
          <div>
            <h3 className={`font-display font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {t('imageHistoryPanel.heading')}
            </h3>
            <p className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{fileName}</p>
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label={t('imageHistoryPanel.close')}
          className={`p-2 rounded-lg transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-2">
        {history.isLoading && (
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('imageHistoryPanel.loading')}</p>
        )}
        {history.isError && (
          <p className="text-sm text-red-400">{t('imageHistoryPanel.loadFailed')}</p>
        )}
        {history.data && history.data.versions.length === 0 && (
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('imageHistoryPanel.empty')}</p>
        )}
        {history.data && history.data.versions.length > 0 && (
          <ul className="space-y-2">
            {history.data.versions.map(version => (
              <VersionRow
                key={version.id}
                version={version}
                fileName={fileName}
                isDark={isDark}
                restoring={restore.isPending && restore.variables?.id === version.id}
                onRestore={confirmLinked => restore.mutate({ id: version.id, confirmLinked })}
                confirmDelete={deleteAsk === version.id}
                askDelete={() => setDeleteAsk(version.id)}
                cancelDelete={() => setDeleteAsk(null)}
                deleting={remove.isPending && remove.variables === version.id}
                onDelete={() => remove.mutate(version.id)}
              />
            ))}
          </ul>
        )}
        {error && <p className="pt-1 text-sm text-red-400">{error}</p>}
        {linkedAsk && (
          <div
            role="alertdialog"
            aria-label={t('imageHistoryPanel.linkedConfirmBody')}
            className="rounded-xl border px-3 py-2.5 space-y-2 border-accent-500/40 bg-accent-500/10"
          >
            <p className="text-xs text-accent-300">{t('imageHistoryPanel.linkedConfirmBody')}</p>
            <div className="flex gap-2">
              <button
                onClick={() => restore.mutate({ id: linkedAsk, confirmLinked: true })}
                disabled={restore.isPending}
                className="flex-1 h-10 px-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover disabled:opacity-50 transition"
              >
                {t('imageHistoryPanel.linkedConfirmYes')}
              </button>
              <button
                onClick={() => setLinkedAsk(null)}
                disabled={restore.isPending}
                className={`flex-1 h-10 px-2 rounded-xl text-sm font-medium transition disabled:opacity-50 ${
                  isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t('imageHistoryPanel.linkedConfirmNo')}
              </button>
            </div>
          </div>
        )}
      </div>

      <p className={`px-4 pb-4 text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
        {t('imageHistoryPanel.footer')}
      </p>
    </Modal>
  );
}
