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
  test('a block can be moved and resized from its details dialog, with the keyboard', async ({ page }) => {
    // The night is the planner's own window, so the block is put inside it.
    await setup(page, { sessions: [session(1, 'Orion Nebula', 'M42', 1)] });
    const patches: { startTime: string; endTime: string }[] = [];
    await page.route('**/api/planned-sessions/1', r => {
      patches.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ id: 1 })));
    });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Show object details' }).first().focus();
    await page.keyboard.press('Enter');
    const later = page.getByRole('button', { name: 'Later', exact: true });
    await later.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => patches.length).toBe(1);
    const sent = patches[0];
    // Same length, both ends one step later.
    expect(Date.parse(sent.endTime) - Date.parse(sent.startTime)).toBe(hour);
    await expect(page.getByRole('button', { name: 'Shorter', exact: true })).toBeEnabled();
  });

  test('quick presses on a block\u2019s time buttons do not lose a step to a refetch', async ({ page }) => {
    const block = session(1, 'Orion Nebula', 'M42', 1);
    const first = Date.parse(block.startTime);
    await setup(page, { sessions: [block] });
    let saved = { ...block };
    let patches = 0;
    let release: () => void = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/planned-sessions**', async r => {
      if (r.request().method() === 'GET') return r.fulfill(json(ok([saved])));
      const body = r.request().postDataJSON();
      // The second save is slow, so the first one finishes and would refetch the older time meanwhile.
      if (++patches === 2) await held;
      else await new Promise(resolve => setTimeout(resolve, 300));
      saved = { ...saved, ...body };
      return r.fulfill(json(ok(saved)));
    });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Show object details' }).first().click();
    const later = page.getByRole('button', { name: 'Later', exact: true });
    const times = page.getByText(/^Scheduled /);
    // Each press has to show before the next, so the time read below is the one after both.
    let shown = await times.textContent();
    for (let press = 0; press < 2; press++) {
      await later.click();
      await expect(times).not.toHaveText(shown!);
      shown = await times.textContent();
    }
    const after = shown;
    await page.waitForTimeout(1200);
    // Read once: a waiting assertion would pass on a time that had already jumped back.
    expect(await times.textContent()).toBe(after);
    release();
    await expect.poll(() => Date.parse(saved.startTime) - first).toBe(20 * 60_000);
  });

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

    // Each option's explanation is behind its (i), not under the label.
    await expect(dialog.getByRole('tooltip')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'About Park when the plan is done' }).hover();
    await expect(page.getByRole('tooltip')).toHaveText('Moves the telescope to its park position after the last block.');
    await expect(dialog.getByRole('button', { name: '10 s', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: '30 s', exact: true }).click();
    await dialog.getByRole('checkbox', { name: 'Park when the plan is done' }).check();
    await dialog.getByRole('button', { name: 'Start plan' }).click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]).toEqual({ telescopeId: 'seestar-1', sessionIds: [1, 2], autofocus: false, parkWhenDone: true, focusGuard: false, dewHeater: false, exposureS: 30 });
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
    const monitor = dialog.getByRole('checkbox', { name: 'Monitor focus during the run' });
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

  test('a block planned for another telescope is not offered to the DWARF 3', async ({ page }) => {
    const own = { ...session(1, 'Orion Nebula', 'M42', 1, 'Astro'), telescopeId: null, exposureSec: null, gain: null };
    const other = { ...session(2, 'Whirlpool Galaxy', 'M51', 3), telescopeId: 'seestar-1', exposureSec: null, gain: null };
    await setup(page, { telescopes: [dwarf, scope], sessions: [own, other] });
    await page.route('**/api/planned-sessions/dwarf-telescopes', r => r.fulfill(json(ok([dwarfTelescope]))));
    const previewed: Array<Record<string, unknown>> = [];
    await page.route('**/api/planned-sessions/dwarf-export/preview', r => {
      previewed.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ scheduleId: 's1', scheduleName: 'Nebulis', startSec: null, endSec: null, tasks: [], errors: [], warnings: [], telescope: dwarfTelescope, siteName: 'Home' })));
    });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByText('Orion Nebula')).toBeVisible();
    await expect(dialog.getByText('1 block planned for another telescope: not sent to Dwarf.')).toBeVisible();
    await expect(dialog.getByText('Whirlpool Galaxy')).toHaveCount(0);
    await expect.poll(() => previewed.length).toBeGreaterThan(0);
    expect(previewed.every(b => JSON.stringify(b.sessionIds) === '[1]')).toBe(true);
  });

  test('looking at the DWARF 3 and canceling changes nothing on the plan; its defaults go with the send', async ({ page }) => {
    const bare = { ...session(1, 'Orion Nebula', 'M42', 1), telescopeId: null, filterBand: null, exposureSec: null, gain: null };
    await setup(page, { telescopes: [dwarf], sessions: [bare] });
    await page.route('**/api/planned-sessions/dwarf-telescopes', r => r.fulfill(json(ok([dwarfTelescope]))));
    const preview = { scheduleId: 's1', scheduleName: 'Nebulis', startSec: 0, endSec: 3600, errors: [], warnings: [], telescope: dwarfTelescope, siteName: 'Dark field',
      tasks: [{ blockId: 1, objectName: 'Orion Nebula', startSec: 0, endSec: 3600, exposure: { sec: 60, index: 162, name: '60' }, gain: 60, count: 60, filter: { index: 1, name: 'Astro', label: 'Astro' }, hash: 'h1' }] };
    await page.route('**/api/planned-sessions/dwarf-export/preview', r => r.fulfill(json(ok(preview))));
    const sent: Array<Record<string, unknown>> = [];
    await page.route('**/api/planned-sessions/dwarf-export', r => {
      sent.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ status: 'sent', preview, scheduleId: 's1', deviceId: 2, replaced: [] })));
    });
    const writes: string[] = [];
    page.on('request', r => { if (['PATCH', 'PUT'].includes(r.method()) && r.url().includes('/api/planned-sessions/')) writes.push(r.postData() ?? ''); });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByLabel('Exposure')).toHaveValue('60');
    await expect(dialog.getByLabel('Gain')).toHaveValue('60');
    await expect(dialog.getByLabel('Filter')).toHaveValue('Astro');
    await expect(dialog.getByText('The telescope’s location will be set to Dark field.')).toBeVisible();
    await page.waitForTimeout(750);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(writes).toEqual([]);

    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await dialog.getByRole('button', { name: 'Send' }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ sessionIds: [1], defaults: { exposureSec: 60, gain: 60 } });
    expect(writes).toEqual([]);
  });

  test('says so when a failed re-send left the DWARF 3 without its plan', async ({ page }) => {
    await setup(page, { telescopes: [dwarf], sessions: [session(1, 'Orion Nebula', 'M42', 1, 'Astro')] });
    await page.route('**/api/planned-sessions/dwarf-telescopes', r => r.fulfill(json(ok([dwarfTelescope]))));
    const preview = { scheduleId: 's1', scheduleName: 'Nebulis', startSec: 0, endSec: 3600, errors: [], warnings: [], telescope: dwarfTelescope, siteName: 'Home',
      tasks: [{ blockId: 1, objectName: 'Orion Nebula', startSec: 0, endSec: 3600, exposure: { sec: 60, index: 162, name: '60' }, gain: 60, count: 60, filter: { index: 1, name: 'Astro', label: 'Astro' }, hash: 'h1' }] };
    await page.route('**/api/planned-sessions/dwarf-export/preview', r => r.fulfill(json(ok(preview))));
    await page.route('**/api/planned-sessions/dwarf-export', r => r.fulfill(json(ok({ status: 'refused', preview, deviceCode: -16309, previousLost: true }))));
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await dialog.getByRole('button', { name: 'Send' }).click();
    await expect(dialog.getByText('The plan Dwarf held for this night is no longer on it, and could not be put back. Send again before you leave it to shoot.')).toBeVisible();
  });

  test('a block sent to the DWARF 3 is not also run on the Seestar', async ({ page }) => {
    const free = { ...session(1, 'Orion Nebula', 'M42', 1, 'LP'), telescopeId: null };
    const taken = { ...session(2, 'Whirlpool Galaxy', 'M51', 3), telescopeId: 'dwarf-1' };
    await setup(page, { telescopes: [scope, dwarf], sessions: [free, taken] });
    await page.route('**/api/plan-runs/preflight', r => r.fulfill(json(ok(clearCheck))));
    const starts: Array<Record<string, unknown>> = [];
    await page.route('**/api/plan-runs/telescope-plan', async r => {
      starts.push(r.request().postDataJSON());
      return r.fulfill(json(ok({ sent: true, preflight: clearCheck, plan: { name: 'Nebulis plan', date: '2026.11.06', targets: [{ targetId: 1 }] } })));
    });
    await page.goto('/planner');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Run this plan on a telescope' });
    await expect(dialog.getByText('1 block planned for another telescope: not sent to Garden Seestar.')).toBeVisible();
    await expect(dialog.getByText('Whirlpool Galaxy')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Start plan' }).click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]).toMatchObject({ telescopeId: 'seestar-1', sessionIds: [1] });
  });
});
