import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import { ArrowRightLeft, Search, Loader2, AlertTriangle, Check } from 'lucide-react';
import { getLibraryObjects, moveObservation } from '../lib/api/library';
import { searchDsoCatalog } from '../lib/api/planner';
import { searchTargets, type SearchTarget } from '../lib/targetSearch';
import { useTheme } from '../hooks/useTheme';
import { Modal } from './ui/Modal';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  objectId: string;
  date: string;
  displayName: string;
  formattedDate: string;
}

export function MoveObservationModal({ isOpen, onClose, objectId, date, displayName, formattedDate }: Props) {
  const { isDark } = useTheme();
  const { t } = useTranslation('observations');
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [moveSearch, setMoveSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<SearchTarget | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const accentText = 'text-accent-500';

  // Reset the form each time the modal opens. Done as a render-phase adjustment
  // (the sanctioned "reset state when a prop changes" pattern) rather than an
  // effect, so there's no extra render / one-frame flash of stale results.
  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setMoveSearch('');
      setDebouncedSearch('');
      setSelectedTarget(null);
    }
  }

  const onSearchType = (q: string) => {
    setMoveSearch(q);
    setSelectedTarget(null);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const trimmed = q.trim();
    if (trimmed.length < 2) { setDebouncedSearch(''); return; }
    debounceTimer.current = setTimeout(() => setDebouncedSearch(trimmed), 300);
  };

  const searchQuery = useQuery({
    queryKey: ['dso-search', debouncedSearch, 10],
    queryFn: () => searchDsoCatalog(debouncedSearch, 10),
    enabled: debouncedSearch.length >= 2,
    staleTime: 30_000,
  });
  // The catalog has no comets or custom targets, so the library is searched too.
  const { data: libraryObjects } = useQuery({
    queryKey: ['library-objects'],
    queryFn: getLibraryObjects,
    enabled: isOpen,
    staleTime: 5 * 60 * 1000,
  });
  const moveSearchResults = searchTargets(debouncedSearch, objectId, searchQuery.data?.results ?? [], libraryObjects ?? []);
  const isSearching = searchQuery.isFetching;

  const moveMutation = useMutation({
    mutationFn: (targetId: string) => moveObservation(objectId, date, targetId),
    onSuccess: async (_data, targetId) => {
      onClose();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['observation-files', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['library-sessions', objectId] }),
        queryClient.invalidateQueries({ queryKey: ['library-sessions', targetId] }),
        queryClient.invalidateQueries({ queryKey: ['library-objects'] }),
        queryClient.invalidateQueries({ queryKey: ['observations'] }),
        queryClient.invalidateQueries({ queryKey: ['processedImages', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['processedImages', targetId, date] }),
        queryClient.invalidateQueries({ queryKey: ['all-processed-images', objectId] }),
        queryClient.invalidateQueries({ queryKey: ['all-processed-images', targetId] }),
      ]);
      navigate(`/observations/${encodeURIComponent(targetId)}/${encodeURIComponent(date)}`);
    },
  });
  const isMoving = moveMutation.isPending;
  const moveError = moveMutation.error
    ? (moveMutation.error instanceof Error ? moveMutation.error.message : t('observationDetail.moveObservationModal.moveFailed'))
    : '';

  const handleMove = () => {
    if (!selectedTarget || isMoving) return;
    moveMutation.mutate(selectedTarget.id);
  };

  // Guards both Escape and backdrop-click while a move is in flight, matching
  // the Cancel button's own `disabled={isMoving}`.
  const handleModalClose = () => {
    if (!isMoving) onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={handleModalClose} title={t('observationDetail.moveObservationModal.title')} backdropClassName="bg-black/70">
      <div className={`w-full max-w-md mx-4 rounded-3xl border p-6 space-y-4 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200 shadow-xl'}`}>
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-full ${isDark ? 'bg-accent-500/10' : 'bg-accent-50'}`}>
            <ArrowRightLeft className={`w-5 h-5 ${accentText}`} />
          </div>
          <h3 className={`font-display font-semibold text-lg ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {t('observationDetail.moveObservationModal.title')}
          </h3>
        </div>
        <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          <Trans
            i18nKey="observationDetail.moveObservationModal.description"
            ns="observations"
            values={{ name: displayName, date: formattedDate }}
            components={{ 1: <span className={`font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`} /> }}
          />
        </p>

        <div className="space-y-1.5">
          <label htmlFor="move-observation-modal-search" className={`text-xs font-medium ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('observationDetail.moveObservationModal.searchLabel')}
          </label>
          <div className="relative">
            <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 ${isDark ? 'text-slate-600' : 'text-slate-400'}`} />
            <input id="move-observation-modal-search"
              type="text"
              value={moveSearch}
              onChange={e => onSearchType(e.target.value)}
              placeholder={t('observationDetail.moveObservationModal.searchPlaceholder')}
              autoFocus
              className={`w-full pl-9 pr-3 py-2 rounded-lg border text-sm transition ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-600 focus:border-accent-500'
                  : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-accent-500'
              } focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-500`}
            />
            {isSearching && (
              <Loader2 className={`absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin ${isDark ? 'text-slate-600' : 'text-slate-400'}`} />
            )}
          </div>
        </div>

        {moveSearchResults.length > 0 && (
          <div className={`max-h-48 overflow-y-auto rounded-lg border ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
            {moveSearchResults.map(entry => {
              // A result can match on an alias rather than its displayed name
              // (e.g. searching "butterfly" finds NGC6302, shown as "Bug
              // Nebula"). Surface the alias that actually matched so the row
              // doesn't look unrelated to what was typed.
              const q = moveSearch.trim().toLowerCase();
              const matchedAlias = q.length >= 2
                ? entry.commonNames.find(cn => cn.toLowerCase() !== entry.name.toLowerCase() && cn.toLowerCase().includes(q))
                : undefined;
              return (
              <button
                key={entry.id}
                type="button"
                aria-pressed={selectedTarget?.id === entry.id}
                onClick={() => setSelectedTarget(entry)}
                className={`group relative w-full text-left pl-4 pr-3 py-2 text-sm transition-colors flex items-center justify-between gap-3 ${
                  selectedTarget?.id === entry.id
                    ? isDark ? 'bg-slate-800 text-white' : 'bg-slate-50 text-slate-900'
                    : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-50'
                } ${isDark ? 'border-b border-slate-800 last:border-0' : 'border-b border-slate-100 last:border-0'}`}
              >
                <div className="min-w-0">
                  <div>
                    <span className="font-medium">{entry.id}</span>
                    {entry.name && entry.name !== entry.id && (
                      <span className={`ml-2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                        {entry.name}
                      </span>
                    )}
                  </div>
                  {matchedAlias && (
                    <div className={`truncate text-xs italic ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                      {t('observationDetail.moveObservationModal.akaAlias', { alias: matchedAlias })}
                    </div>
                  )}
                  {libraryObjects?.some(o => o.id === entry.id) && (
                    <div className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                      {t('observationDetail.moveObservationModal.inLibrary')}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <div className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                    {entry.type && <span>{entry.type}</span>}
                    {entry.constellation && <span className="ml-2">{entry.constellation}</span>}
                  </div>
                  {selectedTarget?.id === entry.id && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                </div>
              </button>
              );
            })}
          </div>
        )}

        {selectedTarget && (
          <div className={`rounded-lg p-3 text-sm ${isDark ? 'bg-accent-500/10 border border-accent-500/20' : 'bg-accent-50 border border-accent-100'}`}>
            <div className={`font-medium ${isDark ? 'text-accent-400' : 'text-accent-700'}`}>
              {t('observationDetail.moveObservationModal.movingTo', {
                target: `${selectedTarget.id}${selectedTarget.name && selectedTarget.name !== selectedTarget.id ? ` - ${selectedTarget.name}` : ''}`,
              })}
            </div>
            <div className={`text-xs mt-0.5 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {[selectedTarget.type, selectedTarget.constellation].filter(Boolean).join(' · ')}
            </div>
          </div>
        )}

        {moveError && (
          <div className="flex items-center gap-2 text-sm text-red-500">
            <AlertTriangle className="w-4 h-4" />
            {moveError}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            onClick={handleModalClose}
            disabled={isMoving}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
              isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >
            {t('confirmModal.cancel', { ns: 'common' })}
          </button>
          <button
            onClick={handleMove}
            disabled={!selectedTarget || isMoving}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 ${
              isDark
                ? 'bg-accent-500/15 text-accent-400 hover:bg-accent-500/25 border border-accent-500/30'
                : 'bg-action text-action-ink hover:bg-action-hover'
            }`}
          >
            {isMoving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {t('observationDetail.moveObservationModal.title')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
