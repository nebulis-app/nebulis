import { describe, expect, it } from 'vitest';
import { SETTINGS_NAV } from '../../src/components/settings/settingsNavItems';
import { SETTINGS_SEARCH_INDEX } from '../../src/components/settings/settingsSearchIndex';

describe('sharing in Settings', () => {
  it('has an admin-only pane that a search for "share" finds', () => {
    expect(SETTINGS_NAV.find(g => g.id === 'sharing')).toMatchObject({ adminOnly: true });
    const found = SETTINGS_SEARCH_INDEX.filter(e => e.group === 'sharing');
    expect(found.some(e => /\bshare\b/.test(e.keywords ?? ''))).toBe(true);
  });
});
