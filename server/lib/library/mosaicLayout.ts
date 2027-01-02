/**
 * Which panel of which mosaic a frame was shot for, so depth can be judged per panel (goalTime.ts, signalToNoise.ts).
 *
 * A panel's key is `<layout>|<panel>`. A layout is one way of dividing the target into panels. Panels are only added up
 * within a layout: a DWARF's panel 1 and a Seestar's `r1c1` are different pieces of the sky.
 *   - ASIAIR plans and mosaics sent from Nebulis name row and column (`rowColumnPanel`). One layout per kind of telescope.
 *   - A DWARF numbers its panels per session, `(1)`, `(2)`, and says where each one points. Sessions whose panels point
 *     at the same places are one layout, whatever the numbers are.
 *
 * Stacking a DWARF's nights together goes by this too (stackPlan.ts). The Nights tab and frame grading go by the panel's name
 * alone (`framePanel`), as the Mac app does.
 */
import db from '../db.js';
import { dwarfPanelOf, rowColumnPanel } from '../mosaicPanel.js';
import { isDwarfMosaicFolder, isDwarfMosaicPanelFolder } from '../walkers/dwarfWalker.js';
import { getCaptureInfoForObject } from './captureInfo.js';
import { getLibraryFilesForObject } from './libraryFiles.js';

const kindsStmt = db.prepare<[], { id: string; kind: string | null }>('SELECT id, kind FROM telescopeProfiles ORDER BY id');

/** Every telescope's kind. Part of what a stored night record depends on. */
export const telescopeKinds = (): [string, string][] => kindsStmt.all().map(t => [t.id, t.kind ?? '']);

/** `(1)` before the settings or the date: `DWARF_RAW_TELE_IC 1805(1)_EXP_10_GAIN_200_...`. */
const DWARF_PANEL_IN_FOLDER = /\((\d{1,2})\)_(?:EXP_\d|\d{4})/i;

interface DwarfPanel { session: string; number: number }

/** The DWARF mosaic session and panel a path lies in, from its folders. */
function dwarfPanelOfPath(relPath: string): DwarfPanel | null {
  const folders = relPath.replace(/\\/g, '/').split('/');
  const at = folders.findIndex(isDwarfMosaicFolder);
  const panel = at < 0 ? undefined : folders[at + 1];
  const number = panel && isDwarfMosaicPanelFolder(panel) ? DWARF_PANEL_IN_FOLDER.exec(panel)?.[1] : undefined;
  return number ? { session: folders[at]!, number: Number(number) } : null;
}

/** Where a panel points, in degrees. */
export interface PanelPosition { number: number; ra: number; dec: number }
export interface PanelSession { session: string; panels: PanelPosition[] }

function degreesApart(a: PanelPosition, b: PanelPosition): number {
  const ra = Math.abs(a.ra - b.ra) % 360;
  return Math.hypot(Math.min(ra, 360 - ra) * Math.cos(((a.dec + b.dec) / 2) * Math.PI / 180), a.dec - b.dec);
}

/** With one panel there is no spacing to measure by. A DWARF's own spacing is several times this. */
const SAME_PLACE_DEG = 0.1;

/**
 * For each session, the layout it belongs to and what its panel numbers are called there. A session joins a layout when
 * every one of its panels lies within a quarter of the panel spacing of a different panel of the layout. A mosaic
 * started again with another size, center or rotation is a layout of its own.
 */
export function layoutsOf(sessions: readonly PanelSession[]): Map<string, { layout: string; numbers: Map<number, number> }> {
  const layouts: PanelSession[] = [];
  const out = new Map<string, { layout: string; numbers: Map<number, number> }>();
  // The fullest first, so a session that was cut short finds the whole mosaic.
  const order = [...sessions].sort((a, b) => b.panels.length - a.panels.length || a.session.localeCompare(b.session));
  for (const s of order) {
    let joined = false;
    for (const layout of layouts) {
      const gaps = layout.panels.flatMap((a, i) => layout.panels.slice(i + 1).map(b => degreesApart(a, b)));
      const near = gaps.length > 0 ? Math.min(...gaps) / 4 : SAME_PLACE_DEG;
      const numbers = new Map(s.panels.flatMap(p => {
        const same = layout.panels.find(q => degreesApart(p, q) < near);
        return same ? [[p.number, same.number] as const] : [];
      }));
      if (numbers.size !== s.panels.length || new Set(numbers.values()).size !== numbers.size) continue;
      out.set(s.session, { layout: layout.session, numbers });
      joined = true;
      break;
    }
    if (joined) continue;
    layouts.push(s);
    out.set(s.session, { layout: s.session, numbers: new Map(s.panels.map(p => [p.number, p.number])) });
  }
  return out;
}

/** Answers, for any file of the object, the panel it belongs to; null when nothing says. */
export function panelKeysOf(objectId: string): (relPath: string, fileName: string) => string | null {
  const kinds = new Map(telescopeKinds());
  const kindOfFile = new Map(getLibraryFilesForObject(objectId).map(r => [r.relPath, r.telescopeId ? kinds.get(r.telescopeId) ?? null : null]));
  const known = new Set([...kindOfFile.values()].filter(k => k !== null));
  // A file that names no telescope was shot with the only kind there is, if there is only one.
  const only = known.size === 1 ? [...known][0]! : '';
  const kindOf = (relPath: string) => kindOfFile.get(relPath) ?? only;

  const sessions = new Map<string, PanelSession & { kind: string }>();
  for (const run of getCaptureInfoForObject(objectId)) {
    const panel = dwarfPanelOfPath(run.sessionFolder);
    if (!panel || run.raHours === null || run.decDeg === null) continue;
    const s = sessions.get(panel.session) ?? { session: panel.session, kind: kindOf(run.sourceRelPath ?? ''), panels: [] };
    s.panels.push({ number: panel.number, ra: run.raHours * 15, dec: run.decDeg });
    sessions.set(panel.session, s);
  }
  const layouts = new Map([...new Set([...sessions.values()].map(s => s.kind))]
    .flatMap(kind => [...layoutsOf([...sessions.values()].filter(s => s.kind === kind))]));

  return (relPath, fileName) => {
    const rowColumn = rowColumnPanel(objectId, fileName);
    if (rowColumn) return `${kindOf(relPath)}|${rowColumn}`;
    const inFolder = dwarfPanelOfPath(relPath);
    const number = inFolder?.number ?? Number(dwarfPanelOf(objectId, fileName) ?? 0);
    if (number === 0) return null;
    const placed = inFolder ? layouts.get(inFolder.session) : undefined;
    const same = placed?.numbers.get(number);
    // With no position on record, the number is all there is to go by.
    return placed && same !== undefined ? `${placed.layout}|${same}` : `${kindOf(relPath)} numbered|${number}`;
  };
}

/** The layout a panel key belongs to. */
export const layoutOfKey = (key: string): string => key.slice(0, Math.max(0, key.lastIndexOf('|')));
