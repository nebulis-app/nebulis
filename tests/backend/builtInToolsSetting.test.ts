import { describe, it, expect, afterEach } from 'vitest';
import { getSettingsData, updateSettingsData } from '../../server/lib/telescopes';

afterEach(() => updateSettingsData({ stackingEnabled: true, processingEnabled: true }));

describe('stacking and processing switches', () => {
  it('are both on by default', () => {
    expect(getSettingsData()).toMatchObject({ stackingEnabled: true, processingEnabled: true });
  });

  it('turns each off on its own', () => {
    updateSettingsData({ stackingEnabled: false });
    expect(getSettingsData()).toMatchObject({ stackingEnabled: false, processingEnabled: true });
    updateSettingsData({ stackingEnabled: true, processingEnabled: false });
    expect(getSettingsData()).toMatchObject({ stackingEnabled: true, processingEnabled: false });
  });

  it('keeps a switch when another setting changes', () => {
    updateSettingsData({ stackingEnabled: false });
    updateSettingsData({ objectPageLayout: 'media' });
    expect(getSettingsData().stackingEnabled).toBe(false);
  });
});
