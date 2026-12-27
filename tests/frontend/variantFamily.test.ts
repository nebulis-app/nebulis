import { describe, expect, it } from 'vitest';
import { baseIdLookup, familyIds } from '../../src/lib/variantFamily';
import { summarize } from '../../src/lib/observationStats';
import { summarizeGallery } from '../../src/components/gallery/galleryUtils';
import { storyNights } from '../../src/lib/objectStory';
import type { ObservationSummary } from '../../src/lib/api/observations';

const objects = [{ id: 'M42', variants: [{ objectId: 'M42_mosaic', label: 'Mosaic' }] }, { id: 'M31', variants: [] }];
const seen = (objectId: string, date: string) => ({ objectId, date, fileCount: 1, subFrameCount: 1 }) as ObservationSummary;
const observations = [seen('M42_mosaic', '2026-01-02'), seen('M42', '2026-01-02'), seen('M42', '2026-01-05'), seen('M42_mosaic', '2026-01-09'), seen('M31', '2026-01-05')];

describe('an object and its mosaic are one object', () => {
  it('lists every folder of the object, from either name', () => {
    expect(familyIds(objects, 'M42')).toEqual(['M42', 'M42_mosaic']);
    expect(familyIds(objects, 'M42_mosaic')).toEqual(['M42', 'M42_mosaic']);
    expect(familyIds(undefined, 'M42')).toEqual(['M42']);
  });

  it('counts them once, under Observations and in the Gallery', () => {
    const baseId = baseIdLookup(objects);
    expect(summarize(observations, baseId).objects).toBe(2);
    expect(summarizeGallery(observations, baseId).objects).toBe(2);
  });

  it('puts the mosaic nights in the printed story, each night once and read from the folder that has it', () => {
    const nights = storyNights(observations, familyIds(objects, 'M42'), undefined);
    expect(nights.map(n => [n.date, n.objectId])).toEqual([['2026-01-02', 'M42'], ['2026-01-05', 'M42'], ['2026-01-09', 'M42_mosaic']]);
  });
});
