import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getIntegrationByFilter, getLibraryObjects, getLibrarySessions, getAllProcessedImagesForObject, getProcessingRuns, getStackingPlan } from '../../lib/api/library';
import { getRigTrends } from '../../lib/api/rigTrends';
import { getActiveSite } from '../../lib/api/sites';
import { listTelescopes, type TelescopeProfile } from '../../lib/api/telescopes';
import { gearLabel, listGear, type GearItem } from '../../lib/api/gear';
import { filterForFrameName, frameNameOf } from '../../lib/opticalGear';
import { EMPTY_GEAR, keptNights, type AcquisitionDetails, type PublishGear, type PublishNight } from '../../lib/publishGuide';
import type { SharedPicture } from '../../lib/pictureShareFacts';
import type { ProcessedImagePublication } from '../../types';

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
  /** AstroBin's optional columns: the stacking plan's groups, each night's seeing and air, the site's Bortle class. */
  acquisition: AcquisitionDetails | null;
  /** The published picture's record (null for a raw frame), which keeps where it was published. */
  objectId: string;
  recordId: string | null;
  publication: ProcessedImagePublication | null;
}

const CONTROL: Partial<Record<string, string>> = { asiair: 'ASIAIR' };

const loose = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * For each filter name the chosen nights' frames carry, the gear filter it stands for, in the order first shot:
 *  1. the filter of that night's rig linked to the name in the rig settings (`specs.frameName`);
 *  2. failing that, a filter of the rig whose name loosely ends like it ("ASKAR D1" for "D1"), among the filters not
 *     linked to another name, so a rig with a filter linked to "H" never has its Ha filter picked for "H";
 *  3. null: the name is all there is.
 * Archived gear is left out.
 */
export function filterGearOf(source: PublishSource, dates: string[]): Map<string, GearItem | null> {
  return new Map([...filterGearsOf(source, dates)].map(([name, items]) => [name, items[0] ?? null]));
}

/** For each filter name, every gear filter it stands for on the chosen nights' rigs (one per rig), in the same way. */
export function filterGearsOf(source: PublishSource, dates: string[]): Map<string, GearItem[]> {
  const out = new Map<string, GearItem[]>();
  for (const n of source.nights) {
    if (!n.filter || !dates.includes(n.date)) continue;
    const telescopeId = source.telescopeOf[n.date];
    const rigFilters = source.gear.filter(g => g.kind === 'filter' && !g.archivedAt && g.telescopeId === telescopeId);
    const linked = filterForFrameName(rigFilters, n.filter);
    const looseMatch = linked ? null : rigFilters.find(g => !frameNameOf(g) && (loose(gearLabel(g)).endsWith(loose(n.filter!)) || loose(n.filter!).endsWith(loose(g.name))));
    const found = linked ?? looseMatch ?? null;
    // A name seen on several rigs lists the first filter found for it first.
    const list = out.get(n.filter) ?? [];
    if (found && !list.some(g => g.id === found.id)) list.push(found);
    out.set(n.filter, list);
  }
  return out;
}

/** A filter's AstroBin number, as saved on its gear (`specs.astrobinId`), or null. */
export function astrobinIdOf(g: GearItem): number | null {
  const v = g.specs?.astrobinId;
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/**
 * Frame filter name → the AstroBin number saved on the gear it stands for, when there is one. Of the several filters a
 * name can stand for (one per rig), the first with a number gives it.
 */
export function astrobinIdsOf(source: PublishSource, dates: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, items] of filterGearsOf(source, dates)) {
    const id = items.map(astrobinIdOf).find((v): v is number => v !== null);
    if (id) out[name] = String(id);
  }
  return out;
}

/** Frame filter name → what to call it: the linked (or matched) gear filter's label, else the name itself. */
export function filterLabelsOf(source: PublishSource, dates: string[]): Record<string, string> {
  return Object.fromEntries([...filterGearOf(source, dates)].map(([name, g]) => [name, g ? gearLabel(g) : name]));
}

/**
 * The gear of the telescopes used on the nights chosen: what is attached to each, and the reducer of its mounted train.
 * Only the filters the frames name: a wheel full of filters says nothing about the ones this picture used.
 */
export function gearOf(source: PublishSource, dates: string[]): PublishGear {
  const filterGear = filterGearOf(source, dates);
  const used = [...filterGear.keys()];
  const ids = [...new Set(dates.map(d => source.telescopeOf[d]).filter((id): id is string => !!id))];
  const out: PublishGear = { ...EMPTY_GEAR, telescope: [], reducer: [], camera: [], mount: [], filters: [], accessories: [], control: [] };
  const add = (key: keyof PublishGear, value: string) => { if (value && !out[key].includes(value)) out[key].push(value); };
  for (const id of ids) {
    const scope = source.telescopes.find(t => t.id === id);
    const mine = source.gear.filter(g => g.telescopeId === id && !g.archivedAt);
    // A smart telescope is its own camera, optics and mount, and a remote one (Telescope.live) is known by its name: with
    // no tube or lens in its gear (none at all, or only the filters its frames are linked to), the telescope is its name.
    if (scope && !mine.some(g => g.kind === 'ota' || g.kind === 'lens')) add('telescope', scope.name);
    for (const g of mine) {
      const label = gearLabel(g);
      if (g.kind === 'ota' || g.kind === 'lens') add('telescope', label);
      else if (g.kind === 'camera') add('camera', label);
      else if (g.kind === 'mount') add('mount', label);
      else if (g.kind === 'filter') continue; // added below, in the order the frames name them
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
  // Each filter the frames name, as the gear it stands for; one the gear list does not know, by the name the frames give it.
  for (const [name, g] of filterGear) add('filters', g ? gearLabel(g) : name);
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
      const [objects, totals, sessions, telescopes, gear, runs, processed, site] = await Promise.all([
        orNull(queryClient.fetchQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 60_000 })),
        orNull(getIntegrationByFilter(id)),
        orNull(getLibrarySessions(id, { includeVariants: true })),
        orNull(queryClient.fetchQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 30_000 })),
        orNull(listGear()),
        orNull(getProcessingRuns(id)),
        // Every processed picture of the object, dated or not: each publication carries its own notes.
        picture.isProcessed ? orNull(getAllProcessedImagesForObject(id)) : Promise.resolve(null),
        orNull(getActiveSite()),
      ]);
      const object = objects?.find(o => o.id === id);
      const nights: PublishNight[] = (totals?.filters ?? []).flatMap(f => f.nights.map(n => ({ date: n.date, filter: f.filter, frames: n.frames, exposureSec: n.exposureSec })));
      const record = processed?.find(p => p.path === path);
      const run = record?.runId ? runs?.find(r => r.id === record.runId) : undefined;
      const all = [...new Set(nights.map(n => n.date))].sort();
      const telescopeOf = Object.fromEntries((sessions ?? []).map(s => [s.date, s.telescopeId ?? null]));
      // AstroBin's optional columns, read only when there are nights: the plan (kept frames, gain, binning, sensor
      // temperature, the calibration matched) and each rig's nights (seeing in arcseconds, the air temperature).
      const rigIds = [...new Set(Object.values(telescopeOf).filter((t): t is string => !!t))];
      const [plan, trends] = all.length
        ? await Promise.all([orNull(getStackingPlan(id, all, false)), Promise.all(rigIds.map(t => orNull(getRigTrends(t))))])
        : [null, []];
      const perNight: AcquisitionDetails['perNight'] = {};
      for (const tr of trends) {
        for (const n of tr?.nights ?? []) {
          if (!all.includes(n.night) || telescopeOf[n.night] !== tr?.telescopeId) continue;
          perNight[n.night] = { fwhmArcsec: n.frames?.fwhmArcsec ?? null, temperatureC: n.weather?.temperature ?? null };
        }
      }
      const acquisition: AcquisitionDetails | null = plan || Object.keys(perNight).length ? {
        groups: (plan?.groups ?? []).map(g => ({
          date: g.night,
          filter: g.filter,
          frames: g.kept,
          durationSec: g.exposureSec ?? 0,
          gain: g.gain,
          binning: g.binning,
          sensorTempC: g.sensorTempC,
          darks: g.precalibrated ? null : g.dark?.fileCount ?? null,
          flats: g.precalibrated ? null : g.flat?.fileCount ?? null,
          flatDarks: g.precalibrated ? null : g.flatDark?.fileCount ?? null,
          bias: g.precalibrated ? null : g.bias?.fileCount ?? null,
        })),
        perNight,
        bortle: site?.bortleClass ?? null,
      } : null;
      const known = run?.dates.length ? run.dates : !picture.isProcessed && date ? [date] : null;
      return {
        name: object?.name ?? objectName,
        catalogId: object?.catalogId && object.catalogId !== object.name ? object.catalogId : '',
        // The frames kept, as the plan counts them, so every text gives the subs a stack would use.
        nights: acquisition?.groups.length ? keptNights(acquisition.groups, nights) : nights,
        defaultDates: known ?? all,
        knownDates: !!known,
        telescopeOf,
        telescopes: telescopes ?? [],
        gear: gear ?? [],
        // The notes of this publication; a run's notes only for a picture published before they went on the picture.
        processing: record?.notes.trim() || run?.notes.trim() || '',
        software: run?.software ?? '',
        acquisition,
        objectId: id,
        recordId: record?.id ?? null,
        publication: record?.publication ?? null,
      };
    },
  });
  return { source: data ?? null, pending: !!objectId && isPending };
}
