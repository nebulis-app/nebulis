import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

// The clear night check asks for a live forecast; the night's date does not depend on it.
vi.mock('../../server/lib/forecastHours.js', () => ({ forecastHours: async () => null }));

import { createSite, setActiveSite } from '../../server/lib/observingSites';
import { createAlertChannel, deleteAlertChannel, listAlertChannels, setAlertConfig, setAlertState } from '../../server/lib/alerts/store';
import { runGoalAlerts, _resetGoalAlertsForTests, type GoalAlertSources } from '../../server/lib/alerts/goalAlerts';
import { runClearNightCheck } from '../../server/lib/alerts/clearNight';
import { siteTimeZone } from '../../server/lib/siteTimeZone';

/**
 * A site's saved time zone stays empty until someone chooses one. The alerts used it as it is, so they fell back on the
 * server's own zone, UTC in a container: the evening check ran hours off, and the messages gave UTC times as local ones.
 * Tokyo is far from every zone the tests run in.
 */
const TOKYO = { latitude: 35.68, longitude: 139.69, timezone: '' };

describe('siteTimeZone', () => {
  it('is the zone of the coordinates when none is saved', () => {
    expect(siteTimeZone(TOKYO)).toBe('Asia/Tokyo');
  });

  it('is the saved zone when the site has no coordinates', () => {
    expect(siteTimeZone({ latitude: null, longitude: null, timezone: 'America/Chicago' })).toBe('America/Chicago');
  });
});

describe('alerts for a site with no saved time zone', () => {
  let server: http.Server;
  let base = '';
  let received: { event: string; data: { timeZone?: string; night?: string } }[] = [];
  const sources: GoalAlertSources = {
    progress: () => [{
      objectId: 'NGC891', complete: false,
      filters: [{ filter: 'H', goalSec: 7200, exposureSec: 0, remainingSec: 7200 }],
    }] as ReturnType<GoalAlertSources['progress']>,
    names: () => new Map([['NGC891', 'NGC 891']]),
    hoursUp: () => 5,
    forecast: () => Promise.resolve([]),
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => { received.push(JSON.parse(body)); res.end(); });
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

  beforeEach(() => {
    received = [];
    _resetGoalAlertsForTests();
    for (const c of listAlertChannels()) deleteAlertChannel(c.id);
    for (const key of ['goal.progress', 'goal.close.lastNight', 'goal.close.announced']) setAlertState(key, null);
    setAlertConfig({ clearNight: { checkTime: '17:00' } });
    setActiveSite(createSite({ name: 'Tokyo', ...TOKYO }).id);
    createAlertChannel({ name: 'hook', kind: 'webhook', url: base, events: ['goal.close'] });
  });

  it("runs the evening check at the site's own 17:00", async () => {
    // 16:59 and 17:01 in Tokyo on the 27th: 07:59 and 08:01 UTC.
    expect(await runGoalAlerts(new Date('2026-11-27T07:59:00Z'), sources)).toBe(0);
    expect(await runGoalAlerts(new Date('2026-11-27T08:01:00Z'), sources)).toBe(1);
    expect(received).toHaveLength(1);
    expect(received[0]!.data).toMatchObject({ timeZone: 'Asia/Tokyo', night: '2026-11-27' });
  });

  it("names the night by the site's date", async () => {
    // 01:00 on the 28th in Tokyo, still the 27th in UTC and the Americas.
    expect((await runClearNightCheck(new Date('2026-11-27T16:00:00Z'), false)).night).toBe('2026-11-28');
  });
});
