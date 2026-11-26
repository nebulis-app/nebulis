/**
 * Alerts: shapes shared by the store, the delivery and the routes.
 *
 * An alert is an event Nebulis noticed on its own (an import finished, a clear
 * night is coming) sent to one or more channels the admin set up: a generic
 * JSON webhook, an ntfy topic, a Discord or a Slack incoming webhook.
 */

export const ALERT_CHANNEL_KINDS = ['webhook', 'ntfy', 'discord', 'slack'] as const;
export type AlertChannelKind = (typeof ALERT_CHANNEL_KINDS)[number];

/** Events a channel can subscribe to. `test` is not subscribable: it goes to
 *  the one channel being tested. */
export const ALERT_EVENTS = ['import.finished', 'import.failed', 'night.clear', 'night.dew', 'imaging.stalled', 'storage.low', 'battery.low', 'frames.dropping', 'clouds.arriving', 'update.available', 'iss.pass', 'iss.transit'] as const;
export type AlertEventType = (typeof ALERT_EVENTS)[number];

export const ALERT_LANGUAGES = ['en', 'fr', 'de', 'es', 'nl'] as const;
export type AlertLanguage = (typeof ALERT_LANGUAGES)[number];

export interface AlertChannel {
  id: string;
  name: string;
  kind: AlertChannelKind;
  url: string;
  /** HMAC-SHA256 signing secret for the generic webhook; null when unset. */
  secret: string | null;
  events: AlertEventType[];
  /** Optional lines of the clear-night alert, chosen for this channel. */
  details: AlertDetails;
  enabled: boolean;
  createdAt: string;
  lastSentAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  lastError: string | null;
}

/** An iPhone that gets alerts as push notifications, through the Nebulis push relay. */
export interface AlertDevice {
  /** Derived from the device token, so a phone registering again is the same row. */
  id: string;
  name: string;
  apnsEnv: 'production' | 'sandbox';
  /** Apple's device token, and the credential the relay gave for it. Never sent to a browser. */
  token: string;
  credential: string;
  /** Language of its messages; null follows the alert options. */
  language: AlertLanguage | null;
  events: AlertEventType[];
  /** Optional lines of the clear-night alert, chosen for this phone. */
  details: AlertDetails;
  enabled: boolean;
  createdAt: string;
  lastSentAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  lastError: string | null;
}

/** What a newly registered phone is subscribed to: everything worth a buzz, but not update notices. */
export const DEFAULT_DEVICE_EVENTS: AlertEventType[] = ['night.clear', 'import.finished', 'import.failed'];

/** Event data, by type. Times are ISO strings. */
export interface ImportAlertData {
  source: 'telescope' | 'folder' | 'subframe';
  telescopeName: string | null;
  newFiles: number;
  objects: { objectId: string; name: string; isNew: boolean }[];
  sessions: { objectId: string; objectName: string; date: string }[];
  manual: boolean;
  error: string | null;
}

/** Whether the dark hours are likely to dew over: the temperature closing in on the dew point. */
export interface DewForecast {
  /** `none`: the air stays well above the dew point. `possible`: within about 3 °C. `likely`: within about 1.5 °C. */
  level: 'none' | 'possible' | 'likely';
  /** When the air first gets that close, for `possible` and `likely`. */
  from: string | null;
  /** The coldest hour of the dark window, in °C (the forecast's own unit). */
  lowTempC: number | null;
}

/** What is planned for tonight in the planner. */
export interface TonightPlan {
  /** Distinct objects in order of their first block, skipped blocks left out. */
  objects: string[];
  blocks: number;
}

export interface ClearNightAlertData {
  siteName: string;
  /** Observing night, YYYY-MM-DD (the evening's date). */
  night: string;
  timeZone: string;
  /** Hours of dark sky under the cloud limit. */
  clearHours: number;
  darkHours: number;
  /** Longest clear stretch. */
  longestStart: string;
  longestEnd: string;
  maxCloudCover: number;
  /** Mean 7Timer seeing (1 best – 5) over the clear hours, when known. */
  seeing: number | null;
  moonIllumination: number;
  /** Clear hours with the Moon below the horizon. */
  moonDownHours: number;
  moonRise: string | null;
  moonSet: string | null;
  /** Always worked out; whether the alert says it is the person's choice (`AlertDetails`). Absent on alerts made before this existed. */
  dew?: DewForecast | null;
  plan?: TonightPlan | null;
}

/** A dew warning: sent ahead of the hour the air is forecast to get close to its dew point. */
export interface DewAlertData {
  siteName: string;
  /** Observing night, YYYY-MM-DD (the evening's date). */
  night: string;
  timeZone: string;
  level: 'possible' | 'likely';
  /** The hour the dew is expected from. */
  from: string;
  /** The night's coldest hour in °C, or null when the forecast gave none. */
  lowTempC: number | null;
  /** How long before `from` this warning was set to go out, as chosen for the destination. */
  leadMinutes: number;
}

/** The telescope was capturing and has stopped writing frames: clouds, lost tracking, or its own app closed. */
export interface StalledAlertData {
  telescopeName: string;
  /** What it was imaging, as the telescope names it ("NGC 925"). */
  target: string;
  /** How long since the last frame landed. */
  minutes: number;
  /** Frames of this target in the current observing night. */
  frames: number;
}

/** The telescope's storage will be full soon, and imaging stops saving frames then. */
export interface StorageLowAlertData {
  telescopeName: string;
  /** Minutes of imaging left before the telescope stops saving. */
  minutes: number;
  /** Free space on the telescope, in gigabytes. */
  freeGb: number;
}

/** The telescope's battery is low and it is not charging, while it images. */
export interface BatteryLowAlertData {
  telescopeName: string;
  percent: number;
  /** Minutes the battery lasts at the rate it has been falling, when known. */
  minutesLeft: number | null;
}

/** A large share of the frames of this run are being thrown away. */
export interface FramesDroppingAlertData {
  telescopeName: string;
  target: string | null;
  dropped: number;
  total: number;
  percent: number;
}

/** The forecast for the site turns cloudy soon while the telescope is imaging. */
export interface CloudsArrivingAlertData {
  telescopeName: string;
  siteName: string;
  /** Forecast cloud cover (percent) for the cloudy hour. */
  percent: number;
  /** When that hour begins (ISO). */
  from: string;
  timeZone: string;
}

export interface UpdateAlertData {
  currentVersion: string;
  latestVersion: string;
  notesUrl: string | null;
}

export type AlertEvent =
  | { type: 'import.finished' | 'import.failed'; occurredAt: string; data: ImportAlertData }
  | { type: 'night.clear'; occurredAt: string; data: ClearNightAlertData }
  | { type: 'night.dew'; occurredAt: string; data: DewAlertData }
  | { type: 'imaging.stalled'; occurredAt: string; data: StalledAlertData }
  | { type: 'storage.low'; occurredAt: string; data: StorageLowAlertData }
  | { type: 'battery.low'; occurredAt: string; data: BatteryLowAlertData }
  | { type: 'frames.dropping'; occurredAt: string; data: FramesDroppingAlertData }
  | { type: 'clouds.arriving'; occurredAt: string; data: CloudsArrivingAlertData }
  | { type: 'update.available'; occurredAt: string; data: UpdateAlertData }
  | { type: 'iss.pass'; occurredAt: string; data: IssPassAlertData }
  | { type: 'iss.transit'; occurredAt: string; data: IssTransitAlertData }
  | { type: 'test'; occurredAt: string; data: Record<string, never> };

/** Extra lines a person can add to the clear-night alert, chosen per channel and per phone. Both are off until chosen. */
/** A visible ISS pass coming up over the active site. Times are the visible stretch, ISO UTC; azimuths in degrees. */
export interface IssPassAlertData {
  siteName: string;
  timeZone: string;
  start: string;
  peak: string;
  end: string;
  startAz: number;
  peakAz: number;
  endAz: number;
  /** Highest altitude while visible, degrees. */
  maxAlt: number;
  /** Estimated, lower is brighter. */
  magnitude: number | null;
  /** It fades into Earth's shadow before it sets. */
  endsInShadow: boolean;
  /** How far ahead this destination asked to be told. */
  leadMinutes: number;
  /** Age of the orbital elements in days when they are old enough to be minutes off, else null. */
  staleDays: number | null;
}

/** An ISS transit of the Moon or the Sun whose centre line passes near the active site. */
export interface IssTransitAlertData {
  siteName: string;
  timeZone: string;
  body: 'moon' | 'sun';
  /** At the centre line's closest point to the site, ISO UTC to the tenth of a second. */
  time: string;
  durationSec: number;
  /** From the site to the centre line, and which way (degrees from north). */
  distanceKm: number;
  bearingDeg: number;
  /** The site is inside the band already. */
  siteInBand: boolean;
  bandHalfWidthKm: number;
  /** `day`: the first notice, about a day ahead. `final`: worked out again with the latest elements, about 2 hours ahead. */
  stage: 'day' | 'final';
  /** Age of the orbital elements the times come from, hours. */
  tleAgeHours: number;
}

export interface AlertDetails {
  /** Dew risk and the night's low temperature. */
  dew: boolean;
  /** What is planned for tonight, and a tap that opens the planner. */
  plan: boolean;
  /** For the dew warning: how many minutes before the dew is expected to send it. */
  dewLeadMinutes: number;
  /** For ISS passes: how many minutes before the pass becomes visible to send it. */
  issLeadMinutes: number;
  /** For ISS passes: only passes reaching at least this altitude, degrees. */
  issMinAltitude: number;
  /** For ISS transits: only transits whose centre line passes within this distance of the site, km. */
  issTransitRadiusKm: number;
}

export const ISS_TRANSIT_RADIUS_DEFAULT_KM = 50;
export const ISS_TRANSIT_RADIUS_MIN_KM = 5;
export const ISS_TRANSIT_RADIUS_MAX_KM = 300;

/** ISS passes: told 10 minutes ahead, for passes reaching 30° or more, unless asked otherwise. */
export const ISS_LEAD_DEFAULT_MINUTES = 10;
export const ISS_LEAD_MIN_MINUTES = 2;
export const ISS_LEAD_MAX_MINUTES = 60;
export const ISS_MIN_ALTITUDE_DEFAULT = 30;
export const ISS_MIN_ALTITUDE_MIN = 10;
export const ISS_MIN_ALTITUDE_MAX = 80;

/** The dew warning goes out an hour ahead unless asked otherwise, and never closer than 15 minutes or further than 6 hours. */
export const DEW_LEAD_DEFAULT_MINUTES = 60;
export const DEW_LEAD_MIN_MINUTES = 15;
export const DEW_LEAD_MAX_MINUTES = 360;
export const NO_ALERT_DETAILS: AlertDetails = {
  dew: false, plan: false, dewLeadMinutes: DEW_LEAD_DEFAULT_MINUTES, issLeadMinutes: 10, issMinAltitude: 30, issTransitRadiusKm: 50,
};

export interface AlertConfig {
  language: AlertLanguage;
  clearNight: {
    /** Local time (HH:MM, active site's timezone) the evening check runs. */
    checkTime: string;
    /** Minimum clear dark hours for the alert to go out. */
    minClearHours: number;
    /** Cloud cover (%) at or below which an hour counts as clear. */
    maxCloudCover: number;
  };
}

export const DEFAULT_ALERT_CONFIG: AlertConfig = {
  language: 'en',
  clearNight: { checkTime: '17:00', minClearHours: 3, maxCloudCover: 30 },
};

/** Evening only (12:00-23:59): the check evaluates the local calendar date as the night, so a time after
 *  midnight would look at the wrong night. Beside the config shape so the route schema and the store
 *  validate the same pattern. */
export const EVENING_HHMM = /^(1[2-9]|2[0-3]):[0-5]\d$/;
