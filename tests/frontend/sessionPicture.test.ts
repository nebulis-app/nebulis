import { describe, it, expect } from 'vitest';
import { sessionPictureUrl } from '../../src/lib/sessionPicture';

const card = (path: string, extra = '') => `/api/v1/library/file/thumbnail?path=${encodeURIComponent(path)}${extra}`;

describe('sessionPictureUrl', () => {
  it('serves a JPEG card as the original file', () => {
    expect(sessionPictureUrl(card('M 34/Stacked_220_M 34_10.0s_IRCUT_20261106-201500.jpg')))
      .toBe(`/api/v1/library/file?path=${encodeURIComponent('M 34/Stacked_220_M 34_10.0s_IRCUT_20261106-201500.jpg')}`);
  });

  it("swaps a telescope's _thn preview for its stack", () => {
    expect(sessionPictureUrl(card('NGC 2683/Stacked_120_NGC 2683_10.0s_IRCUT_20261114-221502_thn.jpg')))
      .toBe(`/api/v1/library/file?path=${encodeURIComponent('NGC 2683/Stacked_120_NGC 2683_10.0s_IRCUT_20261114-221502.jpg')}`);
    expect(sessionPictureUrl(card('IC1396/DWARF3_IC1396_20260705-232544_THN.JPG')))
      .toBe(`/api/v1/library/file?path=${encodeURIComponent('IC1396/DWARF3_IC1396_20260705-232544.JPG')}`);
  });

  it('keeps the edit stamp of a processed picture', () => {
    expect(sessionPictureUrl(card('M1/processed/final.jpg', '&v=1767312000000')))
      .toBe(`/api/v1/library/file?path=${encodeURIComponent('M1/processed/final.jpg')}&v=1767312000000`);
  });

  it('sends a PNG or TIFF through the largest server conversion', () => {
    expect(sessionPictureUrl(card('M42/stacked_all.tif')))
      .toBe(`/api/v1/library/file/thumbnail?w=2048&h=2048&path=${encodeURIComponent('M42/stacked_all.tif')}`);
  });

  it('leaves anything else alone', () => {
    expect(sessionPictureUrl('/api/v1/library/objects/M31/thumbnail')).toBe('/api/v1/library/objects/M31/thumbnail');
    expect(sessionPictureUrl('/api/v1/library/file?path=M31%2Fa.fit')).toBe('/api/v1/library/file?path=M31%2Fa.fit');
    expect(sessionPictureUrl('')).toBe('');
  });
});
