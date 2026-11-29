import { describe, expect, it } from 'vitest';
import type { TelescopeProfile } from '../../server/lib/telescopes.js';
import { dropLiveStack, getLiveStack } from '../../server/lib/liveStack/session.js';
import { dropHealthTracker, getHealthTracker } from '../../server/lib/seestar/sessionHealth.js';
import { forgetScopeLink, getScopeLink } from '../../server/lib/seestar/scopeLink.js';

/** A profile edit or delete must not leave a live stack, health tracker or socket pointed at the old address. */
const profile = { id: 'runtime-invalidation-test', name: 'Test', hostname: 'runtime.invalid' } as TelescopeProfile;

describe('forgetting runtime built around an old profile', () => {
  it('replaces the live-stack sessions for both cameras', () => {
    const main = getLiveStack(profile);
    const wide = getLiveStack(profile, 'wide');
    expect(getLiveStack(profile)).toBe(main);
    dropLiveStack(profile.id);
    expect(getLiveStack(profile)).not.toBe(main);
    expect(getLiveStack(profile, 'wide')).not.toBe(wide);
  });

  it('replaces the frame-health tracker', () => {
    const tracker = getHealthTracker(profile);
    expect(getHealthTracker(profile)).toBe(tracker);
    dropHealthTracker(profile.id);
    expect(getHealthTracker(profile)).not.toBe(tracker);
  });

  it('closes and forgets one address\'s scope link', () => {
    const link = getScopeLink('forget-me.invalid');
    expect(getScopeLink('forget-me.invalid')).toBe(link);
    forgetScopeLink('forget-me.invalid');
    expect(getScopeLink('forget-me.invalid')).not.toBe(link);
  });
});
