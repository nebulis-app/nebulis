import { describe, it, expect } from 'vitest';
import { chainedAlias } from '../../src/lib/filterAliasChain';

describe('chainedAlias: an alias whose "count as" name is itself an alias', () => {
  const rows = [
    { alias: 'Duo-Band', canonical: 'HO' },
    { alias: 'HO', canonical: 'Ha+OIII' },
    { alias: 'Ha 7nm', canonical: 'Ha' },
  ];

  it('finds the next step of a chain, the way the server compares names', () => {
    expect(chainedAlias(rows, 0)).toEqual({ alias: 'HO', canonical: 'Ha+OIII' });
    expect(chainedAlias([{ alias: 'Duo-Band', canonical: '  ho ' }, { alias: 'HO', canonical: 'Ha+OIII' }], 0))
      .toEqual({ alias: 'HO', canonical: 'Ha+OIII' });
  });

  it('says nothing for the end of a chain or an alias to a plain name', () => {
    expect(chainedAlias(rows, 1)).toBeNull();
    expect(chainedAlias(rows, 2)).toBeNull();
  });

  it('says nothing for empty, self or half-typed rows', () => {
    expect(chainedAlias([{ alias: 'A', canonical: '' }, { alias: '', canonical: 'B' }], 0)).toBeNull();
    expect(chainedAlias([{ alias: 'A', canonical: 'a' }, { alias: 'a', canonical: 'B' }], 0)).toBeNull();
    expect(chainedAlias([{ alias: 'A', canonical: 'B' }, { alias: 'B', canonical: '' }], 0)).toBeNull();
    expect(chainedAlias(rows, 9)).toBeNull();
  });

  it('flags both rows of a loop', () => {
    const loop = [{ alias: 'A', canonical: 'B' }, { alias: 'B', canonical: 'A' }];
    expect(chainedAlias(loop, 0)).toEqual(loop[1]);
    expect(chainedAlias(loop, 1)).toEqual(loop[0]);
  });
});
