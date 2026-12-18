import { beforeAll, describe, expect, it } from 'vitest';
import i18n, { loadLanguage } from '../../src/i18n';
import { renderLogEntry } from '../../src/lib/systemLogRender';
import type { SystemLogEntry } from '../../src/lib/api/systemLog';

const entry = (event: string, metadata: Record<string, unknown>): SystemLogEntry => ({
  id: 1, createdAt: 0, category: 'telescope', event, level: 'info', message: 'stored English', userId: null, username: null, ip: null, metadata,
});
const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, { ns: 'settings', ...opts });

describe('the System Log lines for the frame-saving check', () => {
  beforeAll(async () => { await i18n.changeLanguage('en'); });

  it('says the telescope and what was about to start', () => {
    expect(renderLogEntry(entry('frame_saving_turned_on', { telescopeName: 'S50', before: 'mosaic' }), t))
      .toBe('Turned on Save every frame on S50 before the mosaic, so its sub-frames are saved.');
    expect(renderLogEntry(entry('frame_saving_failed', { telescopeName: 'S50', before: 'plan', error: 'unexpected param' }), t))
      .toBe('Could not turn on Save every frame on S50 before the plan: unexpected param. Its sub-frames may not be saved.');
  });

  it('falls back to the stored sentence for metadata it does not know', () => {
    expect(renderLogEntry(entry('frame_saving_turned_on', { telescopeName: 'S50', before: 'tuesday' }), t)).toBe('stored English');
  });

  it('is translated in every language', async () => {
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      const line = renderLogEntry(entry('frame_saving_turned_on', { telescopeName: 'S50', before: 'run' }), t);
      expect(line).toContain('S50');
      expect(line).not.toContain('systemLog.');
      expect(line).not.toContain('before.run');
    }
    await i18n.changeLanguage('en');
  });
});
