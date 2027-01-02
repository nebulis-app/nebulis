import { describe, expect, it } from 'vitest';
import { filterSuggestions, namedFileFilters } from '../../src/lib/nightFilter';

describe('filterSuggestions', () => {
  it('offers the gear, alias and file filters once each, sorted, any case', () => {
    expect(filterSuggestions(['L-eNhance', 'Optolong  L-Synergy'], ['Ha', 'l-enhance'], ['LP', ' '])).toEqual(['Ha', 'L-eNhance', 'LP', 'Optolong L-Synergy']);
  });

  it('is empty with nothing known', () => {
    expect(filterSuggestions([], [], [])).toEqual([]);
  });
});

describe('namedFileFilters', () => {
  it('leaves out the names that mean no filter, and repeats', () => {
    expect(namedFileFilters(['None', 'No Filter', 'n/a', null, undefined, ' LP ', 'lp', 'Ha'])).toEqual(['LP', 'Ha']);
  });
});
