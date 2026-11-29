import { afterEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import {
  SCOPE_SYNC_DEFAULTS, getScopeSyncConfig, saveScopeSyncConfig, scopeSyncConfigPatchSchema,
} from '../../server/lib/seestar/scopeSyncConfig';

const ids = ['sync-cfg-1', 'sync-cfg-2'];

describe('scope sync settings', () => {
  afterEach(() => { for (const id of ids) db.prepare('DELETE FROM scopeSyncSettings WHERE telescopeId = ?').run(id); });

  it('is off for everything until someone saves', () => {
    expect(getScopeSyncConfig(ids[0])).toEqual({ syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false });
    expect(SCOPE_SYNC_DEFAULTS).toEqual(getScopeSyncConfig(ids[0]));
  });

  it('keeps a saved change for that telescope only', () => {
    saveScopeSyncConfig(ids[0], { syncAfterManualRun: true });
    expect(getScopeSyncConfig(ids[0])).toEqual({ syncAfterPlanTarget: false, syncAfterManualRun: true, syncSubFrames: false });
    expect(getScopeSyncConfig(ids[1])).toEqual(SCOPE_SYNC_DEFAULTS);
    saveScopeSyncConfig(ids[0], { syncSubFrames: true });
    expect(getScopeSyncConfig(ids[0])).toEqual({ syncAfterPlanTarget: false, syncAfterManualRun: true, syncSubFrames: true });
  });

  it('reads a damaged row as the defaults for the damaged keys', () => {
    db.prepare('INSERT INTO scopeSyncSettings (telescopeId, config) VALUES (?, ?)').run(ids[0], '{ not json');
    expect(getScopeSyncConfig(ids[0])).toEqual(SCOPE_SYNC_DEFAULTS);
    db.prepare('UPDATE scopeSyncSettings SET config = ? WHERE telescopeId = ?').run(JSON.stringify({ syncAfterPlanTarget: 'yes', syncSubFrames: true }), ids[0]);
    expect(getScopeSyncConfig(ids[0])).toEqual({ ...SCOPE_SYNC_DEFAULTS, syncSubFrames: true });
  });

  it('accepts only the three booleans in a save', () => {
    expect(scopeSyncConfigPatchSchema.safeParse({ syncAfterPlanTarget: true }).success).toBe(true);
    expect(scopeSyncConfigPatchSchema.safeParse({}).success).toBe(true);
    expect(scopeSyncConfigPatchSchema.safeParse({ extra: true }).success).toBe(false);
    expect(scopeSyncConfigPatchSchema.safeParse({ syncAfterPlanTarget: null }).success).toBe(false);
    expect(scopeSyncConfigPatchSchema.safeParse({ syncSubFrames: 'yes' }).success).toBe(false);
  });
});
