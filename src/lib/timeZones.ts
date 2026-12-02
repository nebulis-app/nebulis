/** IANA time zones as the browser knows them, for pickers and defaults. */

/** Every IANA zone this browser lists. Empty when the browser cannot list them. It leaves out UTC. */
export function knownTimeZones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return [];
  }
}

/** This browser's own zone, or '' when it cannot tell. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return '';
  }
}

/** Whether `zone` can be used here. Not "is it on the list": the list has neither UTC nor the newer spellings. */
export function isKnownTimeZone(zone: string): boolean {
  if (zone.trim() === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Renamed zones: browsers differ on which spelling they list. */
const RENAMED: [string, string][] = [
  ['Asia/Calcutta', 'Asia/Kolkata'],
  ['Asia/Katmandu', 'Asia/Kathmandu'],
  ['Asia/Rangoon', 'Asia/Yangon'],
  ['Asia/Saigon', 'Asia/Ho_Chi_Minh'],
  ['Europe/Kiev', 'Europe/Kyiv'],
  ['America/Godthab', 'America/Nuuk'],
  ['Atlantic/Faeroe', 'Atlantic/Faroe'],
];

function otherSpelling(zone: string): string | null {
  for (const [older, newer] of RENAMED) {
    if (zone === older) return newer;
    if (zone === newer) return older;
  }
  return null;
}

const offsetFormats = new Map<string, Intl.DateTimeFormat>();

/** Minutes east of UTC for `zone` at the instant `at`. 0 for a zone the browser does not know. */
export function utcOffsetMinutes(zone: string, at: Date): number {
  let format = offsetFormats.get(zone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
    } catch {
      return 0;
    }
    offsetFormats.set(zone, format);
  }
  const name = format.formatToParts(at).find(p => p.type === 'timeZoneName')?.value ?? '';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

export function formatUtcOffset(minutes: number): string {
  const sign = minutes < 0 ? '−' : '+';
  const abs = Math.abs(minutes);
  const rest = abs % 60;
  return `UTC${sign}${Math.floor(abs / 60)}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
}

const DAY_MS = 86_400_000;

/** The first instant in the year after `from` at which the zone's offset changes, or null when it does not. */
export function nextOffsetChange(zone: string, from: Date): { at: Date; offsetMinutes: number } | null {
  const now = utcOffsetMinutes(zone, from);
  // A week at a time is short enough: no zone changes twice within one.
  const step = 7 * DAY_MS;
  for (let t = from.getTime() + step; t <= from.getTime() + 53 * step; t += step) {
    if (utcOffsetMinutes(zone, new Date(t)) === now) continue;
    let lo = t - step;
    let hi = t;
    while (hi - lo > 60_000) {
      const mid = Math.floor((lo + hi) / 120_000) * 60_000;
      if (utcOffsetMinutes(zone, new Date(mid)) === now) lo = mid;
      else hi = mid;
    }
    return { at: new Date(hi), offsetMinutes: utcOffsetMinutes(zone, new Date(hi)) };
  }
  return null;
}

export interface TimeZoneChoice {
  zone: string;
  offsetMinutes: number;
}

/**
 * What a picker offers: the browser's zone and UTC first, then every other zone by name. The saved value is
 * always on the list, even when the browser spells it differently or does not list it at all.
 */
export function timeZoneChoices({ browserZone, value, now }: { browserZone: string; value: string; now: Date }): TimeZoneChoice[] {
  const zones = new Set(knownTimeZones());
  const pinned = [browserZone, 'UTC'].filter((z, i, all) => isKnownTimeZone(z) && all.indexOf(z) === i);
  // The saved spelling wins over the browser's, then the pinned ones.
  for (const zone of [...pinned, value]) {
    if (!isKnownTimeZone(zone)) continue;
    const twin = otherSpelling(zone);
    if (twin) zones.delete(twin);
    zones.add(zone);
  }
  for (const zone of pinned) zones.delete(zone);
  const savedTwin = otherSpelling(value);
  const top = pinned.map(zone => (zone === savedTwin ? value : zone));
  if (savedTwin) zones.delete(savedTwin);
  const rest = [...zones].filter(zone => !top.includes(zone)).sort((a, b) => a.localeCompare(b, 'en'));
  return [...top, ...rest].map(zone => ({ zone, offsetMinutes: utcOffsetMinutes(zone, now) }));
}

const plain = (text: string) => text.toLowerCase().replace(/[_/]/g, ' ').replace(/−/g, '-');

/** "-6", "+5:30", "utc-3" or "gmt+1". */
const OFFSET_QUERY = /^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::(\d{2}))?$/;

/** The choices that match a search by city or region, or by offset. */
export function matchTimeZones(choices: TimeZoneChoice[], query: string): TimeZoneChoice[] {
  const q = query.trim().toLowerCase().replace(/−/g, '-');
  if (q === '') return choices;
  const offset = OFFSET_QUERY.exec(q);
  if (offset) {
    const [, sign, hours, minutes] = offset;
    return choices.filter(({ offsetMinutes }) => {
      const abs = Math.abs(offsetMinutes);
      if (sign === '-' ? offsetMinutes >= 0 : offsetMinutes < 0) return false;
      return Math.floor(abs / 60) === Number(hours) && (minutes === undefined || abs % 60 === Number(minutes));
    });
  }
  const words = plain(q).split(/\s+/).filter(Boolean);
  return choices.filter(({ zone }) => {
    const names = plain(`${zone} ${otherSpelling(zone) ?? ''}`);
    return words.every(word => names.includes(word));
  });
}
