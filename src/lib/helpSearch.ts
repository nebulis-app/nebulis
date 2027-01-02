import { foldText } from './goTo';

/** The parts of help.json each guide shows. The page's own texts and the dialogs opened from elsewhere are listed in
 *  `NOT_A_GUIDE`; a test fails when a part of help.json is in neither, so a new guide cannot be missing from the search. */
export const HELP_GUIDE_TEXT = {
  'what-is-nebulis': ['whatIsNebulis'],
  'quick-answers': ['quickAnswers'],
  'getting-started': ['gettingStarted'],
  home: ['home'],
  tour: ['tour'],
  'tour-library': ['tourLibrary'],
  'tour-objects': ['tourObjects'],
  'tour-gallery': ['tourGallery'],
  'tour-observations': ['tourObservations'],
  'tour-forecast': ['tourForecast'],
  darkness: ['darkness'],
  'tour-planner': ['tourPlanner'],
  'tour-explore': ['tourExplore'],
  'tour-catalogs': ['tourCatalogs'],
  'tour-settings': ['tourSettings'],
  projects: ['projects'],
  process: ['process'],
  stacking: ['stacking'],
  frames: ['frames'],
  integration: ['integration'],
  albums: ['albums'],
  sharing: ['sharing'],
  annotate: ['annotate'],
  control: ['control'],
  'control-setup': ['controlSetup'],
  'dwarf-plan': ['dwarfPlan'],
  'asiair-night': ['asiairNight'],
  'rig-trends': ['rigTrends'],
  'sky-map': ['skyMap'],
  logbook: ['logbook'],
  reports: ['reports'],
  season: ['season'],
  telescopes: ['telescopes', 'connectionMethodTabs'],
  'rig-setup': ['rigSetup'],
  'custom-smb': ['customSmb'],
  importing: ['importing'],
  uploading: ['uploading'],
  'manual-import': ['manualImport', 'giveAccess', 'serviceAccountTabs'],
  'linked-folders': ['linkedFolders', 'linkedFoldersManage'],
  archive: ['archive', 'archiveManage', 'archiveRestore'],
  backup: ['backup'],
  'mobile-devices': ['mobileDevices'],
  'single-sign-on': ['sso'],
  alerts: ['alerts'],
  pixinsight: ['pixinsight'],
  plugins: ['plugins'],
  troubleshooting: ['troubleshooting'],
} as const satisfies Record<string, readonly string[]>;

export type HelpGuideId = keyof typeof HELP_GUIDE_TEXT;

export const NOT_A_GUIDE = ['page', 'rail', 'nav', 'mobileAppsPromo', 'whatsNewV20', 'whatsNewV22', 'whatsNewV23', 'whatsNewV24'];

export interface HelpPassage {
  guide: HelpGuideId;
  /** The step, question or term it sits under, or '' for a guide's own lead and notes. */
  heading: string;
  text: string;
  /** Both, folded for comparing. */
  foldedHeading: string;
  folded: string;
}

export interface HelpHit {
  guide: HelpGuideId;
  heading: string;
  /** The words around the match. */
  snippet: string;
  /** The passage as the page shows it, to scroll to. */
  text: string;
}

type Tree = { [key: string]: string | Tree };
const plain = (s: string) => s.replace(/<\/?\d+\s*\/?>/g, '').replace(/\{\{.*?\}\}/g, '').replace(/\s+/g, ' ').trim();

/** Words on or about a screenshot are not the guide's own. */
const PICTURE_TEXT = /(?:Alt[AB]?|Caption[AB]?)$|^caption/;
/** "step2Body" is explained by "step2Title", "dwarfDef" by "dwarfTerm", "a" by "q". */
function headingFor(key: string, tree: Tree): string {
  const pairs: [RegExp, string][] = [[/Body$/, 'Title'], [/Def$/, 'Term']];
  for (const [ending, title] of pairs) {
    const value = ending.test(key) ? tree[key.replace(ending, title)] : undefined;
    if (typeof value === 'string') return plain(value);
  }
  return key === 'a' && typeof tree.q === 'string' ? plain(tree.q) : '';
}

/** Every passage of every guide, from the help texts of the language in use. */
export function helpPassages(help: Tree): HelpPassage[] {
  const out: HelpPassage[] = [];
  const read = (guide: HelpGuideId, tree: Tree) => {
    for (const [key, value] of Object.entries(tree)) {
      if (typeof value !== 'string') { read(guide, value); continue; }
      if (PICTURE_TEXT.test(key)) continue;
      const text = plain(value);
      const heading = headingFor(key, tree);
      if (text) out.push({ guide, heading, text, foldedHeading: foldText(heading), folded: foldText(text) });
    }
  };
  for (const guide of Object.keys(HELP_GUIDE_TEXT) as HelpGuideId[]) {
    for (const part of HELP_GUIDE_TEXT[guide]) {
      const tree = help[part];
      if (tree && typeof tree !== 'string') read(guide, tree);
    }
  }
  return out;
}

const SNIPPET = 110;
function snippetOf(passage: HelpPassage, words: string[]): string {
  if (passage.text.length <= SNIPPET) return passage.text;
  const found = words.map(w => passage.folded.indexOf(w)).filter(i => i >= 0);
  const at = found.length > 0 ? Math.min(...found) : 0;
  // Start on a word, a little before the match.
  const from = at < 40 ? 0 : passage.text.indexOf(' ', at - 40) + 1;
  const cut = passage.text.slice(from, from + SNIPPET);
  const to = from + SNIPPET < passage.text.length ? cut.lastIndexOf(' ') : cut.length;
  return `${from > 0 ? '…' : ''}${cut.slice(0, to > 0 ? to : cut.length)}${from + to < passage.text.length ? '…' : ''}`;
}

/**
 * Guides that mention every word typed, one hit each, at the passage that matches best: the guide's name first, then a
 * step or question, then one passage holding every word, then a guide that has them in different places.
 */
export function searchHelp(passages: HelpPassage[], titles: Record<HelpGuideId, string>, query: string, limit = 8): HelpHit[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const all = (s: string) => words.every(w => s.includes(w));
  const byGuide = new Map<HelpGuideId, HelpPassage[]>();
  for (const p of passages) byGuide.set(p.guide, [...(byGuide.get(p.guide) ?? []), p]);

  const hits: { rank: number; hit: HelpHit }[] = [];
  for (const [guide, list] of byGuide) {
    const title = foldText(titles[guide]);
    if (!all([title, ...list.map(p => p.folded)].join(' '))) continue;
    const heading = list.find(p => p.heading && all(p.foldedHeading));
    const passage = list.find(p => all(`${p.foldedHeading} ${p.folded}`));
    const best = heading ?? passage ?? list.find(p => words.some(w => p.folded.includes(w))) ?? list[0];
    const rank = title.startsWith(words.join(' ')) ? 0 : all(title) ? 1 : heading ? 2 : passage ? 3 : 4;
    hits.push({ rank, hit: { guide, heading: best.heading, snippet: snippetOf(best, words), text: best.text } });
  }
  return hits.sort((a, b) => a.rank - b.rank).slice(0, limit).map(h => h.hit);
}
