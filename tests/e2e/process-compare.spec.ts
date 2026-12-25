import { test, expect, type Page } from '@playwright/test';
import { json, mockAdminAuth, mockAllRoutes, ok } from './fixtures/mocks';

/** The processing view's two hold buttons: the original in the top bar, and the picture without one step beside its settings. */

const NAME = 'M42 stack.fit';
const BMP = Buffer.from('Qk0+AAAAAAAAADYAAAAoAAAAAgAAAAEAAAABABgAAAAAAAgAAAATCwAAEwsAAAAAAAAAAAAAGRkZGRkZAAA=', 'base64');
const recipe = {
  crop: null, background: null, color: null, denoise: { method: 'native', strength: 0.5, sky: 0 },
  stretch: { background: 0.12, blackSigma: 1.5, linked: false, lift: 0, shoulder: 0, coreProtect: 0, coreCurve: true, coreDetail: 0 }, adjust: { brightness: 0, contrast: 0, saturation: 1, localContrast: 0, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 },
};
type Sent = { recipe: typeof recipe; region: unknown };

async function open(page: Page) {
  const previews: Sent[] = [];
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  await page.route(/\/api\/image-edits\//, async route => {
    const url = route.request().url();
    if (url.endsWith('/preview')) {
      previews.push(route.request().postDataJSON() as Sent);
      return route.fulfill({ status: 200, contentType: 'image/bmp', body: BMP });
    }
    if (url.endsWith('/stages')) return route.fulfill(json(ok({})));
    if (url.endsWith('/snapshots')) return route.fulfill(json(ok([])));
    if (route.request().method() === 'PUT') return route.fulfill(json(ok({ saved: true })));
    return route.fulfill(json(ok({
      imageId: 'proc1', objectId: 'M42', objectName: 'Orion Nebula', name: NAME, width: 100, height: 100,
      color: true, linear: true, graxpert: false, stack: null, recipe, autoRecipe: recipe, vividRecipe: recipe, profiles: Object.fromEntries(['standard', 'galaxy', 'faintNebula', 'brightNebula', 'cluster'].map(id => [id, { background: 0.12, blackSigma: 1.5, lift: 0, shoulder: 0 }])), profile: 'standard',
    })));
  });
  await page.goto('/edit/proc1');
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeVisible();
  // The editor opens on Crop; these tests are about the steps after it.
  await page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: 'Stretch' }).click();
  return previews;
}

const stage = (page: Page) => page.getByRole('application', { name: /^Picture/ });
const holdButton = (page: Page) => page.getByRole('button', { name: 'Hold for original' });
const stepButton = (page: Page) => page.getByRole('button', { name: 'Hold to see without Denoise' });
const step = (page: Page, name: string) => page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name });

async function press(page: Page, button = holdButton(page)) {
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

test.describe('Processing: compare', () => {
  test('shows the original only while the button is held', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const original = stage(page).getByRole('img', { name: `Original ${NAME}` });
    await expect(original).toBeHidden();

    await press(page);
    await expect(original).toBeVisible();
    await page.mouse.up();
    await expect(original).toBeHidden();
  });

  test('holding B does the same', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const original = stage(page).getByRole('img', { name: `Original ${NAME}` });
    await page.keyboard.down('b');
    await expect(original).toBeVisible();
    await page.keyboard.up('b');
    await expect(original).toBeHidden();
  });

  test('shows the picture without the current step while its button is held, in either view', async ({ page }) => {
    const previews = await open(page);
    await step(page, 'Denoise').click();
    // Only the noise removal is left out; the stretch is the same as in the processed picture.
    await expect.poll(() => previews.some(p => p.recipe.denoise === null && p.recipe.stretch !== null)).toBe(true);
    const without = stage(page).getByRole('img', { name: `${NAME} without Denoise` });

    for (const view of ['Compare', 'Fit']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(without).toBeHidden();
      await press(page, stepButton(page));
      await expect(without).toBeVisible();
      await expect(stage(page).getByText('Without Denoise')).toBeVisible();
      await expect(stage(page).getByRole('img', { name: `Original ${NAME}` })).toBeHidden();
      await page.mouse.up();
      await expect(without).toBeHidden();
    }
  });

  test('the top button shows the original whatever step is selected', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await step(page, 'Denoise').click();
    await press(page);
    await expect(stage(page).getByRole('img', { name: `Original ${NAME}` })).toBeVisible();
    await expect(stage(page).getByRole('img', { name: `${NAME} without Denoise` })).toBeHidden();
    await page.mouse.up();
  });

  test('offers a step to leave out only when there is one', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(holdButton(page)).toHaveCount(0); // the slider is the comparison here
    const anyStep = page.getByRole('button', { name: /^Hold to see/ });
    await step(page, 'Denoise').click();
    await expect(anyStep).toBeVisible();

    await page.getByRole('button', { name: 'Put it back' }).click();
    await expect(anyStep).toHaveCount(0);
    // The stretch is still Auto's, so there is nothing to compare it with.
    await step(page, 'Stretch').click();
    await expect(anyStep).toHaveCount(0);
    await step(page, 'Crop').click();
    await expect(anyStep).toHaveCount(0);
    await expect(holdButton(page)).toHaveCount(0);
  });

  test('the magnifier follows either button', async ({ page }) => {
    const previews = await open(page);
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await step(page, 'Denoise').click();
    await expect.poll(() => previews.some(p => !!p.region && p.recipe.denoise === null)).toBe(true);

    const magnifier = page.getByRole('figure');
    for (const [button, label] of [[stepButton(page), 'Without Denoise'], [holdButton(page), 'Original']] as const) {
      await expect(magnifier.getByText(label)).toBeHidden();
      await press(page, button);
      await expect(magnifier.getByText(label)).toBeVisible();
      await page.mouse.up();
    }
  });
});

test.describe('Processing: GraXpert waits to be asked', () => {
  const graxpert = { ...recipe, denoise: { method: 'graxpert', strength: 0.5, sky: 0 } };

  test('opening a picture starts nothing, the button starts it, and leaving stops it', async ({ page }) => {
    const asked: boolean[] = [];
    let stops = 0;
    await open(page);
    await page.route(/\/api\/image-edits\/proc1$/, route => route.request().method() === 'PUT' ? route.fallback() : route.fulfill(json(ok({
      imageId: 'proc1', objectId: 'M42', objectName: 'Orion Nebula', name: NAME, width: 100, height: 100, color: true, linear: true, graxpert: true, stack: null,
      recipe: graxpert, autoRecipe: graxpert, vividRecipe: graxpert, profile: 'standard',
      profiles: Object.fromEntries(['standard', 'galaxy', 'faintNebula', 'brightNebula', 'cluster'].map(id => [id, { background: 0.12, blackSigma: 1.5, lift: 0, shoulder: 0 }])),
    }))));
    await page.route(/\/api\/image-edits\/proc1\/preview$/, route => {
      const { startTools } = route.request().postDataJSON() as { startTools?: boolean };
      asked.push(startTools !== false);
      return route.fulfill({ status: 200, contentType: 'image/bmp', body: BMP, headers: startTools === false ? { 'X-Nebulis-Not-Run': 'GraXpert' } : {} });
    });
    await page.route(/\/api\/image-edits\/proc1\/stop-tools$/, route => { stops += 1; return route.fulfill(json(ok({ stopped: true }))); });
    await page.reload();
    await step(page, 'Denoise').click();

    const run = page.getByRole('button', { name: 'Run GraXpert' });
    await expect(run).toBeVisible();
    expect(asked.length).toBeGreaterThan(0);
    expect(asked).not.toContain(true);

    await run.click();
    await expect.poll(() => asked.includes(true)).toBe(true);
    await expect(run).toBeHidden();

    const before = stops;
    await page.evaluate(() => { history.pushState({}, '', '/library'); dispatchEvent(new PopStateEvent('popstate')); });
    await expect.poll(() => stops).toBeGreaterThan(before);
  });
});
