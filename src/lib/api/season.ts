import { fetchJSON } from './client';

export type NightSky = 'clear' | 'mixed' | 'cloudy';

export interface SeasonObject {
  objectId: string;
  name: string;
  catalogId: string | null;
  type: string | null;
  exposureSec: number;
  frames: number;
  nights: number;
  firstNight: string;
  lastNight: string;
  isNew: boolean;
  finished: boolean;
  thumbnailUrl: string;
  previewUrl: string;
  /** A catalog photo, because the user has no picture of their own. */
  isReference: boolean;
}

export interface SeasonNight {
  night: string;
  exposureSec: number;
  frames: number;
  objects: { objectId: string; name: string }[];
  telescopeIds: string[];
  score: number | null;
  avgCloud: number | null;
  moonIllum: number | null;
}

export interface SeasonImage {
  id: string;
  objectId: string;
  objectName: string;
  title: string;
  addedAt: string;
  /** Null for a format with no renderer. */
  url: string | null;
  previewUrl: string | null;
  path: string;
}

export type SeasonMoment = { night: string; objectId: string; objectName: string } & (
  | { kind: 'longestNight'; exposureSec: number }
  | { kind: 'firstLight'; telescopeName: string }
  | { kind: 'hours'; hours: number }
);

export type SeasonHighlight = { objectId: string; objectName: string; url: string; previewUrl: string; favorite: boolean; isReference: boolean } & (
  | { kind: 'mostTime'; exposureSec: number }
  | { kind: 'mostNights'; nights: number }
  | { kind: 'favorite' }
  | { kind: 'bestNight'; night: string; score: number }
  | { kind: 'latest' }
);

export interface SeasonSummary {
  from: string;
  to: string;
  totals: { exposureSec: number; frames: number; nights: number; nightsWithoutTime: number; objects: number; newObjects: number; finishedObjects: number; finishedNotImaged: number; images: number };
  unreadableFrames: number;
  weatherStatus: 'ok' | 'unavailable' | 'no-site';
  months: { month: string; exposureSec: number; nights: number }[];
  byTelescope: { telescopeId: string | null; name: string | null; exposureSec: number; nights: number }[];
  byFilter: { filter: string | null; exposureSec: number; frames: number }[];
  objects: SeasonObject[];
  bestNights: SeasonNight[];
  weather: {
    known: number; nights: number;
    clearImaged: number; clearMissed: number; mixedImaged: number; mixedMissed: number; cloudyImaged: number; cloudy: number;
    imagedUnknown: number;
  };
  images: SeasonImage[];
  previous: { year: number | null; partial: boolean; exposureSec: number; nights: number; objects: number } | null;
  moments: SeasonMoment[];
  highlights: SeasonHighlight[];
}

export function getSeason(from: string, to: string): Promise<SeasonSummary> {
  return fetchJSON<SeasonSummary>(`/season?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
}
