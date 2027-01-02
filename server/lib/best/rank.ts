/**
 * The one ranking behind every "best" list: one place, night, telescope and account. The sky of a night is worked out
 * once and shared; scores are worked out from it for each account's settings.
 */
import db from '../db.js';
import { getById, getPlannerCatalog, type DsoEntry } from '../dsoCatalog.js';
import type { FovDeg } from '../explore/fit.js';
import { resolveRig } from '../explore/rigProfile.js';
import { getIntegrationProgressForGoalObjects } from '../library/integration.js';
import { getLocalObjects } from '../localLibrary.js';
import { windowPrefsOf } from '../imagingWindow.js';
import { listSites, resolveSite, type ObservingSite } from '../observingSites.js';
import { loadScopeImagedIds } from '../seestar/scopeImagedTargets.js';
import { getActiveProfiles } from '../telescopes.js';
import { canShootNarrowband } from '../trainRate.js';
import { SAME_PATCH_MAX_ARCMIN } from './constants.js';
import { fitPart } from './fit.js';
import { buildNightGrid, goodRates, isMoonless, usesNarrowband, type GoodRates, type NightGrid } from './goodHours.js';
import { haveHoursIndex, samePatchIds } from './haveHours.js';
import { neededHours } from './neededHours.js';
import { scoreTarget, type GoalHours } from './score.js';
import { getBestSettings } from './settings.js';
import type { BestResult, BestSettings, ScoredTarget } from './types.js';
import { worthTier, type WorthTier } from './worth.js';
import { yearBestFor, type RankSite } from './yearBest.js';

export type { RankSite } from './yearBest.js';

/** `byId` holds null for an object the night gives nothing. */
interface NightSky { grid: NightGrid; byId: Map<string, GoodRates | null> }

const NIGHTS_KEPT = 6;
const nights = new Map<string, Promise<NightSky>>();

/** What the night is worth to every object in the catalog. */
function nightSky(site: RankSite, start: Date, end: Date, narrowbandCapable: boolean): Promise<NightSky> {
  const key = JSON.stringify([site.lat, site.lon, site.minAlt, site.horizonProfile ?? null, site.bortle, +start, +end, narrowbandCapable]);
  const known = nights.get(key);
  if (known) return known;
  const work = (async () => {
    const grid = buildNightGrid(site, start, end);
    const byId = new Map<string, GoodRates | null>();
    const catalog = getPlannerCatalog();
    for (let i = 0; i < catalog.length; i++) {
      if (i > 0 && i % 200 === 0) await new Promise<void>(r => setImmediate(r));
      const e = catalog[i]!;
      const sky = goodRates(grid, e, { narrowband: usesNarrowband(e.type, narrowbandCapable), minAlt: site.minAlt, horizonProfile: site.horizonProfile });
      byId.set(e.id, sky.goodHours > 0 ? sky : null);
    }
    return { grid, byId };
  })();
  if (nights.size >= NIGHTS_KEPT) nights.delete(nights.keys().next().value!);
  nights.set(key, work);
  work.catch(() => nights.delete(key));
  return work;
}

let tiers: Map<string, WorthTier> | null = null;
function tierOf(entry: DsoEntry): WorthTier {
  tiers ??= new Map(getPlannerCatalog().map(e => [e.id, worthTier(e)]));
  return tiers.get(entry.id) ?? worthTier(entry);
}

let listedIds: Map<string, DsoEntry> | null = null;
/** getById searches the whole catalog on each call, which a ranking cannot afford for every object. */
function listedById(id: string): DsoEntry | undefined {
  listedIds ??= new Map(getPlannerCatalog().map(e => [e.id, e]));
  return listedIds.get(id) ?? getById(id);
}

export interface BestTelescope { id: string | null; name: string | null; fov: FovDeg | null; narrowbandCapable: boolean }

/** The telescope asked for, else the first that is not archived, else one nobody knows anything about. */
export function bestTelescope(telescopeId?: string | null, configId?: string): BestTelescope {
  const rig = (telescopeId ? resolveRig(telescopeId, configId) : null) ?? (() => {
    const first = getActiveProfiles()[0];
    return first ? resolveRig(first.id) : null;
  })();
  if (!rig) return { id: null, name: null, fov: null, narrowbandCapable: canShootNarrowband(null) };
  return { id: rig.telescope.id, name: rig.telescope.name, fov: rig.fov, narrowbandCapable: rig.narrowbandCapable };
}

const libraryIdsStmt = db.prepare<[], { objectId: string; catalogId: string | null }>('SELECT objectId, catalogId FROM libraryObjects');

/** Goals by catalog id, all filters together. The time done is the goal bar's own, so the two never disagree. */
async function goalsByCatalogId(): Promise<Map<string, GoalHours>> {
  const catalogId = new Map(libraryIdsStmt.all().map(r => [r.objectId, r.catalogId ?? r.objectId]));
  const out = new Map<string, GoalHours>();
  for (const { objectId, filters } of await getIntegrationProgressForGoalObjects()) {
    const id = getById(catalogId.get(objectId) ?? objectId)?.id;
    if (!id) continue;
    const goal = out.get(id) ?? { hours: 0, doneHours: 0 };
    for (const f of filters) {
      goal.hours += f.goalSec / 3600;
      goal.doneHours += (f.goalSec - f.remainingSec) / 3600;
    }
    if (goal.hours > 0) out.set(id, goal);
  }
  return out;
}

/** A saved or passing site as the ranking needs it, or null without coordinates. */
export function rankSiteOf(site: ObservingSite): RankSite | null {
  if (site.latitude === null || site.longitude === null) return null;
  return {
    siteKey: site.id, lat: site.latitude, lon: site.longitude, minAlt: site.minAlt, bortle: site.bortleClass,
    horizonProfile: site.horizonProfile.length === 36 ? site.horizonProfile : undefined,
    window: windowPrefsOf(site),
  };
}

/** The saved site at these coordinates, for a request that names no site; else the coordinates with the active site's sky. */
export function siteAt(lat: number, lon: number): ObservingSite {
  return listSites().find(s => s.latitude !== null && s.longitude !== null && Math.abs(s.latitude - lat) < 1e-3 && Math.abs(s.longitude - lon) < 1e-3)
    ?? resolveSite({ lat, lon });
}

/** Catalog ids of what is in the library, or shot on the telescope and not synced yet. */
function imagedIds(): Set<string> {
  return new Set([...getLocalObjects().flatMap(o => o.catalogId ?? []), ...loadScopeImagedIds()]);
}

export interface RankInput {
  site: RankSite;
  /** The place as saved, when this request asks for another lowest altitude: each object's best night is worked out for it. */
  savedSite?: RankSite;
  start: Date;
  end: Date;
  userId: string;
  telescopeId?: string | null;
  configId?: string;
  /** The field the person framed with, when it is not the telescope's own. */
  fov?: FovDeg | null;
  now?: Date;
  /** Narrowband or not, when the person said so for this request. */
  narrowbandCapable?: boolean;
  /** Settings sent with this request, over the account's saved ones. */
  overrides?: Partial<BestSettings>;
}

export interface Ranker {
  settings: BestSettings;
  telescope: BestTelescope;
  grid: NightGrid;
  /** Everything needed is known: the hours already shot, and each object's best night of the year. */
  complete: boolean;
  /** `goal`: in place of the one the library holds. */
  score(entry: DsoEntry, goal?: GoalHours | null): ScoredTarget | null;
}

export async function createRanker(i: RankInput): Promise<Ranker> {
  const settings = { ...getBestSettings(i.userId), ...i.overrides };
  const telescope = { ...bestTelescope(i.telescopeId, i.configId) };
  if (i.fov) telescope.fov = i.fov;
  if (i.narrowbandCapable !== undefined) telescope.narrowbandCapable = i.narrowbandCapable;
  const [{ grid, byId }, goals] = await Promise.all([nightSky(i.site, i.start, i.end, telescope.narrowbandCapable), goalsByCatalogId()]);
  const year = yearBestFor(i.savedSite ?? i.site, telescope.narrowbandCapable);
  const have = haveHoursIndex(telescope.id, telescope.fov);
  const moonless = isMoonless(grid);
  const imaged = imagedIds();
  return {
    settings, telescope, grid,
    complete: have.complete && year !== null,
    score(entry, goal) {
      const narrowband = usesNarrowband(entry.type, telescope.narrowbandCapable);
      // An object the catalog does not have, such as a comet, or one the request places elsewhere, is looked at here.
      const listed = listedById(entry.id);
      const kept = listed && listed.ra === entry.ra && listed.dec === entry.dec ? byId.get(entry.id) : undefined;
      const sky = kept !== undefined ? kept : goodRates(grid, entry, { narrowband, minAlt: i.site.minAlt, horizonProfile: i.site.horizonProfile });
      if (!sky) return null;
      return scoreTarget({
        entry, sky, grid, narrowband, moonless, settings,
        needed: neededHours(entry, { bortle: i.site.bortle, narrowband, quality: settings.quality }),
        have: have.of(entry),
        fit: fitPart(entry.majorAxisArcmin, telescope.fov, settings.framing, entry.id),
        fov: telescope.fov,
        tier: tierOf(entry),
        yearBest: year?.get(entry.id) ?? null,
        imaged: imaged.has(entry.id),
        goal: goal === undefined ? goals.get(entry.id) ?? null : goal,
        now: i.now,
        telescopeId: telescope.id,
      });
    },
  };
}

const DEG = Math.PI / 180;

/** Whether two objects show the same patch of sky, so a short list needs only one of them. */
export function samePatch(a: DsoEntry, b: DsoEntry): boolean {
  if (samePatchIds(a.id).includes(b.id)) return true;
  const radius = Math.min(Math.max(a.majorAxisArcmin ?? 0, b.majorAxisArcmin ?? 0) / 2, SAME_PATCH_MAX_ARCMIN) / 60;
  if (Math.abs(a.dec - b.dec) > radius) return false;
  const cos = Math.sin(a.dec * DEG) * Math.sin(b.dec * DEG) + Math.cos(a.dec * DEG) * Math.cos(b.dec * DEG) * Math.cos((a.ra - b.ra) * 15 * DEG);
  return Math.acos(Math.max(-1, Math.min(1, cos))) / DEG <= radius;
}

/** The first `limit` entries of a list already in order, leaving out one that shows what a better one does. */
export function onePerPatch<T>(ordered: Iterable<T>, limit: number, entryOf: (item: T) => DsoEntry): T[] {
  const out: T[] = [];
  for (const item of ordered) {
    if (out.length >= limit) break;
    if (!out.some(kept => samePatch(entryOf(item), entryOf(kept)))) out.push(item);
  }
  return out;
}

export interface BestRanking {
  byId: Map<string, BestResult>;
  /** Best tonight, best first. */
  order: DsoEntry[];
  telescope: BestTelescope;
  settings: BestSettings;
  complete: boolean;
}

/** Higher raw score first, then the id, so equal scores never swap places between two requests. */
export const byRaw = (a: { entry: { id: string }; r: { raw: number } }, b: { entry: { id: string }; r: { raw: number } }): number =>
  b.r.raw - a.r.raw || (a.entry.id < b.entry.id ? -1 : 1);

const MEMO_MS = 30_000;
const MEMO_MAX = 8;
const memo = new Map<string, { at: number; value: Promise<BestRanking> }>();

/** Kept for half a minute, so the lists of one page share one ranking. */
export function rankTonight(asked: RankInput): Promise<BestRanking> {
  const at = Date.now();
  // Rounded and resolved, so requests that differ in nothing that shows share one answer.
  const round = (n: number) => Math.round(n * 100) / 100;
  const i: RankInput = {
    ...asked,
    site: { ...asked.site, minAlt: Math.min(90, Math.max(0, Math.round(asked.site.minAlt))) },
    telescopeId: bestTelescope(asked.telescopeId).id,
    fov: asked.fov ? { widthDeg: round(asked.fov.widthDeg), heightDeg: round(asked.fov.heightDeg) } : asked.fov,
  };
  const key = JSON.stringify([
    i.userId, getBestSettings(i.userId), i.site, i.savedSite?.minAlt ?? null, +i.start, +i.end, i.telescopeId ?? null, i.configId ?? null,
    i.fov ?? null, i.narrowbandCapable ?? null, i.now !== undefined,
  ]);
  const hit = memo.get(key);
  if (hit && at - hit.at < MEMO_MS) return hit.value;
  for (const [k, v] of memo) if (at - v.at >= MEMO_MS) memo.delete(k);
  while (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value!);
  const value = workOutRanking(i);
  memo.set(key, { at, value });
  // One worked out before everything was known is not kept: the next list may have it.
  value.then(r => { if (!r.complete) memo.delete(key); }, () => memo.delete(key));
  return value;
}

export function forgetRankings(): void {
  memo.clear();
}

async function workOutRanking(i: RankInput): Promise<BestRanking> {
  const ranker = await createRanker(i);
  const scored: { entry: DsoEntry; r: ScoredTarget }[] = [];
  const catalog = getPlannerCatalog();
  for (let k = 0; k < catalog.length; k++) {
    if (k > 0 && k % 100 === 0) await new Promise<void>(done => setImmediate(done));
    const r = ranker.score(catalog[k]!);
    if (r) scored.push({ entry: catalog[k]!, r });
  }
  scored.sort(byRaw);
  const nowRank = new Map(scored.filter(s => s.r.nowScore !== null)
    .sort((a, b) => b.r.nowScore! - a.r.nowScore! || byRaw(a, b)).map((s, n) => [s.entry.id, n + 1]));
  const byId = new Map(scored.map(({ entry, r }, n): [string, BestResult] => {
    const shown: BestResult & { raw?: number } = { ...r, rank: n + 1, nowRank: nowRank.get(entry.id) ?? null };
    delete shown.raw;
    return [entry.id, shown];
  }));
  return { byId, order: scored.map(s => s.entry), telescope: ranker.telescope, settings: ranker.settings, complete: ranker.complete };
}
