import { describe, expect, it } from 'vitest';
import {
  EMPTY_GEAR, astrobinCsv, filtersWithoutId, isAstrobinImageUrl, looksLikeService, processingLines, processingTooShort, redditComment,
  redditSubmitUrl, redditTitle, titleProblems, type PublishFacts,
} from '../../src/lib/publishGuide';

const facts: PublishFacts = {
  name: 'Pleiades',
  catalogId: 'M45',
  nights: [
    { date: '2026-12-12', filter: null, frames: 60, exposureSec: 3600 },
    { date: '2026-12-15', filter: 'D1', frames: 30, exposureSec: 9000 },
    { date: '2026-12-16', filter: 'D1', frames: 24, exposureSec: 7200 },
  ],
  gear: { ...EMPTY_GEAR, telescope: ['Askar 91F'], camera: ['ZWO ASI585MC Air Duo'], mount: ['ZWO AM3N'], control: ['ASIAIR'] },
  processing: 'Processed in PixInsight: Script > PixelMath',
  software: 'PixInsight',
};

describe('redditTitle', () => {
  it('names the object first, then the filters and the integration', () => {
    expect(redditTitle(facts)).toBe('Pleiades (M45) – D1, 5h 30m');
  });
  it('leaves the catalog number out when it is the name', () => {
    expect(redditTitle({ ...facts, name: 'M45', catalogId: '', nights: [] })).toBe('M45');
  });
});

describe('titleProblems', () => {
  it('passes the suggested title', () => {
    expect(titleProblems(redditTitle(facts), facts)).toEqual([]);
  });
  it('wants the object named', () => {
    expect(titleProblems('Seven sisters, 5h', facts)).toContain('object');
    expect(titleProblems('m 45 in winter', facts)).not.toContain('object');
  });
  it('catches gear, filtered words and shouting', () => {
    expect(titleProblems('M45 with ASI585MC', facts)).toContain('gear');
    expect(titleProblems('M45 at 400mm', facts)).toContain('gear');
    expect(titleProblems('My first attempt at M45', facts)).toContain('words');
    expect(titleProblems('M45!', facts)).toContain('shout');
    expect(titleProblems('M45 ✨', facts)).toContain('shout');
  });
});

describe('redditComment', () => {
  it('lists gear, subs per filter, nights and processing', () => {
    const text = redditComment(facts);
    expect(text).toContain('**Acquisition**');
    expect(text).toContain('- Telescope: Askar 91F');
    expect(text).toContain('- Control: ASIAIR');
    expect(text).toContain('- Subs: No filter: 60 × 60 s (1h); D1: 54 × 300 s (4h 30m)');
    expect(text).toContain('over 3 nights (Dec 12, Dec 15 and Dec 16, 2026)');
    expect(text).toContain('- Processed in PixInsight: Script > PixelMath');
  });
  it('gives the subs without a filter name when nothing was filtered', () => {
    expect(redditComment({ ...facts, nights: [facts.nights[0]] })).toContain('- Subs: 60 × 60 s (1h)\n');
    expect(redditTitle({ ...facts, nights: [facts.nights[0]] })).toBe('Pleiades (M45) – 1h');
  });
  it('writes the year of each night when they span two', () => {
    expect(redditComment({ ...facts, nights: [{ ...facts.nights[0], date: '2025-12-30' }, facts.nights[1]] })).toContain('(Dec 30, 2025 and Dec 15, 2026)');
  });
  it('leaves a line to fill when the processing is unknown', () => {
    expect(redditComment({ ...facts, processing: '' })).toContain('[Describe your processing');
  });
  it('says when the processing is too thin for rule 5', () => {
    expect(processingTooShort('Processed in Photoshop')).toBe(true);
    expect(processingTooShort('PixInsight: WBPP > SPCC > BlurXTerminator > GHS')).toBe(false);
  });
});

describe('astrobinCsv', () => {
  it('writes one line per night and filter, with AstroBin filter numbers when known', () => {
    expect(astrobinCsv(facts.nights, { D1: '1234' })).toBe(
      'date,filter,number,duration\n2026-12-12,,60,60\n2026-12-15,1234,30,300\n2026-12-16,1234,24,300\n',
    );
  });
  it('leaves a filter with no valid number empty and reports it', () => {
    expect(astrobinCsv(facts.nights, { D1: 'D1' })).toContain('2026-12-15,,30,300');
    expect(filtersWithoutId(facts.nights, {})).toEqual(['D1']);
    expect(filtersWithoutId(facts.nights, { D1: '99' })).toEqual([]);
  });
  it('skips empty nights and keeps four decimals', () => {
    expect(astrobinCsv([{ date: '2026-01-01', filter: null, frames: 3, exposureSec: 10 }, { date: '2026-01-02', filter: null, frames: 0, exposureSec: 0 }], {}))
      .toBe('date,filter,number,duration\n2026-01-01,,3,3.3333\n');
  });
});

describe('AstroBin and Reddit links', () => {
  it('accepts the address of one picture only', () => {
    expect(isAstrobinImageUrl('https://app.astrobin.com/i/abc123')).toBe(true);
    expect(isAstrobinImageUrl('https://www.astrobin.com/abc123/')).toBe(true);
    expect(isAstrobinImageUrl('https://www.astrobin.com/abc123/B/')).toBe(true);
    expect(isAstrobinImageUrl('https://www.astrobin.com/users/someone/')).toBe(false);
    expect(isAstrobinImageUrl('https://app.astrobin.com/u/someone')).toBe(false);
    expect(isAstrobinImageUrl('http://www.astrobin.com/abc123/')).toBe(false);
    expect(isAstrobinImageUrl('https://astrobin.example.com/abc123')).toBe(false);
  });
  it('fills the title, and the link only when it is a picture on AstroBin', () => {
    const url = new URL(redditSubmitUrl('Pleiades (M45) – OSC', 'https://app.astrobin.com/i/abc123'));
    expect(url.origin + url.pathname).toBe('https://www.reddit.com/r/astrophotography/submit');
    expect(url.searchParams.get('title')).toBe('Pleiades (M45) – OSC');
    expect(url.searchParams.get('url')).toBe('https://app.astrobin.com/i/abc123');
    expect(new URL(redditSubmitUrl('M45', 'https://www.astrobin.com/users/x/')).searchParams.has('url')).toBe(false);
  });
  it('spots data from a service', () => {
    expect(looksLikeService(['Telescope.live CHI-1-CCD'])).toBe(true);
    expect(looksLikeService(['Elendil'])).toBe(false);
  });
});

describe('gearOf', () => {
  it('keeps only the filters the frames name, and the wheel only when one was used', async () => {
    const { gearOf } = await import('../../src/components/lightbox/usePublishFacts');
    const item = (kind: string, name: string) => ({ id: name, kind, name, brand: '', model: '', specs: {}, telescopeId: 't1', notes: '', archivedAt: null, createdAt: '', updatedAt: '' });
    const source = {
      name: 'x', catalogId: '', defaultDates: [], knownDates: true, processing: '', software: '',
      nights: [{ date: '2026-01-01', filter: null, frames: 1, exposureSec: 1 }, { date: '2026-01-02', filter: 'D1', frames: 1, exposureSec: 1 }, { date: '2026-01-02', filter: 'Ha', frames: 1, exposureSec: 1 }],
      telescopeOf: { '2026-01-01': 't1', '2026-01-02': 't1' },
      telescopes: [{ id: 't1', name: 'Elendil', kind: 'asiair', opticalConfigs: [], activeOpticalConfigId: null }],
      gear: [item('ota', 'Askar 91F'), item('filter', 'ASKAR D1'), item('filter', 'ASKAR D2'), item('filterWheel', 'ZWO EFW'), item('camera', 'ASI585MC')],
    } as never;
    const unfiltered = gearOf(source, ['2026-01-01']);
    expect(unfiltered.filters).toEqual([]);
    expect(unfiltered.accessories).toEqual([]);
    expect(unfiltered.control).toEqual(['ASIAIR']);
    const filtered = gearOf(source, ['2026-01-02']);
    expect(filtered.filters).toEqual(['ASKAR D1', 'Ha']);
    expect(filtered.accessories).toEqual(['ZWO EFW']);
  });
});

describe('the processing notes of a publication', () => {
  it('lists each line of the notes as one item, a marker the notes carry left out', () => {
    expect(processingLines('WBPP (ESD)\n- SPCC\n\n* GHS stretch  ')).toEqual(['WBPP (ESD)', 'SPCC', 'GHS stretch']);
    const comment = redditComment({ ...facts, processing: 'WBPP (ESD)\n- SPCC\nGHS stretch' });
    expect(comment.endsWith('**Processing**\n\n- WBPP (ESD)\n- SPCC\n- GHS stretch')).toBe(true);
  });
  it('keeps the placeholder when there are no notes', () => {
    expect(redditComment({ ...facts, processing: ' \n ' })).toMatch(/- \[Describe your processing/);
  });
});

describe('astrobinCsv follows AstroBin\'s import rules', () => {
  it('has the header line, no spaces around the commas, number and duration on every line, at most 4 decimals', () => {
    const csv = astrobinCsv([...facts.nights, { date: '2026-12-17', filter: 'D1', frames: 3, exposureSec: 100 }], { D1: '4242' }).trimEnd().split('\n');
    expect(csv[0]).toBe('date,filter,number,duration');
    for (const row of csv.slice(1)) {
      expect(row).not.toMatch(/\s/);
      const [date, filter, number, duration] = row.split(',');
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(filter).toMatch(/^(\d+)?$/);
      expect(number).toMatch(/^[1-9]\d*$/);
      expect(duration).toMatch(/^\d+(\.\d{1,4})?$/);
    }
    expect(csv).toContain('2026-12-17,4242,3,33.3333');
  });
});
