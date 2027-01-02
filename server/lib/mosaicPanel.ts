/**
 * The panel a mosaic frame was shot for, from its name. An ASIAIR mosaic plan names each panel's target
 * `<target>_<row>-<col>` and its frames after it: `Light_M 31_1-2_120.0s_Bin1_None_gain100_20261202-231830_56.1deg_-8.2C_0001.fit`.
 * The panel suffix sits right before the exposure, which is what tells it from a designation with a dash of its own
 * (`Light_M 2-9_120.0s_...` has a space, not an underscore, before it).
 *
 * Only asked of frames filed under a mosaic variant (`isMosaicObjectId`), so an older underscored name such as
 * `Light_M_2-9_120_0s_...` is never read as a panel.
 */
const PANEL_IN_NAME = /_([1-9]\d?)-([1-9]\d?)_\d+(?:[._]\d+)?s_/;

/**
 * A mosaic sent from Nebulis names each panel `<target> r<row>c<column>` (`Light_M42 r1c2_30.0s_IRCUT_...`). Its frames are
 * filed under the plain target, and the name cannot be mistaken for a designation, so it is read for any object.
 */
const NEBULIS_PANEL_IN_NAME = / r([1-9]\d?)c([1-9]\d?)_\d+(?:\.\d+)?s_/;

/**
 * A DWARF numbers the panels of a mosaic, before the exposure and gain: `IC 1805(1)_10s200_Duo-Band_20261105-204157231_19C.fits`.
 * The frame's header is no help: it gives the center of the whole mosaic for every panel. Asked of a mosaic variant only.
 * Another night can number the same places differently, which is for `mosaicLayout.ts` to sort out.
 */
const DWARF_PANEL_IN_NAME = /\(([1-9]\d?)\)_\d+(?:\.\d+)?s\d+_/;

/** `1-2` for a frame of row 1, column 2; null when the name carries no panel. */
export function mosaicPanelOf(fileName: string): string | null {
  const m = PANEL_IN_NAME.exec(fileName);
  return m ? `${Number(m[1])}-${Number(m[2])}` : null;
}

/** Whether an object id is a mosaic variant (`M31_mosaic`), the only objects whose frames are read for a panel. */
export function isMosaicObjectId(objectId: string): boolean {
  return /[_\s]mosai[ck]\d*$/i.test(objectId);
}

/** The number a DWARF gave the panel of a frame filed under `objectId`, or null. */
export function dwarfPanelOf(objectId: string | null | undefined, fileName: string): string | null {
  return objectId && isMosaicObjectId(objectId) ? DWARF_PANEL_IN_NAME.exec(fileName)?.[1] ?? null : null;
}

/** The panel of a frame filed under `objectId`: `row-column`, or a DWARF's number. Null when the frame is not from a mosaic
 *  panel. The Mac app reads the same names (`FrameRanking.mosaicPanel`): change both, or their grades differ. */
export function framePanel(objectId: string | null | undefined, fileName: string): string | null {
  return rowColumnPanel(objectId, fileName) ?? dwarfPanelOf(objectId, fileName);
}

/** The same for a panel named by row and column only. */
export function rowColumnPanel(objectId: string | null | undefined, fileName: string): string | null {
  const own = NEBULIS_PANEL_IN_NAME.exec(fileName);
  if (own) return `${Number(own[1])}-${Number(own[2])}`;
  return objectId && isMosaicObjectId(objectId) ? mosaicPanelOf(fileName) : null;
}

/** Panels in reading order: row by row, then column. A DWARF's, a number alone, come before another telescope's rows. */
export function comparePanels(a: string, b: string): number {
  const lone = Number(a.includes('-')) - Number(b.includes('-'));
  if (lone !== 0) return lone;
  const [ra = 0, ca = 0] = a.split('-').map(Number);
  const [rb = 0, cb = 0] = b.split('-').map(Number);
  return ra - rb || ca - cb;
}
