import { describe, it, expect, beforeEach } from 'vitest';
import db, { resetLibraryData } from '../../server/lib/db';
import { pictureOrigins } from '../../server/lib/library/pictureOrigins';
import type { ProcessedImageRecord } from '../../server/lib/library/processed';

const picture = (id: string, originalName: string, runDates: string[] | null = null) =>
  ({ id, originalName, runDates, date: '2026-11-12' }) as ProcessedImageRecord;
const stackOf = (processedId: string, exposureSec: number) => db.prepare(
  "INSERT INTO stackRuns (id, objectId, specId, nights, rejection, state, report, processedId, createdAt) VALUES (?, 'M42', 's', '[]', 'auto', 'done', ?, ?, '2026')",
).run(`run-${processedId}`, JSON.stringify({ exposureSec }), processedId);
const secondsOf = (id: string, pictures: ProcessedImageRecord[]) => pictureOrigins('M42', pictures).get(id)?.integrationSec;

beforeEach(() => { resetLibraryData(); db.prepare('DELETE FROM stackRuns').run(); db.prepare('DELETE FROM projects').run(); });

describe('pictureOrigins', () => {
  it('reads the time of the stack a picture was processed from', () => {
    const nights = ['2026-11-11', '2026-11-12'];
    stackOf('s1', 22800);
    expect(secondsOf('p', [picture('s1', 'M42 LP.fit', nights), picture('p', 'M42 LP edit.jpg', nights)])).toBe(22800);
  });

  it('claims nothing when two stacks of the same name differ, or the nights do', () => {
    stackOf('s1', 22800); stackOf('s2', 3600);
    expect(secondsOf('p', [picture('s1', 'M42.fit'), picture('s2', 'M42.fit'), picture('p', 'M42 edit.jpg')])).toBeNull();
    expect(secondsOf('p', [picture('s1', 'M42.fit', ['2026-11-01', '2026-11-02']), picture('p', 'M42 edit.jpg')])).toBeNull();
  });

  it('reads a telescope stack from its name, but not for a picture of several nights', () => {
    const name = 'Stacked_80_M42_30.0s_LP_20261112-042900 edit.jpg';
    expect(secondsOf('p', [picture('p', name)])).toBe(2400);
    expect(secondsOf('p', [picture('p', name, ['2026-11-11', '2026-11-12'])])).toBeNull();
    expect(secondsOf('p', [picture('p', 'my orion.jpg')])).toBeNull();
  });

  it('names the project a picture is the final picture of', () => {
    db.prepare("INSERT INTO projects (id, objectId, name, finalImageId, createdAt, updatedAt) VALUES ('pr', 'M42', 'Winter', 'p', '1', '1')").run();
    expect(pictureOrigins('M42', [picture('p', 'x.jpg')]).get('p')?.project).toEqual({ id: 'pr', name: 'Winter' });
  });
});
