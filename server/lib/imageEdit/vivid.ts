/**
 * The Vivid look: richer color and a darker sky than Auto, tuned for the kind of object. It starts from Auto's recipe, so
 * the crop, the background and what a gray or stretched picture gets are as Auto would have them.
 */
import { STRETCH_PROFILES, type StretchProfileId } from './stretchProfile.js';
import type { Recipe } from './schemas.js';

interface Look {
  denoise: number;
  sharpen: { objects: number; stars: number };
  reduceStars: number;
  stretch: { background?: number; blackSigma?: number; lift: number; shoulder: number; coreProtect: number; coreCurve: boolean; coreDetail?: number };
  saturation: number;
  localContrast: number;
}

/** How clean the empty sky is made: it is darkened too, and grain left in it shows as specks. */
const SKY_DENOISE = 0.95;

/**
 * How far the sky is brought down. All the way (1) put it at 10 of 255, which buried IC 1396's gas and
 * cut the edges off M8 and the Horsehead's curtain. Half leaves it near 17, still well under Natural's 25.
 */
const SKY_DARK = 0.5;

/** The core is held with the soft mask, which keeps more of M42's and M8's structure than the curve. Set on M42 and NGC 281. At 1 the color is as strong as Natural's; 1.35 burned M42's red and made it one flat scarlet. The catalog's split into bright and faint nebulae goes by magnitude, which says little about a picture. */
const NEBULA: Look = { denoise: 0.7, sharpen: { objects: 0.5, stars: 0.25 }, reduceStars: 0.15, stretch: { background: 0.12, blackSigma: 1.5, lift: 0.2, shoulder: 0.45, coreProtect: 0.85, coreCurve: false }, saturation: 1.1, localContrast: 0.4 };

const LOOKS: Record<StretchProfileId, Look> = {
  brightNebula: NEBULA,
  faintNebula: NEBULA,
  // A little darker than Auto's galaxy stretch: more than this blows the core and turns the arms to fog.
  galaxy: { denoise: 0.85, sharpen: { objects: 0.5, stars: 0.2 }, reduceStars: 0.35, stretch: { background: 0.12, blackSigma: 1.3, lift: 0.25, shoulder: 0.55, coreProtect: 0, coreCurve: true, coreDetail: 1 }, saturation: 0.95, localContrast: 0.35 },
  cluster: { denoise: 0.7, sharpen: { objects: 0, stars: 0.2 }, reduceStars: 0, stretch: { background: 0.09, lift: 0, shoulder: 0.35, coreProtect: 0, coreCurve: true, coreDetail: 0.6 }, saturation: 1, localContrast: 0 },
  standard: { denoise: 0.7, sharpen: { objects: 0.4, stars: 0.2 }, reduceStars: 0.15, stretch: { lift: 0.1, shoulder: 0.3, coreProtect: 0, coreCurve: true }, saturation: 1.25, localContrast: 0.3 },
};

/**
 * Catalog types whose light is hydrogen's red, where all the green left over is a cast. A planetary nebula, a supernova
 * remnant and a reflection nebula have real teal and blue, which full green removal would take apart.
 */
const RED_NEBULAE = new Set(['HII', 'EmN', 'Neb', 'Cl+N']);
export const removesAllGreen = (typeCode: string | null): boolean => typeCode !== null && RED_NEBULAE.has(typeCode);

export function vividRecipe(auto: Recipe, profile: StretchProfileId, typeCode: string | null): Recipe {
  if (!auto.stretch) return auto;
  const look = LOOKS[profile];
  return {
    ...auto,
    color: auto.color && { ...auto.color, greenCast: true, greenFull: removesAllGreen(typeCode) },
    sharpen: look.sharpen,
    stars: look.reduceStars > 0 ? { reduce: look.reduceStars, method: 'native', putBack: null } : null,
    // The strengths above were tuned on the built-in denoise. The page swaps in GraXpert when the owner chooses it.
    denoise: auto.denoise && { method: 'native', strength: look.denoise, sky: SKY_DENOISE },
    stretch: { ...STRETCH_PROFILES[profile], ...look.stretch, linked: auto.stretch.linked },
    adjust: { ...auto.adjust, saturation: look.saturation, localContrast: look.localContrast, skyCut: 0, skyDark: SKY_DARK, starColor: auto.color ? 1 : 0, gasColor: auto.color ? 1 : 0 },
  };
}
