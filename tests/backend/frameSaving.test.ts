import { beforeEach, describe, expect, it } from 'vitest';
import type { ScopeLink } from '../../server/lib/seestar/scopeLink';
import {
  ensureFramesSaved, lastFrameSavingCheck, resetFrameSavingChecks, savingFlags,
  type FrameSavingCheck, type FrameSavingDeps,
} from '../../server/lib/seestar/native/frameSaving';

const link = {} as ScopeLink;
const at = new Date('2026-12-05T01:37:00.000Z');

/** A telescope whose two saving switches are as given, and which applies a write only when `applies` is true. */
function scope(start: { all?: boolean; passing?: boolean }, options: { applies?: boolean; readFails?: boolean; writeFails?: boolean; enabled?: boolean } = {}) {
  const stack: Record<string, boolean> = {};
  if (start.all !== undefined) stack.save_discrete_frame = start.all;
  if (start.passing !== undefined) stack.save_discrete_ok_frame = start.passing;
  const writes: number[] = [];
  const logged: FrameSavingCheck[] = [];
  const deps: FrameSavingDeps = {
    enabled: () => options.enabled ?? true,
    read: async () => {
      if (options.readFails) throw new Error('The telescope did not answer.');
      return { auto_af: false, stack: { ...stack, dbe: false } };
    },
    turnOn: async () => {
      writes.push(1);
      if (options.writeFails) throw new Error('unexpected param');
      if (options.applies !== false) stack.save_discrete_frame = true;
    },
    now: () => at,
    systemLog: (_id, check) => { logged.push(check); },
  };
  return { deps, writes, logged };
}

describe('keeping the telescope saving its frames before imaging', () => {
  beforeEach(() => resetFrameSavingChecks());

  it('turns on Save every frame when the telescope saves no frames, and says so in the System Log', async () => {
    const t = scope({ all: false, passing: false });
    const check = await ensureFramesSaved('s50', link, 'mosaic', t.deps);
    expect(check).toEqual({ at: at.toISOString(), before: 'mosaic', outcome: 'turnedOn', detail: null });
    expect(t.writes).toHaveLength(1);
    expect(t.logged.map(c => c.outcome)).toEqual(['turnedOn']);
    expect(lastFrameSavingCheck('s50')).toEqual(check);
    expect(lastFrameSavingCheck('other')).toBeNull();
  });

  it('leaves the telescope alone when either saving switch is on', async () => {
    for (const start of [{ all: true, passing: false }, { all: false, passing: true }]) {
      const t = scope(start);
      expect((await ensureFramesSaved('s50', link, 'plan', t.deps)).outcome).toBe('alreadyOn');
      expect(t.writes).toHaveLength(0);
      expect(t.logged).toHaveLength(0);
    }
  });

  it('treats a firmware that reports neither switch as not saving', async () => {
    const t = scope({});
    expect((await ensureFramesSaved('s50', link, 'run', t.deps)).outcome).toBe('turnedOn');
  });

  it('reports a write the telescope accepted but did not apply as a failure', async () => {
    const t = scope({ all: false }, { applies: false });
    const check = await ensureFramesSaved('s50', link, 'plan', t.deps);
    expect(check.outcome).toBe('failed');
    expect(check.detail).toContain('still reports');
    expect(t.logged.map(c => c.outcome)).toEqual(['failed']);
  });

  it('never throws: a refused write or an unreadable telescope is a reported failure', async () => {
    const refused = scope({ all: false }, { writeFails: true });
    expect(await ensureFramesSaved('s50', link, 'run', refused.deps)).toMatchObject({ outcome: 'failed', detail: 'unexpected param' });
    const silent = scope({ all: false }, { readFails: true });
    expect(await ensureFramesSaved('s50', link, 'run', silent.deps)).toMatchObject({ outcome: 'failed', detail: 'The telescope did not answer.' });
    expect(silent.writes).toHaveLength(0);
  });

  it('does nothing to the telescope when the switch is off, and remembers that it skipped', async () => {
    const t = scope({ all: false }, { enabled: false });
    expect((await ensureFramesSaved('s50', link, 'plan', t.deps)).outcome).toBe('skipped');
    expect(t.writes).toHaveLength(0);
    expect(t.logged).toHaveLength(0);
    expect(lastFrameSavingCheck('s50')?.outcome).toBe('skipped');
  });

  it('reads the two switches from the nested reply, and nothing from a shape it does not know', () => {
    expect(savingFlags({ stack: { save_discrete_frame: true, save_discrete_ok_frame: false } })).toEqual({ all: true, passing: false });
    expect(savingFlags({ stack: { save_discrete_frame: 1 } })).toEqual({ all: null, passing: null });
    expect(savingFlags(null)).toEqual({ all: null, passing: null });
    expect(savingFlags('stack')).toEqual({ all: null, passing: null });
  });
});
