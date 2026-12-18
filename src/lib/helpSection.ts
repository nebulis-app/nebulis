/** Which Help guide (`/help?section=`) explains the page at `pathname`, or null for the Help start page.
 *  Used by the header's Help button so it opens the guide for the page you are on. Section ids are the
 *  `SectionId`s in `src/pages/HelpPage.tsx`. */
const HELP_SECTION_BY_PATH: [match: (p: string) => boolean, section: string][] = [
  [p => p === '/', 'home'],
  [p => p.startsWith('/object/'), 'tour-objects'],
  [p => p.startsWith('/library/gallery'), 'tour-gallery'],
  [p => p.startsWith('/library/albums'), 'albums'],
  [p => p.startsWith('/library/books'), 'reports'],
  [p => p === '/library', 'tour-library'],
  [p => p.startsWith('/observations'), 'tour-observations'],
  [p => p.startsWith('/season'), 'season'],
  [p => p.startsWith('/projects'), 'projects'],
  [p => p.startsWith('/edit/'), 'process'],
  [p => p.startsWith('/calibrations'), 'frames'],
  [p => p.startsWith('/backup'), 'importing'],
  [p => p.startsWith('/storage'), 'tour-settings'],
  [p => p.startsWith('/forecast'), 'tour-forecast'],
  [p => p.startsWith('/planner'), 'tour-planner'],
  [p => p.startsWith('/sky'), 'sky-map'],
  [p => p.startsWith('/explore') || p.startsWith('/wishlist'), 'tour-explore'],
  [p => p.startsWith('/catalogs'), 'tour-catalogs'],
  [p => p.startsWith('/settings'), 'tour-settings'],
  [p => p.startsWith('/control') || /^\/telescopes\/[^/]+\/control/.test(p), 'control'],
  [p => /^\/telescopes\/[^/]+\/trends/.test(p), 'rig-trends'],
  [p => p.startsWith('/logbook'), 'logbook'],
];

export function helpSectionForPath(pathname: string): string | null {
  return HELP_SECTION_BY_PATH.find(([match]) => match(pathname))?.[1] ?? null;
}

export function helpLinkForPath(pathname: string): string {
  const section = helpSectionForPath(pathname);
  return section ? `/help?section=${section}` : '/help';
}
