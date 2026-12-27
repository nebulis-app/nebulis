import { test, expect, type Page, type Request } from '@playwright/test';
import { mockAllRoutes, ok } from './fixtures/mocks';
import { createAccount, fillTelescope, mockFreshInstall, reachTelescopeStep } from './fixtures/onboarding';

/**
 * The first-run wizard: welcome and account, storage, location, telescope, import, review.
 *
 * What these pin, because each was a real problem:
 *  - Before the account exists nothing can leave the wizard. Skipping there drops the person into the
 *    app as an anonymous, read-only viewer on an install with no admin.
 *  - The first account signs in (the server sets the session cookie), so the later steps can save.
 *  - "Set up later" lives on the telescope step only and really saves.
 *  - A new install checks the telescope every hour.
 */
/** The setup dialog itself: the What's New popup that follows it is a dialog too. */
const wizard = (page: Page) => page.getByRole('dialog', { name: 'Telescope Setup' });

test.describe('First-run setup wizard', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await mockFreshInstall(page);
  });

  test('opens on a welcome with the wordmark, and offers no way to skip the account', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Welcome to Nebulis' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Set up later' })).toHaveCount(0);
    await expect(page.getByText('At least 3 characters.')).toBeVisible();
    await expect(page.getByText('At least 6 characters.')).toBeVisible();
  });

  test('Escape and a click outside the card do not leave the account step', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Welcome to Nebulis' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 5);
    await expect(page.getByRole('heading', { name: 'Welcome to Nebulis' })).toBeVisible();
    await expect(wizard(page)).toBeVisible();
  });

  test('the password can be shown, and the eye has a name', async ({ page }) => {
    await page.goto('/library');
    const password = page.getByLabel('Password', { exact: true });
    await password.fill('secret99');
    await expect(password).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(page.getByRole('button', { name: 'Hide password' })).toBeVisible();
  });

  test('storage is its own step and has no Back, because the account already exists', async ({ page }) => {
    await page.goto('/library');
    await createAccount(page);
    await expect(page.getByText('Step 2 of 6')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Choose drive' })).toBeVisible();
    await expect(page.getByLabel('Download reference images and descriptions')).toBeChecked();
  });

  test('the location step can be skipped, and saves a default site when a place is picked', async ({ page }) => {
    const created: Record<string, unknown>[] = [];
    await page.route('**/api/catalog/geocode/search**', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok([
          { name: 'Asheville', label: 'Asheville, North Carolina, United States', latitude: 35.5951, longitude: -82.5515, timezone: 'America/New_York', country: 'United States', admin1: 'North Carolina' },
        ])),
      }),
    );
    await page.route('**/api/sites', async r => {
      if (r.request().method() === 'POST') {
        created.push(JSON.parse(r.request().postData() || '{}'));
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ id: 's1', name: 'Asheville', isDefault: true })) });
      }
      return r.fallback();
    });

    await page.goto('/library');
    await createAccount(page);
    await page.getByRole('button', { name: 'Continue' }).click();

    // Nothing picked: Continue waits, Skip is offered and says what skipping costs.
    await expect(page.getByRole('heading', { name: 'Where do you observe from?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Skip for now' })).toBeVisible();

    await page.getByRole('combobox').fill('Ashev');
    await page.getByRole('option', { name: /Asheville/ }).click();
    await expect(page.getByText('35.5951, -82.5515')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('heading', { name: 'Connect your telescope' })).toBeVisible();
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ latitude: 35.5951, longitude: -82.5515, timezone: 'America/New_York', isDefault: true });
  });

  test('Set up later is on the telescope step, beside a disabled Continue, and saves then enters the app', async ({ page }) => {
    let settingsBody: Record<string, unknown> | null = null;
    let telescopePosted = false;
    await page.route('**/api/settings', async r => {
      if (r.request().method() === 'PUT') settingsBody = JSON.parse(r.request().postData() || '{}');
      await r.fallback();
    });
    await page.route('**/api/telescopes', async r => {
      if (r.request().method() === 'POST') telescopePosted = true;
      await r.fallback();
    });

    await page.goto('/library');
    await reachTelescopeStep(page);
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await page.getByRole('button', { name: 'Set up later' }).click();

    await expect(wizard(page)).toHaveCount(0);
    expect(settingsBody).toMatchObject({ onboardingCompleted: true, prefetchCatalogAssets: true });
    expect(telescopePosted).toBe(false);
  });

  test('Find device fills in the address, and the model when none is picked yet', async ({ page }) => {
    await page.route('**/api/telescopes/scan', r => r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(ok({ devices: [{ host: 'seestar.local', kind: 'seestar-s50', label: 'ZWO SeeStar', protocol: 'smb', name: null }], subnets: ['172.18.0.0/16'] })),
    }));
    await page.goto('/library');
    await reachTelescopeStep(page);
    await page.getByRole('button', { name: 'Find device' }).click();
    await page.getByRole('button', { name: /ZWO SeeStar/ }).click();
    await expect(page.getByLabel('Hostname or IP address')).toHaveValue('seestar.local');
    await expect(page.getByLabel('Telescope type')).toHaveValue('seestar-s50');
    await expect(page.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  test('Find device keeps the SeeStar model already picked, and the hint says where a SeeStar usually is', async ({ page }) => {
    await page.route('**/api/telescopes/scan', r => r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(ok({ devices: [{ host: '192.168.1.40', kind: 'seestar-s50', label: 'ZWO SeeStar', protocol: 'smb', name: null }], subnets: ['192.168.1.0/24'] })),
    }));
    await page.goto('/library');
    await reachTelescopeStep(page);
    await page.getByLabel('Telescope type').selectOption('seestar-s30');
    await expect(page.getByText('usually at seestar.local')).toBeVisible();
    await page.getByRole('button', { name: 'Find device' }).click();
    await page.getByRole('button', { name: /ZWO SeeStar/ }).click();
    await expect(page.getByLabel('Hostname or IP address')).toHaveValue('192.168.1.40');
    await expect(page.getByLabel('Telescope type')).toHaveValue('seestar-s30');
  });

  test('Set up later says so when the save fails, and leaves the wizard open', async ({ page }) => {
    await page.route('**/api/settings', async r => {
      if (r.request().method() === 'PUT') {
        await r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'NO_TOKEN', message: 'Authentication required' } }) });
      } else await r.fallback();
    });
    await page.goto('/library');
    await reachTelescopeStep(page);
    await page.getByRole('button', { name: 'Set up later' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Connect your telescope' })).toBeVisible();
  });

  test('the whole walk: hourly import by default, review with edit links, finish saves everything', async ({ page }) => {
    const sent: { settings: Record<string, unknown> | null; telescope: Record<string, unknown> | null } = { settings: null, telescope: null };
    await page.route('**/api/settings', async r => {
      if (r.request().method() === 'PUT') sent.settings = JSON.parse(r.request().postData() || '{}');
      await r.fallback();
    });
    await page.route('**/api/telescopes', async (r) => {
      const req: Request = r.request();
      if (req.method() === 'POST') {
        sent.telescope = JSON.parse(req.postData() || '{}');
        await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ id: 't1' })) });
      } else await r.fallback();
    });

    await page.goto('/library');
    await reachTelescopeStep(page);
    await fillTelescope(page);
    await page.getByRole('button', { name: 'Continue' }).click();

    // Import: hourly by default, stacked images and stacked FITS on, sub-frames off, with the new labels.
    await expect(page.getByLabel('Check for new files')).toHaveValue('60');
    await expect(page.getByLabel('Stacked images')).toBeChecked();
    await expect(page.getByText('JPG, PNG, TIFF')).toBeVisible();
    await expect(page.getByLabel('Stacked FITS')).toBeChecked();
    await expect(page.getByLabel('Sub-frames (FITS)')).not.toBeChecked();
    await page.getByRole('button', { name: 'Continue' }).click();

    // Review: Back is at the far left and Finish at the far right, not side by side.
    await expect(page.getByRole('heading', { name: 'Ready to go' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Edit: Admin account/ })).toHaveCount(0);
    const back = await page.getByRole('button', { name: 'Back' }).boundingBox();
    const finish = await page.getByRole('button', { name: 'Finish setup' }).boundingBox();
    expect(back && finish && finish.x - (back.x + back.width) > 150).toBe(true);

    // An Edit link returns to its step, and Continue walks back to the review.
    await page.getByRole('button', { name: /Edit: Importing/ }).click();
    await expect(page.getByLabel('Check for new files')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Finish setup' }).click();

    await expect(wizard(page)).toHaveCount(0);
    expect(sent.telescope).toMatchObject({ hostname: '192.168.1.50', autoImportEnabled: true, autoImportInterval: 60 });
    expect(sent.telescope).toMatchObject({ importJpg: true, importFits: true, importSubFrames: false });
    expect(sent.settings).toMatchObject({
      onboardingCompleted: true,
      autoImportInterval: 60,
      importJpg: true,
      importFits: true,
      importSubFrames: false,
      prefetchCatalogAssets: true,
    });
  });

  test('what to import is saved on the telescope, where the importer reads it', async ({ page }) => {
    let telescope: Record<string, unknown> | null = null;
    await page.route('**/api/telescopes', async r => {
      if (r.request().method() !== 'POST') return r.fallback();
      telescope = JSON.parse(r.request().postData() || '{}');
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ id: 't1' })) });
    });

    await page.goto('/library');
    await reachTelescopeStep(page);
    await fillTelescope(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    // Every choice the other way from its default, so a dropped one cannot pass.
    await page.getByLabel('Stacked images').uncheck();
    await page.getByLabel('Stacked FITS').uncheck();
    await page.getByLabel('Sub-frames (FITS)').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Finish setup' }).click();

    await expect(wizard(page)).toHaveCount(0);
    expect(telescope).toMatchObject({ importJpg: false, importFits: false, importSubFrames: true });
  });

  test('a failed save shows a plain sentence, keeps the details behind a link, and offers Try again', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/settings', async r => {
      if (r.request().method() !== 'PUT') return r.fallback();
      calls += 1;
      if (calls === 1) {
        return r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'X', message: 'disk full (raw detail)' } }) });
      }
      return r.fallback();
    });
    await page.route('**/api/telescopes', async r => {
      if (r.request().method() === 'POST') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ id: 't1' })) });
      return r.fallback();
    });

    await page.goto('/library');
    await reachTelescopeStep(page);
    await fillTelescope(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByLabel('Check for new files')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Ready to go' })).toBeVisible();
    await page.getByRole('button', { name: 'Finish setup' }).click();

    await expect(page.getByText('We could not save your setup.')).toBeVisible();
    await expect(page.getByText('disk full (raw detail)')).toBeHidden();
    await page.getByText('Show details').click();
    await expect(page.getByText('disk full (raw detail)')).toBeVisible();

    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(wizard(page)).toHaveCount(0);
  });
});
