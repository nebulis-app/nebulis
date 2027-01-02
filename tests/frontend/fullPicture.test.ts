import { describe, expect, it } from 'vitest';
import { fullSrcFor, needsFullPicture, trueSize } from '../../src/lib/fullPicture';

describe('the size a picture really has', () => {
  const preview = { w: 1152, h: 2048 };
  it('is the file\'s own, not that of the smaller copy on screen', () => {
    expect(trueSize(preview, { w: 2160, h: 3840 })).toEqual({ w: 2160, h: 3840 });
  });
  it('is the loaded copy\'s until the file\'s is known', () => {
    expect(trueSize(preview, null)).toEqual(preview);
    expect(trueSize(null, { w: 2160, h: 3840 })).toBeNull();
  });
  it('ignores an answer of another shape, which would squash the picture', () => {
    expect(trueSize(preview, { w: 3840, h: 2160 })).toEqual(preview);
  });
});

describe('when the full picture is fetched', () => {
  const copy = { w: 1152, h: 2048 }, file = { w: 2160, h: 3840 };
  it('waits until the copy has too few pixels for the zoom', () => {
    expect(needsFullPicture(copy, file, 1, false, 1)).toBe(true);
    expect(needsFullPicture(copy, file, 0.5, false, 1)).toBe(false);
    expect(needsFullPicture(copy, file, 0.5, false, 2)).toBe(true); // a high-density screen shows twice the pixels
  });
  it('never fetches it to open a picture at Fit, or when the copy is the file', () => {
    expect(needsFullPicture(copy, file, 1, true, 2)).toBe(false);
    expect(needsFullPicture(file, file, 4, false, 1)).toBe(false);
  });
});

describe('where the full picture comes from', () => {
  it('is the file for a JPEG or PNG', () => {
    expect(fullSrcFor('M42.JPG', '/api/library/file?path=a', '/api/library/file/thumbnail?w=2048')).toBe('/api/library/file?path=a');
    expect(fullSrcFor('M42.png', '/f', null)).toBe('/f');
  });
  it('is the server\'s largest drawing for a TIFF, which no browser shows', () => {
    expect(fullSrcFor('m.tif', '/f', '/api/library/tiff-thumbnail?v=2&size=preview&path=m.tif')).toBe('/api/library/tiff-thumbnail?v=2&size=print&path=m.tif');
    expect(fullSrcFor('m.tif', '/f', '/api/library/file/thumbnail?w=2048&path=m.tif')).toBeNull();
  });
});
