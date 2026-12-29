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

/**
 * "Pleiades (M45) – Ha/OIII, 4h 30m": the object first, then what rule 4 encourages (the filters, the integration).
 * Frames with no filter add nothing: the camera type is among what the rule discourages.
 */
export function redditTitle(facts: Pick<PublishFacts, 'name' | 'catalogId' | 'nights'>): string {
  const object = facts.catalogId && facts.catalogId !== facts.name ? `${facts.name} (${facts.catalogId})` : facts.name;
  const filters = filterNames(facts.nights.filter(n => n.filter));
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

/** "Ha: 120 × 60 s (2h)" for each filter, over the nights given; without the name when nothing was filtered. */
export function subsByFilter(nights: PublishNight[]): string[] {
  const names = filterNames(nights);
  return names.map(name => {
    const mine = nights.filter(n => (n.filter ?? NO_FILTER) === name);
    const frames = sum(mine, 'frames');
    const total = sum(mine, 'exposureSec');
    const each = frames ? Math.round((total / frames) * 10) / 10 : 0;
    const subs = `${frames} × ${each} s (${integrationText(total)})`;
    return names.length === 1 && name === NO_FILTER ? subs : `${name}: ${subs}`;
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
    ...(facts.nights.length ? [`- Subs: ${subsByFilter(facts.nights).join('; ')}`] : []),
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
 * AstroBin's acquisition CSV: one line per night and filter. AstroBin wants its own number for a filter (from the
 * address of the filter's page in its equipment database); a filter without one is left empty, which AstroBin ignores.
 */
export function astrobinCsv(nights: PublishNight[], filterIds: Record<string, string>): string {
  const rows = [...nights]
    .filter(n => n.frames > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.filter ?? '').localeCompare(b.filter ?? ''))
    .map(n => {
      const id = n.filter ? (filterIds[n.filter] ?? '').trim() : '';
      const duration = Math.round((n.exposureSec / n.frames) * 10_000) / 10_000;
      return [n.date, /^\d+$/.test(id) ? id : '', String(n.frames), String(duration)].join(',');
    });
  return ['date,filter,number,duration', ...rows].join('\n') + '\n';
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

/** Rented time on a remote observatory is fine; data bought ready-made from a service is not the poster's own (rule 3). */
export const looksLikeService = (telescopes: string[]) => telescopes.some(t => /telescope\.live|itelescope|chilescope|one ?click/i.test(t));
