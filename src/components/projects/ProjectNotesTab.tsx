import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import type { ProjectDetail } from '../../lib/api/projects';
import { ObjectProjectArchivesSection } from '../objectDetail/ObjectProjectArchivesSection';
import { Button } from '../ui/Button';

/** One note for the project, and the processing files uploaded for its object. */
export function ProjectNotesTab({ project, isAdmin, pending, onSave }: {
  project: ProjectDetail;
  isAdmin: boolean;
  pending: boolean;
  onSave: (notes: string) => void;
}) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const id = useId();
  /** Null until typed in, so a saved note that changes elsewhere still shows. */
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? project.notes;
  const changed = value !== project.notes;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <label htmlFor={id} className={`block text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('detail.notes')}</label>
        <textarea
          id={id}
          rows={6}
          maxLength={10000}
          readOnly={!isAdmin}
          value={value}
          placeholder={isAdmin ? t('detail.notesHint') : undefined}
          onChange={e => setDraft(e.target.value)}
          className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
            isDark ? 'border-slate-700 bg-slate-800 text-slate-100' : 'border-slate-200 bg-white text-slate-800'
          }`}
        />
        {isAdmin && (
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={!changed || pending} onClick={() => onSave(value)}>{t('detail.saveNotes')}</Button>
            {draft !== null && !changed && <span role="status" className="text-xs text-emerald-500">{t('detail.saved')}</span>}
          </div>
        )}
      </div>
      <div className="space-y-2">
        <h2 className="font-display text-lg font-semibold">{t('detail.files')}</h2>
        <ObjectProjectArchivesSection objectId={project.objectId} isAdmin={isAdmin} bare alwaysOpen />
      </div>
    </div>
  );
}
