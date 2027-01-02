export type SlideshowStyle = 'kenBurns' | 'zoomOut' | 'mix';

export interface Settings {
  apiKey: string;
  hasApiKey: boolean;
  // Observer location (for planner / alt-az calculations)
  latitude: number | null;
  longitude: number | null;
  locationName: string;
  timezone: string;
  // Planner visibility
  minAlt: number;
  horizonProfile: number[]; // 36 values, one per 10° azimuth bucket (0°–350°)
  /** 288 booleans: 36 azimuth slices x 8 elevation bands (10° tall, covering 0-80°).
   *  Empty means "no map set" and the planner treats the whole sky as visible. */
  visibleSkyMap: boolean[];
  /** Elevation-band count the server supports (currently 8); clients gate the
   *  finer visibleSkyMap grid on this. Absent on older servers. */
  skyMapBands?: number;
  // Sync / caching settings
  syncEnabled: boolean;
  syncJpg: boolean;
  syncFits: boolean;
  syncThumbnails: boolean;
  syncSubFrames: boolean;
  syncVideos: boolean;
  // Local library import
  autoImportInterval: number;
  importJpg: boolean;
  importFits: boolean;
  importThumbnails: boolean;
  importSubFrames: boolean;
  importVideos: boolean;
  /** Also keep files Nebulis has no use for, so this telescope's folder can be
   *  a complete copy of the device. Does not override the per-type toggles. */
  archiveAllFiles: boolean;
  // Onboarding
  onboardingCompleted: boolean;
  // Offline catalog imagery + Wikipedia descriptions
  prefetchCatalogAssets: boolean;
  // Gallery
  planetariumShowInfo: boolean;
  /** Which image to show by default on library cards when no custom image is set.
   *  'sky-survey' = catalog reference imagery (Hubble, DSS2, NASA, Caldwell, etc.) — default
   *  'telescope'  = a telescope image from the user's own observations */
  galleryImageSource: 'sky-survey' | 'telescope';
  /** How slideshow pictures move. `mix` alternates the two. */
  slideshowStyle: SlideshowStyle;
  /** Rotate all images 90° CCW in slideshow / slideshow mode */
  slideshowRotateCCW: boolean;
  /** Initial state of the "Processed only" filter on the Image Gallery page
   *  when it loads. The page's own toggle can still be changed per visit. */
  galleryProcessedOnlyDefault: boolean;
  /** Initial state of the Gallery's "Favorites" filter. With "Processed" also on, the Gallery shows images that
   *  are either; with both off, every image. */
  galleryFavoritesDefault: boolean;
  /** Initial state of the "Processed only" filter when Slideshow
   *  launches. Its in-slideshow toggle can still be changed per session. */
  planetariumProcessedOnlyDefault: boolean;
  /** Which catalog nomenclature to prefer for new object folder names when an
   *  object has both an NGC/IC and a Caldwell designation (e.g. "C5" vs
   *  "IC342"). 'default' keeps NGC/IC priority; 'caldwell' prefers Caldwell. */
  preferredCatalog: 'default' | 'caldwell';
  /** Whether a session that runs past local midnight (e.g. 11pm-1am) groups
   *  as one observing night (true, default) or splits into two calendar-date
   *  sessions the old way (false). */
  groupObservingNights: boolean;
  temperatureUnit: 'celsius' | 'fahrenheit';
  windSpeedUnit: 'mph' | 'kmh';
  /** Desktop auto-update channel. 'beta' opts into pre-release builds. */
  updateChannel: 'stable' | 'beta';
  /** Whether the app checks for and pre-downloads updates automatically. Off by default. */
  autoUpdateEnabled: boolean;
  // Nightly maintenance
  plannerPrefetchEnabled: boolean;
  /** HH:MM in observer's local timezone (e.g. "03:00") */
  plannerPrefetchTime: string;
  /** Unix ms timestamp of last completed run, or null if never run. Read-only. */
  plannerPrefetchLastRun: number | null;
  nightlyCatalogPackCheckEnabled: boolean;
  nightlyHousekeepingEnabled: boolean;
  nightlyForecastPrefetchEnabled: boolean;
  /** Master switch for the whole nightly maintenance batch. */
  nightlyMaintenanceEnabled: boolean;
  nightlyHousekeepingLastRun: number | null;
  nightlyForecastLastRun: number | null;
  /** How many days an archived bias/dark bundle stays valid before the
   *  Calibrations page flags it `isExpired` (default 180). Flats/flat-darks
   *  are unaffected — they're matched to a session instead of aged out. */
  calibrationExpiryDays: number;
  /** Catalog boards also credit objects that sat inside the frame of an object
   *  you imaged (M43 when M42 was shot). Default on. */
  groupCatalogCompanions: boolean;
  /** Solve new stacked pictures in the background so Annotate has exact positions waiting. Default on. */
  annotateAutoSolve: boolean;
  /** Analyze new raw frames in the background once an import has finished. Default off. */
  autoMeasureFrames: boolean;
  /** Settings → Maintenance: measure every frame the library still has unmeasured, overnight. */
  nightlyFrameAnalysis: boolean;
  /** Focus the telescope after every go to a target, whatever the per-run box says. Default on. */
  autofocusAfterGoto: boolean;
  /** IANA zone every scheduler runs in (disk archive, nightly maintenance). Empty: not chosen. */
  scheduleTimeZone: string;
  /** Read-only: the zone schedules use now, and where it comes from. */
  scheduleTimeZoneInUse?: { timeZone: string; source: 'installation' | 'site' | 'server' };
  /** Read-only: the server process's own zone (UTC in most containers). */
  serverTimeZone?: string;
  /** Let Annotate ask IMCCE SkyBoT for the asteroids and comets in a picture. Default off. */
  annotateSolarSystem: boolean;
  /** Let the planner ask JPL Horizons for comet and asteroid positions. Default off. */
  cometEphemerides: boolean;
  /** Settings → Library: the stacked signal-to-noise that counts as a clean result. */
  snrGoal: number;
  /** Days an object stays marked New in the library after its first night; 0 = no badge. */
  libraryNewDays: number;
  /** Nebulis's own stacking and processing. Off hides their buttons; nothing already made is removed. */
  stackingEnabled: boolean;
  processingEnabled: boolean;
  /** Admin opt-in: serve the PixInsight update repository at /plugins/pixinsight/. Default off. */
  pixinsightEnabled: boolean;
  /** Object page layout: 'nights' (grid of observations) or 'media' (every picture on one page). Default 'nights'. */
  objectPageLayout: 'nights' | 'media';
}

export interface CatalogEntry {
  id: string;
  name: string;
  type: string;
  constellation: string;
  magnitude?: number;
  description: string;
  ra?: string;
  dec?: string;
  distanceLy?: number;
  /** Major axis in arcminutes — used by the client to match the prefetch's
   *  size-scaled thumbnail FOV so image requests cache-hit the disk. */
  majorAxisArcmin?: number | null;
  minorAxisArcmin?: number | null;
  /** Source URL for the curated description. Mirrors server/lib/types/catalog.ts. */
  wikiUrl?: string | null;
  /** Formatted angular size string, e.g. "13.2' x 7.9'" (arcminutes). */
  size?: string | null;
  /** Other designations: NGC cross-refs, Caldwell, Sharpless, common names. */
  alsoKnownAs?: string[];
}

/** Where a target sits in the user's own processing pipeline (Siril/PixInsight/
 *  etc.), independent of what's actually stored — see
 *  server/lib/library/objects.ts's own doc comment for the full reasoning.
 *  A plain user-set label, never derived from processed-image counts. */
export type ProcessingStatus = 'unprocessed' | 'processing' | 'processed';

export interface AstroObject {
  id: string;
  catalogId: string;
  folderName: string;
  name: string;
  type: string;
  filterTags?: string[];
  constellation: string;
  description: string;
  magnitude?: number | null;
  ra?: string | null;
  dec?: string | null;
  distanceLy?: number | null;
  hasSubFrames: boolean;
  thumbnailUrl: string;
  sessionsUrl: string;
  filesUrl: string;
  subFramesUrl: string | null;
  sessionCount?: number;
  /** Count of uploaded processing-project archives (see ProjectArchive) —
   *  0/absent for an object with none. Batched server-side the same way
   *  sessionCount is, not a per-object query. */
  projectArchiveCount?: number;
  /** The night (YYYY-MM-DD) of the object's first session. */
  firstSessionDate?: string | null;
  lastSessionDate?: string | null;
  lastImport?: string;
  source?: 'local' | 'smb';
  isFavorite?: boolean;
  galleryImage?: string | null;
  galleryImageUserSet?: boolean;
  /** False when the object can show no picture at all (a comet or asteroid with no image of its own), so the card
   *  skips the thumbnail request. Absent on an older server response; treat a missing value as true. */
  hasThumbnail?: boolean;
  /** Cache-buster string that changes when the gallery image OR its underlying
   *  bytes change (combines galleryImage with the source file's mtime). Use as
   *  the `version` arg to getLibraryObjectThumbnailUrl so re-uploads to the
   *  same `gallery_<id>.jpg` path defeat the browser's 24h cache. */
  galleryImageVersion?: string | null;
  /** Zoom/pan window the user framed on the chosen image; null = whole image. */
  galleryCrop?: GalleryCrop | null;
  /** Other captured variants of this object (e.g. Mosaic, Hα, HOO). */
  variants?: { objectId: string; label: string }[];
  /** Telescope that captured the most sessions for this object. */
  primaryTelescopeId?: string | null;
  /** Distinct telescopes that have captured this object, recency-sorted. */
  telescopeIds?: string[];
  /** All catalog aliases for this object (e.g. ["C30"] for NGC7331). */
  aliases?: string[];
  /** Extra names learned from how the user labeled the object's folder
   *  (e.g. "Polarissima Cluster" for NGC188). Searchable, shown on the card. */
  nicknames?: string[];
  /** Absent on an older server response; treat a missing value as
   *  'unprocessed', the same default a fresh column backfills every
   *  pre-existing row to server-side. */
  processingStatus?: ProcessingStatus;
}

export interface SessionWeather {
  temperature: number | null;
  cloudCover: number | null;
  humidity: number | null;
  windSpeed: number | null;
  dewPoint: number | null;
  visibility: number | null;
  precipProb: number | null;
}

export interface Session {
  id: string;
  date: string;
  objectId: string;
  fileCount: number;
  stackedCount: number;
  fitsCount: number;
  subFrameCount: number;
  imageCount: number;
  /** Video captures (mp4/mov/avi). Absent on responses from an older server. */
  videoCount?: number;
  processedCount: number;
  thumbnailUrl: string;
  filesUrl: string;
  weather: SessionWeather | null;
  /** Telescope that shot the night (per-file attribution first). */
  telescopeId?: string | null;
  /** Integration the device recorded for the night, when it records it. */
  integrationSec?: number | null;
  /** False for a night with no picture to show (only a thumbnail, or only the device's record). */
  hasPicture?: boolean;
  /** Frames the device stacked that night, from its sidecar or the stacked file's name. */
  framesStacked?: number | null;
  /** Optical train of the night; absent from servers that predate it. */
  optics?: SessionOptics;
  /** Groups nights shot through the same telescope + optical train. */
  rigKey?: string;
}

/** Which optical configuration of its telescope shot a night. Mirrors
 *  server/lib/library/sessionOptics.ts. */
export interface SessionOptics {
  configId: string | null;
  configName: string | null;
  /** The configuration's focal length, else the one the FITS recorded. */
  focalLengthMm: number | null;
  /** 'manual' = chosen by the user, 'fits' = matched from the FITS focal
   *  length, 'only' = the telescope's only configuration, null = none. */
  source: 'manual' | 'fits' | 'only' | null;
  fileFocalMm: number | null;
  /** The camera the night's FITS named (INSTRUME), when known. */
  fileCamera?: string | null;
}

/** Rolled-up view of what the telescope recorded for one observing night.
 *  A null exposureSec/gain/filter means the night's capture runs disagreed
 *  ("mixed"), which is different from the value being unknown. */
export interface SessionCaptureSummary {
  runs: number;
  integrationSec: number | null;
  framesStacked: number | null;
  framesTaken: number | null;
  framesPlanned: number | null;
  exposureSec: number | null;
  gain: number | null;
  filter: string | null;
  minTempC: number | null;
  maxTempC: number | null;
}

export interface SessionFile {
  name: string;
  size: number;
  type: 'image' | 'fits' | 'video' | 'thumbnail' | 'other';
  fileType: 'stacked' | 'sub' | 'thumbnail' | 'video' | 'other';
  path: string;
  exposure: string | null;
  filter: string | null;
  timestamp: string | null;
  date: string | null;
  frameCount: number | null;
  isThumbnail: boolean;
  /** False when no rendering of this file can be trusted (a linear float TIFF),
   *  so it must be shown as a download card rather than an `<img>`. Absent on
   *  older responses, which is treated as previewable. */
  previewable?: boolean;
  downloadUrl: string;
  thumbUrl?: string;
  /** Larger (1024px) server-rendered JPEG for full-screen preview (FITS only). */
  previewUrl?: string;
  /** Inline, byte-range stream URL for a `<video>` tag. Present only for
   *  `type === 'video'`. MP4/MOV play in a browser; AVI does not, so callers
   *  fall back to `downloadUrl` when the name ends in `.avi`. */
  videoUrl?: string;
  subIndex?: number | null;
  /** True when the picture has recoverable prior states (see the History item in
   *  the viewer). Absent on older responses, which is treated as "no history". */
  hasHistory?: boolean;
}

export interface ProcessedImage {
  id: string;
  objectId: string;
  /** Null for an image not tied to any single observing night (currently
   *  only Dwarf RESTACKED auto-imports — see `source`). */
  date: string | null;
  filename: string;
  originalName: string;
  title: string;
  notes: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
  url: string;
  /** Relative library path (folderName/processed/filename) — safe to pass to /library/file. */
  path: string;
  /** Server-rendered thumbnail for a FITS processed image; null for anything
   *  else (renderable formats need no separate thumbnail, and other
   *  stored-only formats like XISF have no renderer). */
  thumbUrl: string | null;
  /** Bounded 2048 px JPEG for full-screen viewing, so opening a processed
   *  image never fetches or decodes the multi-MB original. Null for a
   *  stored-only format with no renderer (XISF, PSD, RAW). `url` stays the
   *  path to the true original for Download. */
  previewUrl: string | null;
  runId: string | null;
  /** Session dates the run covers, when this image combines more than one
   *  night. Null for ordinary single-session images. */
  runDates: string[] | null;
  /** 'dwarf-restack' for an auto-imported Dwarf RESTACKED file, 'nebulis-stack'
   *  for a stack this server made, 'user' for everything else. */
  source: 'user' | 'dwarf-restack' | 'nebulis-stack';
  /** True when the picture has recoverable prior states (see the History item in
   *  the viewer). Absent on older responses, which is treated as "no history". */
  hasHistory?: boolean;
  /** Where it was published (its AstroBin page, its Reddit post), each with the time it was given; null or absent
   *  when nothing says so. */
  publication?: ProcessedImagePublication | null;
}

export interface ProcessedImagePublication {
  astrobinUrl: string | null;
  astrobinAt: string | null;
  redditUrl: string | null;
  redditAt: string | null;
}

/** A user-uploaded archive of the *working project* behind a processed image
 *  — a Siril or PixInsight project bundle (process icons, masters, logs) —
 *  as opposed to the finished picture itself (see ProcessedImage). Object-
 *  scoped only: a project routinely draws on more than one night's subs, so
 *  there is no single observing session to file it under. */
export interface ProjectArchive {
  id: string;
  objectId: string;
  filename: string;
  originalName: string;
  title: string;
  notes: string;
  /** Free-text tool name ("PixInsight", "Siril", ...), not an enum. */
  software: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
  url: string;
  /** Relative library path (folderName/project-archives/filename). */
  path: string;
}

/** One stage of a processing report (docs/processing-report.md, format version 1). */
export interface ProcessingReportStage {
  name: string;
  measurements: { label: string; value: number | string; unit?: string }[];
  proposal?: string;
  decision?: 'accepted' | 'rejected' | 'adjusted' | 'skipped';
  decisionNote?: string;
  /** Archive path of a safe preview image, or null. */
  preview: string | null;
}

export interface ProcessingReport {
  format: 'nebulis-processing-report';
  version: 1;
  tool: { name: string; version?: string };
  target?: { name: string };
  createdAt?: string;
  summary?: string;
  stages: ProcessingReportStage[];
}

/** What a zip processing archive holds, as GET /project-archives/:id/contents returns it. */
export interface ProjectArchiveContents {
  archiveId: string;
  entries: { path: string; size: number; kind: 'image' | 'log' | 'report' | 'document' | 'other'; readable: boolean; previewable: boolean }[];
  skipped: number;
  truncated: boolean;
  reportPath: string | null;
  report: ProcessingReport | null;
  reportError: string | null;
  finals: {
    path: string;
    title: string | null;
    size: number;
    previewable: boolean;
    processedImage: { id: string; title: string; thumbUrl: string | null } | null;
  }[];
  finalsSource: 'report' | 'convention';
  log: { path: string; text: string; size: number; truncated: boolean } | null;
  documents: string[];
}

/** A framing window on an object's picture: center (0..1 of the image) and
 *  zoom (>1). The window keeps the image's aspect ratio. Mirrors
 *  server/lib/library/galleryCrop.ts. */
export interface GalleryCrop {
  x: number;
  y: number;
  zoom: number;
  /** Frame is the image's aspect turned 90 degrees (portrait on a landscape picture). */
  rotated?: boolean;
}
