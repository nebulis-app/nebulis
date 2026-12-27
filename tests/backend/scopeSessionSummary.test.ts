import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { deleteSession, getSession, listSessions, MAX_HEALTH_POINTS, thin } from '../../server/lib/seestar/scopeLogStore.js';
import { ScopeRecorder, healthOf, sameTarget, type Imaging, type RecorderDeps } from '../../server/lib/seestar/scopeRecorder.js';
import { readPicture } from '../../server/lib/seestar/scopeSessionPictures.js';
import { telemetryFixture } from './helpers/scopeTelemetryFixture.js';
import type { SessionHealth } from '../../server/lib/seestar/sessionHealth.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

const scopeIds: string[] = [];
afterEach(() => {
  for (const id of scopeIds.splice(0)) for (const s of listSessions(id, 1000)) deleteSession(id, s.id);
});

function snapshot(target: string, n: number): SessionHealth {
  const frames = Array.from({ length: n }, (_, i) => ({
    name: `f${i}.fit`, at: new Date(Date.UTC(2026, 10, 14, 4, 0, i)).toISOString(), starCount: 500 + i, fwhm: 1.8, elongation: 1.1, grade: 'good' as const, flags: [],
  }));
  return { target, frames, pending: 0, assessment: { status: 'good', reasons: [], baseline: null, recent: null }, run: { status: 'good', reasons: [], baseline: null, dawnAt: null }, error: null };
}

function rig(over: Partial<RecorderDeps> = {}) {
  const id = `summary-test-${randomUUID()}`;
  scopeIds.push(id);
  const clock = { at: new Date('2026-11-14T04:00:00Z') };
  let imaging: Imaging | null = null;
  const deps: RecorderDeps = {
    now: () => new Date(clock.at),
    scopes: () => [{ id, host: 'seestar.local' }],
    imaging: () => imaging,
    read: async () => telemetryFixture(),
    night: () => '2026-11-13',
    ...over,
  };
  const recorder = new ScopeRecorder(deps);
  return {
    id,
    setImaging: (value: Imaging | null) => { imaging = value; },
    tick: async () => { clock.at = new Date(clock.at.getTime() + 15_000); await recorder.tick(); },
    stop: () => recorder.stop(),
  };
}

const m81: Imaging = { reason: 'capture', target: 'M 81', framesTaken: null, framesStacked: null };

describe('what a finished session keeps', () => {
  it('keeps the run figures from the telescope, not null', async () => {
    const r = rig({ run: () => ({ exposureS: 30, stacked: 214, dropped: 2 }) });
    r.setImaging(m81);
    await r.tick();
    r.stop();
    const [session] = listSessions(r.id);
    expect(session).toMatchObject({ exposureS: 30, framesStacked: 214, framesDropped: 2 });
  });

  it('keeps star health only when it was measured for that target', async () => {
    const same = rig({ health: (_id, target) => (sameTarget(target, 'M81') ? healthOf(snapshot('M81', 12)) : null) });
    same.setImaging(m81);
    await same.tick();
    same.stop();
    const kept = listSessions(same.id)[0];
    expect(kept.health).toMatchObject({ status: 'good', frameCount: 12, medianFwhm: 1.8 });
    expect(kept.healthFrames).toHaveLength(12);

    const other = rig({ health: () => null });
    other.setImaging(m81);
    await other.tick();
    other.stop();
    const none = listSessions(other.id)[0];
    expect(none.health).toBeNull();
    expect(none.healthFrames).toEqual([]);
  });

  it('caps the health series and keeps its first and last points', () => {
    const points = Array.from({ length: 1000 }, (_, i) => i);
    const thinned = thin(points);
    expect(thinned).toHaveLength(MAX_HEALTH_POINTS);
    expect(thinned[0]).toBe(0);
    expect(thinned.at(-1)).toBe(999);
  });

  it('saves the picture only when there is one', async () => {
    const shown = rig({ picture: async () => JPEG });
    shown.setImaging(m81);
    await shown.tick();
    shown.stop();
    const withPicture = listSessions(shown.id)[0];
    expect(withPicture.picture).toBe(`${withPicture.id}.jpg`);
    expect(readPicture(withPicture.id)).toEqual(JPEG);

    const hidden = rig({ picture: async () => null });
    hidden.setImaging(m81);
    await hidden.tick();
    hidden.stop();
    const without = listSessions(hidden.id)[0];
    expect(without.picture).toBeNull();
    expect(readPicture(without.id)).toBeNull();
  });

  it('starts a new session when the run moves to another object, and keeps one while it stays', async () => {
    const r = rig();
    r.setImaging(m81);
    await r.tick();
    r.setImaging({ ...m81, target: 'M81' });
    await r.tick();
    expect(listSessions(r.id)).toHaveLength(1);
    r.setImaging({ ...m81, target: 'M 82' });
    await r.tick();
    r.stop();
    const sessions = listSessions(r.id);
    expect(sessions.map(s => s.target)).toEqual(['M 82', 'M 81']);
    expect(getSession(r.id, sessions[1].id)?.endedAt).not.toBeNull();
  });

  it('names targets the way the importer does', () => {
    expect(sameTarget('M 81', 'M81')).toBe(true);
    expect(sameTarget('Lunar', 'Moon')).toBe(true);
    expect(sameTarget('M 81', 'M 82')).toBe(false);
  });
});
