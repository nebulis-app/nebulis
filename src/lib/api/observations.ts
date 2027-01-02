import { fetchJSON } from './client';
import type { ObservationNote } from './notes';

export interface ObservationSummary {
  id: string;
  objectId: string;
  objectName: string;
  catalogId: string;
  type: string;
  constellation: string;
  date: string;
  /** False for a night logged without a picture. Absent from servers that predate it. */
  hasPicture?: boolean;
  startTime: string | null;
  endTime: string | null;
  fileCount: number;
  stackedCount: number;
  fitsCount: number;
  subFrameCount: number;
  processedCount: number;
  thumbnailUrl: string;
  ra: string | null;
  dec: string | null;
  hasNotes: boolean;
  telescopeId: string | null;
  /** Optical train of the night; absent from servers that predate it. */
  optics?: import('../../types').SessionOptics;
  /** Groups nights shot through the same telescope + optical train. */
  rigKey?: string;
  /** The filter the night was shot through, set by hand (PUT night-filter); null when its files decide. Absent from an older server. */
  filterOverride?: string | null;
}

export interface ObservationDetail extends ObservationSummary {
  files: import('../../types').SessionFile[];
  note: ObservationNote | null;
  coordinates: { lat: number; lon: number } | null;
  magnitude: number | null;
  distanceLy: number | null;
  description: string;
  wikiUrl: string | null;
  sizeArcmin: string | null;
  weather: import('../../types').SessionWeather | null;
  sessionImage: string | null;
  telescopeId: string | null;
  /** Observing site this session is explicitly tagged to. Null means untagged,
   *  in which case the coordinates come from the capture files, or from the
   *  default site when the files carry none. */
  siteId: string | null;
  /** Where `coordinates` came from. 'fits' / 'exif' = the capture files recorded
   *  them (a FITS header, or a DWARF stacked.jpg's GPS), so the user never chose
   *  this location and the UI must not imply they did. */
  locationSource: 'fits' | 'exif' | 'site';
  /** Display name for the location. For a file-derived location this names no
   *  saved site, so it cannot be looked up in the sites list. */
  locationLabel: string;
  /** What the capture files recorded, present even when a site tag overrides it,
   *  so the location can be set back to it. */
  fileCoordinates: { lat: number; lon: number } | null;
  /** Which kind of file `fileCoordinates` came from. Optional: older servers omit it. */
  fileCoordinatesSource?: 'fits' | 'exif' | null;
  /** Altitude the files recorded, in metres. */
  fileElevationM?: number | null;
  /** A saved site within 50 m of the file coordinates, which the session
   *  resolves to while untagged. */
  matchedSite?: { id: string; name: string; distanceM: number } | null;
  /** IANA zone of the place it was shot from, whose wall clock the capture stamps are in. Absent from an older server. */
  timeZone?: string;
  /** What the telescope recorded about this night, parsed from its own sidecar
   *  (a Dwarf's shotsInfo.json). Null when no sidecar was imported. */
  capture: import('../../types').SessionCaptureSummary | null;
  /** The night's totals as the object page counts them. Absent from an older server. */
  night?: { integrationSec: number | null; framesStacked: number | null } | null;
}

export interface ObservationLocation {
  objectId: string;
  date: string;
  objectName: string;
  catalogId: string;
  telescopeId: string | null;
  lat: number;
  lon: number;
  /** 'fits' = precise (from the file); 'settings' = the saved observer location. */
  source: 'fits' | 'settings';
}

export const getObservations = () => fetchJSON<ObservationSummary[]>('/library/observations');
/** The Control sessions that imaged this object on this night. Admin only; empty when none was logged. */
export const getNightScopeLog = (objectId: string, date: string) =>
  fetchJSON<{ sessions: import('./seestarScope').ScopeLogSession[] }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/scope-log`,
  );

export const getObservationDetail = (objectId: string, date: string) =>
  fetchJSON<ObservationDetail>(`/library/observations/${encodeURIComponent(objectId)}/${encodeURIComponent(date)}`);
export const getObservationLocations = () =>
  fetchJSON<ObservationLocation[]>('/observations/locations');

// Object info (from public datasource)
interface ObjectInfoData {
  name: string;
  type: string;
  constellation: string;
  magnitude: number | null;
  description: string;
  ra: string | null;
  dec: string | null;
  distance: string | null;
  size: string | null;
  imageUrl: string | null;
  wikiUrl: string | null;
}
export const getObjectInfo = (objectId: string) =>
  fetchJSON<ObjectInfoData>(`/catalog/${encodeURIComponent(objectId)}/info`);

export const refreshSatelliteCatalog = () =>
  fetchJSON<{ count: number; refreshed: boolean }>('/satellite/catalog/refresh', { method: 'POST' });

interface TleCatalogStatus {
  count: number;
  lastFetch: string | null;
  isStale: boolean;
  /** True when the in-memory catalog is the bundled seed snapshot, because no
   *  fetch has ever succeeded on this machine and there is no cache on disk. */
  usingSeed: boolean;
  /** Epoch of the bundled seed (YYYY-MM-DD), shown when usingSeed is true. */
  seedEpoch: string;
  /** Reason the last live fetch failed (CelesTrak block notice, or a connect
   *  timeout string when the IP is firewalled). Null when the last fetch was OK. */
  lastError: string | null;
  /** Minutes until the next automatic fetch attempt, while backing off from a
   *  failure. 0 when a fetch is allowed now. */
  retryInMinutes: number;
  archiveRange: { oldest: string | null; newest: string | null; count: number };
}

export const getSatelliteCatalogStatus = () =>
  fetchJSON<TleCatalogStatus>('/satellite/catalog/status');
