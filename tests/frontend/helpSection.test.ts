import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { helpLinkForPath, helpSectionForPath } from '../../src/lib/helpSection';

describe('helpSectionForPath', () => {
  it.each([
    ['/', 'home'],
    ['/object/M31', 'tour-objects'],
    ['/library', 'tour-library'],
    ['/library/gallery', 'tour-gallery'],
    ['/library/albums', 'albums'],
    ['/library/albums/abc', 'albums'],
    ['/library/books/abc', 'reports'],
    ['/season', 'season'],
    ['/projects', 'projects'],
    ['/projects/abc', 'projects'],
    ['/edit/abc', 'process'],
    ['/observations/M31/2026-12-01', 'tour-observations'],
    ['/forecast', 'tour-forecast'],
    ['/planner', 'tour-planner'],
    ['/sky', 'sky-map'],
    ['/explore', 'tour-explore'],
    ['/explore/galaxies', 'tour-explore'],
    ['/catalogs/messier', 'tour-catalogs'],
    ['/settings', 'tour-settings'],
    ['/calibrations', 'frames'],
    ['/backup', 'importing'],
    ['/storage', 'tour-settings'],
    ['/control/abc', 'control'],
    ['/telescopes/abc/trends', 'rig-trends'],
    ['/logbook', 'logbook'],
  ])('%s opens %s', (path, section) => {
    expect(helpSectionForPath(path)).toBe(section);
  });

  it('opens the Help start page where no guide fits', () => {
    expect(helpLinkForPath('/help')).toBe('/help');
    expect(helpLinkForPath('/link')).toBe('/help');
  });

  it('builds the deep link', () => {
    expect(helpLinkForPath('/planner')).toBe('/help?section=tour-planner');
  });

  it('only names sections the Help page has', () => {
    const helpPage = readFileSync('src/pages/HelpPage.tsx', 'utf8');
    const paths = ['/', '/object/x', '/library', '/library/gallery', '/library/albums', '/library/books/x', '/season', '/projects',
      '/edit/x', '/observations', '/forecast', '/planner', '/sky', '/explore', '/catalogs', '/settings', '/calibrations',
      '/backup', '/storage', '/control', '/telescopes/x/trends', '/logbook'];
    for (const p of paths) {
      expect(helpPage).toContain(`{ id: '${helpSectionForPath(p)}'`);
    }
  });
});
