import { describe, expect, it } from 'vitest';
import { processedImageMeta, sessionFileMeta } from '../../src/components/lightbox/itemMeta';
import type { ProcessedImage, SessionFile } from '../../src/types';

const name = 'Stacked_320_M 45_30.0s_IRCUT_20261022-010203.fit';

describe('viewer header summary', () => {
  it('leaves the filename out of a capture summary and keeps it in the detail', () => {
    const meta = sessionFileMeta({ name, fileType: 'stacked', frameCount: 320, exposure: '30.0s', filter: 'IRCUT', timestamp: null, date: '2026-10-22', size: 0 } as SessionFile, 'Pleiades');
    expect(meta.summary).toBe('320 × 30.0s · 2h 40m total · IRCUT · 2026-10-22');
    expect(meta.detail).toBe(`${meta.summary} — ${name}`);
  });

  it('keeps a note but not the original filename on a processed image', () => {
    const base = { originalName: 'final_v3.fit', uploadedAt: '', size: 0 } as ProcessedImage;
    expect(processedImageMeta(base).summary).toBe('');
    expect(processedImageMeta({ ...base, notes: 'Drizzled 2x' }).summary).toBe('Drizzled 2x');
  });
});
