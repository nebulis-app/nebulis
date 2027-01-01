/**
 * The words a finished picture needs on AstroBin and on Reddit's r/astrophotography, put together from the library.
 * Pure: the guide (`PublishGuide.tsx`) fetches the facts and shows these, and the person can change every one.
 *
 * Reddit's rules: https://r-astrophotography.gitbook.io/r-astrophotography-wiki (rule 4 titles, rule 5 details).
 * AstroBin's acquisition import: https://welcome.astrobin.com/importing-acquisitions-from-csv
 */
import { formatDuration } from './captureMetrics';

/** One filter on one night, as the library counted it. `filter: null` is a color camera or a frame with no FILTER. */
export interface PublishNight {
  date: string;
  filter: string | null;
  frames: number;
  exposureSec: number;
}

export interface PublishGear {
  telescope: string[];
  reducer: string[];
  camera: string[];
  mount: string[];
  filters: string[];
  accessories: string[];
  /** What drove the night, e.g. "ASIAIR". */
  control: string[];
}

export interface PublishFacts {
  name: string;
  /** The catalog number, when it is not already the name. */
  catalogId: string;
  nights: PublishNight[];
  gear: PublishGear;
  /** What the processing record says, e.g. "PixInsight: Script > PixelMath". Empty when nothing is known. */
  processing: string;
  software: string;
  /** Frame filter name → what to call it in the details: the gear filter it is linked to in the rig settings, else the
   *  name itself (usePublishFacts.filterLabelsOf). Missing: the frame names. */
  filterLabels?: Record<string, string>;
}

export const EMPTY_GEAR: PublishGear = { telescope: [], reducer: [], camera: [], mount: [], filters: [], accessories: [], control: [] };

const sum = (nights: PublishNight[], key: 'frames' | 'exposureSec') => nights.reduce((n, x) => n + x[key], 0);

/** "4h 30m", the way the subreddit writes it. */
export const integrationText = (sec: number) => formatDuration(sec).replace(/\s+/g, ' ');

/** Frames with no filter (a color camera, or no FILTER keyword). */
export const NO_FILTER = 'No filter';

/** The filters in the order they were first shot. */
export function filterNames(nights: PublishNight[]): string[] {
  const seen: string[] = [];
  for (const n of nights) {
    const name = n.filter ?? NO_FILTER;
    if (!seen.includes(name)) seen.push(name);
  }
  return seen;
}

/** The lines a filter's name says it passes, in order: "Askar ColourMagic D1 (Ha+Oiii)" → Ha, OIII. */
export function filterLines(name: string): string[] {
  const LINES: Record<string, string> = {
    ha: 'Ha', halpha: 'Ha', 'hα': 'Ha', hb: 'Hb', hbeta: 'Hb', 'hβ': 'Hb', oiii: 'OIII', o3: 'OIII', sii: 'SII', s2: 'SII', nii: 'NII', n2: 'NII',
  };
  const out: string[] = [];
  for (const token of name.toLowerCase().replace(/h[-\s]alpha/g, 'halpha').replace(/h[-\s]beta/g, 'hbeta').split(/[^a-z0-9αβ]+/)) {
    const line = LINES[token];
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

/**
 * A filter as a title names it: its frame name ("Ha", "L", "D1"), or, for a filter linked to gear that says it passes
 * several lines, those lines ("Ha+OIII"), short enough for rule 4 and clearer than the camera's "H".
 */
export function titleFilterName(frameName: string, label?: string): string {
  const lines = label && label !== frameName ? filterLines(label) : [];
  return lines.length >= 2 ? lines.join('+') : frameName;
}

/**
 * "Pleiades (M45) – Ha/OIII, 4h 30m": the object first, then what rule 4 encourages (the filters, the integration).
 * Frames with no filter add nothing: the camera type is among what the rule discourages.
 */
export function redditTitle(facts: Pick<PublishFacts, 'name' | 'catalogId' | 'nights' | 'filterLabels'>): string {
  const object = facts.catalogId && facts.catalogId !== facts.name ? `${facts.name} (${facts.catalogId})` : facts.name;
  const filters = [...new Set(filterNames(facts.nights.filter(n => n.filter)).map(f => titleFilterName(f, facts.filterLabels?.[f])))];
  const total = sum(facts.nights, 'exposureSec');
  const extra = [filters.length && filters.length <= 4 ? filters.join('/') : '', total > 0 ? integrationText(total) : ''].filter(Boolean);
  return extra.length ? `${object} – ${extra.join(', ')}` : object;
}

/** Words the subreddit's filter removes, or that rule 4 asks to keep out of a title. */
const FILTERED = ['single exposure', 'first attempt', 'first try', 'year old', 'first light', 'another', 'shit', 'bad', 'crappy', 'my first'];

export type TitleCheck = 'object' | 'gear' | 'words' | 'shout' | 'length';

/** What is wrong with a title for r/astrophotography; an empty list when nothing is. */
export function titleProblems(title: string, facts: Pick<PublishFacts, 'name' | 'catalogId' | 'gear'>): TitleCheck[] {
  const t = title.toLowerCase();
  const problems: TitleCheck[] = [];
  const loose = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
  const names = [facts.name, facts.catalogId].filter(Boolean).map(loose);
  if (!names.some(n => loose(title).includes(n))) problems.push('object');
  // Any gear the library knows by name, or the usual giveaways of a gear list.
  const gearWords = Object.values(facts.gear).flat().flatMap(g => g.split(/\s+/)).filter(w => w.length >= 4 && /\d/.test(w));
  if (gearWords.some(w => t.includes(w.toLowerCase())) || /\b\d+\s?mm\b|\bf\/\d|\bzwo\b|\basi\d|\bseestar\b|\bdwarf\b|\bbortle\b/.test(t)) problems.push('gear');
  if (FILTERED.some(w => t.includes(w))) problems.push('words');
  if (title.includes('!') || /\p{Extended_Pictographic}/u.test(title)) problems.push('shout');
  if (title.length > 300) problems.push('length');
  return problems;
}

const line = (label: string, values: string[]) => (values.length ? [`- ${label}: ${values.join(', ')}`] : []);

/** "Ha: 120 × 60 s (2h)" for each filter, over the nights given; without the name when nothing was filtered. A filter is
 *  called by its label (`labels`, the gear it is linked to) when there is one. */
export function subsByFilter(nights: PublishNight[], labels?: Record<string, string>): string[] {
  const names = filterNames(nights);
  return names.map(name => {
    const mine = nights.filter(n => (n.filter ?? NO_FILTER) === name);
    const frames = sum(mine, 'frames');
    const total = sum(mine, 'exposureSec');
    const each = frames ? Math.round((total / frames) * 10) / 10 : 0;
    const subs = `${frames} × ${each} s (${integrationText(total)})`;
    return names.length === 1 && name === NO_FILTER ? subs : `${labels?.[name] ?? name}: ${subs}`;
  });
}

const dayText = (date: string, year: boolean) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
};

/** The nights as "Dec 12, Dec 15 and Dec 16, 2026", the year once when they share it. */
export function nightsText(nights: PublishNight[]): string {
  const dates = [...new Set(nights.map(n => n.date))].sort();
  if (!dates.length) return '';
  const oneYear = new Set(dates.map(d => d.slice(0, 4))).size === 1;
  const words = dates.map(d => dayText(d, !oneYear));
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return oneYear ? `${list}, ${dates[0].slice(0, 4)}` : list;
}

/**
 * Rule 5's top-level comment: the gear, the subs, the control software, then how it was processed. In English, the
 * subreddit's language. A processing line Nebulis cannot fill is left for the person, marked so it is not forgotten.
 */
export function redditComment(facts: PublishFacts): string {
  const g = facts.gear;
  const total = sum(facts.nights, 'exposureSec');
  const nightCount = new Set(facts.nights.map(n => n.date)).size;
  const acquisition = [
    ...line('Telescope', [...g.telescope, ...g.reducer.map(r => `${r} reducer`)]),
    ...line('Camera', g.camera),
    ...line('Mount', g.mount),
    ...line('Filters', g.filters),
    ...line('Accessories', g.accessories),
    ...line('Control', g.control),
    ...(facts.nights.length ? [`- Subs: ${subsByFilter(facts.nights, facts.filterLabels).join('; ')}`] : []),
    ...(total > 0 ? [`- Total integration: ${integrationText(total)} over ${nightCount} night${nightCount === 1 ? '' : 's'} (${nightsText(facts.nights)})`] : []),
  ];
  const processing = processingLines(facts.processing).length
    ? processingLines(facts.processing).map(l => `- ${l}`)
    : ['- [Describe your processing: the programs and the main steps in each, e.g. stacking, gradient removal, color calibration, noise reduction, stretch]'];
  return ['**Acquisition**', '', ...acquisition, '', '**Processing**', '', ...processing].join('\n');
}

/** The processing notes as list items: one per line, a list marker the notes already carry left out. */
export function processingLines(processing: string): string[] {
  return processing.split('\n').map(l => l.trim().replace(/^[-*•]\s+/, '')).filter(Boolean);
}

/** True when the processing line is too thin for rule 5 ("Processed in Photoshop is not enough"). */
export function processingTooShort(processing: string): boolean {
  const steps = processing.split(/[>,;\n]|\bthen\b/).map(s => s.trim()).filter(s => s.length > 2);
  return steps.length < 3;
}

/** AstroBin's description box: the same facts, without the Markdown headings Reddit wants. */
export function astrobinDescription(facts: PublishFacts): string {
  return redditComment(facts).replace(/\*\*/g, '');
}

/**
 * AstroBin's acquisition CSV: one line per night and filter (and exposure, when the stacking plan is known). AstroBin
 * wants its own number for a filter (from the address of the filter's page in its equipment database); a filter
 * without one is left empty, which AstroBin ignores. With `details`, the optional columns Nebulis knows are filled:
 * binning, gain, sensor temperature, the calibration frames matched, Bortle, seeing (FWHM in arcseconds) and the air
 * temperature. Mean SQM is left out: AstroBin wants it measured with a meter, which Nebulis does not have.
 */
export function astrobinCsv(nights: PublishNight[], filterIds: Record<string, string>, details?: AcquisitionDetails | null): string {
  const idOf = (filter: string | null) => {
    const id = filter ? (filterIds[filter] ?? '').trim() : '';
    return /^\d+$/.test(id) ? id : '';
  };
  const dates = new Set(nights.map(n => n.date));
  const groups = (details?.groups ?? []).filter(g => dates.has(g.date) && g.frames > 0 && g.durationSec > 0);
  // The stacking plan's groups (one per night, filter and exposure, with the calibration it matched); a night and
  // filter the plan does not have keeps its line from the integration.
  const planned = new Set(groups.map(g => `${g.date}|${g.filter ?? ''}`));
  const base: AcquisitionGroup[] = [...groups, ...nights.filter(n => n.frames > 0 && !planned.has(`${n.date}|${n.filter ?? ''}`)).map(n => ({
    date: n.date, filter: n.filter, frames: n.frames, durationSec: n.exposureSec / n.frames,
    gain: null, binning: null, sensorTempC: null, darks: null, flats: null, flatDarks: null, bias: null,
  }))];
  // The plan splits a night by mosaic panel or camera angle: AstroBin wants one line per night, filter and settings,
  // so those are added up. Their calibration is one set each: the largest count stands for it, not their sum.
  const merged = new Map<string, AcquisitionGroup>();
  for (const g of base) {
    const key = [g.date, g.filter ?? '', g.durationSec, g.gain ?? '', g.binning ?? '', g.sensorTempC === null ? '' : Math.round(g.sensorTempC)].join('|');
    const had = merged.get(key);
    const most = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));
    merged.set(key, had ? {
      ...had, frames: had.frames + g.frames,
      darks: most(had.darks, g.darks), flats: most(had.flats, g.flats), flatDarks: most(had.flatDarks, g.flatDarks), bias: most(had.bias, g.bias),
    } : g);
  }
  const rows = [...merged.values()].sort((a, b) => a.date.localeCompare(b.date) || (a.filter ?? '').localeCompare(b.filter ?? '') || a.durationSec - b.durationSec)
    .map(g => {
      const night = details?.perNight[g.date];
      const row: Record<AstrobinColumn, string> = {
        date: g.date,
        filter: idOf(g.filter),
        number: String(Math.round(g.frames)),
        duration: decimal(g.durationSec, 4, 0.0001, 999_999.9999),
        binning: g.binning !== null && [1, 2, 3, 4].includes(g.binning) ? String(g.binning) : '',
        gain: g.gain !== null && Number.isFinite(g.gain) ? decimal(g.gain, 2) : '',
        sensorCooling: whole(g.sensorTempC, -274, 100),
        darks: whole(g.darks, 0),
        flats: whole(g.flats, 0),
        flatDarks: whole(g.flatDarks, 0),
        bias: whole(g.bias, 0),
        bortle: whole(details?.bortle ?? null, 1, 9),
        meanFwhm: night?.fwhmArcsec ? decimal(night.fwhmArcsec, 2, 0.01) : '',
        temperature: night?.temperatureC !== null && night?.temperatureC !== undefined ? decimal(night.temperatureC, 2, -88, 58) : '',
      };
      return row;
    });
  // AstroBin ignores a column it does not know and an empty value: only the optional columns with a value go in.
  const columns = ASTROBIN_COLUMNS.filter(c => REQUIRED_COLUMNS.includes(c) || rows.some(r => r[c] !== ''));
  return [columns.join(','), ...rows.map(r => columns.map(c => r[c]).join(','))].join('\n') + '\n';
}

/**
 * The nights as the stacking plan counts them: the frames kept, so the description, the Reddit comment and the CSV
 * give the same subs as a stack would use. A night or filter the plan does not have keeps the integration's count.
 */
export function keptNights(groups: AcquisitionGroup[], nights: PublishNight[]): PublishNight[] {
  const byKey = new Map<string, PublishNight>();
  for (const g of groups) {
    if (g.frames <= 0 || g.durationSec <= 0) continue;
    const key = `${g.date}|${g.filter ?? ''}`;
    const had = byKey.get(key) ?? { date: g.date, filter: g.filter, frames: 0, exposureSec: 0 };
    byKey.set(key, { ...had, frames: had.frames + g.frames, exposureSec: had.exposureSec + g.frames * g.durationSec });
  }
  const planned = new Set(groups.map(g => `${g.date}|${g.filter ?? ''}`));
  return [...byKey.values(), ...nights.filter(n => !planned.has(`${n.date}|${n.filter ?? ''}`))]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.filter ?? '').localeCompare(b.filter ?? ''));
}

/** One night, filter and exposure as the stacking plan has it: what AstroBin's optional columns are made of. */
export interface AcquisitionGroup {
  date: string;
  filter: string | null;
  frames: number;
  durationSec: number;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  darks: number | null;
  flats: number | null;
  flatDarks: number | null;
  bias: number | null;
}

/** What is known of each night beyond the frames: seeing from Frame Analysis, the air temperature. */
export interface AcquisitionNight {
  fwhmArcsec: number | null;
  temperatureC: number | null;
}

export interface AcquisitionDetails {
  groups: AcquisitionGroup[];
  perNight: Record<string, AcquisitionNight>;
  /** The sky's Bortle class where the frames were shot; null when unknown or not the person's own site. */
  bortle: number | null;
}

/** AstroBin's long-exposure columns (welcome.astrobin.com/importing-acquisitions-from-csv), in a fixed order. */
const ASTROBIN_COLUMNS = ['date', 'filter', 'number', 'duration', 'binning', 'gain', 'sensorCooling', 'darks', 'flats', 'flatDarks', 'bias', 'bortle', 'meanFwhm', 'temperature'] as const;
type AstrobinColumn = typeof ASTROBIN_COLUMNS[number];
const REQUIRED_COLUMNS: readonly AstrobinColumn[] = ['date', 'filter', 'number', 'duration'];

/** A number with at most `places` decimals and no trailing zeros, kept within AstroBin's bounds ('' outside them). */
function decimal(v: number, places: number, min = -Infinity, max = Infinity): string {
  if (!Number.isFinite(v)) return '';
  const r = Math.round(v * 10 ** places) / 10 ** places;
  return r < min || r > max ? '' : String(r);
}

function whole(v: number | null, min: number, max = Infinity): string {
  if (v === null || !Number.isFinite(v)) return '';
  const r = Math.round(v);
  return r < min || r > max ? '' : String(r);
}

/** The filters that would go out empty in the CSV. */
export const filtersWithoutId = (nights: PublishNight[], filterIds: Record<string, string>) =>
  filterNames(nights.filter(n => n.filter)).filter(f => !/^\d+$/.test((filterIds[f] ?? '').trim()));

/**
 * The address of one picture on AstroBin, the only outside link the subreddit allows (rule 1): not a gallery, a
 * profile or a search. Old (`astrobin.com/abc123/`) and new (`app.astrobin.com/i/abc123`) forms both count.
 */
export function isAstrobinImageUrl(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return false; }
  if (url.protocol !== 'https:' || !/^(www\.|app\.)?astrobin\.com$/.test(url.hostname)) return false;
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname.startsWith('app.')) return parts.length === 2 && parts[0] === 'i' && /^[a-z0-9]+$/i.test(parts[1]);
  return parts.length >= 1 && parts.length <= 2 && /^[a-z0-9]{4,}$/i.test(parts[0]) && !['users', 'u', 'search', 'iotd', 'forum', 'equipment', 'explore'].includes(parts[0]);
}

/** Reddit's new-post page with the title, and the AstroBin link when there is one, already filled in. */
export function redditSubmitUrl(title: string, astrobinUrl?: string): string {
  const q = new URLSearchParams({ title });
  if (astrobinUrl && isAstrobinImageUrl(astrobinUrl)) q.set('url', astrobinUrl.trim());
  return `https://www.reddit.com/r/astrophotography/submit?${q.toString()}`;
}

/** The address of one Reddit post: …/r/<sub>/comments/<id>/…, a share link …/r/<sub>/s/<id>, or redd.it/<id>. */
export function isRedditPostUrl(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return false; }
  if (url.protocol !== 'https:') return false;
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'redd.it') return parts.length === 1 && /^[a-z0-9]+$/i.test(parts[0]);
  if (!/^((www|old|new|np)\.)?reddit\.com$/.test(url.hostname)) return false;
  return parts.length >= 4 && parts[0] === 'r' && (parts[2] === 'comments' || parts[2] === 's') && /^[a-z0-9]+$/i.test(parts[3]);
}

/** Rented time on a remote observatory is fine; data bought ready-made from a service is not the poster's own (rule 3). */
export const looksLikeService = (telescopes: string[]) => telescopes.some(t => /telescope\.live|itelescope|chilescope|one ?click/i.test(t));
