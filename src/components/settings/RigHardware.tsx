/**
 * A telescope's hardware, as gear: the tube, the camera, the filter wheel and its filters, the focuser and the rotator,
 * attached to the telescope once (GearItem.telescopeId) since they are the same whichever optical train is mounted.
 * An optical configuration only adds its reducer (OpticalConfigReducerField).
 *
 * The camera and each filter are linked to the names the telescope's own frames carry (INSTRUME, FILTER), offered from
 * what the library has already read; "Link automatically" fills what it can tell, and the owner corrects the rest.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Cpu, Plus, Wand2, X } from 'lucide-react';
import { Select } from '../ui/Select';
import { createGear, gearLabel, listGear, updateGear, type GearItem, type GearItemInput, type GearKind } from '../../lib/api/gear';
import { getSeenGear } from '../../lib/api/telescopes';
import { filterForFrameName, filterNamesToLink, frameNameOf, rigGear, suggestCameraMatch, suggestFilterGear } from '../../lib/opticalGear';

const NEW = '__new__';

type GearChange = { id: string; patch: Partial<GearItemInput> };

interface PickerProps {
  kind: GearKind;
  value: string | null;
  onPick: (id: string | null) => void;
  /** What a new item is called to start with. */
  suggestedName?: string;
  inputClass: string;
  muted: string;
  testId: string;
}

/** Pick gear of one kind: none, the gear list's items of that kind, or a new one typed in place. */
function GearPicker({ kind, value, onPick, suggestedName = '', inputClass, muted, testId }: PickerProps) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const items = useQuery({ queryKey: ['gear'], queryFn: listGear });
  const [draft, setDraft] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (name: string) => createGear({ kind, name: name.trim() }),
    onSuccess: item => {
      queryClient.setQueryData<GearItem[]>(['gear'], cur => [...(cur ?? []), item]);
      void queryClient.invalidateQueries({ queryKey: ['gear'] });
      setDraft(null);
      onPick(item.id);
    },
  });

  if (draft !== null) {
    return (
      <div className="flex gap-2">
        <input
          autoFocus
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder={t('addTelescopeModal.gear.newPlaceholder')}
          maxLength={120}
          className={`${inputClass} min-w-0 flex-1`}
          data-testid={`gear-new-${testId}`}
        />
        <button
          type="button"
          onClick={() => create.mutate(draft)}
          disabled={!draft.trim() || create.isPending}
          className="shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium bg-action text-action-ink hover:bg-action-hover transition disabled:opacity-40"
        >
          {t('addTelescopeModal.gear.add')}
        </button>
        <button type="button" onClick={() => setDraft(null)} className={`shrink-0 px-2 text-xs ${muted}`}>{t('addTelescopeModal.cancel')}</button>
      </div>
    );
  }
  return (
    <Select
      value={value ?? ''}
      onChange={e => {
        if (e.target.value === NEW) setDraft(suggestedName);
        else onPick(e.target.value || null);
      }}
      data-testid={`gear-pick-${testId}`}
    >
      <option value="">{t('addTelescopeModal.gear.none')}</option>
      {(items.data ?? []).filter(g => g.kind === kind && g.archivedAt === null).map(g => <option key={g.id} value={g.id}>{gearLabel(g)}</option>)}
      <option value={NEW}>{t('addTelescopeModal.gear.new')}</option>
    </Select>
  );
}

/** An optical configuration's reducer or flattener; none for the native train. */
export function OpticalConfigReducerField({ value, onChange, labelClass, inputClass, isDark }: {
  value: string | null;
  onChange: (id: string | null) => void;
  labelClass: string;
  inputClass: string;
  isDark: boolean;
}) {
  const { t } = useTranslation('settings');
  return (
    <div>
      <label className={labelClass}>{t('addTelescopeModal.gear.reducer')} <span className="opacity-60">{t('addTelescopeModal.optional')}</span></label>
      <GearPicker kind="reducer" value={value} onPick={onChange} inputClass={inputClass} muted={isDark ? 'text-slate-500' : 'text-slate-400'} testId="reducer" />
    </div>
  );
}

/** The telescope's hardware, saved as it is picked (each pick attaches gear to the telescope or takes it off). */
export function RigHardwareEditor({ profileId, isDark, inputClass, labelClass, helperClass }: {
  profileId: string;
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  helperClass: string;
}) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const items = useQuery({ queryKey: ['gear'], queryFn: listGear });
  const seen = useQuery({ queryKey: ['seen-gear', profileId], queryFn: () => getSeenGear(profileId) });
  const [newFilterName, setNewFilterName] = useState('');
  // Filter names typed by hand, for a filter the frames do not show yet.
  const [extraNames, setExtraNames] = useState<string[]>([]);

  const all = items.data ?? [];
  const rig = rigGear(profileId, all);
  const camera = rig.cameras[0] ?? null;
  const cameraSuggestion = seen.data ? suggestCameraMatch(seen.data.cameras, null) : null;
  const names = filterNamesToLink(seen.data?.filters ?? [], rig.filters);
  for (const n of extraNames) if (!names.some(x => x.toLowerCase() === n.toLowerCase())) names.push(n);
  const framesOf = (name: string) => seen.data?.filters.find(f => f.name === name)?.frames ?? null;
  const byId = (id: string) => all.find(g => g.id === id) ?? null;

  /** A change is a list of gear updates, applied in order. */
  const save = useMutation({
    mutationFn: async (changes: GearChange[]) => {
      for (const c of changes) await updateGear(c.id, c.patch);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['gear'] }),
  });

  const withFrameName = (item: GearItem, frameName: string | null) => {
    const specs = { ...item.specs };
    if (frameName) specs.frameName = frameName;
    else delete specs.frameName;
    return specs;
  };

  /** Put `id` in a single-item slot: the slot's previous item leaves the telescope. */
  const setSlot = (current: GearItem | null, id: string | null, extra?: (item: GearItem) => Partial<GearItemInput>) => {
    const changes: GearChange[] = [];
    if (current && current.id !== id) changes.push({ id: current.id, patch: { telescopeId: null } });
    const item = id ? byId(id) : null;
    if (item && item.id !== current?.id) changes.push({ id: item.id, patch: { telescopeId: profileId, ...(extra?.(item) ?? {}) } });
    if (changes.length > 0) save.mutate(changes);
  };

  /** Link a frame name to a filter: it joins the telescope with that name; the filter that had the name leaves it. */
  const linkFilter = (name: string, id: string | null) => {
    const changes: GearChange[] = [];
    const current = filterForFrameName(rig.filters, name);
    if (current && current.id !== id) changes.push({ id: current.id, patch: { telescopeId: null, specs: withFrameName(current, null) } });
    const item = id ? byId(id) : null;
    if (item && item.id !== current?.id) changes.push({ id: item.id, patch: { telescopeId: profileId, specs: withFrameName(item, name) } });
    if (changes.length > 0) save.mutate(changes);
  };

  const detach = (item: GearItem) => save.mutate([{ id: item.id, patch: { telescopeId: null, specs: withFrameName(item, null) } }]);

  /** Fill what the frames tell: the camera's name, and each unlinked filter name to the one filter of that name or band. */
  const autoLink = () => {
    const changes: GearChange[] = [];
    if (camera && !frameNameOf(camera) && cameraSuggestion) changes.push({ id: camera.id, patch: { specs: withFrameName(camera, cameraSuggestion) } });
    const taken = new Set(rig.filters.filter(f => frameNameOf(f)).map(f => f.id));
    for (const name of names) {
      if (filterForFrameName(rig.filters, name)) continue;
      const pool = all.filter(g => g.kind === 'filter' && g.archivedAt === null && !taken.has(g.id));
      // The telescope's own filters first, then the rest of the gear list.
      const hit = suggestFilterGear(name, pool.filter(g => g.telescopeId === profileId)) ?? suggestFilterGear(name, pool);
      if (!hit) continue;
      taken.add(hit.id);
      changes.push({ id: hit.id, patch: { telescopeId: profileId, specs: withFrameName(hit, name) } });
    }
    if (changes.length > 0) save.mutate(changes);
  };

  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const strong = isDark ? 'text-slate-200' : 'text-slate-700';
  const slot = (label: string, kind: GearKind, current: GearItem | null, key: string, suggestedName = '') => (
    <div>
      <label className={labelClass}>{label}</label>
      <GearPicker
        kind={kind}
        value={current?.id ?? null}
        // A camera joining the telescope takes the name the frames give it, when they name just one.
        onPick={id => setSlot(current, id, kind === 'camera' ? item => ({ specs: withFrameName(item, frameNameOf(item) ?? cameraSuggestion) }) : undefined)}
        suggestedName={suggestedName}
        inputClass={inputClass}
        muted={muted}
        testId={key}
      />
    </div>
  );

  return (
    <div className={`rounded-xl border p-4 space-y-3 ${isDark ? 'border-slate-800 bg-slate-950/50' : 'border-slate-200 bg-slate-50'}`} data-testid="rig-hardware">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-slate-500" aria-hidden="true" />
          <span className={`text-sm font-medium ${strong}`}>
            {t('addTelescopeModal.gear.title')} <span className="opacity-60 font-normal">{t('addTelescopeModal.optional')}</span>
          </span>
        </span>
        <button
          type="button"
          onClick={autoLink}
          disabled={!seen.data || save.isPending}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${isDark ? 'text-accent-300 hover:bg-slate-800' : 'text-accent-700 hover:bg-slate-100'}`}
        >
          <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />{t('addTelescopeModal.gear.autoLink')}
        </button>
      </div>
      <p className={helperClass}>{t('addTelescopeModal.gear.help')}</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {slot(t('addTelescopeModal.gear.scope'), 'ota', rig.tube, 'scope')}
        {slot(t('addTelescopeModal.gear.filterWheel'), 'filterWheel', rig.wheel, 'wheel')}
        {slot(t('addTelescopeModal.gear.camera'), 'camera', camera, 'camera', cameraSuggestion ?? '')}
        <div>
          <label className={labelClass}>{t('addTelescopeModal.gear.cameraMatch')}</label>
          <Select
            value={camera ? frameNameOf(camera) ?? '' : ''}
            onChange={e => camera && save.mutate([{ id: camera.id, patch: { specs: withFrameName(camera, e.target.value || null) } }])}
            disabled={!camera}
            data-testid="gear-camera-match"
          >
            <option value="">{t('addTelescopeModal.gear.cameraAny')}</option>
            {[...new Set([...(seen.data?.cameras.map(c => c.name) ?? []), ...(camera && frameNameOf(camera) ? [frameNameOf(camera)!] : [])])].map(name => (
              <option key={name} value={name}>{name}</option>
            ))}
          </Select>
        </div>
        {slot(t('addTelescopeModal.gear.focuser'), 'focuser', rig.focuser, 'focuser')}
        {slot(t('addTelescopeModal.gear.rotator'), 'rotator', rig.rotator, 'rotator')}
      </div>

      <div className="space-y-2">
        <span className={labelClass}>{t('addTelescopeModal.gear.filters')}</span>
        <p className={helperClass}>{t('addTelescopeModal.gear.filtersHelp')}</p>
        {names.length === 0 && <p className={`text-xs ${muted}`}>{t('addTelescopeModal.gear.noFilters')}</p>}
        {names.map(name => {
          const linked = filterForFrameName(rig.filters, name);
          const frames = framesOf(name);
          return (
            <div key={name} className="flex items-center gap-2" data-testid={`gear-filter-${name}`}>
              <span className={`w-24 shrink-0 truncate text-sm font-medium ${strong}`} title={name}>
                {name}
                {frames !== null && <span className={`block text-[0.6875rem] font-normal ${muted}`}>{t('addTelescopeModal.gear.frames', { count: frames })}</span>}
              </span>
              <div className="min-w-0 flex-1">
                <GearPicker kind="filter" value={linked?.id ?? null} onPick={id => linkFilter(name, id)} suggestedName={name}
                  inputClass={inputClass} muted={muted} testId={`filter-${name}`} />
              </div>
            </div>
          );
        })}
        {rig.filters.filter(f => !frameNameOf(f)).map(f => (
          <div key={f.id} className="flex items-center gap-2">
            <span className={`w-24 shrink-0 text-xs ${muted}`}>{t('addTelescopeModal.gear.unlinked')}</span>
            <span className={`min-w-0 flex-1 truncate text-sm ${strong}`}>{gearLabel(f)}</span>
            <button type="button" onClick={() => detach(f)} title={t('addTelescopeModal.gear.detach')} aria-label={t('addTelescopeModal.gear.detach')}
              className={`p-1.5 rounded-lg ${isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-200 text-slate-500'}`}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <input
            value={newFilterName}
            onChange={e => setNewFilterName(e.target.value)}
            placeholder={t('addTelescopeModal.gear.addFilterPlaceholder')}
            maxLength={80}
            className={`${inputClass} min-w-0 flex-1`}
          />
          <button
            type="button"
            disabled={!newFilterName.trim() || names.some(n => n.toLowerCase() === newFilterName.trim().toLowerCase())}
            onClick={() => { setExtraNames([...extraNames, newFilterName.trim()]); setNewFilterName(''); }}
            className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-medium transition disabled:opacity-40 ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />{t('addTelescopeModal.gear.addFilter')}
          </button>
        </div>
      </div>
      {save.isError && <p className="text-xs text-red-500">{save.error instanceof Error ? save.error.message : ''}</p>}
    </div>
  );
}
