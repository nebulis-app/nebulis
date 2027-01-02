import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Eye, Pencil, StickyNote, Trash2 } from 'lucide-react';
import { useMutateOnce } from '../../hooks/useMutateOnce';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { getInputClass } from '../ui/formClasses';
import { ConfirmModal } from '../ConfirmModal';
import {
  JOURNAL_KINDS, createJournalEntry, deleteJournalEntry, updateJournalEntry, type JournalEntry, type JournalKind,
} from '../../lib/api/journal';
import { JOURNAL_QUERY_KEY, clockLabel, clockOf, eventTime, suggestedClock } from '../../lib/logbook';

const KIND_ICON = { observation: Eye, problem: AlertTriangle, note: StickyNote } as const;

export function KindChip({ kind }: { kind: JournalKind | null | undefined }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const k = kind ?? 'note';
  const Icon = KIND_ICON[k];
  const tone = {
    observation: isDark ? 'bg-sky-500/10 text-sky-300' : 'bg-sky-50 text-sky-700',
    problem: isDark ? 'bg-red-500/10 text-red-300' : 'bg-red-50 text-red-700',
    note: isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600',
  }[k];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ${tone}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {t(`logbook.kind.${k}`)}
    </span>
  );
}

/**
 * Logging one event: what kind, when (now, during the night), and what happened. Fast on purpose: one tap for the kind,
 * the time already filled in, and Enter saves.
 */
export function LogbookComposer({ night, objectId, objectName, entry, onDone }: {
  night: string;
  /** The object whose page this is: the entry can be kept to it. Absent on the Logbook page. */
  objectId?: string;
  objectName?: string;
  /** Editing this entry, rather than adding one. */
  entry?: JournalEntry;
  onDone?: () => void;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  // A note written before the logbook (or on the Mac) has no kind, and editing its text must not give it one.
  const [kind, setKind] = useState<JournalKind | null>(entry ? entry.kind ?? null : 'observation');
  const [clock, setClock] = useState(entry ? (entry.at ? clockOf(entry) : '') : suggestedClock(night));
  const [body, setBody] = useState(entry?.body ?? '');
  const [onlyObject, setOnlyObject] = useState(entry ? entry.objectId !== null : false);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const at = clock ? eventTime(night, clock) : null;
      const input = { kind, at, body: body.trim(), objectId: onlyObject && objectId ? objectId : entry && !objectId ? entry.objectId : null };
      return entry ? updateJournalEntry(entry.id, input) : createJournalEntry({ ...input, night });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: JOURNAL_QUERY_KEY });
      setError(null);
      if (!entry) {
        setBody('');
        setClock(suggestedClock(night));
      }
      onDone?.();
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : t('logbook.saveFailed')),
  });

  const saveOnce = useMutateOnce(save);
  const canSave = body.trim().length > 0 && !save.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canSave) saveOnce();
  };
  const input = getInputClass(isDark);

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label={t('logbook.kindLabel')}
          className={`flex h-10 items-center gap-1 rounded-xl p-1 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-200'}`}>
          {JOURNAL_KINDS.map(k => {
            const Icon = KIND_ICON[k];
            const active = kind === k;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setKind(k)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  active
                    ? isDark ? 'chip-selected bg-slate-700 text-slate-100' : 'bg-slate-800 text-white'
                    : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {t(`logbook.kind.${k}`)}
              </button>
            );
          })}
        </div>
        <label className="flex items-center gap-1.5 text-xs">
          <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('logbook.time')}</span>
          <input type="time" value={clock} onChange={e => setClock(e.target.value)} className={`${input} !w-32 !px-2 !py-1`} />
        </label>
        {objectId && (
          <Checkbox className="!min-h-0 !gap-1.5 !text-xs" checked={onlyObject} onChange={setOnlyObject}>
            <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('logbook.onlyObject', { name: objectName ?? objectId })}</span>
          </Checkbox>
        )}
      </div>
      <div className="flex items-start gap-2">
        <textarea
          value={body}
          onChange={e => setBody(e.target.value)}
          onKeyDown={e => {
            // Enter logs it, as in a chat; Shift+Enter starts a new line.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
          }}
          rows={1}
          maxLength={20_000}
          placeholder={t(`logbook.placeholder.${kind ?? 'note'}`)}
          aria-label={t('logbook.text')}
          className={`${input} min-h-[2.5rem] resize-y`}
        />
        <Button type="submit" size="md" disabled={!canSave}>{entry ? t('logbook.save') : t('logbook.add')}</Button>
        {entry && <Button variant="ghost" onClick={onDone}>{t('logbook.cancel')}</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    </form>
  );
}

/** One event: its time, kind and text, the object it is kept to when it is, and edit and delete for an admin. */
export function LogbookEntryRow({ entry, night, objectId, objectName, showObject, canEdit }: {
  entry: JournalEntry;
  night: string;
  objectId?: string;
  objectName?: string;
  /** Name the object an entry is kept to (on the Logbook page, where nights mix objects). */
  showObject?: (objectId: string) => React.ReactNode;
  canEdit: boolean;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteJournalEntry(entry.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: JOURNAL_QUERY_KEY }),
  });
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  // Notes written before the logbook may carry a title or a checklist; they still read.
  const text = [entry.title, entry.body].filter(Boolean).join('\n');

  if (editing) {
    return (
      <li className="py-2">
        <LogbookComposer night={night} objectId={objectId} objectName={objectName} entry={entry} onDone={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li className="group flex items-start gap-3 py-2">
      <span className={`w-[4.5rem] shrink-0 whitespace-nowrap pt-0.5 text-sm tabular-nums ${entry.at ? (isDark ? 'text-slate-200' : 'text-slate-700') : muted}`}
        title={entry.at ? undefined : t('logbook.writtenAt')}>
        {clockLabel(entry)}
      </span>
      <KindChip kind={entry.kind} />
      <div className="min-w-0 flex-1">
        <p className={`whitespace-pre-line break-words text-sm ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{text || '–'}</p>
        {entry.checklist.length > 0 && (
          <ul className={`mt-1 text-xs ${muted}`}>
            {entry.checklist.map((c, i) => <li key={i}>{c.done ? '☑' : '☐'} {c.text}</li>)}
          </ul>
        )}
        {entry.objectId && showObject && <p className={`mt-0.5 text-xs ${muted}`}>{showObject(entry.objectId)}</p>}
        {entry.objectId && !showObject && objectId && (
          <p className={`mt-0.5 text-xs ${muted}`}>{t('logbook.keptTo', { name: objectName ?? entry.objectId })}</p>
        )}
      </div>
      {canEdit && (
        // Always there on a phone, which has no hover; on a wider screen they show on hover or focus.
        <span className="flex shrink-0 gap-1 transition sm:opacity-0 sm:group-hover:opacity-100 sm:touch:opacity-100 sm:group-focus-within:opacity-100">
          <button type="button" onClick={() => setEditing(true)} aria-label={t('logbook.edit')}
            className={`grid h-9 w-9 place-items-center rounded-lg ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setConfirmDelete(true)} aria-label={t('logbook.delete')}
            className={`grid h-9 w-9 place-items-center rounded-lg ${isDark ? 'text-danger-500 hover:bg-red-500/10' : 'text-danger-600 hover:bg-red-50'}`}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>
      )}
      {confirmDelete && (
        <ConfirmModal
          title={t('logbook.delete')}
          message={t('logbook.confirmDelete')}
          onConfirm={() => { setConfirmDelete(false); remove.mutate(); }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </li>
  );
}
