/**
 * What an optical configuration is made of, as gear: the telescope tube, the reducer, the camera and the filters.
 * Each slot picks gear from the gear list or adds a new item there. The camera and the filters are linked to the
 * names the telescope's own frames carry (INSTRUME, FILTER), which this offers from what the library has already read;
 * "Link automatically" fills what it can tell, and the owner corrects the rest.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Wand2 } from 'lucide-react';
import { Select } from '../ui/Select';
import { createGear, gearLabel, listGear, type GearItem, type GearKind } from '../../lib/api/gear';
import { getSeenGear } from '../../lib/api/telescopes';
import { filterNamesToLink, suggestCameraMatch, suggestFilterGear, type OpticalGearState } from '../../lib/opticalGear';

const NEW = '__new__';

interface Props {
  profileId: string;
  gear: OpticalGearState;
  setGear: (g: OpticalGearState) => void;
  /** From the configuration form: the focal length picks the camera the frames name, the sensor goes on a new camera. */
  focalLengthMm: number | null;
  sensor: { widthMm: number | null; heightMm: number | null; pixelUm: number | null };
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  helperClass: string;
}

export function OpticalConfigGearFields({ profileId, gear, setGear, focalLengthMm, sensor, isDark, inputClass, labelClass, helperClass }: Props) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const items = useQuery({ queryKey: ['gear'], queryFn: listGear });
  const seen = useQuery({ queryKey: ['seen-gear', profileId], queryFn: () => getSeenGear(profileId) });
  const [adding, setAdding] = useState<{ slot: string; kind: GearKind; name: string } | null>(null);
  const [newFilterName, setNewFilterName] = useState('');
  // Filter names typed by hand, for a filter the frames do not show yet.
  const [extraNames, setExtraNames] = useState<string[]>([]);

  const all = items.data ?? [];
  const ofKind = (kind: GearKind) => all.filter(g => g.kind === kind && g.archivedAt === null);
  const filters = ofKind('filter');
  const cameraSuggestion = seen.data ? suggestCameraMatch(seen.data.cameras, focalLengthMm) : null;
  const names = filterNamesToLink(seen.data?.filters ?? [], gear.filters);
  for (const n of extraNames) if (!names.some(x => x.toLowerCase() === n.toLowerCase())) names.push(n);
  const framesOf = (name: string) => seen.data?.filters.find(f => f.name === name)?.frames ?? null;

  const setFilter = (match: string, gearId: string | null) => {
    const rest = gear.filters.filter(f => f.match.toLowerCase() !== match.toLowerCase());
    setGear({ ...gear, filters: gearId ? [...rest, { match, gearId }] : rest });
  };

  const create = useMutation({
    mutationFn: (input: { slot: string; kind: GearKind; name: string }) => createGear({
      kind: input.kind,
      name: input.name.trim(),
      // A new camera takes the sensor this configuration already describes.
      specs: input.kind === 'camera' ? Object.fromEntries(Object.entries({
        sensorWidthMm: sensor.widthMm, sensorHeightMm: sensor.heightMm, pixelUm: sensor.pixelUm,
      }).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0)) : undefined,
    }).then(item => ({ slot: input.slot, item })),
    onSuccess: ({ slot, item }) => {
      queryClient.setQueryData<GearItem[]>(['gear'], cur => [...(cur ?? []), item]);
      void queryClient.invalidateQueries({ queryKey: ['gear'] });
      setAdding(null);
      if (slot === 'scope') setGear({ ...gear, scopeGearId: item.id });
      else if (slot === 'reducer') setGear({ ...gear, reducerGearId: item.id });
      else if (slot === 'camera') setGear({ ...gear, cameraGearId: item.id, cameraMatch: gear.cameraMatch ?? cameraSuggestion });
      else if (slot.startsWith('filter:')) setFilter(slot.slice(7), item.id);
    },
  });

  /** Fill what can be told from the frames, leaving what the owner already chose. */
  const autoLink = () => {
    const linked = [...gear.filters];
    for (const name of names) {
      if (linked.some(f => f.match.toLowerCase() === name.toLowerCase())) continue;
      const hit = suggestFilterGear(name, filters);
      if (hit) linked.push({ match: name, gearId: hit.id });
    }
    setGear({ ...gear, cameraMatch: gear.cameraMatch ?? cameraSuggestion, filters: linked });
  };

  const muted = isDark ? 'text-slate-500' : 'text-slate-400';

  /** A gear picker: none, the list's items of this kind, or a new one typed in place. */
  const slot = (key: string, kind: GearKind, value: string | null, onPick: (id: string | null) => void, suggestedName = '') => {
    if (adding?.slot === key) {
      return (
        <div className="flex gap-2">
          <input
            autoFocus
            value={adding.name}
            onChange={e => setAdding({ ...adding, name: e.target.value })}
            placeholder={t('addTelescopeModal.gear.newPlaceholder')}
            maxLength={120}
            className={`${inputClass} min-w-0 flex-1`}
            data-testid={`gear-new-${key}`}
          />
          <button
            type="button"
            onClick={() => create.mutate(adding)}
            disabled={!adding.name.trim() || create.isPending}
            className="shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium bg-action text-action-ink hover:bg-action-hover transition disabled:opacity-40"
          >
            {t('addTelescopeModal.gear.add')}
          </button>
          <button type="button" onClick={() => setAdding(null)} className={`shrink-0 px-2 text-xs ${muted}`}>{t('addTelescopeModal.cancel')}</button>
        </div>
      );
    }
    return (
      <Select
        value={value ?? ''}
        onChange={e => {
          if (e.target.value === NEW) setAdding({ slot: key, kind, name: suggestedName });
          else onPick(e.target.value || null);
        }}
        data-testid={`gear-pick-${key}`}
      >
        <option value="">{t('addTelescopeModal.gear.none')}</option>
        {ofKind(kind).map(g => <option key={g.id} value={g.id}>{gearLabel(g)}</option>)}
        <option value={NEW}>{t('addTelescopeModal.gear.new')}</option>
      </Select>
    );
  };

  return (
    <div className={`space-y-3 border-t pt-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`} data-testid="optical-gear">
      <div className="flex items-center justify-between gap-2">
        <span className={labelClass}>{t('addTelescopeModal.gear.title')} <span className="opacity-60">{t('addTelescopeModal.optional')}</span></span>
        <button
          type="button"
          onClick={autoLink}
          disabled={!seen.data}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${isDark ? 'text-accent-300 hover:bg-slate-800' : 'text-accent-700 hover:bg-slate-100'}`}
        >
          <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />{t('addTelescopeModal.gear.autoLink')}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelClass}>{t('addTelescopeModal.gear.scope')}</label>
          {slot('scope', 'ota', gear.scopeGearId, id => setGear({ ...gear, scopeGearId: id }))}
        </div>
        <div>
          <label className={labelClass}>{t('addTelescopeModal.gear.reducer')}</label>
          {slot('reducer', 'reducer', gear.reducerGearId, id => setGear({ ...gear, reducerGearId: id }))}
        </div>
        <div>
          <label className={labelClass}>{t('addTelescopeModal.gear.camera')}</label>
          {slot('camera', 'camera', gear.cameraGearId, id => setGear({
            ...gear, cameraGearId: id, cameraMatch: id ? gear.cameraMatch ?? cameraSuggestion : null,
          }), cameraSuggestion ?? '')}
        </div>
        <div>
          <label className={labelClass}>{t('addTelescopeModal.gear.cameraMatch')}</label>
          <Select
            value={gear.cameraMatch ?? ''}
            onChange={e => setGear({ ...gear, cameraMatch: e.target.value || null })}
            disabled={!gear.cameraGearId}
            data-testid="gear-camera-match"
          >
            <option value="">{t('addTelescopeModal.gear.cameraAny')}</option>
            {[...new Set([...(seen.data?.cameras.map(c => c.name) ?? []), ...(gear.cameraMatch ? [gear.cameraMatch] : [])])].map(name => (
              <option key={name} value={name}>{name}</option>
            ))}
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <span className={labelClass}>{t('addTelescopeModal.gear.filters')}</span>
        <p className={helperClass}>{t('addTelescopeModal.gear.filtersHelp')}</p>
        {names.length === 0 && <p className={`text-xs ${muted}`}>{t('addTelescopeModal.gear.noFilters')}</p>}
        {names.map(name => {
          const linked = gear.filters.find(f => f.match.toLowerCase() === name.toLowerCase());
          const frames = framesOf(name);
          return (
            <div key={name} className="flex items-center gap-2" data-testid={`gear-filter-${name}`}>
              <span className={`w-24 shrink-0 truncate text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`} title={name}>
                {name}
                {frames !== null && <span className={`block text-[0.6875rem] font-normal ${muted}`}>{t('addTelescopeModal.gear.frames', { count: frames })}</span>}
              </span>
              <div className="min-w-0 flex-1">
                {slot(`filter:${name}`, 'filter', linked?.gearId ?? null, id => setFilter(name, id), name)}
              </div>
            </div>
          );
        })}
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
      {create.isError && <p className="text-xs text-red-500">{create.error instanceof Error ? create.error.message : ''}</p>}
    </div>
  );
}
