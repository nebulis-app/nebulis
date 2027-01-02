import { describe, it, expect } from 'vitest';
import { formatAlert, _alertStringsForTests, type AlertFormatOptions } from '../../server/lib/alerts/messages';
import { ALERT_LANGUAGES, type AlertEvent } from '../../server/lib/alerts/types';

/** 18:00 on December 31 in New York. */
const AT = '2026-12-31T23:00:00.000Z';
const TZ = 'America/New_York';
const site = { siteName: 'Backyard', night: '2026-12-31', timeZone: TZ };
const ev = <T extends AlertEvent['type']>(type: T, data: object, occurredAt = AT) => ({ type, occurredAt, data }) as unknown as AlertEvent;

const clear = {
  ...site, clearHours: 8.5, darkHours: 11, longestStart: '2027-01-01T02:00:00Z', longestEnd: '2027-01-01T10:27:00Z', maxCloudCover: 30, seeing: 4,
  moonIllumination: 46, moonDownHours: 3, moonRise: '2027-01-01T05:27:00Z', moonSet: null,
};
const dew = { ...site, level: 'likely', from: '2027-01-01T04:00:00Z', lowTempC: -2, leadMinutes: 60 };
const goal = { filter: null, goalSec: 36_000, exposureSec: 28_800, leftSec: 7200, objectId: 'M42', objectName: 'M42', clearHours: 6 };
const darks = {
  kind: 'dark', camera: 'ZWO ASI2600MM Pro', telescope: null, binning: 1, exposureSec: 300, gain: 100, offset: 50, sensorTempC: -10, filter: null,
  cameraAngleDeg: null, objects: ['NGC 7000', 'IC 5070'],
};
const pass = {
  siteName: 'Backyard', timeZone: TZ, start: '2026-12-31T23:42:00Z', peak: '2026-12-31T23:45:00Z', end: '2026-12-31T23:48:00Z', startAz: 225, peakAz: 135,
  endAz: 45, maxAlt: 64, magnitude: -3.4, endsInShadow: true, leadMinutes: 10, staleDays: null,
};
const transit = {
  siteName: 'Backyard', timeZone: TZ, body: 'moon', time: '2027-01-01T21:14:56.0Z', durationSec: 0.8, distanceKm: 9.3, bearingDeg: 90, siteInBand: false,
  bandHalfWidthKm: 3.2, stage: 'day', tleAgeHours: 6,
};
const final = { ...transit, stage: 'final' };
const finalAt = '2027-01-01T19:15:00.000Z';
const watch = {
  kind: 'problem', problem: 'soft', objectId: 'M42', objectName: 'M42', night: '2026-12-31', window: 10, count: 8, filter: null,
  lastFrame: 'Light_M 42_20.0s.fit', value: 4.6, typical: 3.1, unit: 'arcsec',
};
const back = { ...watch, kind: 'recovered', count: 0, value: null, typical: null, unit: null };
const asiair = {
  kind: 'problem', trouble: 'guiding', telescopeId: 'a', telescopeName: 'ASIAIR', night: '2026-12-31', target: 'NGC 7000', guiderState: 'LostLock', minutes: 4,
  losses: null, hfd: null, firstHfd: null,
};
const imp = (newFiles: number, names: string[], error: string | null = null) => ({
  source: 'telescope', telescopeName: 'Seestar', newFiles, objects: names.map(n => ({ objectId: n, name: n, isNew: false })), sessions: [], manual: false, error,
});
const dropping = { telescopeName: 'Seestar', target: 'M42', dropped: 46, total: 98, percent: 47, dawn: false };
const cloudy = { telescopeName: 'Seestar', siteName: 'Backyard', percent: 85, from: '2027-01-01T06:00:00Z', timeZone: TZ, target: 'M42' };
const LATE = '2027-01-01T04:50:00.000Z';
const HOUR = 3600;
const reached = (filters: object[], complete: boolean) => ({ objectId: 'M42', objectName: 'M42', filters, complete });
const ten = { filter: null, goalSec: 10 * HOUR, exposureSec: 10 * HOUR };

/** [what, event, title, body lines] in English, distances in miles and temperatures in Fahrenheit. */
const ENGLISH: [string, AlertEvent, string, string[]][] = [
  ['clear night', ev('night.clear', clear), 'Clear from 21:00 to 05:27', ['Moon 46%, rises 00:27. Poor seeing.']],
  ['clear night, no seeing', ev('night.clear', { ...clear, seeing: null }), 'Clear from 21:00 to 05:27', ['Moon 46%, rises 00:27.']],
  ['dew, planned', ev('night.dew', dew), 'Dew likely from 23:00', ['Low of 28°F. Turn on your dew heater.']],
  ['dew, heater off', ev('night.dew', { ...dew, level: 'possible', heaterOffOn: 'Seestar' }), 'Dew possible from 23:00', ["Low of 28°F. Seestar's dew heater is off."]],
  ['dew, no low', ev('night.dew', { ...dew, lowTempC: null }), 'Dew likely from 23:00', ['Turn on your dew heater.']],
  ['one goal close', ev('goal.close', { ...site, goals: [goal] }), 'Finish M42 tonight?', ['2 h left to shoot, and 6 h of clear sky while it is up.']],
  ['one goal close, filter', ev('goal.close', { ...site, goals: [{ ...goal, filter: 'Ha' }] }), 'Finish M42 tonight?', ['2 h of Ha left to shoot, and 6 h of clear sky while it is up.']],
  ['two goals close', ev('goal.close', { ...site, goals: [goal, { ...goal, objectName: 'M31' }] }), '2 goals within reach tonight', ['M42: 2 h left, 6 h clear tonight', 'M31: 2 h left, 6 h clear tonight']],
  ['darks missing', ev('calibration.missing', { ...site, sets: [darks] }), 'No matching darks for tonight', ['Shoot 300 s, gain 100, offset 50, −10 °C on the ZWO ASI2600MM Pro, for NGC 7000, IC 5070.']],
  ['flats missing', ev('calibration.missing', { ...site, sets: [{ ...darks, kind: 'flat', camera: null, filter: 'Ha', cameraAngleDeg: 45, objects: ['M42'] }] }), 'No matching flats for tonight', ['Shoot Ha, 45°, for M42.']],
  ['several sets missing', ev('calibration.missing', { ...site, sets: [darks, { ...darks, exposureSec: 60, objects: ['M42'] }] }), 'Calibration missing for tonight', ['Darks: 300 s, gain 100, offset 50, −10 °C, ZWO ASI2600MM Pro (for NGC 7000, IC 5070)', 'Darks: 60 s, gain 100, offset 50, −10 °C, ZWO ASI2600MM Pro (for M42)']],
  ['ISS pass', ev('iss.pass', pass), 'ISS visible at 18:42', ['Look SW. Highest at 18:45, 64° up in the SE.']],
  ['ISS pass, old orbit', ev('iss.pass', { ...pass, staleDays: 4 }), 'ISS visible at 18:42', ['Look SW. Highest at 18:45, 64° up in the SE.', 'Orbit data 4 days old: times may be minutes off.']],
  ['transit tomorrow', ev('iss.transit', transit), 'ISS crosses the Moon tomorrow', ['16:14 for 0.8 s, best seen 5.8 mi E of you. Exact time comes 2 h before.']],
  ['transit today', ev('iss.transit', { ...transit, body: 'sun', siteInBand: true }, '2027-01-01T13:00:00Z'), 'ISS crosses the Sun today', ['Use a solar filter. 16:14 for 0.8 s, you are in the right place. Exact time comes 2 h before.']],
  ['transit soon', ev('iss.transit', final, finalAt), 'ISS crosses the Moon at 16:14:56', ['Lasts 0.8 s, best seen 5.8 mi E of you.']],
  ['transit of the Sun soon', ev('iss.transit', { ...final, body: 'sun', siteInBand: true }, finalAt), 'ISS crosses the Sun at 16:14:56', ['Use a solar filter. Lasts 0.8 s, you are in the right place.']],
  ['soft', ev('night.watchdog', watch), 'M42 is out of focus', ['8 of the last 10 frames are soft: stars 4.6″, up from 3.1″. Check the focus.']],
  ['soft, unmeasured', ev('night.watchdog', { ...watch, value: null, typical: null, unit: null }), 'M42 is out of focus', ['8 of the last 10 frames are soft. Check the focus.']],
  ['clouds seen', ev('night.watchdog', { ...watch, problem: 'clouds', value: 45, typical: null, unit: 'percent' }), 'Clouds over M42', ['8 of the last 10 frames show clouds: 45% fewer stars.']],
  ['trailing', ev('night.watchdog', { ...watch, problem: 'trails', value: 1.6, typical: null, unit: 'ratio' }), "M42's stars are trailing", ['8 of the last 10 frames show it. Check the guiding and the mount.']],
  ['dew spots', ev('night.watchdog', { ...watch, problem: 'spots', value: 3, typical: null, unit: 'count' }), 'Dew spots on M42', ['8 of the last 10 frames show them. Check the dew heater.']],
  ['sharp again', ev('night.watchdog', back), 'M42 is sharp again', ['The last 10 frames are good.']],
  ['sky clear again', ev('night.watchdog', { ...back, problem: 'clouds' }), 'The sky over M42 is clear again', ['The last 10 frames are good.']],
  ['round again', ev('night.watchdog', { ...back, problem: 'trails' }), "M42's stars are round again", ['The last 10 frames are good.']],
  ['spots gone', ev('night.watchdog', { ...back, problem: 'spots' }), 'The dew spots on M42 are gone', ['The last 10 frames are good.']],
  ['guiding out', ev('asiair.trouble', asiair), 'Guiding lost on NGC 7000', ['No guiding for 4 min, still taking frames. Check for clouds, the guide star and the mount.']],
  ['guide star lost', ev('asiair.trouble', { ...asiair, target: null, minutes: null, losses: 5 }), 'Guiding lost on ASIAIR', ['Guide star lost 5 times in 10 min. Check for clouds, the guide star and the mount.']],
  ['autofocus failed', ev('asiair.trouble', { ...asiair, trouble: 'autofocus' }), 'Autofocus failed on NGC 7000', ['Frames may be soft until the next one works.']],
  ['focus drifting', ev('asiair.trouble', { ...asiair, trouble: 'focusDrift', hfd: 3.1, firstHfd: 2.4 }), 'Focus is drifting on NGC 7000', ['Star size 3.10, was 2.40 at the first autofocus. Check for dew and a slipping focuser.']],
  ['guiding back', ev('asiair.trouble', { ...asiair, kind: 'recovered' }), 'Guiding again on NGC 7000', ['ASIAIR']],
  ['autofocus back', ev('asiair.trouble', { ...asiair, kind: 'recovered', trouble: 'autofocus' }), 'Autofocus works again on NGC 7000', ['ASIAIR']],
  ['focus back', ev('asiair.trouble', { ...asiair, kind: 'recovered', trouble: 'focusDrift' }), 'Focus is back on NGC 7000', ['ASIAIR']],
  ['stopped', ev('imaging.stalled', { telescopeName: 'Seestar', target: 'M42', minutes: 12, frames: 214, timeZone: TZ }, LATE), 'M42 stopped at 23:38', ['214 frames tonight. Could be clouds, lost tracking, or its app was closed.']],
  ['stopped, no zone or frames', ev('imaging.stalled', { telescopeName: 'Seestar', target: 'M42', minutes: 12, frames: 0 }, LATE), 'M42 stopped', ['Could be clouds, lost tracking, or its app was closed.']],
  ['dropping', ev('frames.dropping', dropping), "Losing 47% of M42's frames", ['46 of 98 dropped. Check focus, tracking and clouds.']],
  ['dropping, no target', ev('frames.dropping', { ...dropping, target: null }), "Losing 47% of Seestar's frames", ['46 of 98 dropped. Check focus, tracking and clouds.']],
  ['dropping at dawn', ev('frames.dropping', { ...dropping, dawn: true }), "It's getting light. Stop M42?", ['46 of 98 frames dropped. Nothing is wrong with the telescope.']],
  ['clouds coming', ev('clouds.arriving', cloudy), 'Clouds expected at 01:00', ['85% cover forecast. Seestar is still imaging M42.']],
  ['clouds coming, no target', ev('clouds.arriving', { ...cloudy, target: null }), 'Clouds expected at 01:00', ['85% cover forecast. Seestar is still imaging.']],
  ['storage', ev('storage.low', { telescopeName: 'Seestar', minutes: 9, freeGb: 0.4, timeZone: TZ }, '2027-01-01T04:41:00Z'), 'Seestar is full at about 23:50', ['0.4 GB left. After that, frames are not saved.']],
  ['storage, no zone', ev('storage.low', { telescopeName: 'Seestar', minutes: 9, freeGb: 0.4 }), 'Seestar is almost full', ['0.4 GB left. After that, frames are not saved.']],
  ['battery', ev('battery.low', { telescopeName: 'Seestar', percent: 18, minutesLeft: 50, timeZone: TZ }, LATE), 'Seestar battery at 18%', ['Not charging. Lasts until about 00:40.']],
  ['battery, no estimate', ev('battery.low', { telescopeName: 'Seestar', percent: 18, minutesLeft: null, timeZone: TZ }), 'Seestar battery at 18%', ['Not charging.']],
  ['goal reached', ev('goal.reached', reached([ten], true)), 'M42 reached its 10 h goal', ['Every goal for M42 is done.']],
  ['filter goal reached', ev('goal.reached', reached([{ ...ten, filter: 'Ha' }], false)), 'M42 reached its 10 h Ha goal', ['Its other goals are still open.']],
  ['two goals reached', ev('goal.reached', reached([{ ...ten, filter: 'Ha' }, { ...ten, filter: 'OIII' }], true)), 'M42 reached 2 goals', ['10 h Ha reached', '10 h OIII reached', 'Every goal for M42 is done.']],
  ['poor night', ev('night.poor', { objectId: 'M42', objectName: 'M42', night: '2026-12-30', frames: 412, keptPercent: 48, score: 41, usualKeptPercent: 86, usualScore: 72, otherNights: 5 }), 'M42 had a poor night', ['48% of 412 frames kept on December 30, usually 86%.']],
  ['import of one file', ev('import.finished', imp(1, ['M31'])), 'M31: 1 new file', ['From Seestar.']],
  ['import of one object', ev('import.finished', imp(480, ['M31'])), 'M31: 480 new files', ['From Seestar.']],
  ['import of several', ev('import.finished', imp(612, ['M31', 'M42', 'M81'])), '3 objects added', ['M31, M42, M81. 612 new files from Seestar.']],
  ['import of no object', ev('import.finished', imp(12, [])), '12 new files from Seestar', ['Open the library to see them.']],
  ['failed import', ev('import.failed', imp(0, [], 'Seestar: Seestar refused the login.')), "Couldn't import from Seestar", ['Seestar refused the login.']],
  ['update', ev('update.available', { currentVersion: '2.3.0', latestVersion: '2.4.0', notesUrl: null }), 'Nebulis 2.4.0 is available', ['Your server runs 2.3.0.']],
  ['test on a channel', ev('test', {}), 'Alerts are working', ['This channel will get the alerts you choose in Settings.']],
];
const US: AlertFormatOptions = { temperatureUnit: 'fahrenheit', distanceUnit: 'mi' };

describe('alert wording', () => {
  it.each(ENGLISH)('says the news in the title: %s', (_what, event, title, body) => {
    const m = formatAlert(event, 'en', US);
    expect([m.title, ...m.body.split('\n')]).toEqual([title, ...body]);
  });

  it('speaks of the phone on a phone', () => {
    expect(formatAlert(ev('test', {}), 'en', { phone: true }).body).toBe('This phone will get the alerts you choose in Settings.');
  });

  it('names the site last, and only when there is more than one', () => {
    for (const event of [ev('night.clear', clear), ev('night.dew', dew), ev('iss.pass', pass), ev('iss.transit', transit), ev('clouds.arriving', cloudy)]) {
      expect(formatAlert(event, 'en', { showSite: true }).body.split('\n').at(-1), event.type).toBe('Backyard');
      const one = formatAlert(event, 'en');
      expect(one.title + one.body, event.type).not.toContain('Backyard');
    }
  });

  describe.each(ALERT_LANGUAGES)('in %s', lang => {
    it.each(ENGLISH)('is short, filled in and never empty: %s', (_what, event) => {
      const m = formatAlert(event, lang, US);
      expect(m.title.length, m.title).toBeLessThanOrEqual(48);
      expect(m.body.trim()).not.toBe('');
      for (const text of [m.title, m.body]) {
        expect(text).not.toMatch(/\{\w+\}|undefined|null/);
        expect(text).not.toMatch(/LostLock|\.fit/);
      }
    });
  });

  it('counts files the way each language does', () => {
    const title = (n: number, lang: 'pl' | 'fr' | 'de') => formatAlert(ev('import.finished', imp(n, ['M31'])), lang).title;
    expect([1, 3, 5, 22].map(n => title(n, 'pl'))).toEqual(['M31: 1 nowy plik', 'M31: 3 nowe pliki', 'M31: 5 nowych plików', 'M31: 22 nowe pliki']);
    expect(title(1, 'fr')).toBe('M31 : 1 nouveau fichier');
    expect(title(1, 'de')).toBe('M31: 1 neue Datei');
  });

  it('has the same words to fill in every language', () => {
    const vars = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map(m => m[1].toLowerCase()))].sort();
    for (const lang of ALERT_LANGUAGES) {
      for (const [key, text] of Object.entries(_alertStringsForTests[lang])) {
        expect(vars(text), `${lang}.${key}`).toEqual(vars(_alertStringsForTests.en[key as keyof typeof _alertStringsForTests.en]));
      }
    }
  });
});
