import { expect, test, type Page } from '@playwright/test';
import { EARLY_EVENING, THREE_AM, mockLateNight } from './fixtures/lateNight';

test.use({ timezoneId: 'America/Los_Angeles' });

const body = async (page: Page, click: () => Promise<void>) => {
  const sent = page.waitForRequest(r => r.url().includes('/api/planned-sessions') && r.method() === 'POST');
  await click();
  return (await sent).postDataJSON() as { objectId: string; startTime: string; endTime: string };
};

test('at 3 AM the Planner plans what is left of the night and never lands on a planned target', async ({ page }) => {
  await mockLateNight(page, THREE_AM);
  await page.goto('/planner');
  await expect(page.getByText('Now', { exact: true })).toBeInViewport();
  await expect(page.getByText('5 AM', { exact: true })).toBeInViewport();
  await expect(page.getByText(/planned of 2h 45m left/)).toBeVisible();
  const added = await body(page, () => page.getByRole('button', { name: /^Add Leo Triplet to the schedule$/ }).first().click());
  const [start, end] = [Date.parse(added.startTime), Date.parse(added.endTime)];
  expect(start).toBeGreaterThanOrEqual(Date.parse(THREE_AM));
  expect(end <= Date.parse('2027-01-15T12:00:00Z') || start >= Date.parse('2027-01-15T13:00:00Z')).toBe(true);
});

test('Home names the next clear hours once the best ones are over', async ({ page }) => {
  await mockLateNight(page, THREE_AM);
  await page.goto('/');
  await expect(page.getByText('Next window').first()).toBeVisible();
});

test('before dark the whole night is still offered', async ({ page }) => {
  await mockLateNight(page, EARLY_EVENING);
  await page.goto('/planner');
  await expect(page.getByText(/of 11h planned/)).toBeVisible();
  await expect(page.getByText('5 PM', { exact: true })).toBeInViewport();
});
