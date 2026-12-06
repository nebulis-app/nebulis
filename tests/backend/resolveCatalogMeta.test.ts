import { describe, expect, it } from 'vitest';
import { resolveCatalogMeta, looksLikeComet } from '../../server/lib/library/objects';

describe('resolveCatalogMeta', () => {
  it('fills a curated description at import time from the catalog store', () => {
    // IC 342's curated text used to live only in curated-descriptions.json
    // under "C5", which the import path never read. It is now in the one
    // catalog store, and resolveCatalogMeta falls back to it. The library
    // grid, filter chips and the iOS/Android object screen all read the
    // column resolveCatalogMeta writes.
    const meta = resolveCatalogMeta('IC342');
    expect(meta.catalogId).toBe('IC342');
    expect(meta.description).toMatch(/IC ?342/);
  });

  it('still returns generic placeholders for an unrecognised id', () => {
    const meta = resolveCatalogMeta('NOT_A_REAL_OBJECT');
    expect(meta.objectType).toBe('Unknown');
    expect(meta.constellation).toBe('Unknown');
    expect(meta.description).toBe('');
  });
});

describe('the name of an object the catalog does not know', () => {
  // The Mac and iPhone standalone library name it the same way (import-ids.golden.json pins both).
  it('is the folder name as written, not the id it is stored under', () => {
    expect(resolveCatalogMeta('MyCustomTarget', 'My Custom Target').objectName).toBe('My Custom Target');
    // vdB 999 is the right shape for a catalog number but is not in the 158.
    expect(resolveCatalogMeta('VDB999', '  VdB 999 ').objectName).toBe('VdB 999');
  });
  it('falls back to the id when there is no folder name', () => {
    expect(resolveCatalogMeta('NOT_A_REAL_OBJECT').objectName).toBe('NOT_A_REAL_OBJECT');
    expect(resolveCatalogMeta('NOT_A_REAL_OBJECT', '  ').objectName).toBe('NOT_A_REAL_OBJECT');
  });
  it('leaves a catalog object with the catalog name, whatever its folder is called', () => {
    expect(resolveCatalogMeta('M45', 'Some Folder').objectName).toBe('Pleiades');
    expect(resolveCatalogMeta('VDB31', '  VdB 31 ').objectName).toBe('vdB 31');
  });
});

describe('looksLikeComet', () => {
  it.each(['161PHartley-IRAS', '161P Hartley-IRAS', '10PTempel', '220PMcNaught', '1P', '29P_Schwassmann',
    'C/2023 A3', 'C-2023 A3', 'C2023A3', 'P/2010 H2', '12DWest'])('matches %s', id => {
    expect(looksLikeComet(id)).toBe(true);
  });
  it.each(['M31', 'M31_mosaic', 'NGC7000', 'IC1795', 'C14', 'C5', '3C273', '12C', 'SH2-155', 'Moon', 'Pelican'])(
    'rejects %s', id => { expect(looksLikeComet(id)).toBe(false); });
  it('types a periodic comet as Comet', () => {
    expect(resolveCatalogMeta('161PHartley-IRAS').objectType).toBe('Comet');
  });
});
