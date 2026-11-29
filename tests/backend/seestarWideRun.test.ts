import { describe, expect, it } from 'vitest';
import { wideRunOf } from '../../server/lib/seestar/wideCapture';

const scope = (secondView: object | undefined, captType: string | null) => ({
  activity: { working: [], viewMode: 'star', viewState: 'working', secondView } as never,
  settings: captType === null ? [] : [{ key: 'second_camera.stack.capt_type', value: captType }],
});
const stacking = { mode: 'star', state: 'working', stages: ['Stack'], fields: { lapse_ms: 547414, stage: 'Stack' } };

describe('wideRunOf', () => {
  it('names Star Trails while the wide view stacks with that capture type', () => {
    expect(wideRunOf(scope(stacking, 'startrails'))).toEqual({ kind: 'startrails', elapsedS: 547 });
  });
  it('says nothing when the capture type is saved but the wide view is idle', () => {
    expect(wideRunOf(scope({ ...stacking, state: 'cancel', stages: [], fields: {} }, 'startrails'))).toBeNull();
    expect(wideRunOf(scope(undefined, 'startrails'))).toBeNull();
  });
  it('reports any other mode that stacks on the wide camera as the wide camera', () => {
    expect(wideRunOf(scope(stacking, 'stack'))).toMatchObject({ kind: 'wide' });
    expect(wideRunOf(scope(stacking, null))).toMatchObject({ kind: 'wide' });
  });
});
