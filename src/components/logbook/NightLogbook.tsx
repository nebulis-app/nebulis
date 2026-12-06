import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useNightJournal } from '../../hooks/useNightJournal';
import { byTime, entriesFor } from '../../lib/logbook';
import { LogbookComposer, LogbookEntryRow } from './LogbookParts';

/**
 * The night's logbook, on one object's night page: what happened during the night (a clear sky, a cold one, the rotator
 * stuck at the meridian, polar alignment done twice), in the order it happened. Entries about the whole night show on
 * every object imaged that night; an entry can also be kept to this object.
 */
export function NightLogbook({ night, objectId, objectName, isAdmin }: {
  night: string;
  objectId: string;
  objectName: string;
  isAdmin: boolean;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const query = useNightJournal(night);
  const entries = byTime(entriesFor(query.data ?? [], [objectId]));
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';

  return (
    <section className="space-y-4">
      {isAdmin && (
        <div className={`rounded-xl border p-3 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
          <LogbookComposer night={night} objectId={objectId} objectName={objectName} />
        </div>
      )}
      {query.isLoading ? (
        <Loader2 className={`h-4 w-4 animate-spin ${muted}`} />
      ) : entries.length === 0 ? (
        <p className={`text-sm ${muted}`}>{t(isAdmin ? 'logbook.emptyAdmin' : 'logbook.empty')}</p>
      ) : (
        <ul className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
          {entries.map(e => (
            <LogbookEntryRow key={e.id} entry={e} night={night} objectId={objectId} objectName={objectName} canEdit={isAdmin} />
          ))}
        </ul>
      )}
      <Link to="/logbook" className={`inline-block text-xs font-medium ${isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-700'}`}>
        {t('logbook.allNights')}
      </Link>
    </section>
  );
}
