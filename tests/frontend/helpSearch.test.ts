import { describe, expect, it } from 'vitest';
import en from '../../src/locales/en/help.json';
import { HELP_GUIDE_TEXT, NOT_A_GUIDE, helpPassages, searchHelp, type HelpGuideId } from '../../src/lib/helpSearch';

const passages = helpPassages(en);
const titles = Object.fromEntries(Object.keys(HELP_GUIDE_TEXT).map(id => [id, id.replace(/-/g, ' ')])) as Record<HelpGuideId, string>;
const search = (q: string) => searchHelp(passages, titles, q);

describe('Help search', () => {
  it('covers every part of help.json that a guide shows', () => {
    const covered = [...Object.values(HELP_GUIDE_TEXT).flat(), ...NOT_A_GUIDE];
    expect(Object.keys(en).filter(k => !covered.includes(k))).toEqual([]);
    expect(covered.filter(k => !(k in en))).toEqual([]);
  });

  it('puts the guide named after the words first', () => {
    expect(search('stacking')[0].guide).toBe('stacking');
  });

  it('finds a step by its title, and names it', () => {
    expect(search('dew heater')[0]).toMatchObject({ guide: 'control-setup', heading: 'Dew heater.' });
  });

  it('finds a word that is only in the text, and shows it in the snippet', () => {
    const hit = search('192.168.88.1')[0];
    expect(hit.snippet).toContain('192.168.88.1');
    expect(hit.text).not.toMatch(/<\d>/);
  });

  it('gives each guide once, needs every word, and ignores accents and case', () => {
    const guides = search('telescope').map(h => h.guide);
    expect(new Set(guides).size).toBe(guides.length);
    expect(search('telescope zzzznothing')).toEqual([]);
    expect(search('TÉLESCOPE').map(h => h.guide)).toEqual(guides);
    expect(search('  ')).toEqual([]);
  });
});
