import { describe, it, expect } from 'vitest';
import { comparePanels, framePanel, isMosaicObjectId, mosaicPanelOf } from '../../server/lib/mosaicPanel';

describe('mosaic panels from frame names', () => {
  it('reads the panel of a real ASIAIR mosaic frame', () => {
    expect(mosaicPanelOf('Light_M 31_1-2_120.0s_Bin1_None_gain100_20261202-231830_56.1deg_-8.2C_0001.fit')).toBe('1-2');
    expect(mosaicPanelOf('Light_NGC 7000_2-1_300.0s_Bin1_Ha_gain100_20241015-221500_-10.0C_0004.fit')).toBe('2-1');
  });

  it('leaves a designation with a dash, and a frame with no panel, alone', () => {
    expect(mosaicPanelOf('Light_M 2-9_120.0s_Bin1_None_gain100_20240601-010000_-10.0C_0001.fit')).toBeNull();
    expect(mosaicPanelOf('Light_M 31_120.0s_Bin1_None_gain100_20261202-202012_-8.1C_0001.fit')).toBeNull();
  });

  it('only reads a panel for frames filed under a mosaic variant', () => {
    const name = 'Light_M_2-9_120_0s_Bin1_None_gain100_20240601-010000_-10_0C_0001.fit';
    expect(framePanel('M2-9', name)).toBeNull();
    expect(framePanel('M31_mosaic', 'Light_M 31_2-1_120.0s_Bin1_None_gain100_20261203-015226_57.0deg_-8.1C_0001.fit')).toBe('2-1');
    expect(isMosaicObjectId('IC434_Mosaic')).toBe(true);
    expect(isMosaicObjectId('M31')).toBe(false);
  });

  it('reads the panel of a Nebulis mosaic frame, which is filed under the plain target', () => {
    expect(framePanel('M42', 'Light_M42 r1c2_30.0s_IRCUT_20261122-031905.fit')).toBe('1-2');
    expect(framePanel('M45', "Light_Barnard's Merope Nebula r2c1_10.0s_IRCUT_20261204-204700.fit")).toBe('2-1');
    // The same object's ordinary frames, and a name that only looks close, have none.
    expect(framePanel('M42', 'Light_M42_30.0s_IRCUT_20261122-031905.fit')).toBeNull();
    expect(framePanel('M42', 'Light_M42 r1c_30.0s_IRCUT_20261122-031905.fit')).toBeNull();
  });

  it('reads the number of a DWARF mosaic panel, under a mosaic only', () => {
    const name = (n: string): string => `IC 1805${n}_10s200_Duo-Band_20261105-204157231_19C.fits`;
    expect(framePanel('IC1805_mosaic', name('(1)'))).toBe('1');
    expect(framePanel('IC1805_mosaic', name('(12)'))).toBe('12');
    expect(framePanel('IC1805', name('(1)'))).toBeNull();
    expect(framePanel('IC1805_mosaic', name(''))).toBeNull();
    // A copy made by a computer, which numbers the end of the name.
    expect(framePanel('IC1805_mosaic', 'IC 1805_10s200_Duo-Band_20261105-204157231_19C(1).fits')).toBeNull();
    // A name with both is the row and column.
    expect(framePanel('M31_mosaic', 'Light_M 31(2)_1-2_120.0s_Bin1_None_gain100_20261202-231830_-8.2C_0001.fit')).toBe('1-2');
  });

  it('orders panels row by row', () => {
    expect(['2-1', '1-10', '1-2', '1-1'].sort(comparePanels)).toEqual(['1-1', '1-2', '1-10', '2-1']);
    expect(['10', '1-1', '2', '1-2', '1'].sort(comparePanels)).toEqual(['1', '2', '10', '1-1', '1-2']);
  });
});
