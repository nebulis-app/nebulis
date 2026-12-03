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

/** `1-2` for a frame of row 1, column 2; null when the name carries no panel. */
export function mosaicPanelOf(fileName: string): string | null {
  const m = PANEL_IN_NAME.exec(fileName);
  return m ? `${Number(m[1])}-${Number(m[2])}` : null;
}

/** Whether an object id is a mosaic variant (`M31_mosaic`), the only objects whose frames are read for a panel. */
export function isMosaicObjectId(objectId: string): boolean {
  return /[_\s]mosai[ck]\d*$/i.test(objectId);
}

/** The panel of a frame filed under `objectId`, or null when the object is not a mosaic or the name has none. */
export function framePanel(objectId: string | null | undefined, fileName: string): string | null {
  return objectId && isMosaicObjectId(objectId) ? mosaicPanelOf(fileName) : null;
}

/** Panels in reading order: row by row, then column. */
export function comparePanels(a: string, b: string): number {
  const [ra, ca] = a.split('-').map(Number);
  const [rb, cb] = b.split('-').map(Number);
  return ra - rb || ca - cb;
}
