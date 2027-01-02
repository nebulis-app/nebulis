// @vitest-environment jsdom
/** Settings → Planner → Suggest comets and asteroids saves at once, and must not be undone by the page's shared draft. */
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import type { Settings } from '../../src/types';

const { updateSettings } = vi.hoisted(() => ({ updateSettings: vi.fn() }));
vi.mock('../../src/lib/api/settings', () => ({ updateSettings }));
import { PlannerCometsRow } from '../../src/components/settings/PlannerCometsRow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => { document.body.innerHTML = ''; updateSettings.mockReset(); });

async function clickWith(draft: Partial<Settings>) {
  const client = new QueryClient();
  client.setQueryData(['settings'], { cometEphemerides: false, snrGoal: 100 });
  let form: Partial<Settings> = draft;
  function Host() {
    const [value, setValue] = useState(draft);
    form = value;
    return <PlannerCometsRow isDark form={value} setForm={setValue} />;
  }
  const host = document.body.appendChild(document.createElement('div'));
  await act(async () => { createRoot(host).render(<QueryClientProvider client={client}><Host /></QueryClientProvider>); });
  await act(async () => { host.querySelector<HTMLButtonElement>('[role="switch"]')!.click(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return { form, host, stored: client.getQueryData(['settings']) };
}

it('saves only its own setting and keeps an unsaved change made on another page', async () => {
  updateSettings.mockResolvedValue({ cometEphemerides: true, snrGoal: 100 });
  const { form, stored } = await clickWith({ cometEphemerides: false, snrGoal: 200 });
  expect(updateSettings).toHaveBeenCalledWith({ cometEphemerides: true });
  expect(form).toEqual({ cometEphemerides: true, snrGoal: 200 });
  expect(stored).toEqual({ cometEphemerides: true, snrGoal: 100 });
});

it('takes the server answer when nothing is unsaved', async () => {
  updateSettings.mockResolvedValue({ cometEphemerides: true, snrGoal: 150 });
  expect((await clickWith({ cometEphemerides: false, snrGoal: 100 })).form).toEqual({ cometEphemerides: true, snrGoal: 150 });
});

it('goes back and says so when the save fails', async () => {
  updateSettings.mockRejectedValue(new Error('offline'));
  const { form, host } = await clickWith({ cometEphemerides: false, snrGoal: 100 });
  expect(form.cometEphemerides).toBe(false);
  expect(host.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('false');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});
