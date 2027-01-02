import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { updateUnknownFolder, type UnknownFolder, type UnknownFolderAction } from '../../lib/api/storage';
import { formatBytes } from '../../lib/utils';
import { Button } from '../ui/Button';
import { PathListModal } from './PathListModal';

/** Library folders no object uses: add one where it is, or stop listing it. Never offers to delete. */
export function UnknownFoldersModal({ folders, ignored, isDark, onClose, onChanged }: {
  folders: UnknownFolder[];
  ignored: string[];
  isDark: boolean;
  onClose: () => void;
  onChanged: (folder: string, action: UnknownFolderAction) => void;
}) {
  const { t } = useTranslation('settings');
  const change = useMutation({
    mutationFn: ({ folder, action }: { folder: string; action: UnknownFolderAction }) => updateUnknownFolder(folder, action),
    onSuccess: (_res, { folder, action }) => onChanged(folder, action),
  });
  const busy = change.isPending;
  const adding = (name: string) => busy && change.variables.action === 'add' && change.variables.folder === name;

  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  const list = `divide-y rounded-xl border ${isDark ? 'border-slate-800 divide-slate-800' : 'border-slate-200 divide-slate-200'}`;

  const sizeOf = (f: UnknownFolder) => {
    const size = `${t('libraryIndex.missing.files', { count: f.files })} · ${formatBytes(f.bytes)}`;
    return f.partial ? t('libraryHealth.unknown.atLeast', { size }) : size;
  };
  const fateOf = (f: UnknownFolder) => {
    if (f.status === 'new') return t('libraryHealth.unknown.addedAs', { object: f.objectId });
    if (f.status === 'in-trash') return t('libraryHealth.unknown.inTrash', { object: f.objectId });
    return t('libraryHealth.unknown.inLibrary', { object: f.objectId, folder: f.usedFolder });
  };

  return (
    <PathListModal isDark={isDark} title={t('libraryHealth.unknown.title')} onClose={onClose}>
      <p className={`text-[0.75rem] leading-relaxed ${subtle}`}>{t('libraryHealth.unknown.listIntro')}</p>
      {change.isError && (
        <p role="alert" className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-red-500/10 text-red-200/90' : 'bg-red-50 text-red-900'}`}>
          {change.error.message}
        </p>
      )}
      {folders.length > 0 && (
        <ul className={list}>
          {folders.map(f => (
            <li key={f.name} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className={`break-all font-mono text-xs ${strong}`}>{f.name}</div>
                <div className={`text-[0.6875rem] ${subtle}`}>{sizeOf(f)}</div>
                <div className={`text-[0.6875rem] ${subtle}`}>{fateOf(f)}</div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button variant="ghost" size="sm" disabled={busy} aria-label={`${t('libraryHealth.unknown.ignore')}: ${f.name}`}
                  onClick={() => change.mutate({ folder: f.name, action: 'ignore' })}>
                  {t('libraryHealth.unknown.ignore')}
                </Button>
                {f.status === 'new' && (
                  <Button variant="secondary" size="sm" disabled={busy} aria-label={`${t('libraryHealth.unknown.add')}: ${f.name}`}
                    onClick={() => change.mutate({ folder: f.name, action: 'add' })}>
                    {adding(f.name) ? t('libraryHealth.unknown.adding') : t('libraryHealth.unknown.add')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {ignored.length > 0 && (
        <section aria-label={t('libraryHealth.unknown.ignored')}>
          <h4 className={`text-[0.8125rem] font-semibold ${strong}`}>{t('libraryHealth.unknown.ignored')}</h4>
          <ul className={`mt-1.5 ${list}`}>
            {ignored.map(name => (
              <li key={name} className="flex items-center gap-2 px-3 py-1.5">
                <span className={`min-w-0 flex-1 break-all font-mono text-xs ${subtle}`}>{name}</span>
                <Button variant="ghost" size="sm" disabled={busy} aria-label={`${t('libraryHealth.unknown.unignore')}: ${name}`}
                  onClick={() => change.mutate({ folder: name, action: 'unignore' })}>
                  {t('libraryHealth.unknown.unignore')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PathListModal>
  );
}
