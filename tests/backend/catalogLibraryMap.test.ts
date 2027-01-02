import { describe, it, expect } from 'vitest';
import { buildLibraryMap } from '../../server/lib/catalogLibraryMap';

const plain = { id: 'M42', catalogId: 'M42', galleryImage: 'M42/stacked.jpg', sessionCount: 2 };
const emptyMosaic = { id: 'M42_mosaic', catalogId: 'M42', galleryImage: null, sessionCount: 3 };

describe('buildLibraryMap', () => {
  it('picks the entry with a picture, whichever order the library lists them in', () => {
    for (const list of [[plain, emptyMosaic], [emptyMosaic, plain]]) {
      expect(buildLibraryMap(list).get('M42')).toEqual({ objectId: 'M42', sessionCount: 2 });
    }
  });

  it('takes the mosaic when only the mosaic has a picture', () => {
    const list = [{ ...plain, galleryImage: null }, { ...emptyMosaic, galleryImage: 'M42_mosaic/stacked.jpg' }];
    expect(buildLibraryMap(list).get('M42')?.objectId).toBe('M42_mosaic');
  });

  it('prefers the object itself when both have a picture', () => {
    const list = [plain, { ...emptyMosaic, galleryImage: 'M42_mosaic/stacked.jpg' }];
    expect(buildLibraryMap(list).get('M42')?.objectId).toBe('M42');
  });

  it('indexes an entry under its other designation too', () => {
    const map = buildLibraryMap([{ id: 'NGC3034', catalogId: 'NGC 3034', galleryImage: null, sessionCount: 1 }]);
    expect(map.get('M82')?.objectId).toBe('NGC3034');
  });
});
