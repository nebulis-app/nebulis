/**
 * Do the pages agree about an object's nights, frames and imaging time?
 *
 * Every case below is one object with files that have confused some page before. Each page's own code is asked about it,
 * and the answer is compared with the one worked out by hand here. The night record (server/lib/library/nightRecord.ts)
 * has to be right in every case. A page that is not is listed in tests/fixtures/night-disagreements.json, and that
 * list only shrinks: after fixing a page run
 *   UPDATE_NIGHT_AGREEMENT=1 npx vitest run tests/backend/nightAgreement.test.ts
 * which refuses to add a line. A new page that shows these numbers goes into `ask`, a new kind of night into `CASES`.
 */
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(root, 'nebulis-agreement-test-'));
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { getLocalObjects, stmts } from '../../server/lib/library/objects';
import { recordLibraryFile, recordLinkedLibraryFiles } from '../../server/lib/library/libraryFiles';
import { reconcileLibraryIndex } from '../../server/lib/library/libraryIndex';
import { getIntegrationBreakdownAsync, getLocalIntegrationStats } from '../../server/lib/library/integration';
import { getLocalObservations, getNightCards, healLateStackNights } from '../../server/lib/library/observations';
import { buildObjectMedia, collectMediaItems, nightRecords, type MediaQuery } from '../../server/lib/library/objectMedia';
import { countedTotal, objectNights } from '../../server/lib/library/nightRecord';
import { shareImageManifest } from '../../server/lib/share/pageData';
import { buildSeason } from '../../server/lib/season';
import { computePlanOutcomes } from '../../server/lib/planOutcome';
import type { PlannedSession } from '../../server/lib/plannedSessions';
import { createProject } from '../../server/lib/projects';
import { createProfile, updateSettingsData } from '../../server/lib/telescopes';
import { reportsRouter } from '../../server/routes/reports';
import { routeApp } from './helpers/routeApp';

const FIXTURE = path.join(process.cwd(), 'tests/fixtures/night-disagreements.json');
const NIGHT = '2026-09-20';
const TODAY = '2026-10-10';

const card = (k: string, v: string | number) => `${k.padEnd(8)}= ${typeof v === 'number' ? String(v).padStart(20) : `'${v}'`}`.padEnd(80);
function fits(cards: Record<string, string | number>): Buffer {
  const head = [`SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 0), ...Object.entries(cards).map(([k, v]) => card(k, v)), 'END'.padEnd(80)].join('');
  return Buffer.from(head.padEnd(Math.ceil(head.length / 2880) * 2880), 'ascii');
}

const scope: Record<'a' | 'b', string> = { a: '', b: '' };
interface FileOptions { header?: Record<string, string | number>; date?: string; time?: string; telescope?: 'a' | 'b'; night?: string; session?: string }

function add(id: string, name: string, o: FileOptions = {}): string {
  fs.writeFileSync(path.join(LIBRARY_DIR, id, name), name.endsWith('.fit') ? fits(o.header ?? { EXPTIME: 10, FILTER: 'IRCUT' }) : 'x');
  recordLibraryFile({
    objectId: id, folderName: id, fileName: name, role: /^(DSO_)?Stacked/.test(name) ? 'stacked' : 'sub',
    captureDate: o.date ?? NIGHT, captureTime: o.time ?? '220000', telescopeId: scope[o.telescope ?? 'a'],
    ...(o.night ? { sessionDateOverride: o.night } : {}),
  });
  stmts.addSessionStamped.run(id, o.night ?? o.session ?? o.date ?? NIGHT, scope[o.telescope ?? 'a']);
  return `${id}/${name}`;
}
const clock = (i: number, hour = 22) => `${String(hour).padStart(2, '0')}${String(Math.floor(i / 60)).padStart(2, '0')}${String(i % 60).padStart(2, '0')}`;
const subName = (id: string, i: number, exposure = '10.0s', date = NIGHT, hour = 22) => `Light_${id}_${exposure}_IRCUT_${date.replaceAll('-', '')}-${clock(i, hour)}.fit`;
const subs = (id: string, n: number, o: FileOptions = {}, exposure?: string) =>
  Array.from({ length: n }, (_, i) => add(id, subName(id, i, exposure), { time: clock(i), ...o }));
function stack(id: string, frames: number, o: FileOptions & { restack?: boolean } = {}, telescopes: ('a' | 'b')[] = ['a', 'a']): void {
  const at = `${(o.date ?? NIGHT).replaceAll('-', '')}${o.restack ? '_' : '-'}${o.time ?? '233000'}`;
  const name = o.restack ? `DSO_Stacked_${frames}_${id}_10.0s_${at}` : `Stacked_${frames}_${id}_10.0s_IRCUT_${at}`;
  ['jpg', 'fit'].forEach((ext, i) => add(id, `${name}.${ext}`, { time: '233000', telescope: telescopes[i], ...o }));
}
const drive = path.join(process.env.DATA_DIR!, 'drive');
function link(id: string, name: string, time: string): void {
  fs.writeFileSync(path.join(drive, name), fits({ EXPTIME: 10, FILTER: 'IRCUT' }));
  recordLinkedLibraryFiles([{
    objectId: id, relPath: `@src/drive/${name}`, sourceId: 'drive', sourcePath: name, fileName: name, role: 'sub',
    captureDate: NIGHT, captureTime: time, telescopeId: scope.a, bytes: fs.statSync(path.join(drive, name)).size,
  }] as never);
  stmts.addSessionStamped.run(id, NIGHT, scope.a);
}
const sidecar = (id: string, frames: number) => db.prepare(
  "INSERT INTO captureInfo (objectId, sessionFolder, sessionDate, exposureSec, framesStacked, framesTaken, updatedAt) VALUES (?, '', ?, 10, ?, ?, 'x')",
).run(id, NIGHT, frames, frames + 5);

const finished = (id: string, date: string) => db.prepare(
  "INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, uploadedAt) VALUES (?, ?, ?, 'p.jpg', 'p.jpg', '2026-09-26T00:00:00Z')",
).run(`p-${id}`, id, date);

interface Case {
  name: string;
  /** Nights with a picture, frames shot, seconds shot. */
  expect: [nights: number, frames: number, sec: number];
  /** What a plan for that night got, when a night without a picture makes it differ. */
  plan?: [frames: number, sec: number];
  /** Every night in the calendar, when some have no picture. */
  listed?: number;
  night?: string;
  make: (id: string) => void;
}

const CASES: Case[] = [
  { name: 'ten sub-frames', expect: [1, 10, 100], make: id => subs(id, 10) },
  { name: 'the header has another exposure than the name', expect: [1, 10, 200], make: id => subs(id, 10, { header: { EXPTIME: 20 } }) },
  { name: 'the header has no exposure', expect: [1, 10, 300], make: id => subs(id, 10, { header: { OBJECT: 'x' } }, '30.0s') },
  { name: 'exposure unknown', expect: [1, 10, 0], make: id => { for (let i = 0; i < 10; i++) add(id, `frame_${i}.fit`, { header: { OBJECT: 'x' }, time: clock(i) }); } },
  { name: 'names from another program', expect: [1, 10, 1200], make: id => { for (let i = 0; i < 10; i++) add(id, `frame_${i}.fit`, { header: { EXPTIME: 120 }, time: clock(i) }); } },
  { name: 'only the stack', expect: [1, 100, 1000], make: id => stack(id, 100) },
  { name: 'three of a hundred sub-frames, and the stack', expect: [1, 100, 1000], make: id => { subs(id, 3); stack(id, 100); } },
  { name: 'ten sub-frames and their stack', expect: [1, 10, 100], make: id => { subs(id, 10); stack(id, 10); } },
  { name: 'night chosen by hand', expect: [1, 10, 100], night: '2026-09-18', make: id => subs(id, 10, { night: '2026-09-18' }) },
  { name: 'past midnight', expect: [1, 10, 100], make: id => {
    subs(id, 5, { time: '230000' });
    for (let i = 0; i < 5; i++) add(id, subName(id, i, '10.0s', '2026-09-21', 2), { date: '2026-09-21', time: clock(i, 2), session: NIGHT });
  } },
  { name: 'linked folder only', expect: [1, 10, 100], make: id => { for (let i = 0; i < 10; i++) link(id, subName(id, i), clock(i)); } },
  { name: 'the same files in the library and linked', expect: [1, 10, 100], make: id => { subs(id, 10); for (let i = 0; i < 10; i++) link(id, subName(id, i), clock(i)); } },
  { name: 'four of ten rejected', expect: [1, 10, 100], make: id => {
    for (const rel of subs(id, 10).slice(0, 4)) db.prepare("INSERT INTO frameReview (relPath, keep, decidedAt) VALUES (?, 0, 'x')").run(rel);
  } },
  { name: 'a sidecar longer than the sub-frames', expect: [1, 80, 800], make: id => { subs(id, 10); sidecar(id, 80); } },
  { name: 'a sidecar and no files', expect: [0, 0, 0], plan: [80, 800], listed: 1, make: id => { sidecar(id, 80); stmts.addSessionStamped.run(id, NIGHT, scope.a); } },
  { name: 'the telescope has a record of a night the library no longer lists', expect: [0, 0, 0], plan: [80, 800], listed: 1, make: id => { sidecar(id, 80); } },
  { name: 'a finished picture dated on a day nothing was shot', expect: [1, 10, 100], make: id => { subs(id, 10); finished(id, '2026-09-25'); } },
  { name: 'a finished picture of a night with no other files', expect: [1, 0, 0], make: id => { stmts.addSessionStamped.run(id, NIGHT, scope.a); finished(id, NIGHT); } },
  { name: 'logged by hand', expect: [0, 0, 0], listed: 1, make: id => { stmts.addSessionStamped.run(id, NIGHT, null); } },
  { name: 'deleted night, files still there', expect: [0, 0, 0], make: id => {
    subs(id, 10);
    db.prepare('INSERT INTO libraryDeletedSessions (objectId, date) VALUES (?, ?)').run(id, NIGHT);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(id);
  } },
  { name: 'two telescopes, stacks only', expect: [1, 150, 1500], make: id => { stack(id, 100); stack(id, 50, { time: '231500' }, ['b', 'b']); } },
  { name: 'two telescopes, sub-frames of one and the stack of the other', expect: [1, 110, 1100], make: id => { subs(id, 10); stack(id, 100, {}, ['b', 'b']); } },
  { name: 'one stack filed under two telescopes', expect: [1, 100, 1000], make: id => stack(id, 100, {}, ['a', 'b']) },
  { name: 'a morning re-stack of two nights', expect: [2, 160, 1600], night: '2026-09-21', plan: [60, 600], make: id => {
    stack(id, 100);
    stack(id, 50, { date: '2026-09-21' });
    stack(id, 160, { date: '2026-09-22', time: '090000', restack: true });
  } },
  { name: 'exposures of milliseconds', expect: [1, 200, 1], make: id => subs(id, 200, { header: { OBJECT: 'x' } }, '5ms') },
];
const idOf = (i: number) => `NGC${7001 + i}`;

/** Every page's answer about one object, as text. `expected` is in the same form. */
type Answers = Record<string, string>;
const figure = (frames: number, sec: number) => `${frames} frames ${Math.round(sec * 10) / 10}s`;
const nightCount = (n: number) => `${n} nights`;

let season: Awaited<ReturnType<typeof buildSeason>>;
let calendar: ReturnType<typeof getLocalObservations>;
let library: ReturnType<typeof getLocalObjects>;
const reports = routeApp(reportsRouter);

function expected(c: Case): Answers {
  const [nights, frames, sec] = c.expect;
  const total = figure(frames, sec);
  const plan = c.plan ? figure(...c.plan) : total;
  // These two show one night, not the object.
  const oneNight = nights > 1 ? plan : total;
  return {
    'Integration card': total, 'Nights tab': total, 'Night cards': total, 'Shared album': oneNight,
    Retrospective: total, 'Mac library': total, 'Plan result': plan, Projects: total, 'Session report': plan, 'Report data': total, 'Printed object page': total,
    'Retrospective, nights': nightCount(c.listed ?? nights),
    'Nights tab, nights': nightCount(nights), 'Library card, nights': nightCount(nights), 'Calendar, nights': nightCount(c.listed ?? nights),
  };
}

async function ask(c: Case, id: string): Promise<Answers> {
  const night = c.night ?? NIGHT;
  const breakdown = await getIntegrationBreakdownAsync(id);
  const query: MediaQuery = { kind: 'all', group: 'night', sort: 'newest', offset: 0, limit: 500, subPreview: 12 } as MediaQuery;
  const media = buildObjectMedia(collectMediaItems([id], new Set()), query, await nightRecords([id]));
  const groups = media.groups.filter(g => g.date);
  const sessions = (await getNightCards(id)).filter(s => s.hasPicture);
  const mac = await getLocalIntegrationStats(id);
  const planned = { id: 1, objectId: id, startTime: `${night}T22:00:00Z`, endTime: `${night}T23:00:00Z` } as PlannedSession;
  const plan = (await computePlanOutcomes([planned], { timeZone: 'UTC', now: new Date(`${TODAY}T00:00:00Z`) })).get(1)!;
  const shared = await shareImageManifest({ objectId: id, date: night, title: 'x', uploadedAt: '2026-09-21T00:00:00Z' } as never) as { frameCount?: number | null; integrationSeconds?: number | null };
  const inSeason = season.objects.find(o => o.objectId === id);
  // A new project holds every night of the object.
  const project = await createProject({ objectId: id });
  const data = (await request(reports).get(`/integration/${id}`)).body.data as { totalFrames: number; totalExposureSec: number; sessions: { frames: number; exposureSec: number }[] };
  // The printed page lists these nights one by one.
  const printed = data.sessions;
  const page = (await request(reports).get(`/session/${id}/${night}`)).text.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const [, time = '', frames = '0'] = /Total Integration (.*?) Total Frames (\d+)/.exec(page) ?? [];
  const pageSec = [...time.matchAll(/([\d.]+)([hms])/g)].reduce((n, [, v, unit]) => n + Number(v) * { h: 3600, m: 60, s: 1 }[unit as 'h' | 'm' | 's'], 0);
  return {
    'Integration card': figure(breakdown.totalFrames, breakdown.totalExposureSec),
    'Nights tab': figure(groups.reduce((n, g) => n + g.frames, 0), groups.reduce((n, g) => n + (g.integrationSec ?? 0), 0)),
    'Night cards': figure(sessions.reduce((n, s) => n + (s.framesStacked ?? 0), 0), sessions.reduce((n, s) => n + (s.integrationSec ?? 0), 0)),
    'Shared album': figure(shared.frameCount ?? 0, shared.integrationSeconds ?? 0),
    Retrospective: figure(inSeason?.frames ?? 0, inSeason?.exposureSec ?? 0),
    'Mac library': figure(mac.totalFrames, mac.totalExposureSec),
    'Plan result': figure(plan.frames, plan.achievedSec),
    Projects: figure(project.frames, project.exposureSec),
    'Session report': figure(Number(frames), pageSec),
    'Report data': figure(data.totalFrames, data.totalExposureSec),
    'Printed object page': figure(printed.reduce((n, s) => n + s.frames, 0), printed.reduce((n, s) => n + s.exposureSec, 0)),
    'Retrospective, nights': nightCount(inSeason?.nights ?? 0),
    'Nights tab, nights': nightCount(media.nightCount),
    'Library card, nights': nightCount(library.find(o => o.id === id)?.sessionCount ?? 0),
    'Calendar, nights': nightCount(calendar.filter(o => o.objectId === id).length),
  };
}

beforeAll(async () => {
  updateSettingsData({ groupObservingNights: true });
  scope.a = createProfile({ name: 'A', kind: 'seestar-s50' } as never).id;
  scope.b = createProfile({ name: 'B', kind: 'seestar-s30' } as never).id;
  fs.mkdirSync(drive, { recursive: true });
  db.prepare("INSERT INTO librarySources (id, label, rootPath, createdAt) VALUES ('drive', 'Drive', ?, 'x')").run(drive);
  CASES.forEach((c, i) => {
    const id = idOf(i);
    fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
    stmts.upsertObject.run(id, id, 0, '2026-09-20T00:00:00Z', 0, null, id, null, null, null, null, null, null, null, null);
    c.make(id);
  });
  await reconcileLibraryIndex({ full: true });
  // What startup does for a library whose morning re-stacks were filed under the next day.
  healLateStackNights();
  season = await buildSeason('2026-09-01', '2026-09-30', TODAY);
  calendar = getLocalObservations();
  library = getLocalObjects();
}, 60_000);

describe('the night record', () => {
  it.each(CASES.map((c, i) => [c.name, c, idOf(i)] as const))('%s', async (_name, c, id) => {
    const nights = await objectNights(id);
    const total = countedTotal(nights);
    expect([total.nights, total.frames, total.exposureSec]).toEqual(c.expect);
    const night = nights.find(n => n.night === (c.night ?? NIGHT));
    if (c.plan) expect([night?.shotFrames, night?.shotSec]).toEqual(c.plan);
    if (c.listed) expect(nights).toHaveLength(c.listed);
    // The stored answer is the same one.
    expect(await objectNights(id)).toEqual(nights);
  });

  it('counts the time of sub-frames with no date, but not as a night', () => {
    const night = (key: string) => ({ night: key, state: 'pictured', shotFrames: 5, shotSec: 50 }) as Awaited<ReturnType<typeof objectNights>>[number];
    expect(countedTotal([night(NIGHT), night('unknown')])).toEqual({ nights: 1, frames: 10, exposureSec: 100 });
  });

  it('says how much is not known, and what is here', async () => {
    const at = async (name: string) => (await objectNights(idOf(CASES.findIndex(c => c.name === name))))[0]!;
    expect(await at('exposure unknown')).toMatchObject({ unknownFrames: 10, shotSec: 0 });
    expect(await at('three of a hundred sub-frames, and the stack')).toMatchObject({ hereFrames: 3, hereSec: 30, shotFrames: 100 });
    expect(await at('a sidecar and no files')).toMatchObject({ state: 'noPicture' });
    expect(await at('logged by hand')).toMatchObject({ state: 'logged', shotFrames: 0 });
    expect((await at('two telescopes, sub-frames of one and the stack of the other')).parts.map(p => p.source).sort()).toEqual(['stacks', 'subs']);
  });
});

it('every page gives the same answer, except the ones still listed', async () => {
  const wrong: Record<string, Record<string, string>> = {};
  for (const [i, c] of CASES.entries()) {
    const want = expected(c);
    for (const [page, got] of Object.entries(await ask(c, idOf(i)))) {
      if (got !== want[page]) (wrong[page] ??= {})[c.name] = `${got}, not ${want[page]}`;
    }
  }
  const saved = (fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) : null) as typeof wrong | null;
  if (process.env.UPDATE_NIGHT_AGREEMENT) {
    const added = saved ? Object.entries(wrong).flatMap(([page, cases]) => Object.keys(cases).filter(name => !saved[page]?.[name]).map(name => `${page}: ${name}`)) : [];
    expect(added, 'These disagree now and did not before. Fix the page, do not list it.').toEqual([]);
    fs.writeFileSync(FIXTURE, `${JSON.stringify(wrong, null, 2)}\n`);
    return;
  }
  expect(wrong).toEqual(saved);
});
