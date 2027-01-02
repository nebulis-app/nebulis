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
      color: true, linear: true, graxpert: false, stack: null, recipe, autoRecipe: recipe, vividRecipe: { ...recipe, adjust: { ...recipe.adjust, skyDark: 1 } }, profiles: Object.fromEntries(['standard', 'galaxy', 'faintNebula', 'brightNebula', 'cluster'].map(id => [id, { background: 0.12, blackSigma: 1.5, lift: 0, shoulder: 0 }])), profile: 'standard',
    })));
  });
  await page.goto('/edit/proc1');
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeVisible();
  // A picture opens on the step it was left on; these tests are about the steps after it.
  await page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: 'Stretch' }).click();
  return previews;
}

/** The settings the page saves, newest last. */
const saved = (page: Page) => {
  const recipes: (typeof recipe)[] = [];
  page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/image-edits/')) recipes.push((r.postDataJSON() as Sent).recipe ?? r.postDataJSON()); });
  return recipes;
};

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

  test('Stars and Adjust each reset and compare only their own settings', async ({ page }) => {
    await open(page);
    const recipes = saved(page);
    const panel = (name: string) => page.getByRole('region', { name });
    await step(page, 'Stars').click();
    await panel('Stars').getByRole('slider', { name: /^Fix star colors/ }).fill('1');
    await step(page, 'Adjust').click();
    await panel('Adjust').getByRole('slider', { name: /^Contrast/ }).fill('0.1');
    await expect(step(page, 'Stars')).toContainText('Colors 100%');
    await expect(step(page, 'Adjust')).toContainText('Contrast +10');

    await panel('Adjust').getByRole('button', { name: 'Reset' }).click();
    await expect.poll(() => recipes.at(-1)?.adjust).toMatchObject({ contrast: 0, starColor: 1 });
    await expect(page.getByRole('button', { name: 'Hold to see without Adjust' })).toHaveCount(0);

    await step(page, 'Stars').click();
    await expect(page.getByRole('button', { name: 'Hold to see without Stars' })).toBeVisible();
    await panel('Stars').getByRole('button', { name: 'Reset' }).click();
    await expect.poll(() => recipes.at(-1)).toMatchObject({ stars: null, adjust: { starColor: 0 } });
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

    await page.getByRole('button', { name: 'Reset', exact: true }).click();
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

test.describe('Processing: undo and Reset', () => {
  test('takes a step back with the button and the keyboard, and redoes it', async ({ page }) => {
    await open(page);
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    await expect(undo).toBeDisabled();
    await step(page, 'Denoise').click();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Remove noise' })).toBeVisible();
    await undo.click();
    await expect(page.getByText('Noise removed')).toBeVisible();
    await redo.click();
    await expect(page.getByRole('button', { name: 'Remove noise' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByText('Noise removed')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(page.getByRole('button', { name: 'Remove noise' })).toBeVisible();
  });

  test('Reset asks first, turns every step off, and one undo brings the work back', async ({ page }) => {
    await open(page);
    const recipes = saved(page);
    await page.getByRole('button', { name: 'Reset all', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reset all', exact: true }).click();
    await expect.poll(() => recipes.at(-1)).toMatchObject({ crop: null, background: null, color: null, denoise: null, sharpen: null, stars: null, adjust: { localContrast: 0, saturation: 1 } });
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => recipes.at(-1)?.denoise).toEqual(recipe.denoise);
  });

  test('draws the Auto process menu over the panel behind it, in the Space theme too', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-theme', 'space'));
    await open(page);
    await page.getByRole('button', { name: 'Auto process options' }).click();
    // A click only lands when nothing is painted over the button.
    await page.getByRole('group', { name: 'Look' }).getByRole('button', { name: 'Vivid' }).click({ timeout: 3000 });
    await expect(page.getByRole('button', { name: 'Auto process: Vivid' })).toBeVisible();
  });

  test('runs Auto process from its menu, amber only for choices that have not been run', async ({ page }) => {
    await open(page);
    const filled = (name: string | RegExp) => page.getByRole('button', { name }).evaluate(el => el.className.includes('bg-action'));
    const options = page.getByRole('button', { name: 'Auto process options' });
    await options.click();
    expect(await filled('Run Natural')).toBe(false);
    expect(await filled('Export')).toBe(true);
    await page.getByRole('group', { name: 'Look' }).getByRole('button', { name: 'Vivid' }).click();
    await expect.poll(() => filled('Run Vivid')).toBe(true);
    expect(await filled('Export')).toBe(false);
    await page.getByRole('button', { name: 'Run Vivid' }).click();
    await expect(page.getByText('Processing your picture')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run Vivid' })).toBeHidden();
    await expect(page.getByText('Processing your picture')).toBeHidden();
    await expect.poll(() => filled('Export')).toBe(true);
    await options.click();
    expect(await filled('Run Vivid')).toBe(false);
    // The picture itself tells which look it has, so undoing the run makes Vivid something to run again.
    await page.getByRole('button', { name: 'Undo' }).click();
    await options.click();
    await expect.poll(() => filled('Run Vivid')).toBe(true);
  });

  test('keeps the magnifier while the picture is zoomed in', async ({ page }) => {
    await open(page);
    const chip = page.getByRole('group', { name: 'Magnifier zoom' });
    await expect(chip).toBeVisible();
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect(chip).toBeVisible();
    await page.getByRole('button', { name: '100%', exact: true }).click();
    await expect(chip).toBeVisible();
  });

  test('locks the settings while Auto process is running', async ({ page }) => {
    await open(page);
    // A preview that never answers holds the run at its first step.
    await page.route(/\/api\/image-edits\/proc1\/preview$/, () => {});
    await page.getByRole('button', { name: /^Auto process:/ }).click();
    await expect(page.getByText('Processing your picture')).toBeVisible();
    // Steps the server does in one request share a row, so only one spinner turns.
    const progress = page.getByRole('status').filter({ hasText: 'Processing your picture' });
    await expect(progress.getByRole('listitem')).toHaveText(['Denoise', 'Stretch and Adjust']);
    await expect(progress.locator('.animate-spin')).toHaveCount(1);
    await expect(page.getByRole('slider', { name: /^Brightness/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(page.getByRole('slider', { name: /^Brightness/ })).toBeEnabled();
  });

  test('opens again on the step it was left on, chosen by hand or by Auto process', async ({ page }) => {
    await open(page);
    await step(page, 'Denoise').click();
    await page.reload();
    await expect(page.getByRole('region', { name: 'Denoise' })).toBeVisible();
    await page.getByRole('button', { name: /^Auto process:/ }).click();
    await expect(page.getByText('Processing your picture')).toBeVisible();
    await expect(page.getByText('Processing your picture')).toBeHidden();
    await page.reload();
    await expect(page.getByRole('region', { name: 'Adjust' })).toBeVisible();
  });

  test('makes Export the main button once there is work to save', async ({ page }) => {
    await open(page);
    const filled = async (name: string | RegExp) => page.getByRole('button', { name }).first().evaluate(el => el.className.includes('bg-action'));
    // The mocked picture opens with noise already removed, so it is work that has not been saved.
    await expect.poll(() => filled('Export')).toBe(true);
    expect(await filled(/^Auto process:/)).toBe(false);
  });

  test('keeps the top bar on one row at 1280 px, with the view controls centered over the picture', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    const box = async (name: string) => (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    const [undo, auto] = [await box('Undo'), await box('Auto process: Natural')];
    expect(Math.abs((undo.y + undo.height / 2) - (auto.y + auto.height / 2))).toBeLessThan(10); // the same row; the buttons differ in height
    const views = (await page.getByRole('group', { name: 'View' }).locator('..').locator('..').boundingBox())!;
    const picture = (await stage(page).boundingBox())!;
    expect(Math.abs((views.x + views.width / 2) - (picture.x + picture.width / 2))).toBeLessThan(2);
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

test.describe('Processing: leaving with unsaved work', () => {
  const ask = (page: Page) => page.getByRole('dialog', { name: 'Save before you leave?' });
  const change = async (page: Page) => {
    await page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: 'Adjust' }).click();
    await page.getByRole('slider', { name: /^Brightness/ }).fill('0.4');
  };

  test('asks before a link, and Cancel stays', async ({ page }) => {
    await open(page);
    await change(page);
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await ask(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/edit\/proc1$/);
    await expect(ask(page)).toBeHidden();
  });

  test('asks before the tool settings link and the Back button, and can leave without saving', async ({ page }) => {
    await open(page);
    // Back needs a page of the app behind this one.
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page.goBack();
    await page.goForward();
    await page.goBack();
    await change(page);
    await page.getByRole('button', { name: 'Auto process options' }).click();
    await page.getByRole('link', { name: 'Set up GraXpert and StarNet' }).click();
    await ask(page).getByRole('button', { name: 'Cancel' }).click();
    await page.goForward();
    await ask(page).getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page).toHaveURL(/\/library/);
  });

  test('does not ask when nothing changed', async ({ page }) => {
    await open(page);
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await expect(page).toHaveURL(/\/library/);
  });
});

test.describe('Processing: the workspace fits the window', () => {
  // From 1920px wide the interface grows, and the nav with it.
  for (const [width, height] of [[390, 844], [1280, 600], [1440, 900], [2560, 1300], [3440, 1440]] as const) {
    test(`has no page scroll at ${width}x${height}, and the wheel zooms the picture`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await page.getByRole('button', { name: 'Fit', exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      const zoom = page.getByRole('group', { name: 'Zoom', exact: true }).locator('output');
      const fitted = await zoom.innerText();
      const box = (await stage(page).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -200);
      await expect(zoom).not.toHaveText(fitted);
      expect(await page.evaluate(() => scrollY)).toBe(0);
    });
  }

  test('gives the top bar controls one height', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const heights = await page.locator('header button').evaluateAll(buttons => buttons
      // The two halves of a segmented control sit inside its 40px frame.
      .map(b => Math.round((b.closest('[role=group]') ?? b).getBoundingClientRect().height)));
    expect(new Set(heights).size).toBe(1);
  });
});
