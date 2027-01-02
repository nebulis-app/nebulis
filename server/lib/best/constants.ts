/**
 * Every number of the ranking rule. They were set by trying the rule at 12 sites over 24 nights each (well-known
 * objects reach the top ten in their best month 65% of the time, against 50% for the rule before it), and approved by
 * the owner on 2026-12-29. Change one only with a new run of that test.
 */

/** An hour at this altitude is worth sin(altitude) to this power: 1 overhead, 0.33 at 30 degrees. */
export const HEIGHT_POWER = 1.6;

/** How much of the sky's extra light counts against an object: all of it for galaxies and dust, little for stars. */
export const MOON_POWER = { dust: 1, glowNarrowband: 0.5, glowBroadband: 1, cluster: 0.25 } as const;
/** Magnitudes lost per air mass, a typical clear site. */
export const EXTINCTION = 0.22;
/** Degrees from the Moon under which an object is never offered, at new and at full Moon. */
export const MOON_DISTANCE = { thin: 15, full: 35 } as const;

/** Zenith sky brightness (mag/arcsec2) per Bortle class. The same table as src/lib/integrationSuggestion.ts. */
export const BORTLE_SQM: Readonly<Record<number, number>> = {
  1: 21.9, 2: 21.8, 3: 21.5, 4: 21.0, 5: 20.0, 6: 19.2, 7: 18.7, 8: 18.2, 9: 17.8,
};
export const REFERENCE_BORTLE = 4;

export const STEP_MINUTES = 15;

/** The score is 100 times the four parts, each to its power. */
export const WEIGHTS = { comesOut: 0.2, tonight: 0.25, fit: 0.15, worth: 0.4 } as const;
/** What a night is worth to an object that can also be shot on another: clusters do not need a dark one. */
export const CAN_WAIT = { dust: 1, glow: 0.9, cluster: 0.6 } as const;
export const WORTH = {
  famous: { picked: 1, listed: 0.85, named: 0.65, other: 0.3 },
  surprise: { picked: 0.85, listed: 0.85, named: 0.85, other: 0.3 },
} as const;
/** The order the apps' built-in object list numbers the tiers in. */
export const WORTH_TIERS = ['picked', 'listed', 'named', 'other'] as const;
/**
 * The lowest the fit part goes. An object too small for the telescope goes to `speck`, so it cannot rank high on its
 * fame alone. The objects in `KEPT_SMALL` are small and still worth shooting (M 57, M 97, the Cat's Eye), so they and
 * an object too large for the field keep `other`.
 */
export const FIT_FLOOR = { speck: 0.2, other: 0.4 } as const;
export const KEPT_SMALL: readonly string[] = ['M57', 'M97', 'NGC6543'];

export const LEAN_BOOST = 1.15;
export const MOONLESS_BOOST = 1.2;
/** Average lit Moon over the dark hours, 0 to 1, up to which a night counts as moonless. */
export const MOONLESS_MAX = 0.15;

export const QUALITY_FACTOR = { quick: 0.5, clean: 1, deep: 2, showpiece: 4 } as const;

/** Two rows closer than half the larger object's length, and at most this, show the same patch of sky. */
export const SAME_PATCH_MAX_ARCMIN = 60;
/** Objects that share a frame whatever their catalog sizes say: the Rosette, the Tadpoles, the Veil. */
export const SAME_PATCH_GROUPS: readonly (readonly string[])[] = [
  ['NGC2237', 'NGC2238', 'NGC2239', 'NGC2244'],
  ['IC410', 'NGC1893'],
  ['NGC6960', 'NGC6992', 'NGC6995', 'IC1340'],
];

export const NOW = { spanMinutes: 120, wellPlacedShare: 0.75, wellPlacedAlt: 30, minLeftMinutes: 45 } as const;

export const PLAN = {
  minBlockMinutes: 45,
  /** An object is usable while it is this close to its best two hours. */
  rateFloor: 0.6,
  bestWindowMinutes: 120,
  lighterMaxMinutes: 90,
  lighterMaxFraction: 0.5,
  /** Under this many good hours, tonight is not worth setting up for. */
  minGoodHours: 1,
  scorePower: 2,
  finishBonus: 0.25,
  changeCostHours: 0.25,
  /** Partial plans kept at each step. 150 was no better on 72 nights. */
  beam: 12,
  pool: 60,
  /** An object whose best two hours are worse than this earns proportionally less. */
  fullCreditRate: 0.6,
} as const;
