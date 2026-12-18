import { describe, it, expect } from 'vitest';
import { mixTargets, targetFamily } from '../../src/components/home/targetMix';
import type { PlannerTarget } from '../../src/lib/api/planner';

const target = (id: string, type: string, rank: number): PlannerTarget =>
  ({ id, type, tonightRank: rank } as PlannerTarget);

const ids = (list: PlannerTarget[]) => list.map(t => t.id);

describe('targetFamily', () => {
  it('groups catalog type labels', () => {
    expect(targetFamily('Emission Nebula')).toBe('nebula');
    expect(targetFamily('Planetary Nebula')).toBe('nebula');
    expect(targetFamily('Galaxy Pair')).toBe('galaxy');
    expect(targetFamily('Globular Cluster')).toBe('cluster');
    expect(targetFamily('Supernova Remnant')).toBe('supernova');
    expect(targetFamily('Double Star')).toBe('doubleStar');
    expect(targetFamily('Other')).toBe('other');
  });
});

describe('mixTargets', () => {
  it('takes the best of each family in turn, not the best overall', () => {
    const pool = [
      target('n1', 'Emission Nebula', 0.99), target('n2', 'Emission Nebula', 0.98), target('n3', 'Emission Nebula', 0.97),
      target('g1', 'Galaxy', 0.5), target('c1', 'Open Cluster', 0.4),
    ];
    expect(ids(mixTargets(pool, 4))).toEqual(['n1', 'g1', 'c1', 'n2']);
  });

  it('fills from one family when that is all there is', () => {
    const pool = [target('g2', 'Galaxy', 0.2), target('g1', 'Galaxy', 0.9)];
    expect(ids(mixTargets(pool, 10))).toEqual(['g1', 'g2']);
  });

  it('returns nothing for an empty pool', () => {
    expect(mixTargets([], 10)).toEqual([]);
  });

  it('shuffles only among the best twelve of a family', () => {
    const pool = Array.from({ length: 40 }, (_, i) => target(`g${i}`, 'Galaxy', 1 - i / 100));
    let seed = 0;
    const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const picked = ids(mixTargets(pool, 10, random));
    expect(picked).toHaveLength(10);
    expect(new Set(picked).size).toBe(10);
    expect(picked.every(id => Number(id.slice(1)) < 12)).toBe(true);
    expect(picked).not.toEqual(ids(mixTargets(pool, 10)));
  });
});
