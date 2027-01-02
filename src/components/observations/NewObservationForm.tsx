import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Search, CalendarDays, ImagePlus, StickyNote, Loader2, X, Upload, CheckCircle2, Telescope as TelescopeIcon } from 'lucide-react';
import { searchDsoCatalog, type DsoEntry } from '../../lib/api/planner';
import { createManualObservation } from '../../lib/api/library';
import { Tip } from '../ui/Tip';
import { listTelescopes } from '../../lib/api/telescopes';
import { useTheme } from '../../hooks/useTheme';
import { Select } from '../ui/Select';
import { DateField } from '../ui/DateField';
import { nightOf } from '../../lib/logbook';

/** What the server stores, by file name: a browser gives HEIC no type at all on some systems. */
const STORABLE_PHOTO = /\.(?:jpe?g|png)$/i;

export interface NewObservationResult {
  objectId: string;
  date: string;
}

/**
 * The Log Observation form fields and submit logic, with no page/modal chrome
 * of its own. `NewObservationPage` wraps it in a card under a page header; the
 * `NewObservationModal` wraps it in a dialog panel. Keeping the form here means
 * both entry points stay identical without duplicating ~200 lines of state.
 *
 * When `onCancel` is provided a Cancel button renders beside Save (modal use).
 * `onDirtyChange` says whether anything was entered, so the dialog can ask before it closes.
 */
export function NewObservationForm({
  prefilledObjectId = '',
  prefilledObjectName = '',
  existingObjectId,
  onSuccess,
  onCancel,
  onDirtyChange,
}: {
  prefilledObjectId?: string;
  prefilledObjectName?: string;
  /** The library object whose page opened the form. */
  existingObjectId?: string;
  onSuccess: (result: NewObservationResult) => void;
  onCancel?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('observations');
  // Held from when the form opened: a page that learns of the deletion while it is open must still be refused.
  const [openedOn] = useState(existingObjectId);

  const [objectQuery, setObjectQuery] = useState(prefilledObjectName || prefilledObjectId);
  const [selectedObject, setSelectedObject] = useState<DsoEntry | null>(null);
  const [manualObjectName, setManualObjectName] = useState(prefilledObjectName || prefilledObjectId);
  const [showDropdown, setShowDropdown] = useState(false);

  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // After midnight the night under way is still the evening before, as in the Logbook.
  const [startNight] = useState(() => nightOf(now));
  const [date, setDate] = useState(startNight);
  const [notes, setNotes] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [photoRefused, setPhotoRefused] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [telescopeId, setTelescopeId] = useState('');

  const { data: telescopes } = useQuery({
    queryKey: ['telescopes'],
    queryFn: listTelescopes,
    staleTime: 30_000,
  });
  const activeTelescopes = (telescopes ?? []).filter(scope => !scope.archivedAt);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Debounced search query for React Query
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // True when opened from an existing object (object is locked)
  const isObjectLocked = !!(prefilledObjectId || prefilledObjectName);
  const effectiveObjectName = selectedObject?.id || manualObjectName;

  const isDirty = notes.trim() !== '' || image !== null || telescopeId !== '' || date !== startNight
    || (!isObjectLocked && objectQuery.trim() !== '');
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  // React Query for DSO search
  const { data: searchData, isFetching: isSearching } = useQuery({
    queryKey: ['dso-search', debouncedQuery, 12],
    queryFn: () => searchDsoCatalog(debouncedQuery, 12),
    enabled: debouncedQuery.trim().length > 0,
    staleTime: 30_000,
  });
  const searchResults = searchData?.results ?? [];

  const handleObjectSearch = (q: string) => {
    setObjectQuery(q);
    setManualObjectName(q);
    setSelectedObject(null);

    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    if (!q.trim()) {
      setDebouncedQuery('');
      setShowDropdown(false);
      return;
    }

    searchTimeoutRef.current = setTimeout(() => {
      setDebouncedQuery(q);
      setShowDropdown(true);
    }, 250);
  };

  // Clean up timeout on unmount
  useEffect(() => () => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
  }, []);

  const selectObject = (entry: DsoEntry) => {
    setSelectedObject(entry);
    setObjectQuery(entry.name !== entry.id ? `${entry.id} - ${entry.name}` : entry.id);
    setManualObjectName(entry.id);
    setShowDropdown(false);
  };

  const setImageFile = (file: File) => {
    const storable = STORABLE_PHOTO.test(file.name);
    setPhotoRefused(!storable);
    if (!storable) return;
    setImage(file);
    const reader = new FileReader();
    reader.onload = e => {
      const result = e.target?.result;
      if (typeof result === 'string') setImagePreview(result);
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) setImageFile(file);
    e.target.value = ''; // so choosing the same file again is noticed
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) setImageFile(file);
  };

  const queryClient = useQueryClient();
  const submitMutation = useMutation({
    mutationFn: (params: { objectName: string; date: string; notes?: string; image: File | null; telescopeId?: string }) =>
      createManualObservation({ ...params, existingObjectId: openedOn }),
    onSuccess: (result) => {
      // The server may have added to this night's note: a copy read earlier must not be shown, or saved over it.
      queryClient.removeQueries({ queryKey: ['note', result.objectId, result.date] });
      onSuccess(result);
    },
  });

  const handleSubmit = () => {
    const objName = effectiveObjectName.trim();
    if (!objName) { submitMutation.reset(); return; }
    if (!date) { submitMutation.reset(); return; }
    submitMutation.mutate({
      objectName: objName,
      date,
      notes: notes.trim() || undefined,
      image,
      telescopeId: telescopeId || undefined,
    });
  };

  const inputBase = `w-full px-4 py-2.5 rounded-xl border text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 ${
    isDark
      ? 'bg-slate-800 border-slate-700 text-slate-200 placeholder-slate-500 focus:border-accent-500/50'
      : 'bg-white border-slate-200 text-slate-800 placeholder-slate-400 focus:border-accent-400'
  }`;

  return (
    <div className="space-y-6">
      {/* Object selector */}
      <div className="space-y-2">
        <label htmlFor="observation-object" className={`flex items-center gap-2 text-sm font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          <Search className="w-4 h-4 text-slate-500" />
          {t('newObservationForm.objectLabel')}
        </label>
        <div className="relative">
          <input
            id="observation-object"
            type="text"
            placeholder={t('newObservationForm.objectSearchPlaceholder')}
            value={objectQuery}
            onChange={e => handleObjectSearch(e.target.value)}
            onFocus={() => { if (searchResults.length > 0) setShowDropdown(true); }}
            onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
            disabled={isObjectLocked}
            className={`${inputBase} ${isObjectLocked ? 'opacity-70 cursor-default' : ''}`}
          />
          {isSearching && (
            <Loader2 className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-accent-500" />
          )}

          {showDropdown && searchResults.length > 0 && (
            <div className={`absolute z-50 mt-1 w-full rounded-xl border shadow-lg overflow-hidden ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200 shadow-slate-200/80'
            }`}>
              {searchResults.map(entry => (
                <button
                  key={entry.id}
                  onMouseDown={() => selectObject(entry)}
                  className={`w-full flex items-start gap-3 px-4 py-3 text-left transition ${
                    isDark ? 'hover:bg-slate-700' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className={`font-medium text-sm ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {entry.id}
                      {entry.name !== entry.id && (
                        <span className={`ml-2 font-normal ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                          {entry.name}
                        </span>
                      )}
                    </div>
                    <div className={`text-xs mt-0.5 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                      {entry.type}{entry.constellation ? ` · ${entry.constellation}` : ''}{entry.magnitude != null ? ` · ${t('newObservationForm.magnitude', { value: entry.magnitude })}` : ''}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
        {isObjectLocked && (
          <p className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('newObservationForm.objectLockedHint')}
          </p>
        )}
      </div>

      {/* Date */}
      <div className="space-y-2">
        <label htmlFor="observation-date" className={`flex items-center gap-2 text-sm font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          <CalendarDays className="w-4 h-4 text-slate-500" />
          {t('newObservationForm.dateLabel')}
        </label>
        <DateField
          id="observation-date"
          value={date}
          onChange={setDate}
          max={today}
          wrapperClassName="w-full"
        />
      </div>

      {/* Image upload */}
      <div className="space-y-2">
        <div className={`flex items-center gap-2 text-sm font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          <ImagePlus className="w-4 h-4 text-slate-500" />
          {t('newObservationForm.imageLabel')}
          <span className={`ml-1 font-normal text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('newObservationForm.optional')}</span>
        </div>

        {imagePreview ? (
          <div className="relative group">
            <img
              src={imagePreview}
              alt={t('newObservationForm.imagePreviewAlt')}
              className="w-full max-h-72 object-contain rounded-xl border border-slate-700"
            />
            <Tip text={t('newObservationForm.removeImage')} describe={false} className="absolute top-2 right-2 inline-flex">
              <button
                type="button"
                onClick={() => { setImage(null); setImagePreview(null); }}
                aria-label={t('newObservationForm.removeImage')}
                className="p-1.5 rounded-lg bg-black/60 text-white max-md:opacity-100 opacity-0 group-hover:opacity-100 touch:opacity-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </Tip>
          </div>
        ) : (
          <button type="button"
            onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`w-full relative flex flex-col items-center justify-center gap-3 h-40 rounded-xl border-2 border-dashed cursor-pointer transition-all ${
              isDragging
                ? isDark ? 'border-accent-500 bg-accent-500/10' : 'border-accent-400 bg-accent-50'
                : isDark ? 'border-slate-700 hover:border-slate-600 hover:bg-slate-800/50' : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Upload className={`w-8 h-8 ${isDark ? 'text-slate-600' : 'text-slate-300'}`} />
            <span className={`block text-sm text-center ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {t('newObservationForm.dropImageHere')} <span className="text-accent-500 font-medium">{t('newObservationForm.browse')}</span>
              <br />
              <span className="text-xs">{t('newObservationForm.imageFormatsHint')}</span>
            </span>
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png"
          className="hidden"
          onChange={handleFileChange}
        />
        {photoRefused && (
          <p role="alert" className={`text-sm ${isDark ? 'text-rose-400' : 'text-rose-600'}`}>{t('newObservationForm.imageTypeRefused')}</p>
        )}
      </div>

      {/* Telescope */}
      {activeTelescopes.length > 0 && (
        <div className="space-y-2">
          <label htmlFor="observation-telescope" className={`flex items-center gap-2 text-sm font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
            <TelescopeIcon className="w-4 h-4 text-slate-500" />
            {t('newObservationForm.telescopeLabel')}
            <span className={`ml-1 font-normal text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('newObservationForm.optional')}</span>
          </label>
          <Select
            id="observation-telescope"
            value={telescopeId}
            onChange={e => setTelescopeId(e.target.value)}
            isDark={isDark}
          >
            <option value="">{t('newObservationForm.noTelescopeOption')}</option>
            {activeTelescopes.map(scope => (
              <option key={scope.id} value={scope.id}>{scope.name}</option>
            ))}
          </Select>
        </div>
      )}

      {/* Notes */}
      <div className="space-y-2">
        <label htmlFor="observation-notes" className={`flex items-center gap-2 text-sm font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          <StickyNote className="w-4 h-4 text-slate-500" />
          {t('newObservationForm.notesLabel')}
          <span className={`ml-1 font-normal text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('newObservationForm.optional')}</span>
        </label>
        <textarea
          id="observation-notes"
          value={notes}
          onChange={e => setNotes(e.target.value)}
          placeholder={t('newObservationForm.notesPlaceholder')}
          rows={4}
          className={`${inputBase} resize-y`}
        />
      </div>

      {/* Error */}
      {submitMutation.isError && (
        <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm">
          {submitMutation.error instanceof Error ? submitMutation.error.message : t('newObservationForm.createFailed')}
        </div>
      )}

      {/* Submit */}
      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button
            onClick={onCancel}
            disabled={submitMutation.isPending}
            className={`px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${
              isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t('newObservationForm.cancel')}
          </button>
        )}
        <button
          onClick={handleSubmit}
          disabled={submitMutation.isPending || !effectiveObjectName.trim() || !date}
          className={`flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${
            submitMutation.isPending || !effectiveObjectName.trim() || !date
              ? isDark ? 'bg-slate-800 text-slate-600 cursor-not-allowed' : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              : 'bg-action hover:bg-action-hover text-action-ink'
          }`}
        >
          {submitMutation.isPending ? (
            <><Loader2 className="w-4 h-4 animate-spin" /> {t('newObservationForm.saving')}</>
          ) : (
            <><CheckCircle2 className="w-4 h-4" /> {t('newObservationForm.saveObservation')}</>
          )}
        </button>
      </div>
    </div>
  );
}
