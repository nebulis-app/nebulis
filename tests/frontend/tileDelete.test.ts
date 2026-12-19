import { describe, expect, it } from 'vitest';
import { canDeleteFromTile } from '../../src/components/objectMedia/tileSizing';
import type { MediaItem } from '../../src/lib/api/library';

const item = (over: Partial<MediaItem>) =>
  ({ kind: 'processed', recordId: 'r1', isImage: false, isFits: false, previewable: false, ...over }) as MediaItem;

describe('delete from a tile', () => {
  it('is offered on a processed file the viewer cannot open, such as an XISF', () => {
    expect(canDeleteFromTile(item({ format: 'XISF' }))).toBe(true);
  });

  it('is left to the viewer for a picture it opens', () => {
    expect(canDeleteFromTile(item({ isImage: true, previewable: true }))).toBe(false);
    expect(canDeleteFromTile(item({ isFits: true, previewable: true }))).toBe(false);
  });

  it('needs a processed record to delete', () => {
    expect(canDeleteFromTile(item({ recordId: undefined }))).toBe(false);
    expect(canDeleteFromTile(item({ kind: 'telescope' }))).toBe(false);
    expect(canDeleteFromTile(item({ kind: 'project' }))).toBe(false);
  });
});
