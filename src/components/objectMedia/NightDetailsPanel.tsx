/**
 * A night's own details, folded out under its heading on the object page: the weather and sky for the session, where
 * it was taken, and the session notes. These lived only on the separate night page; with them here, a night is read
 * and worked on in one place. The panels are the night page's own components, so the two cannot disagree.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Loader2, NotebookPen } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getObservationDetail } from '../../lib/api/observations';
import { getSettings } from '../../lib/api/settings';
import { getNote } from '../../lib/api/notes';
import { ConditionsPanel } from '../observationDetail/ConditionsPanel';
import { SitePanel } from '../observationDetail/SitePanel';
import { SessionNotesModal } from '../SessionNotesModal';
import { useSunWording } from './solarObjectContext';

export function NightDetailsPanel({ objectId, date, isAdmin }: {
  /** The object that owns the night's files (a variant's own id when the night is a variant's). */
  objectId: string;
  date: string;
  isAdmin: boolean;
}) {
  const { t } = useTranslation('library');
  const sun = useSunWording();
  const { isDark } = useTheme();
  const [notesOpen, setNotesOpen] = useState(false);

  // The same query keys as the night page, so moving between the two reads one cache.
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  const { data: observation, isLoading } = useQuery({
    queryKey: ['observation', objectId, date],
    queryFn: () => getObservationDetail(objectId, date),
    staleTime: 5 * 60 * 1000,
  });
  const { data: note } = useQuery({ queryKey: ['note', objectId, date], queryFn: () => getNote(objectId, date) });

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const card = `rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`;
  const noteText = note?.notes?.trim() ?? '';

  if (isLoading) {
    return (
      <p className={`flex items-center gap-2 py-3 text-xs ${muted}`} role="status">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        {t('objectMedia.nightDetails.loading')}
      </p>
    );
  }

  return (
    <div className="space-y-3 pb-3">
      <div className="grid gap-3 lg:grid-cols-3">
        <ConditionsPanel weather={observation?.weather} sky={observation?.note} tempUnit={settings?.temperatureUnit ?? 'fahrenheit'} night={date} siteId={observation?.siteId ?? null} />
        {observation && (
          <SitePanel
            objectId={objectId}
            date={date}
            siteId={observation.siteId}
            coordinates={observation.coordinates}
            fileCoordinates={observation.fileCoordinates}
            locationName={observation.locationLabel}
            isAdmin={isAdmin}
          />
        )}
        <section className={card} aria-label={t('objectMedia.nightDetails.notes')}>
          <div className="flex items-center justify-between gap-2">
            <h4 className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>{t('objectMedia.nightDetails.notes')}</h4>
            {(isAdmin || noteText) && (
              <button
                type="button"
                onClick={() => setNotesOpen(true)}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  isDark ? 'text-accent-400 hover:bg-slate-800' : 'text-accent-600 hover:bg-slate-100'
                }`}
              >
                <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />
                {noteText || note ? t('objectMedia.nightDetails.editNotes') : t('objectMedia.nightDetails.addNotes')}
              </button>
            )}
          </div>
          <p className={`mt-2 whitespace-pre-line text-sm ${noteText ? (isDark ? 'text-slate-200' : 'text-slate-700') : muted}`}>
            {noteText || t('objectMedia.nightDetails.noNotes', sun)}
          </p>
        </section>
      </div>
      <Link
        to={`/observations/${encodeURIComponent(objectId)}/${encodeURIComponent(date)}`}
        className={`inline-flex items-center gap-1 text-xs font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${muted}`}
      >
        {t('objectMedia.nightDetails.openPage', sun)}
        <ArrowRight className="h-3 w-3" aria-hidden="true" />
      </Link>
      {notesOpen && <SessionNotesModal objectId={objectId} date={date} onClose={() => setNotesOpen(false)} />}
    </div>
  );
}
