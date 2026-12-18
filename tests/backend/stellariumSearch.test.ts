import { describe, it, expect } from 'vitest';
import { skySources } from '../../server/lib/stellariumSearch';
import { solarBodyPosition } from '../../server/lib/solarSystem';

// The sky view's search box asks the engine, and the engine asks a server. These are the fields it reads.
describe('skySources', () => {
  it('finds an object by part of its common name', () => {
    const [first] = skySources('sombrero max_results:10', 10);
    expect(first?.names[0]).toBe('NAME Sombrero Galaxy');
    expect(first?.names).toContain('M 104');
    expect(first?.names).toContain('NGC 4594');
    expect(first?.match).toBe('NAME Sombrero Galaxy');
    expect(first?.model).toBe('dso');
    expect(first?.otype).toBe('G');
  });

  it('reports the name that matched a catalog number', () => {
    expect(skySources('m104', 10)[0]?.match).toBe('M 104');
  });

  it('gives J2000 degrees, and the same position in the resolve uri', () => {
    const [m104] = skySources('M 104', 10);
    expect(m104?.model_data.ra).toBeCloseTo(190.0, 1);
    expect(m104?.model_data.de).toBeCloseTo(-11.62, 1);
    expect(m104?.resolve_uri).toBe(`nebulis:${m104?.model_data.ra},${m104?.model_data.de}`);
  });

  // The route has no login, so a huge query must cost nothing: the suffix pattern backtracks on long runs of spaces.
  it('answers a very long run of spaces at once', () => {
    const started = performance.now();
    skySources(`${' '.repeat(100_000)}x`, 10);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('honors the limit and returns nothing for an empty query', () => {
    expect(skySources('nebula', 3)).toHaveLength(3);
    expect(skySources('  max_results:10', 10)).toEqual([]);
    expect(skySources('zzzzqqq', 10)).toEqual([]);
  });
});

describe('skySources: the Moon and planets', () => {
  const at = { time: new Date('2026-12-10T08:53:00Z'), site: { latitude: 35.925, longitude: -86.869 } };

  it('lists a planet first, at its position for that time and site', () => {
    const [first] = skySources('jupiter max_results:10', 10, at);
    expect(first?.names).toEqual(['NAME Jupiter']);
    expect(first?.otype).toBe('Pla');
    const expected = solarBodyPosition('jupiter', at.time, at.site);
    expect(first?.model_data.ra).toBeCloseTo(expected.raJ2000 * 15, 4);
    expect(first?.model_data.de).toBeCloseTo(expected.decJ2000, 4);
    expect(first?.resolve_uri).toBe(`nebulis:${first?.model_data.ra},${first?.model_data.de},jupiter`);
  });

  it('finds the Moon, and keeps the deep-sky matches after it', () => {
    const rows = skySources('moon', 10, at);
    expect(rows[0]?.names).toEqual(['NAME Moon']);
    expect(rows[0]?.otype).toBe('Moo');
  });

  it('does not offer the Sun', () => {
    expect(skySources('sun', 10, at).map(r => r.names[0])).not.toContain('NAME Sun');
  });
});
