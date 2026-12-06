import { describe, it, expect } from 'vitest';
import type { JournalEntry } from '../../src/lib/api/journal';
import { byTime, clockOf, entriesFor, eventTime, nightOf, objectsByNight, suggestedClock } from '../../src/lib/logbook';

const entry = (o: Partial<JournalEntry>): JournalEntry => ({
  id: 'e', night: '2026-12-01', objectId: null, filePath: null, title: '', body: '', checklist: [], attachments: [],
  kind: null, at: null, createdAt: '2026-12-02T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z', ...o,
});

describe('a time on a night', () => {
  it('is the evening of the night\'s date before midnight, the next morning after', () => {
    expect(new Date(eventTime('2026-12-01', '23:40')!).getDate()).toBe(1);
    expect(new Date(eventTime('2026-12-01', '23:40')!).getHours()).toBe(23);
    const morning = new Date(eventTime('2026-12-01', '02:10')!);
    expect([morning.getDate(), morning.getHours(), morning.getMinutes()]).toEqual([2, 2, 10]);
    // The last night of a month rolls into the next.
    expect(new Date(eventTime('2026-11-30', '01:00')!).getMonth()).toBe(11);
    // From the 07:00 rollover on, a time is the night's own day (a Sun session in the morning).
    const sun = new Date(eventTime('2026-12-01', '10:00')!);
    expect([sun.getDate(), sun.getHours()]).toEqual([1, 10]);
  });

  it('refuses what is not a time', () => {
    expect(eventTime('2026-12-01', 'tonight')).toBeNull();
    expect(eventTime('2026-12-01', '25:00')).toBeNull();
  });

  it('reads back as the clock time it was given', () => {
    expect(clockOf({ at: eventTime('2026-12-01', '23:40'), createdAt: '' })).toBe('23:40');
  });
});

describe('the night under way', () => {
  it('is the evening before until the 07:00 rollover', () => {
    expect(nightOf(new Date(2026, 11, 2, 3, 0))).toBe('2026-12-01');
    expect(nightOf(new Date(2026, 11, 2, 9, 0))).toBe('2026-12-02');
    expect(nightOf(new Date(2026, 11, 2, 18, 0))).toBe('2026-12-02');
  });

  it('suggests the time now only for that night', () => {
    const now = new Date(2026, 11, 1, 22, 15);
    expect(suggestedClock('2026-12-01', now)).toBe('22:15');
    expect(suggestedClock('2026-11-28', now)).toBe('');
  });
});

describe('a night\'s entries on an object\'s page', () => {
  it('are the whole night\'s and this object\'s, in the order things happened', () => {
    const whole = entry({ id: 'a', at: '2026-12-01T22:00:00.000Z' });
    const mine = entry({ id: 'b', objectId: 'NGC869', at: '2026-12-01T19:00:00.000Z' });
    const other = entry({ id: 'c', objectId: 'M31' });
    const written = entry({ id: 'd', createdAt: '2026-12-01T20:00:00.000Z' });
    expect(byTime(entriesFor([whole, mine, other, written], ['NGC869'])).map(e => e.id)).toEqual(['b', 'd', 'a']);
  });

  it('leave out a comment on one picture, which belongs to that picture', () => {
    const comment = entry({ id: 'p', objectId: 'NGC869', filePath: 'NGC869/stack.fit' });
    expect(entriesFor([comment, entry({ id: 'a' })], ['NGC869']).map(e => e.id)).toEqual(['a']);
  });
});

describe('the objects of each night', () => {
  it('lists each object once, by name, per night', () => {
    const map = objectsByNight([
      { objectId: 'NGC869', objectName: 'Double Cluster (h Per)', date: '2026-12-01' },
      { objectId: 'NGC869', objectName: 'Double Cluster (h Per)', date: '2026-12-01' },
      { objectId: 'M31', objectName: 'Andromeda Galaxy', date: '2026-12-01' },
      { objectId: 'M31', objectName: '', date: '2026-11-30' },
    ]);
    expect(map.get('2026-12-01')!.map(o => o.objectName)).toEqual(['Andromeda Galaxy', 'Double Cluster (h Per)']);
    expect(map.get('2026-11-30')).toEqual([{ objectId: 'M31', objectName: 'M31' }]);
  });
});
