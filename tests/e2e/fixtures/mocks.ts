/**
 * Shared mock data and API route helpers for e2e tests.
 *
 * All tests mock the backend via Playwright's page.route() so they run
 * without a live server, a real SMB share, or any FITS files.
 *
 * Usage:
 *   import { mockAllRoutes, MOCK } from './fixtures/mocks';
 *   await mockAllRoutes(page);
 */
import type { Page, Route } from '@playwright/test';

// ─── Envelope helper ─────────────────────────────────────────────────────────

export function ok<T>(data: T) {
  return { ok: true, data };
}

// ─── Forecast fixture ─────────────────────────────────────────────────────────

/**
 * Fifteen nights of the ensemble outlook (GET /forecast/outlook), from
 * tonight, with a clear spell on nights 2 to 4 and a cloudy one on night 6.
 */
/**
 * Ten years of clear nights (GET /forecast/climate): clearest in late summer, cloudiest in November, one year with a
 * gap in March. With `object`, an object up from October to February.
 */
export function buildClimateMock(object = false) {
  const years = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
  const weeks = Array.from({ length: 52 }, (_, week) => {
    const d = new Date(Date.UTC(2025, 0, 1 + week * 7));
    const p = Math.round((0.45 + 0.3 * Math.cos(((week - 33) / 52) * 2 * Math.PI)) * 100) / 100;
    const byYear = years.map((_, yi) => (yi === 3 && week >= 9 && week <= 11 ? null : Math.max(0, Math.min(1, Math.round((p + ((yi * 7 + week) % 5 - 2) * 0.08) * 100) / 100))));
    const up = Math.max(0, Math.cos(((week - 2) / 52) * 2 * Math.PI));
    return {
      week,
      start: `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
      nights: 67,
      clearProbability: p,
      clearHoursMean: Math.round(p * 8 * 10) / 10,
      darkHoursMean: Math.round((8 + 4 * Math.cos((week / 52) * 2 * Math.PI)) * 10) / 10,
      humidityMean: 82,
      byYear,
      ...(object ? { objectHoursMean: Math.round(up * p * 6 * 10) / 10, objectHoursByYear: years.map(() => Math.round(up * p * 6 * 10) / 10) } : {}),
    };
  });
  return {
    years,
    thresholds: { maxCloudCover: 30, minClearHours: 3 },
    minAlt: 30,
    weeks,
    // Clear nights in a mean month: July to September the best, May the weakest.
    months: [12, 12, 13, 13, 9, 11, 15, 18, 15, 14, 10, 14].map((mean, i) => ({
      month: i + 1,
      clearNightsMean: mean,
      clearNightsMin: mean - 5,
      clearNightsMax: mean + 5,
      minYear: 2016 + (i % 10),
      maxYear: 2025 - (i % 10),
      byYear: years.map((_, yi) => mean + ((yi * 3 + i) % 11) - 5),
    })),
    // Every day half clear, apart from a clear spell over the whole season around the mocked date's month.
    days: Array.from({ length: 365 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 0, 1 + i));
      return {
        day: `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
        nights: 70,
        clearProbability: i % 7 === 3 ? 0.9 : 0.45,
      };
    }),
    clearNightsPerYear: 164,
    object: object ? { hoursPerYear: 412, bestStartWeek: 46, bestEndWeek: 7, bestHours: 268, peakWeek: 1 } : null,
    yearsWithData: 10,
    loading: null,
    source: 'open-meteo-archive' as const,
  };
}

function buildOutlookMock() {
  const day = new Date();
  day.setHours(12, 0, 0, 0);
  const key = (offset: number) => {
    const d = new Date(day.getTime() + offset * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const odds = [0.1, 0.35, 0.92, 0.97, 0.88, 0.4, 0.05, 0.2, 0.55, 0.6, 0.45, 0.5, 0.3, 0.35, 0.4];
  const models = [
    { model: 'ecmwf_ifs025_ensemble', label: 'ECMWF', members: 51 },
    { model: 'gem_global_ensemble', label: 'GEM', members: 21 },
    { model: 'ncep_gefs_seamless', label: 'GFS', members: 31 },
  ];
  return {
    nights: odds.map((p, i) => ({
      date: key(i),
      darkStart: new Date(day.getTime() + i * 86_400_000 + 7 * 3_600_000).toISOString(),
      darkEnd: new Date(day.getTime() + i * 86_400_000 + 18 * 3_600_000).toISOString(),
      darkHours: 11,
      members: 103,
      clearMembers: Math.round(p * 103),
      clearProbability: p,
      cloudMedian: Math.round((1 - p) * 80),
      cloudP25: Math.round((1 - p) * 60),
      cloudP75: Math.round((1 - p) * 95),
      moonIllumination: 40,
      moonUpAtMidnight: i % 2 === 0,
      models: models.map(m => ({ model: m.model, label: m.label, members: m.members, clearMembers: Math.round(p * m.members), clearProbability: p })),
    })),
    thresholds: { maxCloudCover: 30, minClearHours: 3 },
    timeZone: 'Europe/Paris',
    models,
    source: 'open-meteo-ensemble',
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * A full `ForecastData` payload anchored to the machine's current date, so the
 * page's "tonight" filtering always finds hours to draw. Cloud cover is given a
 * deliberate shape (a clear middle of the night between two cloudy ends) so the
 * night ribbon has something to render rather than a flat line.
 */
function buildForecastMock() {
  const midnightLocal = new Date();
  midnightLocal.setHours(0, 0, 0, 0);
  const base = midnightLocal.getTime();
  const HOUR = 3600_000;
  const at = (h: number) => new Date(base + h * HOUR).toISOString();
  const dateKey = (dayOffset: number) => {
    // Calendar arithmetic, not +24h: on a DST-change day a 24h step lands at 23:00 the previous day and duplicates a key.
    const d = new Date(midnightLocal);
    d.setDate(d.getDate() + dayOffset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  // Five days of hourly data: tonight plus the three nights in the outlook.
  const hourly = Array.from({ length: 120 }, (_, i) => {
    const cloudCover = Math.round(45 + 40 * Math.sin((i - 4) / 3.5));
    return {
      time: at(i),
      cloudCover,
      cloudCoverLow: Math.max(0, Math.round(cloudCover * 0.55)),
      cloudCoverMid: Math.max(0, Math.round(cloudCover * 0.70)),
      cloudCoverHigh: Math.max(0, Math.round(cloudCover * 0.85)),
      seeing: 2,
      transparency: 3,
      humidity: 55 + (i % 7) * 3,
      temperature: 14 - 4 * Math.cos((i % 24) / 24 * Math.PI * 2),
      dewPoint: 7,
      wind: 9,
      visibility: 24000,
      precipProb: i % 11 === 0 ? 20 : 0,
      jetStream: 55,
      cape: 40,
    };
  });

  return {
    location: { lat: 37.77, lon: -122.42 },
    timezone: 'America/Los_Angeles',
    hourly,
    tonight: {
      moonIllumination: 50,
      moonPhase: 'Waxing Gibbous',
      moonRise: at(20),
      moonSet: at(30),
      sunset: at(20),
      sunrise: at(30),
      astronomicalTwilightEnd: at(21.75),
      astronomicalTwilightStart: at(28.25),
      nauticalTwilightEnd: at(21),
      nauticalTwilightStart: at(29),
      darkHours: 6.5,
      nauticalDarkHours: 8,
    },
    nightRatings: [
      { date: dateKey(0), score: 85, rating: 'Ideal', avgCloudCover: 10, avgHumidity: 40, avgWind: 8, precipChance: 0, confidence: 'normal' },
      { date: dateKey(1), score: 62, rating: 'Good', avgCloudCover: 38, avgHumidity: 55, avgWind: 12, precipChance: 10, confidence: 'normal' },
      { date: dateKey(2), score: 31, rating: 'Poor', avgCloudCover: 78, avgHumidity: 72, avgWind: 20, precipChance: 45, confidence: 'normal' },
      { date: dateKey(3), score: 54, rating: 'Fair', avgCloudCover: 52, avgHumidity: 60, avgWind: 14, precipChance: 20, confidence: 'low' },
    ],
    sources: { weather: 'Open-Meteo', seeing: '7Timer' },
  };
}

// ─── Mock data ────────────────────────────────────────────────────────────────

export const MOCK = {
  // Open-access by default: no stored token + hasUsers:false means App.tsx
  // never shows the login modal, so content specs render the app directly.
  // Specs that exercise the login gate (auth.spec) opt in via mockHasUsers().
  authStatus: { hasUsers: false, requiresSetup: false },

  loginResponse: {
    token: 'test-jwt-token',
    user: { id: 'user-1', username: 'testuser', displayName: 'Test User', email: 'test@example.com', role: 'admin' as const },
  },

  viewerUser: {
    id: 'user-3', username: 'viewer', displayName: 'Viewer User', email: 'viewer@example.com', role: 'viewer' as const,
  },

  users: [
    { id: 'user-1', username: 'testuser', displayName: 'Test User', email: 'test@example.com', role: 'admin' as const, createdAt: '2024-01-01T00:00:00Z' },
    { id: 'user-2', username: 'admin', displayName: 'Admin User', email: 'admin@example.com', role: 'admin' as const, createdAt: '2024-01-02T00:00:00Z' },
  ],

  settings: {
    // The app opens object pages on Combined; these specs cover the Classic page (an observation grid) unless they say otherwise.
    objectPageLayout: 'nights',
    hostname: '192.168.1.100',
    shareName: 'Seestar',
    username: 'seestar',
    password: '',
    model: 'S50',
    catalogSource: 'builtin',
    customCatalogUrl: '',
    apiKey: '',
    hasApiKey: false,
    hasPassword: false,
    latitude: 37.77,
    longitude: -122.42,
    timezone: 'America/Los_Angeles',
    minAlt: 20,
    horizonProfile: Array(36).fill(10),
    syncEnabled: true,
    syncJpg: true,
    syncFits: true,
    syncThumbnails: true,
    syncSubFrames: false,
    syncVideos: false,
    includeSubFrames: false,
    autoImport: false,
    autoImportInterval: 30,
    importJpg: true,
    importFits: true,
    importThumbnails: true,
    importSubFrames: false,
    importVideos: false,
  },

  objects: [
    {
      id: 'M42',
      catalogId: 'M42',
      folderName: 'M42',
      name: 'Orion Nebula',
      type: 'Emission Nebula',
      constellation: 'Orion',
      description: 'The Orion Nebula is a diffuse nebula in Orion.',
      magnitude: 4.0,
      ra: '05h 35m 17s',
      dec: '-05° 23′ 28″',
      hasSubFrames: true,
      thumbnailUrl: '/api/library/objects/M42/thumbnail',
      sessionsUrl: '/api/library/objects/M42/sessions',
      filesUrl: '/api/library/objects/M42/files',
      subFramesUrl: '/api/library/objects/M42/subs',
      sessionCount: 3,
      lastImport: '2024-03-15T22:00:00Z',
      source: 'local' as const,
      isFavorite: false,
    },
    {
      id: 'M31',
      catalogId: 'M31',
      folderName: 'M31',
      name: 'Andromeda Galaxy',
      type: 'Galaxy',
      constellation: 'Andromeda',
      description: 'The Andromeda Galaxy is the nearest major galaxy.',
      magnitude: 3.4,
      ra: '00h 42m 44s',
      dec: '+41° 16′ 09″',
      hasSubFrames: false,
      thumbnailUrl: '/api/library/objects/M31/thumbnail',
      sessionsUrl: '/api/library/objects/M31/sessions',
      filesUrl: '/api/library/objects/M31/files',
      subFramesUrl: null,
      sessionCount: 2,
      lastImport: '2024-02-20T21:00:00Z',
      source: 'local' as const,
      isFavorite: true,
    },
    {
      id: 'NGC7000',
      catalogId: 'NGC7000',
      folderName: 'NGC7000',
      name: 'North America Nebula',
      type: 'Emission Nebula',
      constellation: 'Cygnus',
      description: 'Large emission nebula resembling North America.',
      magnitude: 4.0,
      ra: '20h 59m 17s',
      dec: '+44° 31′ 44″',
      hasSubFrames: false,
      thumbnailUrl: '/api/library/objects/NGC7000/thumbnail',
      sessionsUrl: '/api/library/objects/NGC7000/sessions',
      filesUrl: '/api/library/objects/NGC7000/files',
      subFramesUrl: null,
      sessionCount: 1,
      lastImport: '2024-01-10T20:00:00Z',
      source: 'local' as const,
      isFavorite: false,
    },
  ],

  /** Per-object work totals and best own picture, as GET /library/cluster returns them. The Mosaic sizes each tile
   *  from these, and the wall waits for them before it is packed. */
  cluster: [
    {
      objectId: 'M42',
      processedCount: 2,
      stackedCount: 3,
      subCount: 120,
      image: { path: 'M42/2024-03-15/M42_2024-03-15.jpg', kind: 'telescope' as const, aspect: 1.5 },
    },
    {
      objectId: 'M31',
      processedCount: 0,
      stackedCount: 2,
      subCount: 40,
      image: { path: 'M31/2024-02-20/M31_2024-02-20.jpg', kind: 'telescope' as const, aspect: 1.5 },
    },
    {
      objectId: 'NGC7000',
      processedCount: 1,
      stackedCount: 0,
      subCount: 0,
      image: { path: 'NGC7000/processed/NGC7000_final.jpg', kind: 'processed' as const, aspect: 1.5 },
    },
  ],

  /** Per-night capture summaries for M42, keyed by observing night, as
   *  GET /library/objects/:id/capture returns them. Only the first night has a
   *  record: a telescope that writes no sidecar produces nothing, and the object
   *  page has to render both cases. */
  objectCapture: {
    '2024-03-15': {
      runs: 1,
      integrationSec: 5400,
      framesStacked: 90,
      framesTaken: 120,
      framesPlanned: 120,
      exposureSec: 60,
      gain: 80,
      filter: 'LP',
      minTempC: 8,
      maxTempC: 11,
    },
  },

  sessions: [
    {
      id: '2024-03-15',
      date: '2024-03-15',
      objectId: 'M42',
      fileCount: 12,
      stackedCount: 1,
      fitsCount: 10,
      imageCount: 1,
      thumbnailUrl: '/api/library/objects/M42/thumbnail',
      filesUrl: '/api/library/objects/M42/sessions/2024-03-15/files',
    },
    {
      id: '2024-02-10',
      date: '2024-02-10',
      objectId: 'M42',
      fileCount: 8,
      stackedCount: 1,
      fitsCount: 6,
      imageCount: 1,
      thumbnailUrl: '/api/library/objects/M42/thumbnail',
      filesUrl: '/api/library/objects/M42/sessions/2024-02-10/files',
    },
  ],

  sessionFiles: [
    {
      name: 'Stacked_M42_2024-03-15.fit',
      size: 15728640,
      type: 'fits' as const,
      fileType: 'stacked' as const,
      path: '/data/library/M42/2024-03-15/Stacked_M42_2024-03-15.fit',
      exposure: '600',
      filter: 'LP',
      timestamp: '2024-03-15T22:30:00Z',
      date: '2024-03-15',
      frameCount: 120,
      isThumbnail: false,
      downloadUrl: '/api/library/file?path=/data/library/M42/2024-03-15/Stacked_M42_2024-03-15.fit',
    },
    {
      name: 'M42_2024-03-15.jpg',
      size: 524288,
      type: 'image' as const,
      fileType: 'stacked' as const,
      path: '/data/library/M42/2024-03-15/M42_2024-03-15.jpg',
      exposure: null,
      filter: null,
      timestamp: '2024-03-15T22:30:00Z',
      date: '2024-03-15',
      frameCount: null,
      isThumbnail: false,
      downloadUrl: '/api/library/file?path=/data/library/M42/2024-03-15/M42_2024-03-15.jpg',
    },
    {
      name: 'sub_001.fit',
      size: 1048576,
      type: 'fits' as const,
      fileType: 'sub' as const,
      path: '/data/library/M42/2024-03-15/sub_001.fit',
      exposure: '5',
      filter: 'LP',
      timestamp: '2024-03-15T21:00:00Z',
      date: '2024-03-15',
      frameCount: 1,
      isThumbnail: false,
      downloadUrl: '/api/library/file?path=/data/library/M42/2024-03-15/sub_001.fit',
      subIndex: 1,
    },
  ],

  observations: [
    {
      id: 'obs-1',
      objectId: 'M42',
      objectName: 'Orion Nebula',
      catalogId: 'M42',
      type: 'Emission Nebula',
      constellation: 'Orion',
      date: '2024-03-15',
      startTime: '2024-03-15T21:00:00Z',
      endTime: '2024-03-15T23:00:00Z',
      fileCount: 12,
      stackedCount: 1,
      fitsCount: 10,
      thumbnailUrl: '/api/library/objects/M42/thumbnail',
      ra: '05h 35m 17s',
      dec: '-05° 23′ 28″',
      hasNotes: true,
    },
    {
      id: 'obs-2',
      objectId: 'M31',
      objectName: 'Andromeda Galaxy',
      catalogId: 'M31',
      type: 'Galaxy',
      constellation: 'Andromeda',
      date: '2024-02-20',
      startTime: '2024-02-20T20:00:00Z',
      endTime: '2024-02-20T22:30:00Z',
      fileCount: 8,
      stackedCount: 1,
      fitsCount: 6,
      thumbnailUrl: '/api/library/objects/M31/thumbnail',
      ra: '00h 42m 44s',
      dec: '+41° 16′ 09″',
      hasNotes: false,
    },
  ],

  observationDetail: {
    objectId: 'M42',
    date: '2024-03-15',
    objectName: 'Orion Nebula',
    catalogId: 'M42',
    type: 'Emission Nebula',
    constellation: 'Orion',
    files: [],
    stackedFiles: [],
    subFiles: [],
    imageFiles: [],
    ra: '05h 35m 17s',
    dec: '-05° 23′ 28″',
    startTime: '2024-03-15T21:00:00Z',
    endTime: '2024-03-15T23:00:00Z',
  },

  catalogEntry: {
    id: 'M42',
    name: 'Orion Nebula',
    type: 'Emission Nebula',
    constellation: 'Orion',
    magnitude: 4.0,
    description: 'The Orion Nebula is the nearest region of massive star formation.',
    ra: '05h 35m 17s',
    dec: '-05° 23′ 28″',
  },

  importStatus: {
    running: false,
    currentObject: null,
    objectsTotal: 0,
    objectsDone: 0,
    filesTotal: 0,
    filesDone: 0,
    lastRun: '2024-03-15T23:00:00Z',
    error: null,
  },

  importRunning: {
    running: true,
    currentObject: 'M42',
    telescopeId: 'scope-1',
    telescopeName: 'Seestar S50',
    transportKind: 'smb' as const,
    objectsTotal: 3,
    objectsDone: 1,
    filesTotal: 30,
    filesDone: 12,
    currentObjectFilesTotal: 30,
    currentObjectFilesDone: 12,
    bytesTotal: 104857600,
    bytesDone: 52428800,
    skippedFiles: 0,
    lastRun: null,
    error: null,
    startedAt: new Date(Date.now() - 30_000).toISOString(),
    warmingThumbnails: null,
  },

  // Tonight's observable targets, in the current PlannerTarget shape returned
  // by GET /planner/tonight (see src/lib/api/planner.ts). The planner library
  // pane renders these; the timeline/night-window fields are added by the route
  // handler since they're computed relative to "now".
  plannerTargets: [
    {
      id: 'M42',
      ngcName: 'NGC 1976',
      name: 'Orion Nebula',
      type: 'Emission Nebula',
      typeCode: 'Neb',
      constellation: 'Orion',
      magnitude: 4.0,
      majorAxisArcmin: 85,
      ra: 5.58,
      dec: -5.39,
      commonNames: ['Orion Nebula'],
      messier: 42,
      altNow: 35,
      azNow: 150,
      maxAlt: 55,
      maxAltTime: null,
      risesAt: null,
      setsAt: null,
      isInWishlist: false,
      isAlreadyImaged: true,
      libraryObjectId: 'obj-m42',
    },
    {
      id: 'M45',
      ngcName: '',
      name: 'Pleiades',
      type: 'Open Cluster',
      typeCode: 'OCl',
      constellation: 'Taurus',
      magnitude: 1.6,
      majorAxisArcmin: 110,
      ra: 3.79,
      dec: 24.12,
      commonNames: ['Pleiades'],
      messier: 45,
      altNow: 40,
      azNow: 200,
      maxAlt: 68,
      maxAltTime: null,
      risesAt: null,
      setsAt: null,
      isInWishlist: true,
      isAlreadyImaged: false,
      libraryObjectId: null,
    },
    {
      id: 'M51',
      ngcName: 'NGC 5194',
      name: 'Whirlpool Galaxy',
      type: 'Galaxy',
      typeCode: 'Gx',
      constellation: 'Canes Venatici',
      magnitude: 8.4,
      majorAxisArcmin: 11,
      ra: 13.49,
      dec: 47.19,
      commonNames: ['Whirlpool Galaxy'],
      messier: 51,
      altNow: 50,
      azNow: 90,
      maxAlt: 72,
      maxAltTime: null,
      risesAt: null,
      setsAt: null,
      isInWishlist: false,
      isAlreadyImaged: false,
      libraryObjectId: null,
    },
  ],

  wishlist: [
    {
      id: 'w-m42',
      objectId: 'M42',
      name: 'Orion Nebula',
      type: 'Emission Nebula',
      constellation: 'Orion',
      magnitude: 4.0,
      majorAxisArcmin: 85,
      priority: 'high',
      notes: '',
      addedAt: '2026-01-02T12:00:00.000Z',
    },
    {
      id: 'w-m94',
      objectId: 'M94',
      name: 'M94',
      type: 'Galaxy',
      constellation: 'Canes Venatici',
      magnitude: 8.2,
      majorAxisArcmin: 11,
      priority: 'medium',
      notes: '',
      addedAt: '2026-01-03T12:00:00.000Z',
    },
    {
      id: 'w-ngc104',
      objectId: 'NGC104',
      name: '47 Tucanae',
      type: 'Globular Cluster',
      constellation: 'Tucana',
      magnitude: 4.0,
      majorAxisArcmin: 50,
      priority: 'low',
      notes: '',
      addedAt: '2026-01-04T12:00:00.000Z',
    },
  ],

  // A DSO-catalog entry that never clears the horizon from the mock observer
  // (lat 37.77, far-southern declination). The planner omits it from
  // /planner/tonight, so a search must surface it from the full /dso catalog as
  // a dimmed, non-draggable "not observable" row.
  dsoBelowHorizon: {
    id: 'NGC104',
    ngcName: 'NGC 104',
    name: '47 Tucanae',
    type: 'Globular Cluster',
    typeCode: 'GCl',
    constellation: 'Tucana',
    magnitude: 4.0,
    majorAxisArcmin: 50,
    ra: 0.4,
    dec: -72.08,
    commonNames: ['47 Tucanae'],
    messier: null,
  },

  // Up at some point in the year from the mock observer, but not tonight: the
  // "so when is it actually visible" case a wishlist card has to answer.
  dsoOffSeason: {
    id: 'M94',
    ngcName: 'NGC 4736',
    name: 'M94',
    type: 'Galaxy',
    typeCode: 'Gx',
    constellation: 'Canes Venatici',
    magnitude: 8.2,
    majorAxisArcmin: 11,
    ra: 12.85,
    dec: 41.12,
    commonNames: [],
    messier: 94,
  },

  altitudeCurve: {
    objectId: 'M42',
    points: Array.from({ length: 48 }, (_, i) => ({
      time: new Date(Date.now() + i * 30 * 60 * 1000).toISOString(),
      alt: Math.max(0, 55 * Math.sin((i / 48) * Math.PI)),
      az: (i / 48) * 360,
    })),
    maxAlt: 55,
    transitTime: '2024-03-15T23:00:00Z',
    risesAt: '2024-03-15T20:00:00Z',
    setsAt: '2024-03-16T02:00:00Z',
  },

  storageStats: {
    // Must be true: StorageDashboard renders the per-object telescope table
    // only in its online branch, and every storage.spec assertion about object
    // rows/sizes/counts depends on that table being present.
    telescopeOnline: true,
    // Must be a SeeStar kind: the whole "SeeStar Storage" section (table and
    // stat tiles) is gated on isSeestarKind(telescopeKind).
    telescopeKind: 'seestar-s50',
    objects: [
      {
        id: 'M42',
        name: 'Orion Nebula',
        totalSize: 524288000,
        fileCount: 45,
        subFrameCount: 30,
        subFrameSize: 31457280,
        imageCount: 3,
        fitsCount: 12,
        oldestFile: '2024-01-15T00:00:00Z',
        newestFile: '2024-03-15T00:00:00Z',
      },
      {
        id: 'M31',
        name: 'Andromeda Galaxy',
        totalSize: 209715200,
        fileCount: 22,
        subFrameCount: 0,
        subFrameSize: 0,
        imageCount: 2,
        fitsCount: 8,
        oldestFile: '2024-02-20T00:00:00Z',
        newestFile: '2024-02-20T00:00:00Z',
      },
    ],
  },

  systemStorage: {
    disk: {
      total: 500107862016,
      used: 250053931008,
      free: 250053931008,
      usedPercent: 50,
      totalFormatted: '500 GB',
      usedFormatted: '250 GB',
      freeFormatted: '250 GB',
    },
    dataDir: { path: '/data', size: 734003200, files: 67, sizeFormatted: '700 MB' },
  },

  // Library location + migration. Without this the page falls through to the
  // real backend, which answers 401 in a fresh browser context, and the
  // LibraryUnavailableBanner renders its error state on every page.
  libraryLocation: {
    location: {
      path: '/data/library',
      isDefault: true,
      available: true,
      libraryId: 'lib-1',
      locationType: 'local',
      defaultPath: '/data/library',
      network: { host: '', share: '', domain: '', username: '', subpath: '' },
      networkLibrarySupported: true,
      pinned: false,
    },
    migration: {
      phase: 'idle',
      fromPath: null,
      toPath: null,
      bytesTotal: 0,
      bytesCopied: 0,
      filesTotal: 0,
      filesCopied: 0,
      error: null,
      startedAt: null,
      completedAt: null,
      previousPath: null,
      adopted: null,
    },
  },

  // Shape must track `ForecastData` in lib/api/planner.ts. This drifted badly
  // (it used to carry `moon`/`clouds`/`tonight.score`, none of which the client
  // reads) and every assertion in forecast.spec.ts was failing against a page
  // that had crashed on `forecast.nightRatings.map`. Times are built relative
  // to now so tonight's window always contains hourly data.
  forecast: buildForecastMock(),
  outlook: buildOutlookMock(),

  // Observing sites. `latitude`/`longitude` must be non-null or every
  // location-gated page falls back to its "Location not set" empty state.
  sites: [
    {
      id: 'site-1',
      name: 'Backyard',
      latitude: 37.77,
      longitude: -122.42,
      timezone: 'America/Los_Angeles',
      minAlt: 20,
      horizonProfile: Array.from({ length: 36 }, () => 0),
      visibleSkyMap: [],
      bortleClass: 5,
      isDefault: true,
      sortOrder: 0,
      createdAt: '2024-03-01T00:00:00Z',
    },
  ],

  connectionTest: {
    connected: true,
    objectCount: 15,
    error: null,
  },

  connectionTestFailed: {
    connected: false,
    objectCount: 0,
    error: 'Connection refused: no route to host',
  },

  note: {
    id: 'note-1',
    objectId: 'M42',
    date: '2024-03-15',
    bortleClass: 5,
    seeingRating: 3,
    transparencyRating: 4,
    moonPhase: 'waxing crescent',
    moonIllumination: 0.2,
    equipment: 'Seestar S50',
    notes: 'Good session, nice transparency.',
    rating: 4,
    location: 'Backyard',
    createdAt: '2024-03-15T23:00:00Z',
    updatedAt: '2024-03-15T23:00:00Z',
  },

  telescopes: [
    { id: 'scope-1', name: 'Seestar S50', model: 'S50', hostname: '192.168.1.100', isActive: true },
  ],

  telescopeStatus: {
    configured: true,
    hostname: '192.168.1.100',
    online: false,
    latencyMs: null,
    checkedAt: null,
  },

  allTelescopeStatusList: [
    {
      id: 'scope-1',
      name: 'Seestar S50',
      color: '#22c55e',
      kind: 'seestar',
      hostname: '192.168.1.100',
      configured: true,
      online: false,
      latencyMs: null,
      checkedAt: null,
      transportKind: 'smb' as const,
    },
  ],

  importHistory: {
    entries: [
      {
        id: 1,
        startedAt: '2024-03-15T22:00:00Z',
        finishedAt: '2024-03-15T23:00:00Z',
        objectsTotal: 2,
        filesTotal: 20,
        newFiles: 18,
        bytesTotal: 524288000,
        bytesNew: 471859200,
        error: null,
        files: null,
        telescopeId: 'scope-1',
        telescopeName: 'Seestar S50',
        transportKind: 'smb' as const,
      },
    ],
    total: 1,
  },

  libraryImages: [
    {
      name: 'M42_2024-03-15.jpg',
      path: '/data/library/M42/2024-03-15/M42_2024-03-15.jpg',
      date: '2024-03-15',
      objectId: 'M42',
      objectName: 'Orion Nebula',
      objectType: 'Emission Nebula',
      distanceLy: 1344,
      downloadUrl: '/api/library/file?path=/data/library/M42/2024-03-15/M42_2024-03-15.jpg',
      thumbUrl: '/api/library/file/thumbnail?path=/data/library/M42/2024-03-15/M42_2024-03-15.jpg',
      previewUrl: '/api/library/file/thumbnail?w=2048&h=2048&path=/data/library/M42/2024-03-15/M42_2024-03-15.jpg',
      isFavorite: false,
      isProcessed: false,
    },
    {
      name: 'M31_2024-02-20.jpg',
      path: '/data/library/M31/2024-02-20/M31_2024-02-20.jpg',
      date: '2024-02-20',
      objectId: 'M31',
      objectName: 'Andromeda Galaxy',
      objectType: 'Galaxy',
      distanceLy: 2537000,
      downloadUrl: '/api/library/file?path=/data/library/M31/2024-02-20/M31_2024-02-20.jpg',
      thumbUrl: '/api/library/file/thumbnail?path=/data/library/M31/2024-02-20/M31_2024-02-20.jpg',
      previewUrl: '/api/library/file/thumbnail?w=2048&h=2048&path=/data/library/M31/2024-02-20/M31_2024-02-20.jpg',
      isFavorite: true,
      isProcessed: false,
    },
    {
      // A distinct object from the two raw entries above, deliberately: reusing
      // an existing objectName here would give getByText('Andromeda Galaxy')
      // two matches and break every existing strict-mode assertion in
      // image-gallery.spec.ts that looks for it.
      name: 'NGC7000_final.jpg',
      path: 'NGC7000/processed/NGC7000_final.jpg',
      date: '2024-01-10',
      objectId: 'NGC7000',
      objectName: 'North America Nebula',
      objectType: 'Emission Nebula',
      distanceLy: 2590,
      downloadUrl: '/api/library/file?path=NGC7000/processed/NGC7000_final.jpg',
      thumbUrl: '/api/library/file/thumbnail?path=NGC7000/processed/NGC7000_final.jpg',
      previewUrl: '/api/library/file/thumbnail?w=2048&h=2048&path=NGC7000/processed/NGC7000_final.jpg',
      isFavorite: false,
      isProcessed: true,
    },
  ],

  dsoSearchResults: [
    {
      id: 'M63',
      name: 'Sunflower Galaxy',
      type: 'Galaxy',
      constellation: 'Canes Venatici',
      magnitude: 8.6,
      ra: '13h 15m 49s',
      dec: '+42° 01′ 45″',
    },
  ],
};

// ─── Route matchers ───────────────────────────────────────────────────────────

export function json(data: unknown, status = 200): Parameters<Route['fulfill']>[0] {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(data),
  };
}

/**
 * Register all API mocks. Call in beforeEach or at the start of each test.
 */
export async function mockAllRoutes(page: Page) {
  /**
   * A floor under every other handler, registered first so that everything mocked
   * below wins (Playwright runs the most recently added matching route first).
   *
   * A request this suite does not mock must not reach a real backend. When a Nebulis
   * dev server is listening on the API port, it answers 401 for these specs' test
   * token, and `fetchJSON` clears the stored token on ANY 401. `AuthProvider` reads a
   * missing token as open-access **admin**, so the two viewer specs on the observation
   * page see the admin-only menu items and fail, with nothing wrong in the code. That
   * is a real failure of this suite's determinism, and it depends only on whether
   * something happens to be running on the developer's machine.
   *
   * The pattern is anchored to a first path segment of `api` rather than matching that
   * segment anywhere in the path: the Vite dev server serves modules from
   * `/src/lib/api/`, and a looser glob `**` + `/api/` + `**` swallows those and breaks
   * every page load. External hosts are left alone, which is what keeps the map tiles
   * in the share specs able to load.
   */
  await page.route(/^https?:\/\/[^/]+\/api\//, r =>
    r.fulfill(
      json(
        {
          ok: false,
          error: {
            code: 'UNMOCKED_IN_E2E',
            message: `No e2e mock for ${r.request().method()} ${new URL(r.request().url()).pathname}. Add one to tests/e2e/fixtures/mocks.ts.`,
          },
        },
        503,
      ),
    ),
  );

  // Auth
  await page.route('**/api/auth/status', r => r.fulfill(json(ok(MOCK.authStatus))));
  await page.route('**/api/auth/login', r => r.fulfill(json(ok(MOCK.loginResponse))));
  await page.route('**/api/auth/me', r => r.fulfill(json(ok(MOCK.loginResponse.user))));
  await page.route('**/api/auth/users', async r => {
    if (r.request().method() === 'POST') {
      r.fulfill(json(ok([...MOCK.users, { id: 'new-user', username: 'newuser', displayName: 'New User', email: 'new@example.com', createdAt: new Date().toISOString() }])));
    } else {
      r.fulfill(json(ok(MOCK.users)));
    }
  });
  await page.route('**/api/auth/users/**', async r => {
    const method = r.request().method();
    if (method === 'DELETE') {
      r.fulfill(json(ok(MOCK.users.slice(0, 1))));
    } else if (method === 'PUT') {
      r.fulfill(json(ok({ updated: true })));
    } else {
      r.fulfill(json(ok(MOCK.users)));
    }
  });

  // Settings
  await page.route('**/api/settings', async r => {
    if (r.request().method() === 'PUT') {
      r.fulfill(json(ok(MOCK.settings)));
    } else {
      r.fulfill(json(ok(MOCK.settings)));
    }
  });
  await page.route('**/api/settings/generate-api-key', r =>
    r.fulfill(json(ok({ ...MOCK.settings, apiKey: 'new-api-key-123', hasApiKey: true }))));
  await page.route('**/api/settings/api-key', r =>
    r.fulfill(json(ok({ ...MOCK.settings, apiKey: '', hasApiKey: false }))));

  // Library objects. Registered least-specific first so the specific endpoints
  // win (Playwright runs the most recently registered matching handler first).
  // Otherwise the `objects/**` catch-all would intercept the sessions/files
  // endpoints and return a single object instead.
  // The tour's demo object, planted on start and purged on exit. These mocks
  // already serve a populated library, so the server would decline to plant
  // one; `planted: false` is the honest answer for this fixture.
  await page.route('**/api/library/sample-object', r =>
    r.fulfill(json(ok({ object: false, location: false }))));
  await page.route('**/api/library/objects', r => r.fulfill(json(ok(MOCK.objects))));
  await page.route('**/api/library/objects/**', r => r.fulfill(json(ok(MOCK.objects[0]))));
  await page.route('**/api/library/objects/*/favorite', r => r.fulfill(json(ok({ objectId: 'M42', isFavorite: true }))));
  await page.route('**/api/library/objects/M31/sessions', r =>
    r.fulfill(json(ok([MOCK.sessions[0]]))));
  await page.route('**/api/library/objects/M42/integration', r =>
    r.fulfill(json(ok({ totalExposure: 600, stackedFrames: 120, sessions: 3 }))));
  await page.route('**/api/library/objects/M42/sessions', r => r.fulfill(json(ok(MOCK.sessions))));
  // Same catch-all hazard as the sessions endpoints above: without this,
  // `objects/**` answers the object page's capture query with a single object.
  await page.route('**/api/library/objects/*/capture', r => r.fulfill(json(ok(MOCK.objectCapture))));
  // File-location panel. Same catch-all hazard: `objects/**` would answer with
  // a single object and the modal would render garbage.
  await page.route('**/api/library/objects/*/location*', r =>
    r.fulfill(json(ok({
      storage: 'local',
      libraryRoot: '/srv/nebulis/library',
      object: { relPath: 'M42', path: '/srv/nebulis/library/M42', exists: true },
      session: null,
      variants: [],
    }))));
  await page.route('**/api/library/objects/M42/sessions/2024-03-15/files', r =>
    r.fulfill(json(ok(MOCK.sessionFiles))));
  // Processed images, per session and per object. Without these the
  // `objects/**` catch-all above answers with a single object, and the
  // observation page throws `processedImages.find is not a function` the
  // moment that response lands, taking the whole page down mid-test.
  await page.route('**/api/library/objects/*/sessions/*/processed-images', r =>
    r.fulfill(json(ok([]))));
  await page.route('**/api/library/objects/*/processed-images', r =>
    r.fulfill(json(ok([]))));
  // Processing-project archives (object page's ObjectProjectArchivesSection).
  // Same catch-all hazard: without this, `objects/**` answers with a single
  // object and `archives.map is not a function` crashes the page.
  await page.route('**/api/library/objects/*/project-archives', r =>
    r.fulfill(json(ok([]))));
  // The Combined object page (the default) asks for its pictures here. Without this the catch-all above answers
  // with a single object and `facets.nights` is undefined, which crashes the page.
  await page.route('**/api/library/objects/*/media**', r =>
    r.fulfill(json(ok({
      counts: { all: 0, processed: 0, telescope: 0, nights: 0, sub: 0, project: 0, video: 0 },
      facets: { telescopes: [], filters: [], nights: [], formats: [] },
      groups: [], items: [], total: 0, nextOffset: null,
    }))));
  // Same catch-all hazard again: the object page's admin-only trash-count
  // queries hit these two, and without a mock `deletedObjectsAll` ends up as
  // a single MOCK.objects[0] object rather than an array, throwing
  // `.filter is not a function` and crashing the whole page via ErrorBoundary.
  await page.route('**/api/library/objects/deleted', r => r.fulfill(json(ok([]))));
  await page.route('**/api/library/objects/deleted-sessions', r => r.fulfill(json(ok([]))));

  // Curated object-type filter groups (drives the top-row filter chips). Mirrors
  // server/lib/library/objectFilters.ts. The path is distinct from `objects` so
  // it does not collide with the objects routes above.
  await page.route('**/api/library/object-filters', r => r.fulfill(json(ok([
    { id: 'all', label: 'All', matchTypes: [] },
    { id: 'solar-system', label: 'Solar System', matchTypes: ['Planet', 'Natural Satellite', 'Dwarf Planet', 'Asteroid', 'Comet'], matchMode: 'exact' },
    { id: 'comet', label: 'Comet', matchTypes: ['Comet'], matchMode: 'exact' },
    { id: 'star', label: 'Star', matchTypes: ['Star', 'Double Star', 'Binary Star', 'Variable Star'], matchMode: 'exact' },
    { id: 'galaxy', label: 'Galaxy', matchTypes: ['Galaxy'] },
    { id: 'nebula', label: 'Nebula', matchTypes: ['Nebula'] },
    { id: 'cluster', label: 'Cluster', matchTypes: ['Cluster'] },
    { id: 'supernova-remnant', label: 'Supernova Remnant', matchTypes: ['Supernova Remnant'] },
    { id: 'planetary-nebula', label: 'Planetary Nebula', matchTypes: ['Planetary Nebula'] },
    { id: 'unknown', label: 'Unknown', matchTypes: ['Unknown'], matchMode: 'exact' },
  ]))));

  // Per-object work totals for the Library's Mosaic layout. The wall waits for this before packing, so without it
  // every mosaic test would sit on the loading state until the request failed.
  await page.route('**/api/library/cluster', r => r.fulfill(json(ok(MOCK.cluster))));

  // Import
  await page.route('**/api/library/import/history**', r => r.fulfill(json(ok(MOCK.importHistory))));
  await page.route('**/api/library/import/status', r => r.fulfill(json(ok(MOCK.importStatus))));
  await page.route('**/api/library/import', async r => {
    if (r.request().method() === 'POST') {
      r.fulfill(json(ok({ started: true, objectId: null })));
    } else {
      r.fulfill(json(ok(MOCK.importStatus)));
    }
  });

  // Library images (photo gallery)
  await page.route('**/api/library/all-images**', r =>
    r.fulfill(json(ok({ items: MOCK.libraryImages, total: MOCK.libraryImages.length, nextOffset: null }))));
  await page.route('**/api/library/images/favorite**', r =>
    r.fulfill(json(ok({ ...MOCK.libraryImages[0], isFavorite: true }))));

  // Observations
  await page.route('**/api/library/observations', r => r.fulfill(json(ok(MOCK.observations))));
  await page.route('**/api/library/observations/**', r => r.fulfill(json(ok(MOCK.observationDetail))));

  // Catalog. Registered least-specific first so the specific endpoints win
  // (Playwright runs the most recently registered matching handler first).
  // Otherwise the `**/api/catalog/**` catch-all would intercept `/M42/info`
  // and `/M42/image` and return the plain catalog entry.
  await page.route('**/api/catalog', r => r.fulfill(json(ok([MOCK.catalogEntry]))));
  await page.route('**/api/catalog/**', r => r.fulfill(json(ok(MOCK.catalogEntry))));
  await page.route('**/api/catalog/search**', r => r.fulfill(json(ok(MOCK.dsoSearchResults))));
  await page.route('**/api/catalog/M42', r => r.fulfill(json(ok(MOCK.catalogEntry))));
  await page.route('**/api/catalog/M42/image**', r =>
    r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('') }));
  await page.route('**/api/catalog/M42/info', r =>
    r.fulfill(json(ok({ ...MOCK.catalogEntry, wikiSummary: 'The Orion Nebula (also known as Messier 42) is a diffuse nebula.' }))));

  // Notes. Least-specific first so specific endpoints win (Playwright runs the
  // most recently registered matching handler first).
  await page.route('**/api/notes/**', async r => {
    if (r.request().method() === 'DELETE') {
      r.fulfill(json(ok({ deleted: true })));
    } else if (r.request().method() === 'PUT') {
      r.fulfill(json(ok(MOCK.note)));
    } else {
      r.fulfill(json(ok(MOCK.note)));
    }
  });
  await page.route('**/api/notes', async r => {
    if (r.request().method() === 'POST') {
      r.fulfill(json(ok(MOCK.note)));
    } else {
      r.fulfill(json(ok([MOCK.note])));
    }
  });
  await page.route('**/api/notes/object/**', r => r.fulfill(json(ok(MOCK.note))));
  await page.route('**/api/notes/object/M42/2024-03-15', r => r.fulfill(json(ok(MOCK.note))));

  // Planner. The night-window and timeline fields are anchored to "now" so the
  // dusk-to-dawn timeline always renders regardless of when the suite runs.
  await page.route('**/api/planner/tonight**', r => {
    const now = Date.now();
    const iso = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    r.fulfill(json(ok({
      locationSet: true,
      targets: MOCK.plannerTargets,
      totalVisible: MOCK.plannerTargets.length,
      nightStart: iso(-1),
      nightEnd: iso(8),
      sunset: iso(-2),
      sunrise: iso(9),
      timelineStart: iso(-2),
      timelineEnd: iso(9),
      moonIllumination: 42,
      moonPhase: 'Waxing Crescent',
      observerLat: 37.77,
      observerLon: -122.42,
      observerTimezone: 'America/Los_Angeles',
    })));
  });
  await page.route('**/api/planner/curve/**', r => r.fulfill(json(ok(MOCK.altitudeCurve))));
  await page.route('**/api/planned-sessions**', r => {
    if (r.request().method() === 'GET') r.fulfill(json(ok([])));
    else r.fulfill(json(ok({ id: 1 })));
  });

  // DSO catalog. The browse/search endpoint (GET /dso?q=) drives the planner's
  // below-horizon backfill, so match the query against the observable targets
  // plus the below-horizon entry.
  await page.route('**/api/dso**', r => {
    const url = new URL(r.request().url());
    const q = (url.searchParams.get('q') ?? '').toLowerCase().replace(/\s+/g, '');
    const catalog = [...MOCK.plannerTargets, MOCK.dsoBelowHorizon, MOCK.dsoOffSeason];
    const matches = (e: { id: string; ngcName: string; name: string; commonNames: string[] }) =>
      [e.id, e.ngcName, e.name, ...e.commonNames].some(f => (f ?? '').toLowerCase().replace(/\s+/g, '').includes(q));
    const results = q ? catalog.filter(matches) : catalog;
    r.fulfill(json(ok({ results, total: results.length })));
  });

  // Storage
  await page.route('**/api/storage/system', r => r.fulfill(json(ok(MOCK.systemStorage))));
  await page.route('**/api/storage', r => r.fulfill(json(ok(MOCK.storageStats))));
  // Library-side storage table. Kept empty on purpose: storage.spec targets the
  // telescope table, and populating this with the same object names would make
  // its `getByText('Orion Nebula')` locators resolve to two elements.
  await page.route('**/api/storage/library', r => r.fulfill(json(ok({ objects: [] }))));
  await page.route('**/api/storage/library-location', r => r.fulfill(json(ok(MOCK.libraryLocation))));

  // Forecast
  await page.route('**/api/forecast**', r => r.fulfill(json(ok(MOCK.forecast))));
  // After the catch-all above, so it wins (the last matching handler runs):
  // the two-week outlook is its own endpoint with its own shape.
  await page.route('**/api/forecast/outlook**', r => r.fulfill(json(ok(MOCK.outlook))));
  await page.route('**/api/forecast/climate**', r =>
    r.fulfill(json(ok(buildClimateMock(new URL(r.request().url()).searchParams.has('ra'))))));

  // Observing sites. Without these the Forecast and Planner pages resolve no
  // coordinates and render the "Location not set" prompt instead of any
  // content. Register least to most specific (see the telescopes note below).
  await page.route('**/api/sites', r => r.fulfill(json(ok(MOCK.sites))));
  await page.route('**/api/sites/active', r => r.fulfill(json(ok(MOCK.sites[0]))));

  // Telescopes. Playwright checks routes in reverse registration order (the
  // most recently added handler that matches wins), so register from least to
  // most specific: the catch-all first, the exact endpoints last. Otherwise the
  // `**/api/telescopes/**` catch-all would intercept `/status/all` and return a
  // single telescope object, breaking `allStatus.filter` in the Layout shell.
  await page.route('**/api/telescopes/**', r => r.fulfill(json(ok(MOCK.telescopes[0]))));
  await page.route('**/api/telescopes', r => r.fulfill(json(ok(MOCK.telescopes))));
  await page.route('**/api/telescopes/active', r => r.fulfill(json(ok(MOCK.telescopes[0]))));
  await page.route('**/api/telescopes/status', r => r.fulfill(json(ok(MOCK.telescopeStatus))));
  await page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok(MOCK.allTelescopeStatusList))));

  // Telescope connection test. The endpoint moved from /api/telescope/test to
  // /api/telescopes/test-connection when telescope profiles went plural.
  await page.route('**/api/telescopes/test-connection', r => r.fulfill(json(ok(MOCK.connectionTest))));

  // Version, update status and last-seen version. Every authenticated page load
  // fetches these. Left unmocked they fall through to the real backend, which
  // answers 401 for a test token, and src/lib/api/client.ts clears the stored
  // token on ANY 401. That silently flipped role-gated specs (viewer/admin) to
  // the open-access fallback. Shapes mirror VersionInfo
  // (SettingsHeader / WhatsNewAutoPopup) and UpdateStatus (lib/api/update.ts).
  // lastSeenVersion === version so the What's New gate stays closed.
  await page.route('**/api/meta/version', r =>
    r.fulfill(json(ok({ version: '1.0.0', shortVersion: '1.0.0', build: 1 }))));
  await page.route('**/api/meta/update', r =>
    r.fulfill(json(ok({
      platform: null,
      channel: 'stable',
      autoUpdateEnabled: false,
      currentVersion: '1.0.0',
      currentBuild: 1,
      latestVersion: null,
      latestBuild: null,
      updateAvailable: false,
      mandatory: false,
      notesUrl: null,
      staged: false,
      applyRequested: false,
      applyUnanswered: false,
      lastCheckedAt: null,
      lastError: null,
    }))));
  await page.route('**/api/preferences/last-seen-version', r =>
    r.fulfill(json(ok({ lastSeenVersion: '1.0.0' }))));
  // The one-time "Enjoying Nebulis?" ask has been seen, so it never sits over a spec's clicks.
  // support-ask.spec.ts overrides this route to test the ask itself.
  await page.route('**/api/preferences/support-ask', r =>
    r.fulfill(json(ok({ seenAt: '2026-01-01T00:00:00.000Z' }))));
  // No saved UI settings, so each spec runs with the settings it put in localStorage. A PATCH is echoed back.
  await page.route('**/api/preferences/ui', r =>
    r.fulfill(json(ok(r.request().method() === 'PATCH' ? r.request().postDataJSON() : {}))));

  // The "About Control" popup has been seen too. control-intro.spec.ts overrides this.
  await page.route('**/api/preferences/control-intro', r =>
    r.fulfill(json(ok({ seenAt: '2026-01-01T00:00:00.000Z' }))));

  // Thumbnails — return a tiny blank PNG
  await page.route('**/thumbnail**', r =>
    r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('') }));
  await page.route('**/*.jpg', r =>
    r.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.from('') }));

  // Health
  await page.route('**/api/health', r =>
    r.fulfill(json(ok({ status: 'healthy', version: '1.0.0', uptime: 3600, timestamp: new Date().toISOString(), telescopeOnline: false }))));
}

/**
 * Override a single route with different data (e.g. for error-state tests).
 */
export async function mockRoute(page: Page, pattern: string, data: unknown, status = 200) {
  await page.route(pattern, r => r.fulfill(json(ok(data), status)));
}

export async function mockRouteError(page: Page, pattern: string, message: string, status = 500) {
  await page.route(pattern, r =>
    r.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: { code: 'ERROR', message } }),
    }));
}

/**
 * Page banners start minimized. A test that reads something only the open
 * banner shows (a heading, a progress bar, a footer control) calls this before it navigates.
 */
export async function expandBanners(page: Page) {
  await page.addInitScript(() => {
    try {
      for (const name of ['backup']) localStorage.setItem(`nebulis-${name}-hero-collapsed`, '0');
    } catch { /* storage unavailable: the default applies */ }
  });
}

/**
 * Set up a viewer session: places a fake token in localStorage so AuthContext
 * calls /api/auth/me, then overrides that endpoint to return a viewer user.
 *
 * Call BEFORE page.goto().
 */
export async function mockViewerAuth(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('nebulis_auth_token', 'viewer-test-token');
  });
  await page.route('**/api/auth/me', r => r.fulfill(json(ok(MOCK.viewerUser))));
}

/**
 * Set up an explicit admin session.
 * The default (no token in localStorage) already resolves to admin, but use this
 * when you need to explicitly assert the admin path through /api/auth/me.
 *
 * Call BEFORE page.goto().
 */
export async function mockAdminAuth(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('nebulis_auth_token', 'admin-test-token');
  });
  await page.route('**/api/auth/me', r => r.fulfill(json(ok(MOCK.loginResponse.user))));
}

/** Rows for GET /wishlist, covering the three card states: up tonight with a
 *  target (M42), off-season but visible later in the year (M94), and never
 *  above the observer's minimum altitude (NGC104).
 *
 *  Deliberately NOT part of `mockAllRoutes`: a populated wishlist changes what
 *  the Planner's own panel renders, so only the spec that wants it opts in. */
export async function mockWishlist(page: Page, items = MOCK.wishlist) {
  await page.route('**/api/wishlist', r => r.fulfill(json(ok(items))));
}

/**
 * Override auth/status to return hasUsers=false (open-access, no login gate).
 * Use when tests need a clean no-login state without worrying about the login
 * modal appearing once the auth status query resolves.
 *
 * Call BEFORE page.goto() (or before mockAllRoutes to take precedence).
 */
export async function mockOpenAuth(page: Page) {
  await page.route('**/api/auth/status', r =>
    r.fulfill(json(ok({ hasUsers: false, requiresSetup: false }))));
}

/**
 * Override auth/status to return hasUsers=true. With no stored token this makes
 * App.tsx show the login modal, so the auth-gate specs can exercise it.
 *
 * Call AFTER mockAllRoutes so this route registration takes precedence
 * (Playwright runs the most recently registered matching handler first).
 */
export async function mockHasUsers(page: Page) {
  await page.route('**/api/auth/status', r =>
    r.fulfill(json(ok({ hasUsers: true, requiresSetup: false }))));
}

// ─── External archive ───────────────────────────────────────────────────────

export interface ArchiveRouteOptions {
  /** Which destination state the status endpoint should report. */
  destinationState?: 'unconfigured' | 'offline' | 'absent' | 'match' | 'foreign' | 'invalid-path';
  foundArchiveId?: string | null;
  /** Config as the status endpoint reports it, and as PUT echoes it back. */
  config?: Record<string, unknown>;
  /** The network half of the config, for a share destination. */
  network?: Record<string, unknown>;
  /** Anything else the destination view should carry. */
  destination?: Record<string, unknown>;
  /** What the Test connection button should be told. */
  testResult?: { ok: boolean; reason: string | null };
  /** The folders the share browser should offer. */
  shareDirectories?: Array<{ name: string; path: string }>;
  shareBrowsePath?: string;
  objects?: Array<Record<string, unknown>>;
  files?: Array<Record<string, unknown>>;
  /** What the restore endpoint reports. `conflicts` drives the overwrite prompt. */
  restore?: { restored?: number; skipped?: number; conflicts?: string[]; failures?: string[] };
}

/**
 * The archive's endpoints, so the Settings section and the browse modal can be
 * driven without a real disk.
 *
 * Register AFTER mockAllRoutes: Playwright runs the most recently registered
 * matching handler first, and the archive paths are specific enough that they would
 * otherwise be shadowed by nothing, but keeping the convention makes the order
 * obvious at a glance.
 *
 * `**\/archive/contents**` needs the trailing wildcard: Playwright anchors a glob to
 * the whole URL, so a bare `.../contents` never matches the `?folder=` variant.
 */
export async function mockArchiveRoutes(page: Page, options: ArchiveRouteOptions = {}): Promise<void> {
  const destinationState = options.destinationState ?? 'match';
  const network = {
    host: '',
    share: '',
    domain: '',
    username: '',
    hasPassword: false,
    subpath: '',
    ...options.network,
  };
  const config: Record<string, unknown> = {
    // The master switch is on in the fixture, because most of the archive journeys
    // are about what a configured archive does. A test that is about the disabled
    // state passes `config: { enabled: false }`.
    enabled: true,
    path: '/Volumes/Archive',
    locationType: 'local',
    network,
    archiveId: 'archive-1',
    scope: 'all',
    selectedObjects: [],
    includeSubframes: true,
    copyMinAgeDays: 0,
    copyMinAgeEnabled: false,
    scheduleEnabled: false,
    scheduleMode: 'daily',
    scheduleHour: 2,
    scheduleMinute: 0,
    scheduleIntervalHours: 24,
    scheduleCron: '',
    retentionDays: 0,
    retentionEnabled: false,
    retentionSubframesOnly: false,
    removeLocalAfter: false,
    lastRunAt: '',
    lastResult: '',
    ...options.config,
  };
  /** The mock keeps what it was told, so a save is visible to the read that follows
   *  it. A fixture that answered every GET with the original object could not show a
   *  destination being chosen at all. */
  let savedConfig: Record<string, unknown> = { ...config };

  /** How a destination is described, from the config it describes. The display path
   *  for a share is the share itself, not the directory it is mounted at. */
  function destinationView(state: string, foundArchiveId: string | null): Record<string, unknown> {
    const active = savedConfig.network as Record<string, unknown>;
    const subpath = String(active.subpath ?? '');
    return {
      state,
      path: savedConfig.locationType === 'network'
        ? `\\\\${String(active.host ?? '')}\\${String(active.share ?? '')}${subpath === '' ? '' : `\\${subpath}`}`
        : savedConfig.path,
      foundArchiveId,
      locationType: savedConfig.locationType,
      network: active,
      networkSupported: true,
      sameDiskAsLibrary: false,
    };
  }

  let savedDestination: Record<string, unknown> = {
    ...destinationView(destinationState, options.foundArchiveId ?? null),
    ...options.destination,
  };

  function view(): { config: Record<string, unknown>; destination: Record<string, unknown> } {
    return { config: savedConfig, destination: savedDestination };
  }

  function applyPatch(patch: Record<string, unknown>): void {
    const next = { ...savedConfig, ...patch };
    const nextNetwork = { ...(savedConfig.network as Record<string, unknown>), ...(patch.network as Record<string, unknown> | undefined) };
    // A password is never echoed back, exactly as the server behaves.
    delete nextNetwork.password;
    delete nextNetwork.clearPassword;
    next.network = nextNetwork;
    savedConfig = next;

    // A freshly saved destination has no archive on it yet, whichever kind it is.
    savedDestination = destinationView('absent', null);
  }


  const objects = options.objects ?? [
    { folderName: 'M 31', objectId: 'M31', willCreate: false, firstArchivedAt: '2026-01-01T00:00:00.000Z', lastArchivedAt: '2026-03-01T00:00:00.000Z', filesTotal: 2, subframes: 1, bytes: 2048, missingLocally: 1 },
  ];
  const files = options.files ?? [
    { relPath: '2026-01-01_22-00-00/Stacked_10_M31.jpg', isSubframe: false, bytes: 1024, presentLocally: true },
    { relPath: '2026-01-01_22-00-00/sub_00001_M31.fit', isSubframe: true, bytes: 1024, presentLocally: false },
  ];
  const restore = {
    ran: true,
    restored: options.restore?.restored ?? 1,
    skipped: options.restore?.skipped ?? 0,
    bytesRestored: 1024,
    conflicts: options.restore?.conflicts ?? [],
    failures: options.restore?.failures ?? [],
  };

  // "Run now" answers 202 at once; the finished run shows up on the status route.
  let runStarted = false;
  const finishedRun = { trigger: 'manual', finishedAt: new Date().toISOString(), result: { ran: true, copied: 2, skipped: 0, tooYoungSkipped: 0, linkedSkipped: 0, cancelled: false, bytesCopied: 2048, failures: [], warnings: [], localRemoved: 0, retentionRemoved: 0 } };
  await page.route('**/api/storage/archive/run/status', r =>
    r.fulfill(json(ok({ progress: { running: false, phase: 'idle', filesTotal: 0, filesDone: 0, bytesTotal: 0, bytesDone: 0, copied: 0, skipped: 0, warnings: [] }, running: false, lastRun: runStarted ? finishedRun : null }))));
  await page.route('**/api/storage/archive/run', r => {
    runStarted = true;
    return r.fulfill(json(ok({ started: true }), 202));
  });
  await page.route('**/api/storage/archive/retention/apply', r =>
    r.fulfill(json(ok({ removed: 2, bytesRemoved: 2048, failures: [], plan: { mode: 'whole-object', filesTotal: 2, warnings: [] } }))));
  await page.route('**/api/storage/archive/retention', r =>
    r.fulfill(json(ok({ plan: { mode: 'whole-object', filesTotal: 2, warnings: [] } }))));
  await page.route('**/api/storage/archive/contents**', r => {
    const url = r.request().url();
    r.fulfill(json(ok(url.includes('folder=') ? { files } : { objects })));
  });
  await page.route('**/api/storage/archive/restore', r => r.fulfill(json(ok(restore))));
  await page.route('**/api/storage/archive/adopt', r => r.fulfill(json(ok(view()))));
  await page.route('**/api/storage/archive/destination/test', r =>
    r.fulfill(json(ok(options.testResult ?? { ok: true, reason: null }))));
  await page.route('**/api/storage/archive/destination/browse**', r => {
    // The route is a POST because it may carry credentials, and a URL is the wrong
    // place for those. Refusing anything else here means a future client that went back
    // to a GET fails loudly instead of being quietly answered by this fixture.
    if (r.request().method() !== 'POST') {
      r.fulfill(json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } }, 405));
      return;
    }
    r.fulfill(json(ok({
      path: options.shareBrowsePath ?? '\\\\nas.local\\Archive',
      root: '\\\\nas.local\\Archive',
      directories: options.shareDirectories ?? [
        { name: 'Nebulis-Archive', path: '\\\\nas.local\\Archive\\Nebulis-Archive' },
        { name: 'Other', path: '\\\\nas.local\\Archive\\Other' },
      ],
    })));
  });
  await page.route('**/api/storage/archive', r => {
    if (r.request().method() === 'PUT') {
      const patch = JSON.parse(r.request().postData() ?? '{}') as Record<string, unknown>;
      applyPatch(patch);
    }
    r.fulfill(json(ok(view())));
  });
}
