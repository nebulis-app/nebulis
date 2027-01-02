import { useMemo, useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MapPin, Search, Loader2, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { createSite, lookupSiteBortle, updateSite, hasLocation as siteHasLocation, type ObservingSite, type ObservingSiteInput } from '../../lib/api/sites';
import { fetchLocationInfo, searchLocations, type GeocodeSearchResult } from '../../lib/api/catalog';
import { useClickOutside } from '../../hooks/useClickOutside';
import { useMutateOnce } from '../../hooks/useMutateOnce';
import { getInputClass, getLabelClass, getHelperClass, InfoTooltip } from './SettingsUI';
import { Modal } from '../ui/Modal';
import { SitePhotosSection } from './SitePhotosSection';
import { clampOffset, windowPrefsOf, WINDOW_OFFSET_MAX, WINDOW_OFFSET_MIN } from '../../lib/imagingWindow';
import { nightWindowFor, plannerToday } from '../../lib/nightWindow';
import { formatTime } from '../../lib/forecastScore';
import { formatNumber } from '../../lib/formatLocale';
import { Select } from '../ui/Select';
import { TimeZonePicker, TimeZoneNote } from '../ui/TimeZonePicker';

/**
 * A whole-number minutes field that lets you finish typing. The number is only settled (held to the allowed range,
 * an empty box read as 0) when you leave the box, so you can clear it, type a minus sign first, or pass through
 * values that are not valid yet.
 */
function MinutesInput({ value, onChange, className }: { value: number; onChange: (minutes: number) => void; className: string }) {
  const [draft, setDraft] = useState(String(value));
  return (
    <input
      type="number" inputMode="numeric" step={15} min={WINDOW_OFFSET_MIN} max={WINDOW_OFFSET_MAX}
      className={className}
      value={draft}
      onChange={e => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(clampOffset(n));
      }}
      onBlur={() => {
        const n = draft.trim() === '' ? 0 : clampOffset(Number(draft));
        onChange(n);
        setDraft(String(n));
      }}
    />
  );
}

/** Queries whose answer depends on a site's imaging window (src/lib/imagingWindow.ts). */
const WINDOW_DEPENDENT_QUERIES = [
  'forecast', 'active-site', 'planner-targets', 'planner-tonight', 'catalog-night-plan', 'plan-nights',
  'explore-best-tonight', 'explore-browse', 'explore-categories', 'explore-next-nights', 'explore-search',
];

/**
 * Create/edit modal for a single observing site: name, coordinates
 * (searchable by place name or detected from the browser), timezone,
 * minimum altitude, Bortle class (looked up unless one is chosen), and the imaging window (which twilight tonight starts
 * from, and how far to move either end). Pass `existing` to edit; omit to create.
 *
 * Horizon profile and the visible-sky mask are not edited here — the mask
 * editor already lives in the Planner (Set Visible Sky) and now targets
 * whichever site is active there, so this modal doesn't duplicate it.
 */
export function SiteEditorModal({
  isDark,
  existing,
  onClose,
  stacked = false,
}: {
  isDark: boolean;
  existing?: ObservingSite;
  onClose: (savedId?: string) => void;
  /** Opened on top of the site manager, so it must sit above that modal. */
  stacked?: boolean;
}) {
  const { t } = useTranslation(['settings', 'forecast']);
  const queryClient = useQueryClient();
  const isEdit = !!existing;
  const inputClass = getInputClass(isDark);
  const labelClass = getLabelClass(isDark);
  const helperClass = getHelperClass(isDark);

  const [name, setName] = useState(existing?.name ?? '');
  const [latitude, setLatitude] = useState<number | null>(existing?.latitude ?? null);
  const [longitude, setLongitude] = useState<number | null>(existing?.longitude ?? null);
  const [timezone, setTimezone] = useState(existing?.timezone ?? '');
  const [minAlt, setMinAlt] = useState(existing?.minAlt ?? 20);
  /** '' is Automatic: the class is looked up from satellite data. */
  const [bortle, setBortle] = useState(existing?.bortleManual && existing.bortleClass != null ? String(existing.bortleClass) : '');
  const [darkness, setDarkness] = useState<'astronomical' | 'nautical'>(existing?.darkness ?? 'astronomical');
  const [startOffset, setStartOffset] = useState(existing?.windowStartOffsetMin ?? 0);
  const [endOffset, setEndOffset] = useState(existing?.windowEndOffsetMin ?? 0);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [detectStatus, setDetectStatus] = useState<'idle' | 'detecting' | 'success' | 'error'>('idle');
  const [detectError, setDetectError] = useState('');

  const hasLocation = latitude != null && longitude != null;
  // The class already looked up, while it still belongs to the coordinates on screen.
  const detectedClass = existing && !existing.bortleManual && existing.latitude === latitude && existing.longitude === longitude
    ? existing.bortleClass
    : null;

  // Tonight's window with these settings, worked out here from the site's coordinates so the numbers can be checked
  // before saving. Null without a location.
  const windowPreview = useMemo(() => {
    if (latitude == null || longitude == null) return null;
    const prefs = windowPrefsOf({ darkness, windowStartOffsetMin: startOffset, windowEndOffsetMin: endOffset });
    const zone = timezone || undefined;
    const win = nightWindowFor(plannerToday(new Date(), zone), latitude, longitude, prefs);
    if (!win) return { start: '', end: '', hours: '' };
    return {
      start: formatTime(win.start.toISOString(), zone),
      end: formatTime(win.end.toISOString(), zone),
      hours: formatNumber((win.end.getTime() - win.start.getTime()) / 3_600_000, { maximumFractionDigits: 1 }),
    };
  }, [latitude, longitude, timezone, darkness, startOffset, endOffset]);

  function clearLocation() {
    setLatitude(null);
    setLongitude(null);
    setSearchQuery(null);
    setDetectStatus('idle');
    setDetectError('');
  }

  function detectLocation() {
    if (!navigator.geolocation) {
      setDetectStatus('error');
      setDetectError(t('siteEditorModal.geolocationUnsupported'));
      return;
    }
    setDetectStatus('detecting');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Math.round(pos.coords.latitude * 10000) / 10000;
        const lon = Math.round(pos.coords.longitude * 10000) / 10000;
        const info = await fetchLocationInfo(lat, lon);
        setLatitude(lat);
        setLongitude(lon);
        if (info.city && !name.trim()) setName(info.city);
        if (info.timezone) setTimezone(info.timezone);
        setDetectStatus('success');
      },
      (err) => {
        setDetectStatus('error');
        setDetectError(
          err.code === 1
            ? t('siteEditorModal.geolocationDenied')
            : err.code === 2
              ? t('siteEditorModal.geolocationUnavailable')
              : t('siteEditorModal.geolocationTimedOut'),
        );
      },
      { timeout: 10000, maximumAge: 300000 },
    );
  }

  const mutation = useMutation({
    mutationFn: () => {
      const data: ObservingSiteInput = {
        name: name.trim() || undefined,
        latitude,
        longitude,
        timezone,
        minAlt,
        ...(bortle === '' ? { bortleManual: false } : { bortleClass: Number(bortle), bortleManual: true }),
        darkness,
        windowStartOffsetMin: startOffset,
        windowEndOffsetMin: endOffset,
      };
      return isEdit ? updateSite(existing.id, data) : createSite(data);
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ['sites'] });
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      // Tonight's imaging window shapes the forecast, its scores, the Planner and Explore, so a change to it refreshes them.
      const windowChanged = !existing
        || (existing.darkness ?? 'astronomical') !== darkness
        || (existing.windowStartOffsetMin ?? 0) !== startOffset
        || (existing.windowEndOffsetMin ?? 0) !== endOffset;
      if (windowChanged) {
        for (const key of WINDOW_DEPENDENT_QUERIES) queryClient.invalidateQueries({ queryKey: [key] });
      }
      // In the background, so a slow or unreachable service never holds up the save. If it fails, the forecast asks again.
      if (siteHasLocation(saved) && saved.bortleClass == null) {
        void lookupSiteBortle(saved.id).then(() => {
          queryClient.invalidateQueries({ queryKey: ['sites'] });
          queryClient.invalidateQueries({ queryKey: ['active-site'] });
        }, () => undefined);
      }
      queryClient.invalidateQueries({ queryKey: ['active-site'] });
      onClose(saved.id);
    },
    retry: false,
  });
  const saveOnce = useMutateOnce(mutation);

  return (
    <Modal
      isOpen
      onClose={() => { if (!mutation.isPending) onClose(); }}
      title={isEdit ? t('siteEditorModal.dialogTitleEdit') : t('siteEditorModal.dialogTitleAdd')}
      layer={stacked ? 'stacked' : 'base'}
      // Held to the screen's height with the fields scrolling between a fixed header and the buttons, so Save stays in reach on a short screen.
      className={`flex w-full max-w-3xl max-h-[calc(100dvh-2rem)] flex-col rounded-3xl border shadow-2xl ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}
    >
        <div className={`flex items-center justify-between p-5 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-full ${isDark ? 'bg-teal-500/10' : 'bg-teal-50'}`}>
              <MapPin className="w-4 h-4 text-teal-500" />
            </div>
            <h3 className={`font-display font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {isEdit ? t('siteEditorModal.editTitle') : t('siteEditorModal.addTitle')}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            disabled={mutation.isPending}
            aria-label={t('siteEditorModal.close')}
            className={`p-2 rounded-lg transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-5">
          {mutation.error && (
            <div className={`p-3 rounded-lg border text-sm ${isDark ? 'bg-red-950/30 border-red-900/50 text-red-200' : 'bg-red-50 border-red-200 text-red-800'}`}>
              {mutation.error instanceof Error ? mutation.error.message : t('siteEditorModal.saveFailed')}
            </div>
          )}
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          {/* Left: where the site is. Right: how it is used. They stack on a narrow screen. */}
          <div className="space-y-4">
          <div>
            <label htmlFor="site-editor-modal-name" className={labelClass}>{t('siteEditorModal.nameLabel')}</label>
            <input id="site-editor-modal-name"
              type="text"
              className={inputClass}
              placeholder={t('siteEditorModal.namePlaceholder')}
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </div>

          <SiteLocationSearch
            isDark={isDark}
            savedName={name}
            query={searchQuery}
            setQuery={setSearchQuery}
            onClear={clearLocation}
            onSelect={(r) => {
              setLatitude(Math.round(r.latitude * 10000) / 10000);
              setLongitude(Math.round(r.longitude * 10000) / 10000);
              if (!name.trim()) setName(r.label);
              if (r.timezone) setTimezone(r.timezone);
            }}
          />

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="site-editor-modal-latitude" className={labelClass}>{t('siteEditorModal.latitudeLabel')}</label>
              <input id="site-editor-modal-latitude"
                type="number"
                step="0.0001"
                min="-90"
                max="90"
                placeholder={t('siteEditorModal.latitudePlaceholder')}
                className={inputClass}
                value={latitude ?? ''}
                onChange={e => setLatitude(e.target.value === '' ? null : parseFloat(e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="site-editor-modal-longitude" className={labelClass}>{t('siteEditorModal.longitudeLabel')}</label>
              <input id="site-editor-modal-longitude"
                type="number"
                step="0.0001"
                min="-180"
                max="180"
                placeholder={t('siteEditorModal.longitudePlaceholder')}
                className={inputClass}
                value={longitude ?? ''}
                onChange={e => setLongitude(e.target.value === '' ? null : parseFloat(e.target.value))}
              />
            </div>
          </div>

          {/* Filled by the place search, and editable: a site saved from typed-in
              coordinates used to have no zone at all, with nowhere to set one. */}
          <div>
            <label className={labelClass} htmlFor="site-time-zone">{t('siteEditorModal.timezoneLabel')}</label>
            <TimeZonePicker
              id="site-time-zone"
              label={t('siteEditorModal.timezoneLabel')}
              value={timezone}
              onChange={setTimezone}
            />
            <TimeZoneNote zone={timezone} className={`mt-1 text-[0.75rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
            <p className={`mt-1 text-[0.75rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('siteEditorModal.timezoneHint')}</p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={detectLocation}
              disabled={detectStatus === 'detecting'}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium border transition ${
                isDark
                  ? 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40'
              }`}
            >
              <MapPin className="w-4 h-4" />
              {detectStatus === 'detecting' ? t('siteEditorModal.detecting') : t('siteEditorModal.useCurrentLocation')}
            </button>
            {hasLocation && (
              <button
                type="button"
                onClick={clearLocation}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium border transition ${
                  isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <X className="w-4 h-4" />
                {t('siteEditorModal.clear')}
              </button>
            )}
            {detectStatus === 'success' && (
              <span className="text-sm text-emerald-500 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> {t('siteEditorModal.detected')}</span>
            )}
            {detectStatus === 'error' && (
              <span className="text-sm text-red-400 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" /> {detectError}</span>
            )}
          </div>

          </div>

          <div className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="site-editor-modal-min-altitude" className={labelClass}>{t('siteEditorModal.minAltitudeLabel')}</label>
              <span className={`text-sm font-medium ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{minAlt}°</span>
            </div>
            <input id="site-editor-modal-min-altitude"
              type="range"
              min={0}
              max={60}
              step={1}
              value={minAlt}
              onChange={e => setMinAlt(parseInt(e.target.value, 10))}
              className="w-full accent-accent-500"
            />
            <p className={helperClass}>{t('siteEditorModal.minAltitudeHelp')}</p>
          </div>

          <div>
            <label htmlFor="site-editor-modal-bortle" className={labelClass}>{t('siteEditorModal.bortleLabel')}</label>
            <Select id="site-editor-modal-bortle" value={bortle} onChange={e => setBortle(e.target.value)} isDark={isDark}>
              <option value="">
                {detectedClass != null ? t('siteEditorModal.bortleAutomaticValue', { class: detectedClass }) : t('siteEditorModal.bortleAutomatic')}
              </option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => (
                <option key={n} value={n}>{`${n} · ${t(`forecast:tonightHero.bortle.${n}`)}`}</option>
              ))}
            </Select>
            <p className={helperClass}>{t(bortle === '' ? 'siteEditorModal.bortleAutomaticHelp' : 'siteEditorModal.bortleChosenHelp')}</p>
          </div>

          <fieldset>
            <legend className={labelClass}>
              <span className="inline-flex items-center gap-1.5">
                {t('siteEditorModal.imagingWindowLabel')}
                <InfoTooltip text={t('siteEditorModal.imagingWindowHelp')} isDark={isDark} />
              </span>
            </legend>
            <div className="mt-1 grid grid-cols-2 gap-3">
              <label className="col-span-2 block">
                <span className={helperClass}>{t('siteEditorModal.darknessLabel')}</span>
                <Select
                  value={darkness}
                  onChange={e => setDarkness(e.target.value === 'nautical' ? 'nautical' : 'astronomical')}
                  isDark={isDark}
                >
                  <option value="astronomical">{t('siteEditorModal.darknessAstronomical')}</option>
                  <option value="nautical">{t('siteEditorModal.darknessNautical')}</option>
                </Select>
              </label>
              <label className="block">
                <span className={helperClass}>{t('siteEditorModal.startOffsetLabel')}</span>
                <MinutesInput value={startOffset} onChange={setStartOffset} className={inputClass} />
              </label>
              <label className="block">
                <span className={helperClass}>{t('siteEditorModal.endOffsetLabel')}</span>
                <MinutesInput value={endOffset} onChange={setEndOffset} className={inputClass} />
              </label>
            </div>
            {windowPreview && (
              <p className={`mt-2 text-sm font-medium tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                {windowPreview.start
                  ? t('siteEditorModal.windowPreview', { start: windowPreview.start, end: windowPreview.end, hours: windowPreview.hours })
                  : t('siteEditorModal.windowPreviewNone')}
              </p>
            )}
          </fieldset>
          </div>
          </div>

          <SitePhotosSection isDark={isDark} siteId={existing?.id} />
        </div>

        <div className={`flex shrink-0 items-center justify-end gap-3 px-5 pb-5 pt-3`}>
          <button
            type="button"
            onClick={() => onClose()}
            disabled={mutation.isPending}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition disabled:text-action-off! ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            {t('siteEditorModal.cancel')}
          </button>
          <button
            type="button"
            onClick={() => saveOnce()}
            disabled={mutation.isPending}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover transition disabled:opacity-50"
          >
            {mutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            {isEdit ? t('siteEditorModal.saveChanges') : t('siteEditorModal.addSite')}
          </button>
        </div>
    </Modal>
  );
}

// ─── City / place autocomplete, scoped to this modal's local state ────────────

export function SiteLocationSearch({
  isDark,
  savedName,
  query,
  setQuery,
  onClear,
  onSelect,
}: {
  isDark: boolean;
  savedName: string;
  query: string | null;
  setQuery: (v: string | null) => void;
  onClear: () => void;
  onSelect: (r: GeocodeSearchResult) => void;
}) {
  const { t } = useTranslation('settings');
  const labelClass = getLabelClass(isDark);
  const helperClass = getHelperClass(isDark);

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const wrapRef = useRef<HTMLDivElement | null>(null);

  useClickOutside(wrapRef, () => setOpen(false), { closeOnEscape: true });

  const displayValue = query ?? savedName;

  // useQuery owns fetching, debounced-key deduplication, and (via the keyed
  // cache) cancellation of superseded requests — no requestIdRef / canceled
  // flag, and no write-after-unmount, because it never sets component state.
  const searchQuery = useQuery({
    queryKey: ['location-search', debouncedQuery],
    queryFn: () => searchLocations(debouncedQuery),
    enabled: debouncedQuery.trim().length >= 2,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const results: GeocodeSearchResult[] = searchQuery.data ?? [];
  const loading = searchQuery.isFetching;

  // Debounce the input into the query key. Selecting a result sets `query` to
  // the picked label but leaves `debouncedQuery` alone, so it never searches
  // for its own label (what the old skipNextSearchRef flag was for).
  const scheduleSearch = (raw: string) => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const q = raw.trim();
    if (q.length < 2) { setDebouncedQuery(''); return; }
    debounceTimer.current = setTimeout(() => setDebouncedQuery(q), 300);
  };

  // Reset the keyboard cursor to the first row whenever a fresh result set
  // arrives (render-phase adjustment keyed on the fetch timestamp).
  const [seenUpdate, setSeenUpdate] = useState(0);
  if (searchQuery.dataUpdatedAt !== seenUpdate && searchQuery.dataUpdatedAt !== 0) {
    setSeenUpdate(searchQuery.dataUpdatedAt);
    setActiveIndex(results.length > 0 ? 0 : -1);
    if (results.length > 0) setOpen(true);
  }

  function select(r: GeocodeSearchResult) {
    onSelect(r);
    setQuery(r.label);
    setDebouncedQuery('');
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    setOpen(false);
    setActiveIndex(-1);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = results[activeIndex] ?? results[0];
      if (pick) select(pick);
    }
  }

  const showDropdown = open && (query ?? '').trim().length >= 2;

  return (
    <div className="relative" ref={wrapRef}>
      <label htmlFor="site-editor-modal-search-for-place" className={labelClass}>{t('siteEditorModal.searchForPlace')}</label>
      <div className="relative">
        <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
        <input id="site-editor-modal-search-for-place"
          type="text"
          autoComplete="off"
          placeholder={t('siteEditorModal.searchPlaceholder')}
          className={`${getInputClass(isDark)} pl-9 pr-9`}
          value={displayValue}
          onChange={e => { setQuery(e.target.value); setOpen(true); scheduleSearch(e.target.value); }}
          onFocus={e => { e.currentTarget.select(); if (results.length > 0) setOpen(true); }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={showDropdown}
          aria-autocomplete="list"
        />
        {loading ? (
          <Loader2 className={`absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
        ) : displayValue ? (
          <Tip text={t('siteEditorModal.clearLocation')} describe={false} className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex">
            <button
              type="button"
              onClick={onClear}
              aria-label={t('siteEditorModal.clearLocation')}
              className={`p-1 rounded-lg transition-colors ${
                isDark ? 'text-slate-500 hover:text-slate-200 hover:bg-slate-700' : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </Tip>
        ) : null}
      </div>
      <p className={helperClass}>{t('siteEditorModal.searchHelp')}</p>

      {showDropdown && (
        <ul
          role="listbox"
          className={`absolute z-20 left-0 right-0 mt-1 max-h-72 overflow-auto rounded-xl border shadow-lg ${
            isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
          }`}
        >
          {!loading && results.length === 0 && (
            <li className={`px-3 py-2.5 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              {t(searchQuery.isError ? 'siteEditorModal.searchFailed' : 'siteEditorModal.noMatches')}
            </li>
          )}
          {results.map((r, i) => (
            <li key={`${r.label}-${r.latitude}-${r.longitude}`} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                onMouseDown={e => { e.preventDefault(); select(r); }}
                onMouseEnter={() => setActiveIndex(i)}
                className={`w-full text-left px-3 py-2.5 flex items-center gap-2.5 transition-colors ${
                  i === activeIndex ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : ''
                }`}
              >
                <MapPin className={`w-4 h-4 shrink-0 ${isDark ? 'text-teal-400' : 'text-teal-500'}`} />
                <span className="min-w-0">
                  <span className={`block text-sm font-medium truncate ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                    {r.name}
                  </span>
                  <span className={`block text-xs truncate ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                    {[r.admin1, r.country].filter(Boolean).join(', ')}
                    {r.timezone ? ` · ${r.timezone}` : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
