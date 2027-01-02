import { beforeAll, describe, expect, it } from 'vitest';
import i18n, { loadLanguage } from '../../src/i18n';
import { renderLogEntry } from '../../src/lib/systemLogRender';
import type { SystemLogEntry } from '../../src/lib/api/systemLog';

const entry = (event: string, metadata: Record<string, unknown>): SystemLogEntry => ({
  id: 1, createdAt: 0, category: 'telescope', event, level: 'info', message: 'stored English', userId: null, username: null, ip: null, metadata,
});
const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, { ns: 'settings', ...opts });

describe('the System Log lines for automatic sub-frame cleanup', () => {
  beforeAll(async () => { await i18n.changeLanguage('en'); });

  it('says how much was freed, on which telescope, and from how many folders', () => {
    expect(renderLogEntry(entry('sub_frames_auto_deleted', { telescopeName: 'S50', folders: 1, bytesFreed: 1_200_000_000 }), t))
      .toBe('Freed 1.2 GB on S50 by deleting 1 old sub-frame folder already in your library.');
    expect(renderLogEntry(entry('sub_frames_auto_deleted', { telescopeName: 'S50', folders: 3, bytesFreed: 240_000_000 }), t))
      .toBe('Freed 240 MB on S50 by deleting 3 old sub-frame folders already in your library.');
  });

  it('falls back to the stored sentence for metadata it does not know', () => {
    expect(renderLogEntry(entry('sub_frames_auto_deleted', { telescopeName: 'S50', folders: 'many' }), t)).toBe('stored English');
  });

  it('is translated in every language', async () => {
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      const line = renderLogEntry(entry('sub_frames_auto_deleted', { telescopeName: 'S50', folders: 2, bytesFreed: 2_000_000_000 }), t);
      expect(line).toContain('S50');
      expect(line).not.toContain('systemLog.');
    }
    await i18n.changeLanguage('en');
  });
});
