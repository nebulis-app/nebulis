import { describe, it, expect } from 'vitest';
import { classifyFit as clientClassify, objectExtentArcmin } from '../../src/lib/telescopeFov';
import { classifyFit as serverClassify } from '../../server/lib/explore/fit';
import { getById as getDsoById } from '../../server/lib/dsoCatalog';
import { DSO_RECORDS } from '../../server/data/dsoCatalogData';

const S50_PRO = { widthDeg: 2.45, heightDeg: 1.38 };

/** The client's and the server's verdict for an object with a long and a short axis, which must be the same one. */
function fit(fov: typeof S50_PRO, major: number, minor: number | null) {
  const server = serverClassify(fov, major, minor);
  const client = clientClassify(fov, objectExtentArcmin(null, major, minor));
  expect(client).toEqual(server);
  return server;
}

describe('frame fit uses both axes of an object', () => {
  it('M42 (90 x 60) fits one S50 Pro frame', () => {
    expect(fit(S50_PRO, 90, 60)?.tag).toBe('fits');
  });

  it('a round object 90 wide is still a mosaic', () => {
    expect(fit(S50_PRO, 90, 90)?.tag).toBe('mosaic');
  });

  it('an object longer than the long side is a mosaic along that side only', () => {
    expect(fit(S50_PRO, 178, 70)).toMatchObject({ tag: 'mosaic', mosaicCols: 2, mosaicRows: 1 });
  });

  it('lays the long axis along the long side of a portrait frame', () => {
    expect(fit({ widthDeg: 1.38, heightDeg: 2.45 }, 90, 60)?.tag).toBe('fits');
  });

  it('is tight when either axis fills three quarters of its side', () => {
    expect(fit(S50_PRO, 90, 66)?.tag).toBe('tight');
    expect(fit(S50_PRO, 120, 20)?.tag).toBe('tight');
  });

  it('keeps calling a thin object by its length: 16 x 3 is not tiny', () => {
    expect(fit(S50_PRO, 16, 3)?.tag).toBe('fits');
  });

  it('treats an unknown or impossible short axis as round', () => {
    for (const minor of [null, 0, -1, Number.NaN, 200]) {
      expect(fit(S50_PRO, 90, minor)?.tag, `minor ${minor}`).toBe('mosaic');
    }
  });
});

describe('the catalog carries the short axis', () => {
  it('has M42 as 90 x 60 and M31 narrower than it is long', () => {
    expect(getDsoById('M42')).toMatchObject({ majorAxisArcmin: 90, minorAxisArcmin: 60 });
    expect(getDsoById('M31')?.minorAxisArcmin).toBeCloseTo(69.66, 1);
  });

  it('never records a short axis without a size, or longer than it', () => {
    const bad = DSO_RECORDS.filter(r => r.minorArcmin != null && !(r.sizeArcmin != null && r.minorArcmin > 0 && r.minorArcmin <= r.sizeArcmin));
    expect(bad.map(r => r.id)).toEqual([]);
  });
});
