/**
 * Panel names of a mosaic sent from Nebulis. Each panel is shot as its own telescope target, `<name> r<row>c<column>`,
 * so the telescope files it in a folder of that name. All panels belong to one `<name>_mosaic` object.
 */

// The space before `r` is required: it is what Nebulis writes, and it keeps a name that merely ends this way unmatched.
const PANEL_NAME = /^(.*\S)\s+r[1-9]\d?c[1-9]\d?(?:[_-]subs?)?$/;

/** `NGC 7000_mosaic` for `NGC 7000 r1c2`, or null when the name is not a panel. */
export function nebulisMosaicTarget(folderName: string): string | null {
  const base = PANEL_NAME.exec(folderName.trim())?.[1];
  return base ? `${base.replace(/_mosaic$/i, '')}_mosaic` : null;
}
