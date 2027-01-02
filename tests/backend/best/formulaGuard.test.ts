/**
 * The ranking before lib/best is kept for one release, behind NEBULIS_BEST_RULE=0. Nothing new may sort by it: a list
 * that did would disagree with every other "best" list.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const OLD = /\b(computeBestTonightScore|tonightRank\(|rankRigTonight|bestTonightEntries|generateNightPlanDetailed|generateNightPlan)\b/;

/** Where the old rule lives, and the places that still call it while the switch can turn the new one off. */
const ALLOWED = [
  'server/lib/autoPlan.ts', 'server/lib/bestNowScore.ts', 'server/lib/bestTonightScore.ts',
  'server/lib/explore/browse.ts', 'server/lib/explore/rank.ts', 'server/lib/explore/rigTonight.ts', 'server/lib/explore/visibility.ts',
  'server/routes/explore.ts', 'server/routes/planner.ts',
];

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'dist' ? [] : files(p);
  return e.name.endsWith('.ts') ? [p] : [];
});

describe('one ranking', () => {
  it('has no new caller of the old one', () => {
    const callers = files('server').filter(file => OLD.test(fs.readFileSync(file, 'utf8')));
    expect(callers.filter(file => !ALLOWED.includes(file)), 'Rank with server/lib/best/rank.ts instead.').toEqual([]);
  });

  it('has the rule in one place', () => {
    const copies = files('src').filter(file => /\bscoreTarget\b|\bcomesOut\b/.test(fs.readFileSync(file, 'utf8')));
    expect(copies, 'The browser shows the server\'s answer and works nothing out.').toEqual([]);
  });
});
