/**
 * A telescope's hardware, as gear: the tube, the camera, the filter wheel and its filters, the focuser, the rotator and
 * the mount, attached to the telescope once (GearItem.telescopeId) since they are the same whichever optical train is
 * mounted. An optical configuration only adds its reducer (OpticalConfigReducerField).
 *
 * Every part is a text box: typing a name links the gear of that name, or adds it to the gear list; correcting it
 * renames the gear; clearing it takes the part off. The camera and each filter are linked to the names the telescope's
 * own frames carry (INSTRUME, FILTER), offered from what the library has already read; "Link automatically" fills what
 * it can tell, and the owner corrects the rest.
 */
import { useId, useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { Select } from '../ui/Select';
import { FILTER_TYPES } from '../../lib/filterBands';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Cpu, Plus, Wand2, X } from 'lucide-react';
import { createGear, gearLabel, listGear, updateGear, type GearItem, type GearItemInput, type GearKind } from '../../lib/api/gear';
import { getSeenGear, type SeenGear } from '../../lib/api/telescopes';
import { cameraSensorType, filterForFrameName, filterNamesToLink, filterTypeOf, frameNameOf, rigGear, suggestCameraMatch, suggestFilterGear } from '../../lib/opticalGear';

type GearChange = { id: string; patch: Partial<GearItemInput> };

/** The gear list, or empty while it loads or when the answer is not a list. */
function useGearList(): GearItem[] {
  const items = useQuery({ queryKey: ['gear'], queryFn: listGear });
  return Array.isArray(items.data) ? items.data : [];
}

function useSeenGear(profileId: string): SeenGear | null {
  const seen = useQuery({ queryKey: ['seen-gear', profileId], queryFn: () => getSeenGear(profileId) });
  const d = seen.data;
  return d && Array.isArray(d.cameras) && Array.isArray(d.filters) ? d : null;
}

interface NameBoxProps {
  kind: GearKind;
  /** The gear in this place now, or null. */
  current: GearItem | null;
  /** Put a gear item in this place (null takes it out). */
  onLink: (id: string | null) => void;
  inputClass: string;
  placeholder?: string;
  label?: string;
  testId: string;
}

/**
 * One part as a text box. On Enter or leaving the box: empty takes the part out; the name of gear of this kind links
 * it; otherwise the part in place is renamed, or, with none, new gear of that name is added. The list offers the gear
 * of this kind already owned.
 */
function GearNameBox({ kind, current, onLink, inputClass, placeholder, label, testId }: NameBoxProps) {
  const queryClient = useQueryClient();
  const all = useGearList();
  const listId = useId();
  const shown = current ? gearLabel(current) : '';
  const [text, setText] = useState(shown);
  const [base, setBase] = useState(shown);
  // A part changed elsewhere (a link, a rename) shows its new name, unless the owner is typing over the old one.
  if (shown !== base) {
    setBase(shown);
    setText(shown);
  }
  const owned = all.filter(g => g.kind === kind && g.archivedAt === null);

  const commit = useMutation({
    mutationFn: async (raw: string): Promise<void> => {
      const name = raw.replace(/\s+/g, ' ').trim();
      if (name === shown) return;
      if (!name) { onLink(null); return; }
      const key = name.toLowerCase();
      const match = owned.find(g => g.id !== current?.id && (gearLabel(g).toLowerCase() === key || g.name.toLowerCase() === key));
      if (match) { onLink(match.id); return; }
      if (current) {
        // A correction keeps the maker: gearLabel adds the brand only when the name does not already carry it.
        await updateGear(current.id, { name });
        await queryClient.invalidateQueries({ queryKey: ['gear'] });
        return;
      }
      const item = await createGear({ kind, name });
      queryClient.setQueryData<GearItem[]>(['gear'], cur => [...(Array.isArray(cur) ? cur : []), item]);
      onLink(item.id);
    },
  });

  // Enter and the blur that follows it are two events for one edit: without this, pressing Enter and then clicking
  // away creates the same gear twice.
  const inFlight = useRef(false);
  const submit = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    commit.mutate(text, { onSettled: () => { inFlight.current = false; } });
  };

  return (
    <>
      <input
        value={text}
        onChange={e => setText(e.target.value)}
        onBlur={submit}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
        list={listId}
        maxLength={120}
        placeholder={placeholder}
        aria-label={label}
        className={inputClass}
        data-testid={`gear-name-${testId}`}
      />
      <datalist id={listId}>
        {owned.filter(g => g.id !== current?.id).map(g => <option key={g.id} value={gearLabel(g)} />)}
      </datalist>
    </>
  );
}

/** An optical configuration's reducer or flattener; empty for the native train. */
export function OpticalConfigReducerField({ value, onChange, labelClass, inputClass }: {
  value: string | null;
  onChange: (id: string | null) => void;
  labelClass: string;
  inputClass: string;
  isDark: boolean;
}) {
  const { t } = useTranslation('settings');
  const all = useGearList();
  const current = value ? all.find(g => g.id === value) ?? null : null;
  return (
    <div>
      <label className={labelClass}>{t('addTelescopeModal.gear.reducer')} <span className="opacity-60">{t('addTelescopeModal.optional')}</span></label>
      <GearNameBox kind="reducer" current={current} onLink={onChange} inputClass={inputClass}
        placeholder={t('addTelescopeModal.gear.reducerPlaceholder')} label={t('addTelescopeModal.gear.reducer')} testId="reducer" />
    </div>
  );
}

/** The telescope's hardware, saved as it is typed (each part attaches gear to the telescope or takes it off). */
export function RigHardwareEditor({ profileId, isDark, inputClass, labelClass, helperClass }: {
  profileId: string;
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  helperClass: string;
}) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const all = useGearList();
  const seen = useSeenGear(profileId);
  const cameraListId = useId();
  const [newFilterName, setNewFilterName] = useState('');
  // Filter names typed by hand, for a filter the frames do not show yet.
  const [extraNames, setExtraNames] = useState<string[]>([]);

  const rig = rigGear(profileId, all);
  const camera = rig.cameras[0] ?? null;
  const cameraSuggestion = seen ? suggestCameraMatch(seen.cameras, null) : null;
  const names = filterNamesToLink(seen?.filters ?? [], rig.filters);
  for (const n of extraNames) if (!names.some(x => x.toLowerCase() === n.toLowerCase())) names.push(n);
  const framesOf = (name: string) => seen?.filters.find(f => f.name === name)?.frames ?? null;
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

  /** Put `id` in a single-item place: the place's previous item leaves the telescope. */
  const setSlot = (current: GearItem | null, id: string | null, extra?: (item: GearItem) => Partial<GearItemInput>) => {
    const changes: GearChange[] = [];
    if (current && current.id !== id) changes.push({ id: current.id, patch: { telescopeId: null } });
    const item = id ? byId(id) ?? queryClient.getQueryData<GearItem[]>(['gear'])?.find(g => g.id === id) ?? null : null;
    if (item && item.id !== current?.id) changes.push({ id: item.id, patch: { telescopeId: profileId, ...(extra?.(item) ?? {}) } });
    if (changes.length > 0) save.mutate(changes);
  };

  /** Link a frame name to a filter: it joins the telescope with that name; the filter that had the name leaves it. */
  const linkFilter = (name: string, id: string | null) => {
    const changes: GearChange[] = [];
    const current = filterForFrameName(rig.filters, name);
    if (current && current.id !== id) changes.push({ id: current.id, patch: { telescopeId: null, specs: withFrameName(current, null) } });
    const item = id ? byId(id) ?? queryClient.getQueryData<GearItem[]>(['gear'])?.find(g => g.id === id) ?? null : null;
    if (item && item.id !== current?.id) changes.push({ id: item.id, patch: { telescopeId: profileId, specs: withFrameName(item, name) } });
    if (changes.length > 0) save.mutate(changes);
  };

  /** What a filter passes. Shows what its name says until the owner picks, so most need no pick. */
  const typeMenu = (f: GearItem) => {
    const type = filterTypeOf(f);
    return (
      <Select
        size="sm"
        isDark={isDark}
        className="w-full shrink-0 sm:w-36"
        aria-label={t('addTelescopeModal.gear.filterType', { filter: gearLabel(f) })}
        value={type ?? ''}
        disabled={save.isPending}
        onChange={e => save.mutate([{ id: f.id, patch: { specs: { ...f.specs, type: e.target.value } } }])}
      >
        {type === null && <option value="" disabled>{t('addTelescopeModal.gear.filterTypeUnset')}</option>}
        {FILTER_TYPES.map(v => <option key={v} value={v}>{t(`addTelescopeModal.gear.filterTypes.${v}`)}</option>)}
      </Select>
    );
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
  const slot = (label: string, kind: GearKind, current: GearItem | null, key: string) => (
    <div>
      <label className={labelClass}>{label}</label>
      <GearNameBox
        kind={kind}
        current={current}
        // A camera joining the telescope takes the name the frames give it, when they name just one.
        onLink={id => setSlot(current, id, kind === 'camera' ? item => ({ specs: withFrameName(item, frameNameOf(item) ?? cameraSuggestion) }) : undefined)}
        inputClass={inputClass}
        placeholder={t('addTelescopeModal.gear.notSet')}
        label={label}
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
          disabled={!seen || save.isPending}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${isDark ? 'text-accent-300 hover:bg-slate-800' : 'text-accent-700 hover:bg-slate-100'}`}
        >
          <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />{t('addTelescopeModal.gear.autoLink')}
        </button>
      </div>
      <p className={helperClass}>{t('addTelescopeModal.gear.help')}</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {slot(t('addTelescopeModal.gear.scope'), 'ota', rig.tube, 'scope')}
        {slot(t('addTelescopeModal.gear.filterWheel'), 'filterWheel', rig.wheel, 'wheel')}
        {slot(t('addTelescopeModal.gear.camera'), 'camera', camera, 'camera')}
        <div>
          <label className={labelClass}>{t('addTelescopeModal.gear.cameraMatch')}</label>
          <CameraFrameNameBox
            key={camera?.id ?? 'none'}
            camera={camera}
            listId={cameraListId}
            onSave={name => camera && save.mutate([{ id: camera.id, patch: { specs: withFrameName(camera, name) } }])}
            inputClass={inputClass}
            placeholder={cameraSuggestion ?? t('addTelescopeModal.gear.cameraAny')}
            label={t('addTelescopeModal.gear.cameraMatch')}
          />
          <datalist id={cameraListId}>
            {[...new Set(seen?.cameras.map(c => c.name) ?? [])].map(name => <option key={name} value={name} />)}
          </datalist>
        </div>
        <div>
          <span className={labelClass}>{t('addTelescopeModal.gear.sensorType')}</span>
          {/* The planner reads colour or mono from the camera; the model usually says it, the owner can correct it. */}
          <div className="flex flex-wrap gap-1.5 mt-1" role="group" aria-label={t('addTelescopeModal.gear.sensorType')}>
            {(['color', 'mono'] as const).map(type => {
              const active = camera ? cameraSensorType(camera) === type : false;
              return (
                <button
                  key={type}
                  type="button"
                  disabled={!camera || save.isPending}
                  aria-pressed={active}
                  onClick={() => camera && save.mutate([{ id: camera.id, patch: { specs: { ...camera.specs, sensorType: type } } }])}
                  className={`text-xs font-medium px-2.5 py-1 rounded-lg border transition disabled:opacity-50 ${
                    active
                      ? 'bg-accent-500/15 border-accent-500/40 text-accent-600'
                      : isDark ? 'border-slate-700 text-slate-400 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-white'
                  }`}
                >
                  {t(type === 'color' ? 'addTelescopeModal.rigSensorColor' : 'addTelescopeModal.rigSensorMono')}
                </button>
              );
            })}
          </div>
        </div>
        {slot(t('addTelescopeModal.gear.mount'), 'mount', rig.mount, 'mount')}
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
            <div key={name} className="flex flex-wrap items-center gap-2 sm:flex-nowrap" data-testid={`gear-filter-${name}`}>
              <span className={`w-24 shrink-0 truncate text-sm font-medium ${strong}`} title={name}>
                {name}
                {frames !== null && <span className={`block text-[0.6875rem] font-normal ${muted}`}>{t('addTelescopeModal.gear.frames', { count: frames })}</span>}
              </span>
              <div className="min-w-0 flex-1">
                <GearNameBox kind="filter" current={linked} onLink={id => linkFilter(name, id)} inputClass={inputClass}
                  placeholder={t('addTelescopeModal.gear.filterPlaceholder')} label={name} testId={`filter-${name}`} />
              </div>
              {linked && typeMenu(linked)}
            </div>
          );
        })}
        {rig.filters.filter(f => !frameNameOf(f)).map(f => (
          <div key={f.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <span className={`w-24 shrink-0 text-xs ${muted}`}>{t('addTelescopeModal.gear.unlinked')}</span>
            <span className={`min-w-0 flex-1 truncate text-sm ${strong}`}>{gearLabel(f)}</span>
            <Tip text={t('addTelescopeModal.gear.detach')} describe={false} className="inline-flex sm:order-last">
              <button type="button" onClick={() => detach(f)} aria-label={t('addTelescopeModal.gear.detach')}
                className={`p-1.5 rounded-lg ${isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-200 text-slate-500'}`}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </Tip>
            {typeMenu(f)}
          </div>
        ))}
        <div className="flex gap-2">
          <input aria-label={t('addTelescopeModal.gear.addFilterPlaceholder')}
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

/** The name the camera writes in its FITS, as a text box offering the names the frames carry. */
function CameraFrameNameBox({ camera, listId, onSave, inputClass, placeholder, label }: {
  camera: GearItem | null;
  listId: string;
  onSave: (name: string | null) => void;
  inputClass: string;
  placeholder: string;
  label: string;
}) {
  const shown = camera ? frameNameOf(camera) ?? '' : '';
  const [text, setText] = useState(shown);
  const [base, setBase] = useState(shown);
  if (shown !== base) {
    setBase(shown);
    setText(shown);
  }
  const commit = () => {
    const name = text.replace(/\s+/g, ' ').trim();
    if (name !== shown) onSave(name || null);
  };
  return (
    <input
      value={text}
      onChange={e => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
      list={listId}
      disabled={!camera}
      maxLength={80}
      placeholder={placeholder}
      aria-label={label}
      className={inputClass}
      data-testid="gear-camera-match"
    />
  );
}
