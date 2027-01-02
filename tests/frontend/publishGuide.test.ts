import { describe, expect, it } from 'vitest';
import {
  EMPTY_GEAR, astrobinCsv, filtersWithoutId, isAstrobinImageUrl, keptNights, looksLikeService, processingLines, processingTooShort, redditComment,
  redditSubmitUrl, redditTitle, titleProblems, type AcquisitionDetails, type AcquisitionGroup, type PublishFacts, type PublishNight,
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

describe('astrobinCsv with what Nebulis knows of the nights', () => {
  const group = (over: Partial<AcquisitionGroup>): AcquisitionGroup => ({
    date: '2026-12-15', filter: 'D1', frames: 245, durationSec: 120, gain: 100, binning: 1, sensorTempC: -8.2,
    darks: 25, flats: 100, flatDarks: null, bias: 25, ...over,
  });
  const details: AcquisitionDetails = {
    groups: [group({}), group({ date: '2026-12-16', frames: 80, durationSec: 300 }), group({ date: '2026-12-16', frames: 2 }), group({ date: '2026-12-20' })],
    perNight: { '2026-12-15': { fwhmArcsec: 2.4567, temperatureC: -1.25 }, '2026-12-16': { fwhmArcsec: null, temperatureC: null } },
    bortle: 5,
  };

  it('writes one line per night, filter and exposure of the plan, a night the plan lacks from the integration, with the optional columns that have a value', () => {
    const csv = astrobinCsv(facts.nights, { D1: '4242' }, details).trimEnd().split('\n');
    expect(csv[0]).toBe('date,filter,number,duration,binning,gain,sensorCooling,darks,flats,bias,bortle,meanFwhm,temperature');
    expect(csv.slice(1)).toEqual([
      '2026-12-12,,60,60,,,,,,,5,,',
      '2026-12-15,4242,245,120,1,100,-8,25,100,25,5,2.46,-1.25',
      '2026-12-16,4242,2,120,1,100,-8,25,100,25,5,,',
      '2026-12-16,4242,80,300,1,100,-8,25,100,25,5,,',
    ]);
  });

  it('leaves out a column nobody has, values outside AstroBin\'s bounds, and the calibration of precalibrated lights', () => {
    const bare: AcquisitionDetails = { groups: [group({ gain: null, binning: 5, sensorTempC: null, darks: null, flats: null, bias: null })], perNight: {}, bortle: 12 };
    const csv = astrobinCsv(facts.nights, {}, bare).trimEnd().split('\n');
    expect(csv).toEqual(['date,filter,number,duration', '2026-12-12,,60,60', '2026-12-15,,245,120', '2026-12-16,,24,300']);
  });

  it('falls back to the integration\'s nights without a plan', () => {
    const csv = astrobinCsv(facts.nights, {}, { groups: [], perNight: { '2026-12-12': { fwhmArcsec: 3, temperatureC: 4 } }, bortle: null }).trimEnd().split('\n');
    expect(csv[0]).toBe('date,filter,number,duration,meanFwhm,temperature');
    expect(csv[1]).toBe('2026-12-12,,60,60,3,4');
  });
});

describe('astrobinCsv adds up a night split by panel or camera angle', () => {
  it('writes one line per night, filter and settings', () => {
    const g = (frames: number, flats: number | null): AcquisitionGroup => ({
      date: '2026-12-15', filter: 'D1', frames, durationSec: 120, gain: 100, binning: 1, sensorTempC: -8, darks: 25, flats, flatDarks: null, bias: 25,
    });
    const csv = astrobinCsv(facts.nights.filter(n => n.date === '2026-12-15'), {}, { groups: [g(54, 100), g(137, 80), { ...g(10, 100), gain: 200 }], perNight: {}, bortle: null }).trimEnd().split('\n');
    expect(csv.slice(1)).toEqual(['2026-12-15,,191,120,1,100,-8,25,100,25', '2026-12-15,,10,120,1,200,-8,25,100,25']);
  });
});

describe('keptNights', () => {
  it('counts the frames the plan keeps per night and filter, and keeps a night the plan lacks', () => {
    const g = (date: string, frames: number, durationSec: number): AcquisitionGroup => ({
      date, filter: null, frames, durationSec, gain: null, binning: null, sensorTempC: null, darks: null, flats: null, flatDarks: null, bias: null,
    });
    const nights: PublishNight[] = [
      { date: '2026-12-12', filter: null, frames: 160, exposureSec: 19200 },
      { date: '2026-12-15', filter: null, frames: 245, exposureSec: 29400 },
    ];
    expect(keptNights([g('2026-12-15', 54, 120), g('2026-12-15', 137, 120), g('2026-12-15', 0, 120)], nights)).toEqual([
      { date: '2026-12-12', filter: null, frames: 160, exposureSec: 19200 },
      { date: '2026-12-15', filter: null, frames: 191, exposureSec: 22920 },
    ]);
  });
});

describe('filters named by the gear they are linked to', () => {
  const D1 = 'Askar ColourMagic D1 (Ha+Oiii) Duo Narrow Band 6nm 2"';
  const D2 = 'Askar ColourMagic D2 (Sii+Oiii) Duo Narrow Band 6nm 2"';
  const item = (kind: string, name: string, specs: Record<string, unknown> = {}, archivedAt: string | null = null) =>
    ({ id: name, kind, name, brand: '', model: '', specs, telescopeId: 't1', notes: '', archivedAt, createdAt: '', updatedAt: '' });
  const nights: PublishNight[] = [
    { date: '2026-12-20', filter: 'H', frames: 234, exposureSec: 234 * 180 },
    { date: '2026-12-21', filter: 'SII', frames: 68, exposureSec: 68 * 180 },
  ];
  const sourceWith = (gear: ReturnType<typeof item>[]) => ({
    name: 'Sh2-112', catalogId: '', defaultDates: [], knownDates: true, processing: '', software: '', nights,
    telescopeOf: { '2026-12-20': 't1', '2026-12-21': 't1' },
    telescopes: [{ id: 't1', name: 'Elendil', kind: 'asiair', opticalConfigs: [], activeOpticalConfigId: null }],
    gear,
  }) as never;
  const dates = ['2026-12-20', '2026-12-21'];
  const factsOf = async (source: never): Promise<PublishFacts> => {
    const { gearOf, filterLabelsOf } = await import('../../src/components/lightbox/usePublishFacts');
    return { name: 'Sh2-112', catalogId: '', nights, gear: gearOf(source, dates), filterLabels: filterLabelsOf(source, dates), processing: '', software: '' };
  };

  it('puts the linked gear in the Filters and Subs lines, and keeps the title short', async () => {
    const f = await factsOf(sourceWith([
      item('camera', 'ZWO ASI585MC Air'), item('filter', D1, { frameName: 'H' }), item('filter', D2, { frameName: 'SII' }),
    ]));
    expect(f.gear.filters).toEqual([D1, D2]);
    const comment = redditComment(f);
    expect(comment).toContain(`- Filters: ${D1}, ${D2}`);
    expect(comment).toContain(`- Subs: ${D1}: 234 × 180 s (11h 42m); ${D2}: 68 × 180 s (3h 24m)`);
    const title = redditTitle(f);
    expect(title).toBe('Sh2-112 – Ha+OIII/SII+OIII, 15h 6m');
    expect(titleProblems(title, f)).toEqual([]);
  });

  it('takes the filter linked to a name over one whose name only looks like it', async () => {
    const f = await factsOf(sourceWith([
      item('filter', 'Antlia Ha 3nm'), item('filter', D1, { frameName: 'H' }), item('filter', 'Old H filter', { frameName: 'H' }, '2026-01-01'),
    ]));
    expect(f.filterLabels?.H).toBe(D1);
    expect(f.gear.filters).not.toContain('Antlia Ha 3nm');
    expect(f.gear.filters).not.toContain('Old H filter');
  });

  it('without a link, keeps the loose match and then the name the frames give', async () => {
    const f = await factsOf(sourceWith([item('filter', 'Baader SII 6.5nm'), item('filter', 'ASKAR H')]));
    // "ASKAR H" ends like "H"; nothing ends like "SII" ("Baader SII 6.5nm" does not), so SII stays as the frames say.
    expect(f.gear.filters).toEqual(['ASKAR H', 'SII']);
    expect(redditComment(f)).toContain('- Subs: ASKAR H: 234 × 180 s (11h 42m); SII: 68 × 180 s (3h 24m)');
    expect(redditTitle(f)).toBe('Sh2-112 – H/SII, 15h 6m');
  });

  it('names lines only when the gear says several', async () => {
    const { titleFilterName } = await import('../../src/lib/publishGuide');
    expect(titleFilterName('Ha', 'Antlia Ha 3nm')).toBe('Ha');
    expect(titleFilterName('L')).toBe('L');
    expect(titleFilterName('LP', 'Optolong L-eXtreme 2"')).toBe('LP');
    expect(titleFilterName('H', 'IDAS NBZ H-alpha/OIII')).toBe('Ha+OIII');
  });
});

describe('a remote telescope with only its filters in the gear', () => {
  it('keeps its name as the telescope, and names the filters by their link', async () => {
    const { gearOf, filterLabelsOf } = await import('../../src/components/lightbox/usePublishFacts');
    const item = (name: string, frameName: string) => ({ id: name, kind: 'filter', name, brand: '', model: '', specs: { frameName }, telescopeId: 'tl', notes: '', archivedAt: null, createdAt: '', updatedAt: '' });
    const source = {
      name: 'M16', catalogId: '', defaultDates: [], knownDates: true, processing: '', software: '',
      nights: [{ date: '2020-05-01', filter: 'Ha', frames: 5, exposureSec: 1500 }, { date: '2020-05-01', filter: 'OIII', frames: 5, exposureSec: 1500 }],
      telescopeOf: { '2020-05-01': 'tl' },
      telescopes: [{ id: 'tl', name: 'Telescope.live CHI-1-CCD', kind: 'other', opticalConfigs: [], activeOpticalConfigId: null }],
      gear: [item('Astrodon Ha 5nm', 'Ha'), item('Astrodon OIII 5nm', 'OIII')],
    } as never;
    const gear = gearOf(source, ['2020-05-01']);
    expect(gear.telescope).toEqual(['Telescope.live CHI-1-CCD']);
    expect(gear.filters).toEqual(['Astrodon Ha 5nm', 'Astrodon OIII 5nm']);
    expect(filterLabelsOf(source, ['2020-05-01'])).toEqual({ Ha: 'Astrodon Ha 5nm', OIII: 'Astrodon OIII 5nm' });
  });
});

describe("a filter's AstroBin number saved on its gear", () => {
  it('is read from the gear each frame name stands for, on every rig of the chosen nights', async () => {
    const { astrobinIdsOf, filterGearsOf } = await import('../../src/components/lightbox/usePublishFacts');
    const item = (id: string, telescopeId: string, frameName: string, astrobinId?: unknown) => ({
      id, kind: 'filter', name: `Astrodon ${frameName}`, brand: 'Astrodon', model: '', notes: '', archivedAt: null, createdAt: '', updatedAt: '', telescopeId,
      specs: { frameName, ...(astrobinId === undefined ? {} : { astrobinId }) },
    });
    const source = {
      name: 'M16', catalogId: '', defaultDates: [], knownDates: true, processing: '', software: '',
      nights: [
        { date: '2020-05-01', filter: 'Ha', frames: 5, exposureSec: 1500 },
        { date: '2024-05-18', filter: 'Ha', frames: 5, exposureSec: 1500 },
        { date: '2024-05-18', filter: 'OIII', frames: 5, exposureSec: 1500 },
        { date: '2024-05-18', filter: 'SII', frames: 5, exposureSec: 1500 },
      ],
      telescopeOf: { '2020-05-01': 'ccd', '2024-05-18': 'cmos' },
      telescopes: [],
      gear: [item('ha-ccd', 'ccd', 'Ha'), item('ha-cmos', 'cmos', 'Ha', 4500), item('oiii-cmos', 'cmos', 'OIII', '4497'), item('sii-cmos', 'cmos', 'SII', 0)],
    } as never;
    const dates = ['2020-05-01', '2024-05-18'];
    expect(filterGearsOf(source, dates).get('Ha')?.map(g => g.id)).toEqual(['ha-ccd', 'ha-cmos']);
    // The first of a name's filters with a number gives it; a number kept as text, or zero, is no number.
    expect(astrobinIdsOf(source, dates)).toEqual({ Ha: '4500' });
    expect(astrobinIdsOf(source, ['2020-05-01'])).toEqual({});
  });
});

describe('the address of a Reddit post', () => {
  it('takes a post, a share link and redd.it, and nothing else', async () => {
    const { isRedditPostUrl } = await import('../../src/lib/publishGuide');
    expect(isRedditPostUrl('https://www.reddit.com/r/astrophotography/comments/1abcde/eagle_nebula_m16/')).toBe(true);
    expect(isRedditPostUrl('https://old.reddit.com/r/astrophotography/comments/1abcde')).toBe(true);
    expect(isRedditPostUrl('https://www.reddit.com/r/astrophotography/s/Ab12Cd34')).toBe(true);
    expect(isRedditPostUrl(' https://redd.it/1abcde ')).toBe(true);
    expect(isRedditPostUrl('https://www.reddit.com/r/astrophotography/')).toBe(false);
    expect(isRedditPostUrl('https://www.reddit.com/user/someone/')).toBe(false);
    expect(isRedditPostUrl('http://www.reddit.com/r/astrophotography/comments/1abcde')).toBe(false);
    expect(isRedditPostUrl('https://reddit.com.example.org/r/a/comments/1abcde')).toBe(false);
    expect(isRedditPostUrl('not a url')).toBe(false);
  });
});
