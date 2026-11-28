import { describe, it, expect } from 'vitest';
import { getBaseCatalogEntry, searchCatalog, getAllCatalogEntries } from '../../server/data/catalog';

describe('catalog data', () => {
  describe('getAllCatalogEntries', () => {
    it('returns a non-empty array', () => {
      const entries = getAllCatalogEntries();
      expect(entries.length).toBeGreaterThan(40);
    });

    it('each entry has required fields with non-whitespace content', () => {
      // Previously paired `typeof === 'string'` (which TS already enforces)
      // with `length > 0` (which passes for '  '). Trim-then-check actually
      // proves the value is content, not whitespace.
      const entries = getAllCatalogEntries();
      for (const entry of entries) {
        expect(entry.id.trim().length).toBeGreaterThan(0);
        expect(entry.name.trim().length).toBeGreaterThan(0);
        expect(entry.type.trim().length).toBeGreaterThan(0);
        expect(entry.constellation.trim().length).toBeGreaterThan(0);
        expect(typeof entry.description).toBe('string'); // may be empty
      }
    });
  });

  describe('getBaseCatalogEntry', () => {
    it('finds M42 (Orion Nebula)', () => {
      const entry = getBaseCatalogEntry('M42');
      // Next-line `entry!.name` would throw on undefined; the explicit
      // `toBeDefined` was redundant. Use `?.` so the assertion narrows
      // implicitly.
      expect(entry?.name).toBe('Orion Nebula');
      expect(entry?.constellation).toBe('Orion');
      expect(entry?.type).toContain('Nebula');
    });

    it('finds NGC7000 (North America Nebula)', () => {
      const entry = getBaseCatalogEntry('NGC7000');
      expect(entry?.name).toBe('North America Nebula');
    });

    it('finds IC434 (Horsehead Nebula)', () => {
      const entry = getBaseCatalogEntry('IC434');
      expect(entry?.name).toBe('Horsehead Nebula');
    });

    it('is case-insensitive', () => {
      const lower = getBaseCatalogEntry('m42');
      const upper = getBaseCatalogEntry('M42');
      // toEqual on both sides catches the "both undefined" case anyway, but
      // adding a real value check ensures the test would fail if lookup
      // started returning undefined for both casings (regression direction).
      expect(lower?.name).toBe('Orion Nebula');
      expect(upper).toEqual(lower);
      expect(getBaseCatalogEntry('ngc7000')?.name).toBe('North America Nebula');
    });

    it('resolves Seestar solar and lunar folder aliases', () => {
      expect(getBaseCatalogEntry('solar')?.name).toBe('The Sun');
      expect(getBaseCatalogEntry('lunar')?.name).toBe('The Moon');
    });

    it('returns undefined for unknown IDs', () => {
      expect(getBaseCatalogEntry('NOTREAL123')).toBeUndefined();
    });
  });

  describe('searchCatalog', () => {
    it('searches by ID', () => {
      const results = searchCatalog('M42');
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some(r => r.id === 'M42')).toBe(true);
    });

    it('searches by name', () => {
      const results = searchCatalog('Orion');
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some(r => r.name === 'Orion Nebula')).toBe(true);
    });

    it('searches by constellation', () => {
      const results = searchCatalog('Cygnus');
      expect(results.length).toBeGreaterThanOrEqual(3);
      // A search that ignored its argument would return other constellations.
      expect(results.filter(r => r.constellation !== 'Cygnus')).toEqual([]);
    });

    it('searches by type', () => {
      const results = searchCatalog('Spiral Galaxy');
      expect(results.filter(r => r.type === 'Spiral Galaxy').length).toBeGreaterThanOrEqual(5);
      expect(results.every(r => /galaxy/i.test(r.type))).toBe(true);
    });

    it('returns empty for no match', () => {
      const results = searchCatalog('xyznotfound');
      expect(results).toHaveLength(0);
    });

    it('is case-insensitive', () => {
      const r1 = searchCatalog('orion');
      const r2 = searchCatalog('ORION');
      expect(r1.length).toBeGreaterThan(0);
      expect(r1).toEqual(r2);
    });

    it('finds an object by any of its designations, ranked first', () => {
      // IC342 = Caldwell 5. None of these strings appear in its catalog text.
      for (const q of ['C5', 'Caldwell 5', 'c 5']) {
        expect(searchCatalog(q)[0]?.id, `"${q}" should rank IC342 first`).toBe('IC342');
      }
      // Messier <-> NGC, spaced and unspaced.
      for (const q of ['NGC6611', 'Messier 16', 'M 16']) {
        expect(searchCatalog(q)[0]?.id, `"${q}" should rank M16 first`).toBe('M16');
      }
      // Sharpless verbal form.
      expect(searchCatalog('sharpless 155')[0]?.id).toBe('Sh2-155');
      // Zero-padded NGC.
      expect(searchCatalog('NGC0224')[0]?.id).toBe('M31');
    });

    it('lists a Messier object once, under its designation, never as a bare number', () => {
      for (const q of ['m45', 'm 45', 'pleiades', 'm31', 'orion']) {
        const ids = searchCatalog(q).map(e => e.id);
        expect(ids.filter(id => /^\d+$/.test(id)), `"${q}" returned a bare number`).toEqual([]);
        const keys = ids.map(id => id.toUpperCase().replace(/\s+/g, ''));
        expect(new Set(keys).size, `"${q}" listed something twice: ${ids.join(', ')}`).toBe(keys.length);
      }
      expect(searchCatalog('m45').filter(e => e.name === 'Pleiades')).toHaveLength(1);
      expect(searchCatalog('m45')[0]?.id).toBe('M45');
    });
  });
});
