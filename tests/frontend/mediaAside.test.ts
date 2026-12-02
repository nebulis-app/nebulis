import { describe, it, expect } from 'vitest';
import { mediaAside } from '../../src/components/objectMedia/mediaAside';
import { MEDIA_TABS } from '../../src/components/objectMedia/useObjectMedia';

const base = { filtered: false, hasNights: true, hasIntegration: true };

describe('mediaAside', () => {
  it('keeps the column on every tab but Sub-frames and Projects', () => {
    const shown = MEDIA_TABS.filter(tab => mediaAside({ ...base, tab }).show);
    expect(shown).toEqual(['all', 'nights', 'processed', 'video']);
  });

  it('leaves the night list off the Nights tab, which is the night list already', () => {
    expect(mediaAside({ ...base, tab: 'nights' })).toEqual({ show: true, card: true, nightList: 'never' });
  });

  it('keeps the night list on narrow screens only under the unfiltered All tab', () => {
    expect(mediaAside({ ...base, tab: 'all' }).nightList).toBe('always');
    expect(mediaAside({ ...base, tab: 'all', filtered: true }).nightList).toBe('wide');
    expect(mediaAside({ ...base, tab: 'processed' }).nightList).toBe('wide');
  });

  it('has no column for an object with no dated night', () => {
    expect(mediaAside({ ...base, tab: 'processed', hasNights: false }).show).toBe(false);
  });

  it('has no column on that tab when there is no integration card to put in it', () => {
    expect(mediaAside({ ...base, tab: 'nights', hasIntegration: false }).show).toBe(false);
  });

  it('keeps the integration card off Sub-frames and Projects, in the column or under the content', () => {
    const without = MEDIA_TABS.filter(tab => !mediaAside({ ...base, tab }).card);
    expect(without).toEqual(['sub', 'project']);
    expect(mediaAside({ ...base, tab: 'sub', hasNights: false }).card).toBe(false);
  });
});
