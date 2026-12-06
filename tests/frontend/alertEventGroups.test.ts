import { describe, it, expect } from 'vitest';
import { ALERT_EVENTS, ALERT_EVENT_GROUPS } from '../../src/lib/api/alerts';

describe('alert event groups', () => {
  it('put every alert in exactly one group, so a new alert cannot go missing from the dialog', () => {
    const grouped = ALERT_EVENT_GROUPS.flatMap(g => [...g.events]);
    expect([...grouped].sort()).toEqual([...ALERT_EVENTS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });
});
