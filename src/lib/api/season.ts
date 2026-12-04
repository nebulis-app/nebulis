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
  url: string;
}

export interface SeasonSummary {
  from: string;
  to: string;
  totals: { exposureSec: number; frames: number; nights: number; objects: number; newObjects: number; finishedObjects: number; images: number };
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
}

export function getSeason(from: string, to: string): Promise<SeasonSummary> {
  return fetchJSON<SeasonSummary>(`/season?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
}
