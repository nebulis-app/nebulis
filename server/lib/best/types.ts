/** The shapes behind "best" (Best tonight, Best now, Plan My Night). */

/** What an object's light is, as far as the Moon goes: galaxies and dusty nebulas, glowing nebulas, star clusters. */
export type SkyClass = 'dust' | 'glow' | 'cluster';

export interface BestSettings {
  quality: 'quick' | 'clean' | 'deep' | 'showpiece';
  nightStyle: 'deeper' | 'lighter';
  lean: 'started' | 'none' | 'new';
  moonless: 'none' | 'galaxies';
  objects: 'famous' | 'surprise';
  goalsBy: 'time' | 'snr';
  framing: 'normal' | 'strict' | 'mosaics';
  avoidMeridian: boolean;
  /** One setting for the whole server, because goals are shared; filled in here, never saved per account. */
  countStacked: boolean;
}

/** Good hours already shot: from sub-frames that are here, and worked out from stacks alone. */
export interface HaveHours { measured: number; estimated: number }

export type BestReason =
  | { key: 'goodHours'; hours: number; need: number }
  | { key: 'leftToDo'; hours: number }
  /** Both in hours on the clock. */
  | { key: 'goalLeft'; hours: number; goal: number }
  /** Light lost to the Moon, not the time it is up. */
  | { key: 'moonCosts'; percent: number }
  | { key: 'finished' | 'brightnessUnknown' | 'fillsFrame' | 'tightFrame' | 'tinyInFrame' | 'needsMosaic'
      | 'filterHandlesMoon' | 'moonDown' | 'nearBestOfYear' };

export interface BestResult {
  /** 0 to 100, whole numbers. For showing; the order is `rank`. */
  score: number;
  nowScore: number | null;
  /** The order, from 1. */
  rank: number;
  nowRank: number | null;
  /** High enough, and near its own best, in the next two hours. */
  wellPlacedNow: boolean;
  /** What is still needed, and which kind of hour that is: good hours, or clock hours for a goal the person set. */
  leftHours: number;
  leftBasis: 'good' | 'clock';
  parts: { comesOut: number; tonight: number; fit: number; worth: number };
  goodHours: number;
  neededHours: number;
  haveHours: HaveHours;
  finished: boolean;
  /** When it is well placed tonight. */
  from: string | null;
  to: string | null;
  telescopeId: string | null;
  brightnessKnown: boolean;
  /** At most three. */
  reasons: BestReason[];
}

/** Before the list is put in order. `raw` is the unrounded score the order comes from; it never leaves the server. */
export type ScoredTarget = Omit<BestResult, 'rank' | 'nowRank'> & { raw: number };
