import { describe, it, expect } from 'vitest';
import {
  summarize,
  nearestObservedDate,
} from '../../src/lib/observationStats';
import type { ObservationSummary } from '../../src/lib/api/observations';

/** Only the fields these functions read; the rest of the summary is irrelevant. */
function obs(date: string, objectId: string, fileCount = 0): ObservationSummary {
  return {
    id: `${objectId}-${date}`,
    objectId,
    objectName: objectId,
    catalogId: objectId,
    type: 'Nebula',
    constellation: 'Orion',
    date,
    startTime: null,
    endTime: null,
    fileCount,
    stackedCount: 0,
    fitsCount: 0,
    subFrameCount: 0,
    processedCount: 0,
    thumbnailUrl: '',
    ra: null,
    dec: null,
    hasNotes: false,
    telescopeId: null,
  };
}

describe('summarize', () => {
  it('counts a night once when several objects were shot on it', () => {
    // The distinction the hero's two headline numbers rest on: three observations
    // on one night is one night out, not three.
    const totals = summarize([
      obs('2026-03-21', 'M42'),
      obs('2026-03-21', 'M31'),
      obs('2026-03-21', 'M13'),
    ]);
    expect(totals.observations).toBe(3);
    expect(totals.nights).toBe(1);
    expect(totals.objects).toBe(3);
  });

  it('counts an object once across the nights it was revisited', () => {
    const totals = summarize([
      obs('2026-03-21', 'M42'),
      obs('2026-04-02', 'M42'),
    ]);
    expect(totals.objects).toBe(1);
    expect(totals.nights).toBe(2);
  });

  it('sums files and spans first to last date', () => {
    const totals = summarize([
      obs('2026-04-02', 'M42', 120),
      obs('2025-11-08', 'M31', 80),
      obs('2026-01-11', 'M13', 40),
    ]);
    expect(totals.files).toBe(240);
    expect(totals.firstDate).toBe('2025-11-08');
    expect(totals.lastDate).toBe('2026-04-02');
  });

  it('reports an empty record without inventing a span', () => {
    const totals = summarize([]);
    expect(totals).toEqual({
      observations: 0, withoutPictures: 0, nights: 0, objects: 0, observedObjects: 0, files: 0, firstDate: null, lastDate: null,
    });
  });
});

describe('nearestObservedDate', () => {
  const dates = ['2025-11-08', '2026-01-11', '2026-08-11'];

  it('finds the closest night in either direction', () => {
    expect(nearestObservedDate(dates, '2026-01-09')).toBe('2026-01-11');
    expect(nearestObservedDate(dates, '2026-06-15')).toBe('2026-08-11');
    expect(nearestObservedDate(dates, '2025-11-20')).toBe('2025-11-08');
  });

  it('returns the date itself when it was observed', () => {
    expect(nearestObservedDate(dates, '2026-01-11')).toBe('2026-01-11');
  });

  it('breaks an exact tie towards the past', () => {
    // A night already recorded is a better place to land than one that has not
    // happened, so equidistant resolves backwards.
    expect(nearestObservedDate(['2026-01-01', '2026-01-03'], '2026-01-02')).toBe('2026-01-01');
  });

  it('has nothing to offer with no dates', () => {
    expect(nearestObservedDate([], '2026-01-02')).toBeNull();
  });
});
