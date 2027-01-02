/**
 * Stops new code from working out an object's nights, frames or time on its own.
 *
 * Pages used to do that each in their own way, and showed four different answers for one object (2026-12-26). Now
 * `objectNights` (server/lib/library/nightRecord.ts) decides, and everything else adds up what it says. This test looks
 * for the pieces such a calculation needs: the rules for stacks and sidecars, frames times exposure, and reads of the
 * tables a night is judged from. A file that may use one is listed with the reason. A listed file that no longer uses
 * it fails too, so the lists only describe what is there.
 *
 * It cannot see every way to count. A page that shows these numbers also belongs in nightAgreement.test.ts.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const HELP = 'Read objectNights (server/lib/library/nightRecord.ts) for nights, frames and time, and only add up what it '
  + 'says. If this is something else, list the file here and say what it counts.';

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'dist' || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}
const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const files = ['server', 'src'].flatMap(dir => walk(path.join(ROOT, dir)))
  .map(f => ({ rel: path.relative(ROOT, f), text: withoutComments(fs.readFileSync(f, 'utf8')) }));

interface Rule { what: string; pattern: RegExp; allowed: Record<string, string> }

const RULES: Rule[] = [
  {
    what: 'the rules for what a stack or a sidecar adds',
    pattern: /\b(creditStacks|beyondSubFrames|longerRecord|stacksThatCount|countedRuns)\b/,
    allowed: {
      'server/lib/library/nightRecord.ts': 'the night record',
      'server/lib/library/stackCredit.ts': 'defines them',
      'server/lib/telescopeFiles.ts': 'defines stacksThatCount',
      'server/lib/library/captureInfo.ts': 'defines countedRuns, and sums up the runs shown as the telescope wrote them',
    },
  },
  {
    what: 'frames times exposure',
    pattern: /\b(?:\w*(?:frames?|frameCount|framesStacked|framesTaken|subs)|subFrameCount|n|count)\b(?:\s*\?\?\s*\w+\s*\))?\s*\*\s*\(?\s*[\w.!?]*(?:exp|sec\b|secs\b|seconds\b)/i,
    allowed: {
      'server/lib/imageEdit/service.ts': 'the one stack file open on Process, from its own name, not an object or a night',
      'server/lib/library/nightRecord.ts': 'the night record',
      'server/lib/library/objectMedia.ts': 'the time in one group of sub-frames, of a mosaic panel: the frames that are here',
      'server/lib/library/pictureOrigins.ts': 'what one finished picture holds, from the telescope\'s own stack name',
      'server/lib/telescopeFiles.ts': 'whether a stack was started before 07:00',
      'src/components/lightbox/itemMeta.ts': 'what one stacked file holds',
      'src/lib/captureMetrics.ts': 'one stack, for a server too old to send the night\'s figures',
      'src/lib/pictureShareFacts.ts': 'what one stacked file holds',
      'src/lib/sessionHistory.ts': 'one run on the Control page',
      'src/lib/publishGuide.ts': 'the frames the stacking plan keeps, per night and filter, for what a publication says was stacked',
    },
  },
  {
    what: 'the totals of a sidecar',
    pattern: /\bsummarizeSessionCapture\b/,
    allowed: {
      'server/lib/library/captureInfo.ts': 'defines it',
      'server/lib/library/observations.ts': 'the settings on a night\'s own page, beside the figures of the record',
      'server/routes/library.ts': 'GET /objects/:id/capture, the telescope\'s own record',
    },
  },
  {
    what: 'the sidecar table',
    pattern: /\b(?:FROM|JOIN)\s+captureInfo\b/i,
    allowed: {
      'server/lib/library/captureInfo.ts': 'reads and writes it',
      'server/lib/library/picturedNights.ts': 'whether a date is a night at all',
      'server/lib/telescopeRig.ts': 'which lens a telescope used',
    },
  },
  {
    what: 'the exposures of sub-frames',
    pattern: /\b(?:FROM|JOIN)\s+subFrameHeaderCache\b/i,
    allowed: {
      'server/lib/db.ts': 'clears filter names',
      'server/lib/library/integration.ts': 'reads the headers for the night record',
      'server/lib/library/seenGear.ts': 'which filters exist',
      'server/lib/seestar/sessionFigures.ts': 'one run on the Control page, by the clock',
      'server/lib/trainRate.ts': 'how fast a telescope gathers frames',
    },
  },
  {
    what: 'a count of nights',
    pattern: /\bCOUNT\s*\((?:\*|DISTINCT\s+(?:\w\.)?date)\)[^'"`]*FROM\s+librarySessions\b/i,
    allowed: {
      'server/lib/db.ts': 'rows moved by a migration, and the size of a backup',
      'server/lib/explore/rigProfile.ts': 'how often a telescope was pointed at an object, for suggestions',
      'server/lib/library/observations.ts': 'nights without weather, and which telescope most nights name',
      'server/lib/library/seenGear.ts': 'which cameras and lenses were used, by how many sessions',
      'server/lib/supportAsk.ts': 'whether someone has used Nebulis for ten nights; the number is not shown',
      'server/lib/telescopes.ts': 'how many nights name a telescope, before it is removed',
    },
  },
];

describe('nights, frames and time come from the night record', () => {
  it.each(RULES.map(r => [r.what, r] as const))('%s', (_what, { pattern, allowed }) => {
    const users = files.filter(f => pattern.test(f.text)).map(f => f.rel);
    expect(users.filter(f => !allowed[f]), HELP).toEqual([]);
    expect(Object.keys(allowed).filter(f => !users.includes(f)), 'These no longer use it: take them off the list.').toEqual([]);
  });

  it('sees a page that adds up on its own', () => {
    const caught = (code: string) => RULES.some(r => r.pattern.test(code));
    expect(caught('total += file.frameCount * exposureSec')).toBe(true);
    expect(caught('const sec = subs.length ? frames * (exp ?? 10) : 0')).toBe(true);
    expect(caught("db.prepare('SELECT COUNT(DISTINCT date) AS n FROM librarySessions WHERE objectId = ?')")).toBe(true);
    expect(caught('nights.reduce((n, x) => n + x.exposureSec, 0)')).toBe(false);
  });
});
