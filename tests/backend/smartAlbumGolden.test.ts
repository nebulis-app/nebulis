// The Mac app picks a smart album's pictures with its own copy of these rules. Both are held to one file
// (scripts/gen-smart-album-golden.ts), so a rule changed on one side only fails here or in SmartAlbumGoldenTests.
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { bestStack } from '../../server/lib/share/pictures';
import { matchSmartPictures, type SmartCandidate } from '../../server/lib/share/smartAlbums';
import type { AlbumRules } from '../../server/lib/share/schemas';

interface Golden {
  candidates: SmartCandidate[];
  many: SmartCandidate[];
  cases: { set: 'candidates' | 'many'; rules: AlbumRules; expected: string[] }[];
  nights: { crowned: string | null; stacks: string[]; expected: string }[];
}
const golden: Golden = JSON.parse(readFileSync('tests/fixtures/smart-albums/smart-albums.golden.json', 'utf8'));

describe('smart album golden', () => {
  it('picks the same pictures', () => {
    for (const { set, rules, expected } of golden.cases) {
      expect(matchSmartPictures(golden[set], rules), JSON.stringify(rules)).toEqual(expected);
    }
  });

  it('picks the same stack of a night', () => {
    for (const { crowned, stacks, expected } of golden.nights) {
      expect(bestStack(stacks.map(name => ({ name, path: `M42/${name}` })), crowned).name).toBe(expected);
    }
  });
});
