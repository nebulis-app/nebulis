import { describe, it, expect } from 'vitest';
import { isMosaicPanelStack } from '../../src/components/objectMedia/nightLayout';
import { gridColumns, TILE_DEFAULT } from '../../src/components/objectMedia/tileSizing';
import type { MediaItem } from '../../src/lib/api/library';

const stack = (over: Partial<MediaItem> = {}) => ({
  kind: 'telescope', isImage: true, isFits: false, isFavorite: false,
  name: 'Stacked_15_M42 r2c3_30.0s_LP_20261124-042900.jpg', ...over,
}) as MediaItem;

describe('isMosaicPanelStack', () => {
  it('knows the stack of one mosaic panel by its name', () => {
    expect(isMosaicPanelStack(stack())).toBe(true);
  });

  it('leaves an ordinary stack with the pictures', () => {
    expect(isMosaicPanelStack(stack({ name: 'Stacked_80_M42_30.0s_LP_20261105-042900.jpg' }))).toBe(false);
    expect(isMosaicPanelStack(stack({ name: 'Stacked_80_mosaic_M42_30.0s_LP_20261105-042900.jpg' }))).toBe(false);
  });

  it('leaves a starred panel, a finished picture and a FITS file where they are', () => {
    expect(isMosaicPanelStack(stack({ isFavorite: true }))).toBe(false);
    expect(isMosaicPanelStack(stack({ kind: 'processed' }))).toBe(false);
    expect(isMosaicPanelStack(stack({ isFits: true, isImage: false }))).toBe(false);
  });
});

describe('gridColumns', () => {
  it('always leaves room for two tiles up to the default size', () => {
    expect(gridColumns(TILE_DEFAULT)).toContain('calc(50% - 4px)');
  });

  it('lets a larger size take the whole row, never more', () => {
    expect(gridColumns(TILE_DEFAULT + 10)).toContain(`min(${TILE_DEFAULT + 10}px, 100%)`);
  });
});
