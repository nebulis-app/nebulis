import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * Running the night's plan against a live Seestar, from the Planner page: the Run button in the schedule header, the check dialog, and the
 * bar above the timeline that shows and steers the run.
 */

const scope = {
  id: 'seestar-1', name: 'Garden Seestar', model: 'SeeStar S50 Pro', hostname: '192.168.1.221', shareName: 'EMMC Images', username: 'guest',
  password: '', createdAt: '2024-01-01T00:00:00Z', kind: 'seestar-s50-pro', color: '#14b8a6', autoImportEnabled: true, autoImportInterval: 60,
  archivedAt: null, connectionType: 'smb', localPath: '', deviceId: null, transports: [], activeTransportId: null, importJpg: true, importFits: true,
  importThumbnails: true, importSubFrames: false, importVideos: false, archiveAllFiles: false, syncCalibrationFrames: true, trackDeviceIdentity: true,
  pinnedTransportId: null, activeOpticalConfigId: null, opticalConfigs: [],
};

const dwarf = { ...scope, id: 'dwarf-1', name: 'Dwarf', kind: 'dwarf-3' };
// A telescope that cannot run a plan: a DWARF II has no on-device shooting schedule.
const dwarf2 = { ...scope, id: 'dwarf-2', name: 'Old Dwarf', kind: 'dwarf-2' };
const dwarfTelescope = {
  id: 'dwarf-1', name: 'Dwarf', kind: 'dwarf-3', modelLabel: 'DWARF 3', host: '192.168.1.50', exposures: [15, 30, 60], gainMin: 0,
  gainMax: 300, gainStep: 1, gains: [0, 60, 80], filters: ['VIS', 'Astro', 'HO'], fieldTested: true,
};

const hour = 3_600_000;
function session(id: number, name: string, objectId: string, offsetH: number, filter: string | null = null) {
  const start = new Date(Date.now() + offsetH * hour).toISOString();
  const end = new Date(Date.now() + (offsetH + 1) * hour).toISOString();
  return { id, objectId, objectName: name, ra: 5.58, dec: -5.4, startTime: start, endTime: end, notes: '', framingSetup: null, filter, createdAt: start, updatedAt: start };
}

async function setup(page: Page, opts: { telescopes?: unknown[]; sessions?: unknown[] } = {}) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.route('**/api/telescopes', r => r.fulfill(json(ok(opts.telescopes ?? [scope]))));
  await page.route('**/api/planned-sessions**', r => {
    if (r.request().method() !== 'GET') return r.fulfill(json(ok({ id: 1 })));
    return r.fulfill(json(ok(opts.sessions ?? [session(1, 'Orion Nebula', 'M42', 1, 'LP'), session(2, 'Whirlpool Galaxy', 'M51', 3)])));
  });
}

const clearCheck = { ok: true, items: [] };

test.describe('Planner: run the plan on a telescope', () => {
  test('the Run button waits for a plan, and opens the check dialog once there is one', async ({ page }) => {
    await setup(page, { sessions: [] });
    await page.goto('/planner');
    await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();

    await setup(page);
    await page.route('**/api/plan-runs/preflight', r => r.fulfill(json(ok(clearCheck))));
    await page.reload();
    await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox')).toHaveValue('seestar-1');
    await expect(dialog.getByText('Orion Nebula')).toBeVisible();
    await expect(dialog.getByText('Whirlpool Galaxy')).toBeVisible();
    await expect(dialog.getByText('Everything checks out.')).toBeVisible();
    await expect(dialog.getByText(/runs the whole plan by itself/)).toBeVisible();
  });

  test('words each check, and starts the run with the blocks and options chosen', async ({ page }) => {
    await setup(page);
    const checks: Array<Record<string, unknown>> = [];
    await page.route('**/api/plan-runs/preflight', async r => {
      checks.push(r.request().postDataJSON());
      await r.fulfill(json(ok({
        ok: true,
        items: [
          { code: 'blockMoon', level: 'warn', blockId: 1, data: { separation: 30, verdict: 'warning', illumination: 89 } },
          { code: 'clouds', level: 'warn', data: { cloud: 72 } },
          { code: 'blockLow', level: 'warn', blockId: 2, data: { lowestAlt: 14, minAlt: 20 } },
        ],
      })));
    });
    const starts: Array<Record<string, unknown>> = [];
    await page.route('**/api/plan-runs/telescope-plan', async r => {
      starts.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ sent: true, preflight: clearCheck, plan: { name: 'Nebulis plan', date: '2026.11.06', targets: [{ targetId: 1 }, { targetId: 2 }] } })));
    });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByText('The Moon (89% lit) comes within 30° of Orion Nebula.')).toBeVisible();
    await expect(dialog.getByText('The forecast shows about 72% cloud across this plan.')).toBeVisible();
    await expect(dialog.getByText('Whirlpool Galaxy drops to 14° during its block, below your 20° minimum.')).toBeVisible();

    await dialog.getByLabel('Park when the plan is done').check();
    await dialog.getByRole('button', { name: 'Start plan' }).click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]).toEqual({ telescopeId: 'seestar-1', sessionIds: [1, 2], autofocus: false, parkWhenDone: true, focusGuard: false, dewHeater: false });
    await expect(dialog.getByText('Sent 2 targets to the telescope')).toBeVisible();
    await dialog.getByRole('button', { name: 'Open Control' }).click();
    await expect(page).toHaveURL(/\/control\/seestar-1$/);
  });

  test('offers to monitor focus during the run, off until ticked, and warns what that does before it is sent', async ({ page }) => {
    await setup(page);
    await page.route('**/api/plan-runs/preflight', r => r.fulfill(json(ok(clearCheck))));
    const starts: Array<Record<string, unknown>> = [];
    await page.route('**/api/plan-runs/telescope-plan', async r => {
      starts.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ sent: true, preflight: clearCheck, plan: { name: 'Nebulis plan', date: '2026.11.06', targets: [{ targetId: 1 }, { targetId: 2 }] } })));
    });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    const monitor = dialog.getByLabel('Monitor focus during the run');
    await expect(monitor).not.toBeChecked();
    await expect(dialog.getByText('Nebulis stops the plan, refocuses and sends the rest of it again')).toHaveCount(0);

    await monitor.check();
    const warning = dialog.getByRole('note');
    await expect(warning).toContainText('Nebulis stops the plan, refocuses and sends the rest of it again');
    await expect(warning).toContainText('more than one image');
    await expect(warning).toContainText('History shows everything from one target as one run');

    await monitor.uncheck();
    await expect(dialog.getByRole('note')).toHaveCount(0);
    await monitor.check();
    await dialog.getByRole('button', { name: 'Start plan' }).click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]).toMatchObject({ focusGuard: true });
  });

  test('warns, without blocking, when this exact plan is already on the telescope', async ({ page }) => {
    await setup(page);
    await page.route('**/api/plan-runs/preflight', r => r.fulfill(json(ok({ ok: true, items: [{ code: 'alreadySent', level: 'warn' }] }))));
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByText('This exact plan is already on the telescope. Sending it again replaces that copy.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start plan' })).toBeEnabled();
  });

  test('a check that blocks the run keeps Start off and says why', async ({ page }) => {
    await setup(page);
    await page.route('**/api/plan-runs/preflight', r => r.fulfill(json(ok({ ok: false, items: [{ code: 'notConnected', level: 'block' }] }))));
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByText('The telescope is not connected. Open its control page and press Connect.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start plan' })).toBeDisabled();
  });

  test('offers only telescopes that can run a plan, and says to add one when there is none', async ({ page }) => {
    await setup(page, { telescopes: [dwarf2] });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByText('Add a Seestar or a DWARF 3 in Settings to run a plan on it.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start plan' })).toBeDisabled();
  });

  test('offers a DWARF 3, and sends the plan to it as a shooting schedule', async ({ page }) => {
    await setup(page, { telescopes: [dwarf] });
    await page.route('**/api/planned-sessions/dwarf-telescopes', r => r.fulfill(json(ok([dwarfTelescope]))));
    const task = (blockId: number, objectName: string) => ({
      blockId, objectName, startSec: 0, endSec: 3600, exposure: { sec: 60, index: 162, name: '60' }, gain: 60, count: 60,
      filter: { index: 1, name: 'Astro', label: 'Astro' }, hash: `h${blockId}`,
    });
    const preview = {
      scheduleId: 's1', scheduleName: 'Nebulis', startSec: 0, endSec: 7200, tasks: [task(1, 'Orion Nebula'), task(2, 'Whirlpool Galaxy')],
      errors: [], warnings: [], telescope: dwarfTelescope, siteName: 'Home',
    };
    await page.route('**/api/planned-sessions/dwarf-export/preview', r => r.fulfill(json(ok(preview))));
    const sent: Array<Record<string, unknown>> = [];
    await page.route('**/api/planned-sessions/dwarf-export', r => {
      sent.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ status: 'sent', preview, scheduleId: 's1', deviceId: 2, replaced: [] })));
    });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByRole('combobox').first()).toHaveValue('dwarf-1');
    await expect(dialog.getByText(/Dwarf stores the plan, wakes itself and shoots it without Nebulis/)).toBeVisible();
    await expect(dialog.getByText('Orion Nebula')).toBeVisible();
    await dialog.getByRole('button', { name: 'Send' }).click();
    await expect(dialog.getByText('Sent: Dwarf will shoot 2 blocks on its own.')).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ telescopeId: 'dwarf-1', sessionIds: [1, 2] });
  });

  test('a block planned for another telescope is not offered to the DWARF 3, nor changed', async ({ page }) => {
    const own = { ...session(1, 'Orion Nebula', 'M42', 1, 'Astro'), telescopeId: null, exposureSec: null, gain: null };
    const other = { ...session(2, 'Whirlpool Galaxy', 'M51', 3), telescopeId: 'seestar-1', exposureSec: null, gain: null };
    await setup(page, { telescopes: [dwarf], sessions: [own, other] });
    await page.route('**/api/planned-sessions/dwarf-telescopes', r => r.fulfill(json(ok([dwarfTelescope]))));
    const previewed: Array<Record<string, unknown>> = [];
    await page.route('**/api/planned-sessions/dwarf-export/preview', r => {
      previewed.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ scheduleId: 's1', scheduleName: 'Nebulis', startSec: null, endSec: null, tasks: [], errors: [], warnings: [], telescope: dwarfTelescope, siteName: 'Home' })));
    });
    const changed: string[] = [];
    page.on('request', r => { if (['PATCH', 'PUT'].includes(r.method()) && r.url().includes('/planned-sessions/')) changed.push(new URL(r.url()).pathname.split('/').pop()!); });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByText('Orion Nebula')).toBeVisible();
    await expect(dialog.getByText('1 block planned for another telescope: not sent to Dwarf.')).toBeVisible();
    await expect(dialog.getByText('Whirlpool Galaxy')).toHaveCount(0);
    // The DWARF's default exposure and gain are filled in on its own block only.
    await expect.poll(() => changed).toContain('1');
    expect(changed).not.toContain('2');
    expect(previewed.every(b => JSON.stringify(b.sessionIds) === '[1]')).toBe(true);
  });



});
