/**
 * The plan the telescope is running, read the way the Planner reads one of ours: each target with where it stands (done, imaging now, up
 * next, skipped), its slot on the telescope's clock, what was captured, and how high it is right now. The firmware reports a plan from
 * any source, including one made in the Seestar app, so this reads only fields the firmware itself writes.
 */
import { altAz } from '../../astroCalc.js';
import { getCatalogEntry, resolveCatalogId } from '../../catalogLookup.js';

export type PlanTargetStatus = 'done' | 'now' | 'next' | 'skipped';

export interface PlanTargetView {
  /** Position in the plan, from 0. */
  index: number;
  name: string;
  /** The catalog id, for the picture, or null when the name is not one the catalog knows. */
  objectId: string | null;
  status: PlanTargetStatus;
  /** The firmware's own word for it (complete, working, ...), for anything this does not map. */
  firmwareState: string | null;
  lightPollutionFilter: boolean;
  /** Minutes after the telescope's local midnight of the plan's date. Past 1440 is after midnight. */
  startMinute: number | null;
  durationMinutes: number | null;
  /** Frames in the stacked file the telescope saved for this target, read from its name, or null. */
  stackedFrames: number | null;
  /** Seconds of exposure the telescope reports for this target, or null. */
  integrationSeconds: number | null;
  /** How high it is now, degrees, or null without a site position. */
  altitudeNow: number | null;
  /** Higher in ten minutes than now. */
  rising: boolean | null;
}

export interface PlanView {
  name: string | null;
  /** The telescope's local date, yyyy.MM.dd. */
  date: string | null;
  autofocus: boolean;
  goHomeWhenDone: boolean;
  targets: PlanTargetView[];
  /** Index of the target being imaged, or null. */
  currentIndex: number | null;
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** The catalog id for a name as the telescope writes it ("M 45", "SH2-157"): the catalog keys have no space, and match without case. */
const catalogIdFor = (...names: Array<string | null>): string | null => {
  for (const name of names) {
    if (!name) continue;
    const byId = getCatalogEntry(name.replace(/\s+/g, ''));
    if (byId) return byId.id;
    // A plan made from the Planner names its blocks the way people do ("Tadpoles Nebula", "Tiger's Eye Galaxy"), which is a common name and
    // not an id; without this only the targets named by number got a picture.
    const resolved = resolveCatalogId(name);
    const byName = resolved !== name ? getCatalogEntry(resolved) : undefined;
    if (byName) return byName.id;
  }
  return null;
};

function statusOf(state: string | null, skipped: boolean): PlanTargetStatus {
  if (skipped) return 'skipped';
  if (state === 'complete') return 'done';
  if (state === 'working') return 'now';
  return 'next';
}

/** The frame count in the telescope's stacked file name, `Stacked_238_SH2-157_10.0s_IRCUT_...fit`. The last file is the newest stack. */
function framesFromFiles(outputFile: unknown): number | null {
  const files = (outputFile as { files?: unknown } | null | undefined)?.files;
  if (!Array.isArray(files)) return null;
  for (let i = files.length - 1; i >= 0; i--) {
    const name = text((files[i] as { name?: unknown } | null)?.name);
    const match = name ? /^Stacked_(\d+)_/.exec(name) : null;
    if (match) return Number(match[1]);
  }
  return null;
}

/** Builds the view from the firmware's copy of the plan (`ViewPlan.plan`). Anything that is not shaped like a plan gives no targets. */
export function describeFirmwarePlan(plan: unknown, site: { latitude: number | null; longitude: number | null }, now: Date = new Date()): PlanView {
  const p = (plan && typeof plan === 'object' ? plan : {}) as Record<string, unknown>;
  const list = Array.isArray(p.list) ? p.list : [];
  const later = new Date(now.getTime() + 10 * 60_000);
  const targets: PlanTargetView[] = list.map((raw, index) => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const name = text(item.alias_name) ?? text(item.target_name) ?? '-';
    const position = Array.isArray(item.target_ra_dec) ? item.target_ra_dec : [];
    const ra = num(position[0]);
    const dec = num(position[1]);
    const canPlace = ra !== null && dec !== null && site.latitude !== null && site.longitude !== null;
    const altNow = canPlace ? altAz(ra, dec, site.latitude as number, site.longitude as number, now).alt : null;
    const altLater = canPlace ? altAz(ra, dec, site.latitude as number, site.longitude as number, later).alt : null;
    const state = text(item.state);
    const stackSeconds = num(item.stack_total_sec);
    const lapseMs = num(item.lapse_ms);
    return {
      index,
      name,
      objectId: catalogIdFor(name, text(item.target_name)),
      status: statusOf(state, item.skip === true),
      firmwareState: state,
      lightPollutionFilter: item.lp_filter === true,
      startMinute: num(item.start_min),
      durationMinutes: num(item.duration_min),
      stackedFrames: framesFromFiles(item.output_file),
      integrationSeconds: stackSeconds ?? (state === 'complete' && lapseMs !== null ? Math.round(lapseMs / 1000) : null),
      altitudeNow: altNow === null ? null : Math.round(altNow * 10) / 10,
      rising: altNow !== null && altLater !== null ? altLater > altNow : null,
    };
  });
  const current = targets.find(t => t.status === 'now');
  return {
    name: text(p.plan_name),
    date: text(p.update_time_seestar),
    autofocus: p.plan_target_af === true,
    goHomeWhenDone: p.viewplan_gohome === true,
    targets,
    currentIndex: current ? current.index : null,
  };
}
