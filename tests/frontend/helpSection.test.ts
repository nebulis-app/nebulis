import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { helpLinkForPath, helpSectionForPath } from '../../src/lib/helpSection';

describe('helpSectionForPath', () => {
  it.each([
    ['/', 'tour-library'],
    ['/object/M31', 'tour-objects'],
    ['/image-gallery', 'tour-gallery'],
    ['/observations/M31/2026-12-01', 'tour-observations'],
    ['/forecast', 'tour-forecast'],
    ['/planner', 'tour-planner'],
    ['/sky', 'sky-map'],
    ['/explore', 'tour-explore'],
    ['/explore/galaxies', 'tour-explore'],
    ['/catalogs/messier', 'tour-catalogs'],
    ['/settings', 'tour-settings'],
    ['/control/abc', 'control'],
    ['/telescopes/abc/trends', 'rig-trends'],
    ['/logbook', 'logbook'],
  ])('%s opens %s', (path, section) => {
    expect(helpSectionForPath(path)).toBe(section);
  });

  it('opens the Help start page where no guide fits', () => {
    expect(helpLinkForPath('/calibrations')).toBe('/help');
    expect(helpLinkForPath('/help')).toBe('/help');
  });

  it('builds the deep link', () => {
    expect(helpLinkForPath('/planner')).toBe('/help?section=tour-planner');
  });

  it('only names sections the Help page has', () => {
    const helpPage = readFileSync('src/pages/HelpPage.tsx', 'utf8');
    const paths = ['/', '/object/x', '/image-gallery', '/observations', '/forecast', '/planner', '/sky', '/explore',
      '/catalogs', '/settings', '/control', '/telescopes/x/trends', '/logbook'];
    for (const p of paths) {
      expect(helpPage).toContain(`{ id: '${helpSectionForPath(p)}'`);
    }
  });
});
