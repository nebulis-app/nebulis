import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockViewerAuth, MOCK } from './fixtures/mocks';

/**
 * The shared `MOCK.telescopes` fixture carries no `archivedAt` field, so the
 * row renders inside the "Archived" list, which has only Restore/Delete and no
 * Edit, Sync, or auto-import controls. Connection and import settings moved to
 * the per-telescope edit modal, so the tests that exercise them need a
 * complete, non-archived profile. Overridden here rather than in the shared
 * fixture.
 */
const ACTIVE_TELESCOPE = {
  ...MOCK.telescopes[0],
  model: 'SeeStar S50',
  kind: 'seestar-s50',
  shareName: 'Seestar',
  username: 'seestar',
  password: '',
  hasPassword: false,
  connectionType: 'smb',
  autoImportEnabled: true,
  autoImportInterval: 60,
  archivedAt: null,
  activeTransportId: null,
  pinnedTransportId: null,
  sessionCount: 0,
  transports: [],
};

function json(data: unknown) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) };
}

/** Serve one live (non-archived) Seestar profile and re-render Settings. */
async function mockActiveTelescope(page: Page) {
  await page.route('**/api/telescopes', r => r.fulfill(json([ACTIVE_TELESCOPE])));
  await page.reload();
}

/**
 * Open the per-telescope editor. It is tabbed (Telescope / Connect / Import)
 * and opens on Telescope, so pass the tab that holds the field under test.
 */
async function openTelescopeEditor(page: Page, tab?: 'Connect' | 'Import' | 'Setup') {
  await page.getByRole('button', { name: 'Telescopes' }).click();
  await page.getByRole('button', { name: 'Edit telescope' }).click();
  if (tab) await page.getByRole('tab', { name: tab }).click();
}

/** Settings groups are a sidebar of tabs, not one long page. */
async function openUsersTab(page: Page) {
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Users' }).click();
}

/**
 * The document-level save bar is dirty-state driven: neither Save nor Discard
 * renders until a form field differs from the loaded settings. Switch the
 * temperature unit to make the general form dirty.
 */
async function makeSettingsDirty(page: Page) {
  await page.getByRole('button', { name: 'General' }).click();
  await page.getByRole('button', { name: '°C' }).click();
}

test.describe('Settings Page', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');
  });

  test('shows page heading', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /settings/i })).toBeVisible();
  });

  test('every switch on the General and Library panes has an accessible name', async ({ page }) => {
    // General always has switches. A Library pane may have none (Display is two button pairs), so only the total is required.
    let total = 0;
    for (const group of [null, 'Library', 'Gallery', 'Slideshow', 'Organization', 'Stacking and processing']) {
      if (group) await page.getByRole('button', { name: group, exact: true }).first().click();
      if (group === null) await expect(page.getByRole('switch').first()).toBeVisible();
      const names = await page.getByRole('switch').evaluateAll(nodes =>
        nodes.map(n => (n.getAttribute('aria-label') ?? n.textContent ?? '').trim()),
      );
      total += names.length;
      expect(names.filter(name => name === '')).toEqual([]);
    }
    expect(total).toBeGreaterThan(0);
  });

  test('header figures stay below the title on every Library tab', async ({ page }) => {
    // Wide enough for a short tab description to fit beside the title, which is when the line used to jump up.
    await page.setViewportSize({ width: 1600, height: 900 });
    // Drop one figure so the mock line is short enough to fit, as a real install's can be.
    await page.route('**/api/storage/system', r => r.fulfill(json({ ...MOCK.systemStorage, disk: null })));
    await page.reload();
    await page.getByRole('button', { name: 'Library', exact: true }).first().click();
    const header = page.locator('[data-screen-label="Settings"] header');
    for (const tab of ['Display', 'Gallery', 'Slideshow', 'Organization', 'Stacking and processing']) {
      await page.getByRole('button', { name: tab, exact: true }).first().click();
      const title = await header.getByRole('heading', { level: 1 }).boundingBox();
      const figures = await header.locator('p').first().boundingBox();
      expect(figures!.y, tab).toBeGreaterThanOrEqual(title!.y + title!.height);
    }
  });

  // ─── Per-telescope connection ─────────────────────────────────────────────
  // The global SMB form (hostname/share/username) and its "Test connection"
  // button were removed from Settings. Connection details are now configured
  // per telescope in the Add/Edit telescope modal (AddTelescopeModal), reached
  // from Settings → Telescopes.

  test('shows SMB hostname field pre-filled', async ({ page }) => {
    await mockActiveTelescope(page);
    await openTelescopeEditor(page, 'Connect');
    await expect(page.locator('input[value="192.168.1.100"]')).toBeVisible();
  });

  test('shows share name field', async ({ page }) => {
    await mockActiveTelescope(page);
    await openTelescopeEditor(page, 'Connect');
    await expect(page.locator('input[value="Seestar"]')).toBeVisible();
  });

  test('shows username field', async ({ page }) => {
    await mockActiveTelescope(page);
    await openTelescopeEditor(page, 'Connect');
    await expect(page.locator('input[value="seestar"]')).toBeVisible();
  });

  test('test connection button is present', async ({ page }) => {
    await mockActiveTelescope(page);
    await openTelescopeEditor(page, 'Connect');
    await expect(page.getByRole('button', { name: /test connection/i })).toBeVisible();
  });

  test('test connection success shows success message', async ({ page }) => {
    await mockActiveTelescope(page);
    // The endpoint moved from POST /api/telescope/test to
    // POST /api/telescopes/test-connection.
    await page.route('**/api/telescopes/test-connection', r => r.fulfill(json(MOCK.connectionTest)));
    await openTelescopeEditor(page, 'Connect');

    await page.getByRole('button', { name: /test connection/i }).click();
    await expect(page.getByText(/connected|success|found/i)).toBeVisible({ timeout: 5000 });
  });

  test('test connection failure shows error message', async ({ page }) => {
    await mockActiveTelescope(page);
    await page.route('**/api/telescopes/test-connection', r => r.fulfill(json(MOCK.connectionTestFailed)));
    await openTelescopeEditor(page, 'Connect');

    await page.getByRole('button', { name: /test connection/i }).click();
    await expect(page.getByText(/error|failed|refused/i)).toBeVisible({ timeout: 5000 });
  });

  // ─── Save settings ────────────────────────────────────────────────────────

  test('save button is present', async ({ page }) => {
    await makeSettingsDirty(page);
    await expect(page.getByRole('button', { name: /save/i })).toBeVisible();
  });

  test('saving settings calls PUT API with the changed field', async ({ page }) => {
    let putBody: unknown = null;
    await page.route('**/api/settings', async r => {
      if (r.request().method() === 'PUT') putBody = r.request().postDataJSON();
      r.fulfill(json(MOCK.settings));
    });

    await makeSettingsDirty(page); // switches the temperature unit to Celsius
    await page.getByRole('button', { name: /save/i }).click();
    await expect.poll(() => putBody).not.toBeNull();
    expect((putBody as { temperatureUnit?: string }).temperatureUnit).toBe('celsius');
  });

  // ─── General layout ─────────────────────────────────────────────────────────
  // Your own settings come first; the ones saved for the whole server share the last section.
  test('General is three sections: your own first, the server last', async ({ page }) => {
    await expect(page.locator('section[data-setting-label] h3')).toHaveText(['Appearance', 'Navigation bar', 'Units and time zone']);

    const appearance = page.locator('section[data-setting-label="Appearance"]');
    await expect(appearance).toContainText('Saved with your account');
    await expect(appearance.locator('div[data-setting-label]')).toHaveText([/Display language/, /Interface size/, /Nebula backdrop/]);
    await expect(page.getByText('Compact page banners')).toHaveCount(0);

    const server = page.locator('section[data-setting-label="Units and time zone"]');
    await expect(server).toContainText('Applies to everyone on this server, after you save.');
    await expect(server.locator('div[data-setting-label]')).toHaveText([/Temperature/, /Wind speed/, /Schedules run in/]);
  });

  test('a viewer sees the server settings but cannot change them, and can still change their own', async ({ page }) => {
    await mockViewerAuth(page);
    await page.reload();

    const server = page.locator('section[data-setting-label="Units and time zone"]');
    await expect(server).toContainText('Only an admin can change these.');
    await expect(server.getByRole('button', { name: '°C', exact: true })).toBeDisabled();
    await expect(server.getByRole('button', { name: 'km/h', exact: true })).toBeDisabled();
    await expect(server.getByRole('button', { name: /^Schedules run in:/ })).toBeDisabled();
    await expect(server.getByRole('button', { name: /^Use this browser/ })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Display language' })).toBeEnabled();
  });

  // docs/DESIGN.md, section 6: a dropdown in a Settings row is as wide as what it shows.
  test('the time zone box fits its value, with no empty stretch before the offset', async ({ page }) => {
    await page.route('**/api/settings', r => r.fulfill(json({ ...MOCK.settings, scheduleTimeZone: 'America/Chicago' })));
    await page.reload();

    const field = page.getByRole('button', { name: /^Schedules run in:/ });
    await expect(field).toContainText('America/Chicago');
    const gap = await field.evaluate(el => {
      const [name, offset] = Array.from(el.children);
      const text = document.createRange();
      text.selectNodeContents(name!);
      return offset!.getBoundingClientRect().left - text.getBoundingClientRect().right;
    });
    expect(gap).toBeLessThanOrEqual(12);
    expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(36);

    // The shortcut beside it is a control too: it needs a target a finger can hit.
    const shortcut = page.getByRole('button', { name: /^Use this browser/ });
    if (await shortcut.count()) expect((await shortcut.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  });

  test('the installation time zone says what an unset one means, and is sent on save', async ({ page }) => {
    let putBody: Record<string, unknown> | null = null;
    await page.route('**/api/settings', async r => {
      if (r.request().method() === 'PUT') putBody = r.request().postDataJSON() as Record<string, unknown>;
      r.fulfill(json({ ...MOCK.settings, scheduleTimeZone: '', scheduleTimeZoneInUse: { timeZone: 'UTC', source: 'server' }, serverTimeZone: 'UTC' }));
    });
    await page.reload();

    const field = page.getByRole('button', { name: /^Schedules run in:/ });
    await expect(field).toHaveText('Not chosen');
    await expect(page.getByText(/Not chosen: schedules use the server’s own zone \(UTC\)/)).toBeVisible();

    await field.click();
    await page.getByRole('combobox', { name: 'Search city, region or offset' }).fill('paris');
    await page.getByRole('option', { name: /Europe\/Paris/ }).click();
    await expect(field).toContainText('Europe/Paris');
    await page.getByRole('button', { name: /save/i }).click();
    await expect.poll(() => putBody).not.toBeNull();
    expect(putBody).toMatchObject({ scheduleTimeZone: 'Europe/Paris' });
  });

  // ─── Observer location ────────────────────────────────────────────────────
  // Latitude/longitude left the top level of Settings and now belong to an
  // observing site, edited from Settings → Sky → Observing sites.

  test('shows latitude field', async ({ page }) => {
    // `exact` matters: the General tab's "Nebula backdrop" help button has an
    // aria-label containing "deep-sky", which a substring match also hits.
    await page.getByRole('button', { name: 'Sky', exact: true }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByPlaceholder(/40\.7128/)).toHaveValue('37.77');
  });

  test('shows longitude field', async ({ page }) => {
    // `exact` matters: the General tab's "Nebula backdrop" help button has an
    // aria-label containing "deep-sky", which a substring match also hits.
    await page.getByRole('button', { name: 'Sky', exact: true }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByPlaceholder(/74\.0060/)).toHaveValue('-122.42');
  });

  test("sets a site's imaging window and sends it on save", async ({ page }) => {
    let putBody: Record<string, unknown> | null = null;
    await page.route('**/api/sites/*', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      putBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { ...putBody, id: 'site-1' } }) });
    });
    await page.getByRole('button', { name: 'Sky', exact: true }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Imaging window')).toBeVisible();
    await dialog.getByLabel('Starts from').selectOption('nautical');
    await dialog.getByLabel('Start, minutes after dusk').fill('30');
    await dialog.getByLabel('End, minutes before dawn').fill('60');
    await dialog.getByRole('button', { name: /save changes/i }).click();
    await expect.poll(() => putBody).not.toBeNull();
    expect(putBody).toMatchObject({ darkness: 'nautical', windowStartOffsetMin: 30, windowEndOffsetMin: 60 });
  });

  test('the minutes boxes can be cleared and take a minus sign, and the preview follows them', async ({ page }) => {
    await page.getByRole('button', { name: 'Sky', exact: true }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog');
    const start = dialog.getByLabel('Start, minutes after dusk');
    await start.fill('45');
    await expect(start).toHaveValue('45');
    await start.fill('');
    await expect(start).toHaveValue('');
    await start.pressSequentially('-30');
    await expect(start).toHaveValue('-30');
    await expect(dialog.getByText(/^Tonight: .+ to .+ \(.+ h\)$/)).toBeVisible();
    await start.fill('');
    await start.blur();
    await expect(start).toHaveValue('0');
  });

  test('the imaging window explains itself in an info tooltip, not a paragraph', async ({ page }) => {
    await page.getByRole('button', { name: 'Sky', exact: true }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/Counts as tonight/)).toHaveCount(0);
    await dialog.getByRole('button', { name: /Counts as tonight/ }).hover();
    await expect(page.getByRole('tooltip')).toContainText('Counts as tonight on the Forecast');
  });

  // ─── API key management ───────────────────────────────────────────────────
  // Removed. The Settings API-key card (generate/revoke against
  // /api/settings/generate-api-key and /api/settings/api-key) is gone from the
  // app: `apiKey` is still on the Settings type and the client still sends the
  // stored secret, but nothing in src/ renders a control for it any more.
  // Client access is now granted per device by the QR/pairing flow in
  // ConnectedDevicesSection instead of a shared API key, so the three tests
  // that covered that card (section present, generate, revoke) were deleted
  // rather than pointed at a control that no longer exists.

  // ─── User management ──────────────────────────────────────────────────────
  // Users moved from the top level into Settings → Account → Users.

  test('shows user management section', async ({ page }) => {
    await openUsersTab(page);
    await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  });

  test('shows existing users', async ({ page }) => {
    await openUsersTab(page);
    await expect(page.getByText('Test User', { exact: true })).toBeVisible();
    await expect(page.getByText('Admin User', { exact: true })).toBeVisible();
  });

  test('create user button is present', async ({ page }) => {
    await openUsersTab(page);
    await expect(page.getByRole('button', { name: 'Add user' })).toBeVisible();
  });

  test('create user form appears on click', async ({ page }) => {
    await openUsersTab(page);
    await page.getByRole('button', { name: 'Add user' }).click();

    // The create form's labels are not associated with their inputs, so the
    // fields are located by their placeholders.
    await expect(page.getByPlaceholder('jane', { exact: true })).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();
  });

  test('creating a user calls POST API with the entered fields', async ({ page }) => {
    let postBody: unknown = null;
    await page.route('**/api/auth/users', async r => {
      if (r.request().method() === 'POST') postBody = r.request().postDataJSON();
      r.fulfill(json(MOCK.users));
    });

    await openUsersTab(page);
    await page.getByRole('button', { name: 'Add user' }).click();
    await page.getByPlaceholder('Jane Doe').fill('New User');
    await page.getByPlaceholder('jane', { exact: true }).fill('newuser');
    await page.getByPlaceholder('jane@example.com').fill('new@example.com');
    await page.locator('input[type="password"]').fill('password123');
    await page.getByRole('button', { name: 'Create user' }).click();

    await expect.poll(() => postBody).not.toBeNull();
    expect(postBody).toMatchObject({
      username: 'newuser',
      email: 'new@example.com',
    });
  });

  test('delete user button is present', async ({ page }) => {
    await openUsersTab(page);
    await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(MOCK.users.length);
  });

  // ─── Import/Sync settings ─────────────────────────────────────────────────
  // The global sync/import toggles (syncEnabled, syncJpg, autoImport, ...) were
  // removed from Settings. Each telescope now carries its own auto-import
  // switch and file-type filters, on the edit modal's "Import"
  // tab.

  test('import settings section is present', async ({ page }) => {
    await mockActiveTelescope(page);
    await openTelescopeEditor(page, 'Import');

    await expect(page.getByText('Auto-import from this telescope')).toBeVisible();
  });

  test('sync toggle checkboxes are present', async ({ page }) => {
    await mockActiveTelescope(page);
    await page.getByRole('button', { name: 'Telescopes' }).click();

    // The per-telescope auto-import control is a switch, not a checkbox.
    await expect(page.getByRole('switch', { name: /auto-import/i })).toBeVisible();
  });

  // ─── Horizon editor ───────────────────────────────────────────────────────
  // The 36-point horizon profile editor was replaced by the per-site
  // visible-sky mask editor (bands measured up from the horizon), reached from
  // Settings → Sky → Observing sites → "Set visible sky".

  test('horizon editor section is present', async ({ page }) => {
    // `exact` matters: the General tab's "Nebula backdrop" help button has an
    // aria-label containing "deep-sky", which a substring match also hits.
    await page.getByRole('button', { name: 'Sky', exact: true }).click();
    await page.getByRole('button', { name: /set visible sky/i }).click();

    await expect(page.getByRole('heading', { name: 'Set Visible Sky' })).toBeVisible();
    await expect(page.getByText(/from the horizon/i)).toBeVisible();
  });

  // ─── Header ───────────────────────────────────────────────────────────────

  test('the header keeps the version beside the Release notes button', async ({ page }) => {
    // One plain row: the install's version as text beside Release notes, which
    // opens the changelog. There is no banner to fold any more.
    const header = page.locator('header').filter({ has: page.getByRole('heading', { name: 'Settings', exact: true }) });
    await expect(header.getByRole('button', { name: 'Release notes' })).toBeVisible();
    await expect(header.getByText('v1.0.0')).toBeVisible();
    await header.getByText('v1.0.0').hover();
    await expect(page.getByRole('tooltip')).toContainText(/build 1/i);
    await expect(page.getByRole('button', { name: /expand/i })).toHaveCount(0);
  });

  // ─── Import status ────────────────────────────────────────────────────────

  test('import status section shows last run', async ({ page }) => {
    // The dedicated import-status card is gone; the Settings header's figures
    // report the last import run from GET /api/library/import/status.
    await expect(page.getByText(/last sync/i)).toBeVisible();
  });

  test('manual import trigger button is present', async ({ page }) => {
    await mockActiveTelescope(page);
    await page.getByRole('button', { name: 'Telescopes' }).click();

    // Triggering an import is now per telescope, from its row in Settings →
    // Telescopes.
    await expect(page.getByRole('button', { name: /sync now/i })).toBeVisible();
  });
});

test.describe('Telescope rig: mount and meridian flip', () => {
  const ASIAIR = {
    ...ACTIVE_TELESCOPE,
    id: 'rig-1', name: 'Garden rig', model: 'ASIAIR', kind: 'asiair', connectionType: 'local',
    opticalConfigs: [], activeOpticalConfigId: null,
    rig: { sensorType: 'mono', filters: ['Ha'], mount: null, flipPauseMinutes: null },
  };

  test('an ASIAIR is assumed equatorial, and the mount and pause are saved with the rig', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');
    await page.route('**/api/telescopes', r => r.fulfill(json([ASIAIR])));
    let putBody: Record<string, unknown> | null = null;
    await page.route('**/api/telescopes/rig-1/rig', r => {
      putBody = r.request().postDataJSON() as Record<string, unknown>;
      return r.fulfill(json({ ...ASIAIR.rig, mount: 'equatorial', flipPauseMinutes: 5 }));
    });
    await page.reload();
    await openTelescopeEditor(page, 'Setup');

    const mount = page.getByRole('group', { name: 'Mount' });
    await expect(mount.getByRole('button', { name: 'Not said (equatorial assumed)' })).toHaveAttribute('aria-pressed', 'true');
    const pause = page.getByLabel('Pause at the flip (minutes)');
    await expect(pause).toBeVisible();

    await mount.getByRole('button', { name: 'Alt-az', exact: true }).click();
    await expect(pause).toHaveCount(0);

    await mount.getByRole('button', { name: 'Equatorial', exact: true }).click();
    await page.getByLabel('Pause at the flip (minutes)').fill('5');
    await page.getByRole('button', { name: 'Save', exact: true }).last().click();
    await expect.poll(() => putBody).not.toBeNull();
    expect(putBody).toEqual({ mount: 'equatorial', flipPauseMinutes: 5 });
  });

  test('a filter Nebulis does not know gets a type, and the suggested goal then uses it', async ({ page }) => {
    await mockAllRoutes(page);
    const gear = (id: string, name: string) => ({
      id, kind: 'filter', name, brand: '', model: '', specs: { frameName: name } as Record<string, string>, telescopeId: 'rig-1',
      notes: '', archivedAt: null, createdAt: '', updatedAt: '',
    });
    const items = [gear('f1', 'SV220'), gear('f2', 'L-Pro')];
    await page.route('**/api/gear', r => r.fulfill(json(items)));
    await page.route('**/api/gear/f1', r => {
      items[0].specs = (r.request().postDataJSON() as { specs: Record<string, string> }).specs;
      return r.fulfill(json(items[0]));
    });
    await page.route('**/api/telescopes/rig-1/seen-gear', r => r.fulfill(json({ cameras: [], filters: [{ name: 'SV220', frames: 120 }] })));
    await page.route('**/api/telescopes', r => r.fulfill(json([{ ...ASIAIR, rig: { ...ASIAIR.rig, sensorType: 'color', filters: ['SV220', 'L-Pro'] } }])));

    await page.goto('/object/M42');
    await page.getByRole('button', { name: 'Set a goal' }).click();
    const suggest = page.getByRole('button', { name: 'Suggest goals' });
    const apply = page.getByRole('button', { name: 'Use these hours' });
    await expect(suggest.or(apply)).toBeVisible();
    if (await suggest.isVisible()) await suggest.click();
    await expect(apply).toBeVisible();
    await expect(page.getByText('· SV220')).toHaveCount(0);

    await page.goto('/settings');
    await openTelescopeEditor(page, 'Setup');
    await expect(page.getByLabel('What L-Pro passes')).toHaveValue('lightPollution');
    const type = page.getByLabel('What SV220 passes');
    await expect(type).toHaveValue('');
    await type.selectOption('Dual-band');
    await expect.poll(() => items[0].specs).toEqual({ frameName: 'SV220', type: 'dualBand' });
    await expect(type).toHaveValue('dualBand');

    await page.goto('/object/M42');
    await page.getByRole('button', { name: 'Set a goal' }).click();
    await expect(suggest.or(apply)).toBeVisible();
    if (await suggest.isVisible()) await suggest.click();
    await expect(page.getByText('· SV220')).toBeVisible();
  });

  // A local folder, so the window's Save Changes is enabled.
  const SAVABLE = { ...ASIAIR, localPath: '/mnt/asiair' };

  test('Save Changes also saves edits left in the Mount block', async ({ page }) => {
    // Real case: the mount was filled in, then only the window's Save Changes was clicked, and the block's edits were
    // lost with the window.
    await mockAllRoutes(page);
    await page.goto('/settings');
    await page.route('**/api/telescopes', r => r.fulfill(json([SAVABLE])));
    const order: string[] = [];
    let rigBody: Record<string, unknown> | null = null;
    await page.route('**/api/telescopes/rig-1/rig', r => {
      order.push('rig');
      rigBody = r.request().postDataJSON() as Record<string, unknown>;
      return r.fulfill(json({ sensorType: 'color', filters: ['H', 'SII'], mount: 'equatorial', flipPauseMinutes: 10 }));
    });
    await page.route('**/api/telescopes/rig-1', r => {
      if (r.request().method() === 'PUT') order.push('telescope');
      return r.fulfill(json(SAVABLE));
    });
    await page.reload();
    await openTelescopeEditor(page, 'Setup');

    await page.getByRole('group', { name: 'Mount' }).getByRole('button', { name: 'Equatorial', exact: true }).click();
    await page.getByLabel('Pause at the flip (minutes)').fill('10');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();

    await expect.poll(() => order).toEqual(['rig', 'telescope']);
    expect(rigBody).toEqual({ mount: 'equatorial', flipPauseMinutes: 10 });
  });

  test('Save Changes saves nothing and stays open while the flip pause is invalid', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');
    await page.route('**/api/telescopes', r => r.fulfill(json([SAVABLE])));
    let rigCalls = 0;
    let telescopeCalls = 0;
    await page.route('**/api/telescopes/rig-1/rig', r => { rigCalls++; return r.fulfill(json(ASIAIR.rig)); });
    await page.route('**/api/telescopes/rig-1', r => {
      if (r.request().method() === 'PUT') telescopeCalls++;
      return r.fulfill(json(SAVABLE));
    });
    await page.reload();
    await openTelescopeEditor(page, 'Setup');

    await page.getByLabel('Pause at the flip (minutes)').fill('90');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();

    // The reason is shown beside the field and again by the window's own button.
    await expect(page.getByText('A whole number of minutes from 0 to 60, or blank for 10.')).toHaveCount(2);
    await expect(page.getByLabel('Pause at the flip (minutes)')).toHaveValue('90');
    expect(rigCalls).toBe(0);
    expect(telescopeCalls).toBe(0);
  });

  test('Save Changes sends no rig when nothing in it changed', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');
    await page.route('**/api/telescopes', r => r.fulfill(json([SAVABLE])));
    let rigCalls = 0;
    let telescopeCalls = 0;
    await page.route('**/api/telescopes/rig-1/rig', r => { rigCalls++; return r.fulfill(json(ASIAIR.rig)); });
    await page.route('**/api/telescopes/rig-1', r => {
      if (r.request().method() === 'PUT') telescopeCalls++;
      return r.fulfill(json(SAVABLE));
    });
    await page.reload();
    await openTelescopeEditor(page, 'Setup');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await expect.poll(() => telescopeCalls).toBe(1);
    expect(rigCalls).toBe(0);
  });

  test('a pause outside 0 to 60 minutes cannot be saved', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');
    await page.route('**/api/telescopes', r => r.fulfill(json([ASIAIR])));
    await page.reload();
    await openTelescopeEditor(page, 'Setup');
    await page.getByLabel('Pause at the flip (minutes)').fill('90');
    await expect(page.getByText('A whole number of minutes from 0 to 60, or blank for 10.')).toBeVisible();
  });
});
