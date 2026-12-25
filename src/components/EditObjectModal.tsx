import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, RotateCcw } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import {
  getCatalogObjectInfo,
  saveCatalogOverride,
  deleteCatalogOverride,
  type CatalogOverrideInput,
  type CatalogOverrideRecord,
} from '../lib/api/catalog';
import { getLibraryObjects } from '../lib/api/library';
import { Modal } from './ui/Modal';
import { CloseConfirm } from './ui/CloseConfirm';

interface EditObjectModalProps {
  objectId: string;
  /** Currently displayed values, used as placeholders when the override is empty. */
  current: {
    name?: string;
    type?: string;
    constellation?: string;
    magnitude?: number | null;
    description?: string;
    ra?: string | number | null;
    dec?: string | number | null;
    distanceLy?: number | null;
  };
  onClose: () => void;
}

/** Form state — strings everywhere so the inputs control cleanly. */
interface FormState {
  name: string;
  type: string;
  constellation: string;
  magnitude: string;
  description: string;
  ra: string;
  dec: string;
  distanceLy: string;
}

function initialState(override: CatalogOverrideRecord | null): FormState {
  return {
    name: override?.name ?? '',
    type: override?.type ?? '',
    constellation: override?.constellation ?? '',
    magnitude: override?.magnitude != null ? String(override.magnitude) : '',
    description: override?.description ?? '',
    ra: override?.ra ?? '',
    dec: override?.dec ?? '',
    distanceLy: override?.distanceLy != null ? String(override.distanceLy) : '',
  };
}

function placeholder(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'number') return String(value);
  return String(value);
}

/** Mirrors SOLAR_SYSTEM_OBJECT_TYPES in server/lib/library/objectFilters.ts. */
const SOLAR_SYSTEM_TYPE_SUGGESTIONS = ['Sun', 'Planet', 'Natural Satellite', 'Dwarf Planet', 'Asteroid', 'Comet'];

export function EditObjectModal({ objectId, current, onClose }: EditObjectModalProps) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(() => initialState(null));
  const [error, setError] = useState<string | null>(null);

  // Fetch the existing override row so the inputs pre-fill with what the user
  // previously typed. /info already exposes this on its response, so no
  // dedicated endpoint is needed.
  const { data: info } = useQuery({
    queryKey: ['catalog-info', objectId],
    queryFn: () => getCatalogObjectInfo(objectId),
  });
  const override: CatalogOverrideRecord | null = info?.override ?? null;

  // Suggestions for the Type field: every distinct type already in the library.
  // Reuses the library list the gallery already loads, so this is a cache read
  // in the common case and there is no new endpoint. An empty list just means
  // no suggestions, never a blocked edit.
  const { data: libraryObjects } = useQuery({
    queryKey: ['library-objects'],
    queryFn: getLibraryObjects,
    staleTime: 60_000,
  });
  const typeSuggestions = useMemo(() => {
    const seen = new Map<string, string>();
    // The Library's Solar System chip matches on these exact types, so they are always offered. Without them a
    // library with no planets or comets had no way to learn that "Sun" or "Planet" is what files an object there.
    for (const label of SOLAR_SYSTEM_TYPE_SUGGESTIONS) seen.set(label.toLowerCase(), label);
    for (const o of libraryObjects ?? []) {
      const label = o.type?.trim();
      if (!label || label.toLowerCase() === 'unknown') continue;
      if (!seen.has(label.toLowerCase())) seen.set(label.toLowerCase(), label);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [libraryObjects]);
  const typeSuggestionsId = `object-type-suggestions-${objectId}`;

  // When the override loads, seed the form once. Subsequent edits by the user
  // shouldn't be clobbered by background refetches. A render-phase set rather
  // than a useEffect: this only ever needs to run once per mount (this modal
  // is remounted per objectId by its caller), and setting state directly
  // during render is the documented alternative to an effect that exists
  // solely to copy query data into local state — same pattern Settings.tsx
  // uses for its own first-load form sync.
  const [seeded, setSeeded] = useState(false);
  if (info && !seeded) {
    setForm(initialState(info.override ?? null));
    setSeeded(true);
  }

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['catalog', objectId] });
    queryClient.invalidateQueries({ queryKey: ['catalog-info', objectId] });
    // The server pushes the edit down onto the object's stored library columns,
    // which is what the grid and the type filter chips read. Without this the
    // corrected type only showed up on next load, which reads as the edit not
    // having taken.
    queryClient.invalidateQueries({ queryKey: ['library-objects'] });
  };

  const save = useMutation({
    mutationFn: (patch: CatalogOverrideInput) => saveCatalogOverride(objectId, patch),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e: Error) => setError(e.message),
  });

  const clear = useMutation({
    mutationFn: () => deleteCatalogOverride(objectId),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e: Error) => setError(e.message),
  });

  function set<K extends keyof FormState>(key: K, value: string) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Build the patch. Empty strings become undefined so the server can clear
    // those fields. Numeric fields go through Number() and are rejected if
    // they don't parse — silently dropping a typo would be worse than telling
    // the user.
    const patch: CatalogOverrideInput = {
      name: form.name.trim() || undefined,
      type: form.type.trim() || undefined,
      constellation: form.constellation.trim() || undefined,
      description: form.description.trim() || undefined,
      ra: form.ra.trim() || undefined,
      dec: form.dec.trim() || undefined,
    };
    if (form.magnitude.trim()) {
      const n = Number(form.magnitude);
      if (!Number.isFinite(n)) { setError(t('editObjectModal.magnitudeMustBeNumber')); return; }
      patch.magnitude = n;
    }
    if (form.distanceLy.trim()) {
      const n = Number(form.distanceLy);
      if (!Number.isFinite(n)) { setError(t('editObjectModal.distanceMustBeNumber')); return; }
      patch.distanceLy = n;
    }
    save.mutate(patch);
  }

  const inputClass = `w-full px-3 py-2 rounded-lg text-sm outline-none transition border ${
    isDark
      ? 'bg-slate-950 border-slate-700 text-slate-100 placeholder-slate-600 focus:border-accent-500/60 focus:ring-2 focus:ring-accent-500/20'
      : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400 focus:border-accent-500/60 focus:ring-2 focus:ring-accent-500/20'
  }`;
  const labelClass = `block text-xs font-medium mb-1 ${isDark ? 'text-slate-400' : 'text-slate-600'}`;
  const busy = save.isPending || clear.isPending;

  // Dirty when the seeded form has diverged from any field. Once seeding has
  // finished (or there is no override row), we compare against the original
  // values to decide whether close should confirm.
  const baseline = initialState(override);
  const isDirty = seeded && (
    form.name !== baseline.name ||
    form.type !== baseline.type ||
    form.constellation !== baseline.constellation ||
    form.magnitude !== baseline.magnitude ||
    form.description !== baseline.description ||
    form.ra !== baseline.ra ||
    form.dec !== baseline.dec ||
    form.distanceLy !== baseline.distanceLy
  );

  const [confirmingClose, setConfirmingClose] = useState(false);
  const requestClose = () => {
    if (busy) return;
    if (isDirty) setConfirmingClose(true);
    else onClose();
  };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={t('editObjectModal.title', { id: objectId })}
      className="relative w-full max-w-2xl mx-4 max-h-[90vh]"
    >
      <form
        onSubmit={onSubmit}
        className={`rounded-3xl border w-full shadow-2xl max-h-[90vh] overflow-y-auto ${
          isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
        }`}
      >
        <div className={`px-6 py-4 border-b ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
          <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            {t('editObjectModal.title', { id: objectId })}
          </h2>
          <p className={`text-xs mt-1 ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
            {t('editObjectModal.subtitle')}
          </p>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div>
            <label htmlFor="edit-object-modal-name" className={labelClass}>{t('editObjectModal.name')}</label>
            <input id="edit-object-modal-name"
              type="text"
              value={form.name}
              onChange={e => set('name', e.target.value)}
              placeholder={placeholder(current.name)}
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-object-modal-type" className={labelClass}>{t('editObjectModal.type')}</label>
              {/* A combo box, not a dropdown: the suggestions are the types
                  already in your library, but the field stays free text so a
                  type nothing in the catalogs uses can still be typed in. */}
              <input id="edit-object-modal-type"
                type="text"
                list={typeSuggestionsId}
                value={form.type}
                onChange={e => set('type', e.target.value)}
                placeholder={placeholder(current.type)}
                className={inputClass}
              />
              <datalist id={typeSuggestionsId}>
                {typeSuggestions.map(t => <option key={t} value={t} />)}
              </datalist>
            </div>
            <div>
              <label htmlFor="edit-object-modal-constellation" className={labelClass}>{t('editObjectModal.constellation')}</label>
              <input id="edit-object-modal-constellation"
                type="text"
                value={form.constellation}
                onChange={e => set('constellation', e.target.value)}
                placeholder={placeholder(current.constellation)}
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label htmlFor="edit-object-modal-description" className={labelClass}>{t('editObjectModal.description')}</label>
            <textarea id="edit-object-modal-description"
              value={form.description}
              onChange={e => set('description', e.target.value)}
              placeholder={current.description ? current.description.slice(0, 120) : ''}
              rows={4}
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-object-modal-magnitude" className={labelClass}>{t('editObjectModal.magnitude')}</label>
              <input id="edit-object-modal-magnitude"
                type="text"
                inputMode="decimal"
                value={form.magnitude}
                onChange={e => set('magnitude', e.target.value)}
                placeholder={placeholder(current.magnitude)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="edit-object-modal-distance-ly" className={labelClass}>{t('editObjectModal.distanceLy')}</label>
              <input id="edit-object-modal-distance-ly"
                type="text"
                inputMode="numeric"
                value={form.distanceLy}
                onChange={e => set('distanceLy', e.target.value)}
                placeholder={placeholder(current.distanceLy)}
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-object-modal-ra" className={labelClass}>{t('editObjectModal.ra')}</label>
              <input id="edit-object-modal-ra"
                type="text"
                value={form.ra}
                onChange={e => set('ra', e.target.value)}
                placeholder={placeholder(current.ra)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="edit-object-modal-dec" className={labelClass}>{t('editObjectModal.dec')}</label>
              <input id="edit-object-modal-dec"
                type="text"
                value={form.dec}
                onChange={e => set('dec', e.target.value)}
                placeholder={placeholder(current.dec)}
                className={inputClass}
              />
            </div>
          </div>

          {error && (
            <p className="text-sm text-rose-500">{error}</p>
          )}
        </div>

        <div className={`px-6 py-4 flex items-center justify-between gap-3 border-t ${
          isDark ? 'border-slate-800' : 'border-slate-100'
        }`}>
          <button
            type="button"
            onClick={() => clear.mutate()}
            disabled={!override || busy}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition ${
              override
                ? isDark ? 'text-rose-400 hover:bg-rose-500/10' : 'text-rose-600 hover:bg-rose-50'
                : isDark ? 'text-slate-600 cursor-not-allowed' : 'text-slate-400 cursor-not-allowed'
            }`}
          >
            <RotateCcw className="w-4 h-4" />
            {t('editObjectModal.clearOverrides')}
          </button>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={requestClose}
              disabled={busy}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
                isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t('editObjectModal.cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 min-w-[5rem] px-4 py-2 rounded-xl text-sm font-semibold bg-action text-action-ink hover:bg-action-hover active:scale-[0.99] transition disabled:opacity-60"
            >
              {save.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : t('editObjectModal.save')}
            </button>
          </div>
        </div>
      </form>
      {confirmingClose && (
        <CloseConfirm
          message={t('editObjectModal.discardUnsavedEdits')}
          onCancel={() => setConfirmingClose(false)}
          onDiscard={() => { setConfirmingClose(false); onClose(); }}
          isDark={isDark}
        />
      )}
    </Modal>
  );
}
