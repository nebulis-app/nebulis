import { describe, it, expect } from 'vitest';
import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { catalogsRouter } from '../../server/routes/catalogs';
import { getBaseCatalogEntry } from '../../server/data/catalog';
import { getById as getDsoById } from '../../server/lib/dsoCatalog';
import { resolveCanonicalId } from '../../server/lib/catalogAliases';
import { RASC_FINEST_IDS } from '../../server/lib/rascCatalog';
import { ABELL_IDS } from '../../server/lib/abellCatalog';
import { BERKELEY_IDS } from '../../server/lib/berkeleyCatalog';
import { VDB_IDS } from '../../server/lib/vdbCatalog';
import { BARNARD_IDS } from '../../server/lib/barnardCatalog';
import { ARP_IDS } from '../../server/lib/arpCatalog';

async function progressFor(catalog: string) {
  const app = express();
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = 'u'; req.userRole = 'admin'; next(); });
  app.use('/catalogs', catalogsRouter);
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/catalogs/${catalog}/progress`;
    return await (await fetch(url)).json() as {
      data: { total: number; objects: Array<{ id: string; name: string; type: string; ra: number | null; dec: number | null }> };
    };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

describe('catalog metadata', () => {
  it('gives every Abell and Berkeley object a description and a constellation', () => {
    for (const id of [...ABELL_IDS, ...BERKELEY_IDS]) {
      const e = getBaseCatalogEntry(id);
      expect(e?.description?.trim().length, id).toBeGreaterThan(20);
      expect(e?.constellation, id).toBeTruthy();
    }
  });

  it('carries distances for the great majority of the new objects', () => {
    const withDistance = (ids: readonly string[]) => ids.filter(id => getBaseCatalogEntry(id)?.distanceLy != null).length;
    expect(withDistance(ABELL_IDS)).toBeGreaterThan(60);
    expect(withDistance(BERKELEY_IDS)).toBeGreaterThan(75);
  });
});

describe('RASC Finest NGC', () => {
  it('has all 111 object ids and a resolvable catalog entry for each', () => {
    expect(RASC_FINEST_IDS).toHaveLength(111);
    expect(RASC_FINEST_IDS.filter(id => !getBaseCatalogEntry(id))).toEqual([]);
  });

  it('serves the board with a position for every object', async () => {
    const { data } = await progressFor('rasc');
    expect(data.total).toBe(111);
    expect(data.objects).toHaveLength(111);
    expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
  });
});

describe('Abell planetary nebulas', () => {
  it('has the 80 confirmed or possible planetaries', () => {
    expect(ABELL_IDS).toHaveLength(80);
    expect(ABELL_IDS.filter(id => !getBaseCatalogEntry(id))).toEqual([]);
  });

  it('folds the cross-identified Abell numbers onto their NGC/IC/Sharpless records', () => {
    expect(resolveCanonicalId('Abell 21')).toBe('SH2-274');
    expect(resolveCanonicalId('Abell 31')).toBe('SH2-290');
    expect(resolveCanonicalId('Abell 37')).toBe('IC972');
    expect(resolveCanonicalId('Abell 50')).toBe('NGC6742');
    expect(resolveCanonicalId('Abell 81')).toBe('IC1454');
  });

  it('serves the board with a position for every object', async () => {
    const { data } = await progressFor('abell');
    expect(data.total).toBe(80);
    expect(data.objects).toHaveLength(80);
    expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
  });

  it('gives the DSS2 image route a position for a new Abell record', () => {
    const a1 = getDsoById('ABELL1');
    expect(a1?.ra).toBeGreaterThan(0);
    expect(a1?.dec).toBeCloseTo(69.178, 2);
    expect(getDsoById('Abell 1')?.id).toBe('ABELL1');
  });
});

describe('Berkeley open clusters', () => {
  it('has the 89 clusters with usable positions', () => {
    expect(BERKELEY_IDS).toHaveLength(89);
    expect(BERKELEY_IDS.filter(id => !getBaseCatalogEntry(id))).toEqual([]);
  });

  it('folds the cross-identified Berkeley numbers onto their NGC records', () => {
    expect(resolveCanonicalId('Berkeley 16')).toBe('NGC1798');
    expect(resolveCanonicalId('Berkeley 46')).toBe('NGC6791');
    expect(resolveCanonicalId('Berkeley 48')).toBe('NGC6827');
  });

  it('serves the board with a position for every object', async () => {
    const { data } = await progressFor('berkeley');
    expect(data.total).toBe(89);
    expect(data.objects).toHaveLength(89);
    expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
  });

  it('gives the DSS2 image route a position for a new Berkeley record', () => {
    const b1 = getDsoById('BERK1');
    expect(b1?.ra).toBeCloseTo(2.4082202 / 15, 3);
    expect(b1?.dec).toBeCloseTo(60.428, 2);
    expect(getDsoById('Berkeley 1')?.id).toBe('BERK1');
  });
});

describe('van den Bergh reflection nebulas', () => {
  it('has all 158 entries, each a resolvable object; its own records with a constellation and a description', () => {
    expect(VDB_IDS).toHaveLength(158);
    expect(new Set(VDB_IDS).size).toBe(158);
    for (const id of VDB_IDS) {
      const e = getBaseCatalogEntry(id);
      expect(e, id).toBeTruthy();
      if (resolveCanonicalId(id) !== id) continue; // an NGC, IC or Sharpless record
      expect(e?.constellation, id).toBeTruthy();
      expect(e?.description?.length, id).toBeGreaterThan(20);
    }
  });

  it('folds the vdB numbers that are NGC, IC or Sharpless nebulas onto those records', () => {
    expect(resolveCanonicalId('vdB 139')).toBe('NGC7023');
    expect(resolveCanonicalId('vdB 59')).toBe('M78');
    expect(resolveCanonicalId('vdB 17')).toBe('NGC1333');
    expect(resolveCanonicalId('vdB 141')).toBe('SH2-136');
    expect(resolveCanonicalId('vdB 5')).toBe('SH2-185');
  });

  it('describes a new vdB record by the star that lights it', () => {
    const e = getBaseCatalogEntry('VDB1');
    expect(e?.type).toBe('Reflection Nebula');
    expect(e?.description).toMatch(/HD 627/);
    expect(getDsoById('vdB 1')?.id).toBe('VDB1');
    expect(getDsoById('VDB1')?.ra).toBeCloseTo(2.6931914 / 15, 3);
    expect(getDsoById('VDB1')?.dec).toBeCloseTo(58.7695, 2);
  });

  it('serves the board with a position for every object', async () => {
    const { data } = await progressFor('vdb');
    expect(data.total).toBe(158);
    expect(data.objects).toHaveLength(158);
    expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
    expect(data.objects.find(o => o.id === 'VDB139')?.name).toBe('Iris Nebula');
  });
});

describe('Barnard dark nebulas', () => {
  it('has all 349 objects, each a dark nebula with a position and a constellation', () => {
    expect(BARNARD_IDS).toHaveLength(349);
    expect(new Set(BARNARD_IDS).size).toBe(349);
    for (const id of BARNARD_IDS) {
      const e = getBaseCatalogEntry(id);
      expect(e?.type, id).toBe('Dark Nebula');
      expect(e?.constellation, id).toBeTruthy();
    }
  });

  it('keeps the Horsehead on its own record, and resolves the long spelling and the lettered numbers', () => {
    expect(resolveCanonicalId('Barnard 33')).toBe('B33');
    expect(getBaseCatalogEntry('B33')?.name).toBe('Horsehead Nebula');
    expect(getDsoById('Barnard 72')?.name).toBe('Snake Nebula');
    expect(BARNARD_IDS).toContain('B44A');
    expect(getDsoById('B44a')?.id).toBe('B44A');
  });

  it('serves the board with a position for every object', async () => {
    const { data } = await progressFor('barnard');
    expect(data.total).toBe(349);
    expect(data.objects).toHaveLength(349);
    expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
  });
});

describe('Arp peculiar galaxies', () => {
  it('has all 338 entries, each a resolvable galaxy', () => {
    expect(ARP_IDS).toHaveLength(338);
    expect(new Set(ARP_IDS).size).toBe(338);
    for (const id of ARP_IDS) expect(getBaseCatalogEntry(id)?.type, id).toMatch(/Galax|Quasar|Other/);
  });

  it('puts an Arp number on the galaxy the atlas names first', () => {
    expect(resolveCanonicalId('Arp 85')).toBe('M51');
    expect(resolveCanonicalId('Arp 244')).toBe('NGC4038');
    expect(resolveCanonicalId('Arp 16')).toBe('M66');
    expect(resolveCanonicalId('Arp 319')).toBe('HCG92');
  });

  it('gives an Arp record of its own the NGC, IC or UGC numbers no other record carries', () => {
    expect(resolveCanonicalId('UGC10310')).toBe('ARP2');
    expect(getBaseCatalogEntry('ARP2')?.description).toMatch(/UGC 10310/);
  });

  it('serves the board with a position for every object', async () => {
    const { data } = await progressFor('arp');
    expect(data.total).toBe(338);
    expect(data.objects).toHaveLength(338);
    expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
  });
});
