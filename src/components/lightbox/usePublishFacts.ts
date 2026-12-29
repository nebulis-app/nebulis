import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getIntegrationByFilter, getLibraryObjects, getLibrarySessions, getAllProcessedImagesForObject, getProcessingRuns } from '../../lib/api/library';
import { listTelescopes, type TelescopeProfile } from '../../lib/api/telescopes';
import { gearLabel, listGear, type GearItem } from '../../lib/api/gear';
import { EMPTY_GEAR, type PublishGear, type PublishNight } from '../../lib/publishGuide';
import type { SharedPicture } from '../../lib/pictureShareFacts';

const orNull = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

export interface PublishSource {
  name: string;
  catalogId: string;
  /** Every filter of every night of the object. */
  nights: PublishNight[];
  /** The nights the picture is known to draw on (its processing run, or its own night), else every night. */
  defaultDates: string[];
  /** True when `defaultDates` comes from the picture's own record rather than a guess. */
  knownDates: boolean;
  telescopeOf: Record<string, string | null>;
  telescopes: TelescopeProfile[];
  gear: GearItem[];
  processing: string;
  software: string;
}

const CONTROL: Partial<Record<string, string>> = { asiair: 'ASIAIR' };

const loose = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * The gear of the telescopes used on the nights chosen: what is attached to each, and the reducer of its mounted train.
 * Only the filters the frames name: a wheel full of filters says nothing about the ones this picture used.
 */
export function gearOf(source: PublishSource, dates: string[]): PublishGear {
  const used = [...new Set(source.nights.filter(n => dates.includes(n.date) && n.filter).map(n => n.filter as string))];
  const ids = [...new Set(dates.map(d => source.telescopeOf[d]).filter((id): id is string => !!id))];
  const out: PublishGear = { ...EMPTY_GEAR, telescope: [], reducer: [], camera: [], mount: [], filters: [], accessories: [], control: [] };
  const add = (key: keyof PublishGear, value: string) => { if (value && !out[key].includes(value)) out[key].push(value); };
  for (const id of ids) {
    const scope = source.telescopes.find(t => t.id === id);
    const mine = source.gear.filter(g => g.telescopeId === id && !g.archivedAt);
    // A smart telescope is its own camera, optics and mount.
    if (scope && !mine.length) add('telescope', scope.name);
    for (const g of mine) {
      const label = gearLabel(g);
      if (g.kind === 'ota' || g.kind === 'lens') add('telescope', label);
      else if (g.kind === 'camera') add('camera', label);
      else if (g.kind === 'mount') add('mount', label);
      else if (g.kind === 'filter') { if (used.some(f => loose(label).endsWith(loose(f)) || loose(f).endsWith(loose(g.name)))) add('filters', label); }
      else if (g.kind === 'filterWheel') { if (used.length) add('accessories', label); }
      else if (g.kind === 'reducer') add('reducer', label);
      else if (['focuser', 'rotator', 'dewHeater', 'accessory'].includes(g.kind)) add('accessories', label);
    }
    const config = scope?.opticalConfigs?.find(c => c.id === scope.activeOpticalConfigId) ?? scope?.opticalConfigs?.[0];
    const reducer = config?.reducerGearId ? source.gear.find(g => g.id === config.reducerGearId) : null;
    if (reducer) add('reducer', gearLabel(reducer));
    const control = scope ? CONTROL[scope.kind] : undefined;
    if (control) add('control', control);
  }
  // A filter the frames name but the gear list does not know still goes in, by the name the frames give it.
  for (const f of used) if (!out.filters.some(label => loose(label).endsWith(loose(f)))) add('filters', f);
  return out;
}

/** Everything the guide needs about a picture. Whatever cannot be read is left empty, for the person to fill in. */
export function usePublishSource(picture: SharedPicture): { source: PublishSource | null; pending: boolean } {
  const queryClient = useQueryClient();
  const { objectId, date, path, objectName } = picture;
  const { data, isPending } = useQuery({
    queryKey: ['publish-source', objectId, date, path],
    enabled: !!objectId,
    staleTime: 30_000,
    retry: false,
    queryFn: async (): Promise<PublishSource> => {
      const id = objectId ?? '';
      const [objects, totals, sessions, telescopes, gear, runs, processed] = await Promise.all([
        orNull(queryClient.fetchQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 60_000 })),
        orNull(getIntegrationByFilter(id)),
        orNull(getLibrarySessions(id, { includeVariants: true })),
        orNull(queryClient.fetchQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 30_000 })),
        orNull(listGear()),
        orNull(getProcessingRuns(id)),
        // Every processed picture of the object, dated or not: each publication carries its own notes.
        picture.isProcessed ? orNull(getAllProcessedImagesForObject(id)) : Promise.resolve(null),
      ]);
      const object = objects?.find(o => o.id === id);
      const nights: PublishNight[] = (totals?.filters ?? []).flatMap(f => f.nights.map(n => ({ date: n.date, filter: f.filter, frames: n.frames, exposureSec: n.exposureSec })));
      const record = processed?.find(p => p.path === path);
      const run = record?.runId ? runs?.find(r => r.id === record.runId) : undefined;
      const all = [...new Set(nights.map(n => n.date))].sort();
      const known = run?.dates.length ? run.dates : !picture.isProcessed && date ? [date] : null;
      return {
        name: object?.name ?? objectName,
        catalogId: object?.catalogId && object.catalogId !== object.name ? object.catalogId : '',
        nights,
        defaultDates: known ?? all,
        knownDates: !!known,
        telescopeOf: Object.fromEntries((sessions ?? []).map(s => [s.date, s.telescopeId ?? null])),
        telescopes: telescopes ?? [],
        gear: gear ?? [],
        // The notes of this publication; a run's notes only for a picture published before they went on the picture.
        processing: record?.notes.trim() || run?.notes.trim() || '',
        software: run?.software ?? '',
      };
    },
  });
  return { source: data ?? null, pending: !!objectId && isPending };
}
