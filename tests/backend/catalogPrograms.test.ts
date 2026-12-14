import { describe, it, expect } from 'vitest';
import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { catalogsRouter } from '../../server/routes/catalogs';
import { getBaseCatalogEntry } from '../../server/data/catalog';
import { getById as getDsoById, getPlannerCatalog, getSearchable, search } from '../../server/lib/dsoCatalog';
import { resolveCanonicalId } from '../../server/lib/catalogAliases';
import { RASC_FINEST_IDS } from '../../server/lib/rascCatalog';
import { ABELL_IDS } from '../../server/lib/abellCatalog';
import { PLANETARY_NEBULA_IDS } from '../../server/lib/planetaryNebulaCatalog';
import { getCuratedRecord } from '../../server/lib/catalogStore';
import { BERKELEY_IDS } from '../../server/lib/berkeleyCatalog';
import { VDB_IDS } from '../../server/lib/vdbCatalog';
import { BARNARD_IDS } from '../../server/lib/barnardCatalog';
import { ARP_IDS } from '../../server/lib/arpCatalog';
import { LDN_IDS } from '../../server/lib/ldnCatalog';
import { LBN_IDS } from '../../server/lib/lbnCatalog';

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

describe('Planetary nebulas', () => {
  it('has 130 distinct ids, each a planetary nebula in the catalog', () => {
    expect(PLANETARY_NEBULA_IDS).toHaveLength(130);
    expect(new Set(PLANETARY_NEBULA_IDS).size).toBe(130);
    for (const id of PLANETARY_NEBULA_IDS) {
      expect(id, id).toMatch(/^(?:M|NGC|IC)\d+$/);
      expect(getBaseCatalogEntry(id)?.type, id).toBe('Planetary Nebula');
    }
  });

  it('carries the bright showpieces, under their Messier number when they have one', () => {
    for (const id of ['M27', 'M57', 'M76', 'M97', 'NGC7293', 'NGC6543', 'NGC7009', 'NGC2392', 'NGC3242', 'NGC7662', 'IC418']) {
      expect(PLANETARY_NEBULA_IDS, id).toContain(id);
    }
    // The NGC number of a Messier planetary is an alias, not a second entry.
    expect(PLANETARY_NEBULA_IDS).not.toContain('NGC6853');
    expect(PLANETARY_NEBULA_IDS).not.toContain('NGC6720');
  });

  it('is in catalog order: Messier, then NGC, then IC, each by number', () => {
    const rank = (id: string) => {
      const m = /^(M|NGC|IC)(\d+)$/.exec(id)!;
      return ({ M: 0, NGC: 1, IC: 2 } as Record<string, number>)[m[1]] * 1e5 + Number(m[2]);
    };
    const ranks = PLANETARY_NEBULA_IDS.map(rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('serves the board with a position for every object', async () => {
    const { data } = await progressFor('planetary');
    expect(data.total).toBe(130);
    expect(data.objects).toHaveLength(130);
    expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
    expect(data.objects.map(o => o.id).slice(0, 4)).toEqual(['M27', 'M57', 'M76', 'M97']);
  });

  it('lists the program on an object it holds, next to its other boards', () => {
    expect(getCuratedRecord('M57')?.programs).toEqual(expect.arrayContaining(['messier', 'planetary']));
    expect(getCuratedRecord('NGC7293')?.programs).toEqual(expect.arrayContaining(['caldwell', 'planetary']));
    // An Abell planetary with an IC number sits on both planetary boards.
    expect(getCuratedRecord('IC972')?.programs).toEqual(expect.arrayContaining(['abell', 'planetary']));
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

describe('Lynds dark and bright nebulas', () => {
  it('has the 1,787 numbered dark clouds and the 1,125 bright nebulas, each resolvable', () => {
    expect(LDN_IDS).toHaveLength(1787);
    expect(new Set(LDN_IDS).size).toBe(1787);
    expect(LBN_IDS).toHaveLength(1125);
    expect(new Set(LBN_IDS).size).toBe(1125);
    for (const id of [...LDN_IDS, ...LBN_IDS]) expect(getBaseCatalogEntry(id), id).toBeTruthy();
    // A cloud a published identification puts on another record takes that record's type
    // (LDN 1235 is vdB 149, a reflection nebula), so only its own records are dark.
    for (const id of LDN_IDS) {
      if (resolveCanonicalId(id) !== id) continue;
      expect(getBaseCatalogEntry(id)?.type, id).toBe('Dark Nebula');
    }
  });

  it('puts a dark cloud that is one Barnard object on that object', () => {
    expect(resolveCanonicalId('LDN 57')).toBe('B68');
    expect(resolveCanonicalId('LDN 42')).toBe('B78');
  });

  it('puts a bright nebula that is a Sharpless, NGC or IC nebula on that record, and keeps the ones it had', () => {
    expect(resolveCanonicalId('LBN 1')).toBe('SH2-17');
    expect(resolveCanonicalId('LBN 29')).toBe('NGC6559');
    expect(resolveCanonicalId('LBN 529')).toBe('SH2-155');
    expect(resolveCanonicalId('LBN 953')).toBe('IC434');
  });

  it('keeps its own records to the boards and search, out of the Planner, Explore and the sky map', () => {
    const planner = new Set(getPlannerCatalog().map(e => e.id));
    expect([...planner].filter(id => /^(LDN|LBN)\d/.test(id))).toEqual([]);
    expect(getSearchable().some(e => e.id === 'LDN1622')).toBe(true);
    expect(getDsoById('LDN 1622')?.type).toBe('Dark Nebula');
    // One that is a Barnard or Sharpless object is on that record, which stays everywhere.
    expect(planner.has('B68')).toBe(true);
    expect(planner.has('SH2-17')).toBe(true);
  });

  it('finds a Lynds cloud by its number, and keeps them out of a search by word or constellation', () => {
    expect(search('LDN 1622', 5)[0]?.id).toBe('LDN1622');
    expect(search('lbn 437', 5)[0]?.id).toBe('LBN437');
    expect(search('Orion', 200).filter(e => /^(LDN|LBN)\d/.test(e.id))).toEqual([]);
  });

  it('serves both boards with a position for every object', async () => {
    for (const [catalog, total] of [['ldn', 1787], ['lbn', 1125]] as const) {
      const { data } = await progressFor(catalog);
      expect(data.total).toBe(total);
      expect(data.objects).toHaveLength(total);
      expect(data.objects.filter(o => o.ra == null || o.dec == null)).toEqual([]);
    }
  });
});
