/**
 * The DWARF's built-in filters under the names current firmware gives them.
 *
 * DWARF 3 firmware up to 2026 named its Hα + OIII filter "Duo-Band" (and its
 * schedule protocol "Duo-Band Filter"); later firmware names it "HO", in the
 * sub's file name, its FITS FILTER card and the session's shotsInfo.json
 * alike. Old and new nights of one object are one filter, so frames read from
 * a DWARF take the current name.
 *
 * Applied only where the frame is known to come from a DWARF (its file-name
 * format, its sidecar, or TELESCOP/INSTRUME in its header): other makers sell
 * filters called "Duo-Band" too (ZWO's), and those keep their name.
 */

/** Old name → current one, matched on a key with case, spaces, hyphens and underscores removed. */
const RENAMED: Record<string, string> = {
  duoband: 'HO',
  duobandfilter: 'HO',
};

/** A DWARF filter name as current firmware writes it; anything else unchanged. */
export function dwarfFilterName(raw: string): string;
export function dwarfFilterName(raw: string | null): string | null;
export function dwarfFilterName(raw: string | undefined): string | undefined;
export function dwarfFilterName(raw: string | null | undefined): string | null | undefined {
  if (raw === null || raw === undefined) return raw;
  return RENAMED[raw.toLowerCase().replace(/[\s\-_]+/g, '')] ?? raw;
}

/** Old names `dwarfFilterName` renames, as written, for one-off database fixes. */
export const DWARF_RENAMED_FILTERS: readonly string[] = ['Duo-Band', 'Duo-Band Filter'];

/** True when a FITS header says the frame was taken by a DWARF (TELESCOP / INSTRUME "DWARF 3", "DWARF II", ...). */
export function isDwarfHeader(values: Readonly<Record<string, unknown>>): boolean {
  return ['TELESCOP', 'INSTRUME'].some(k => /^\s*dwarf/i.test(String(values[k] ?? '')));
}

/**
 * A DWARF's model as current firmware names it in TELESCOP / INSTRUME: older DWARF 3 firmware wrote `DWARFIII`, current
 * firmware `DWARF 3`, and the DWARF II likewise. One telescope is one rig and one camera whatever firmware shot a frame,
 * so its darks serve its lights across a firmware update (nebulis-app/nebulis#153). Any other name is returned as is.
 */
export function dwarfDeviceName(raw: string): string;
export function dwarfDeviceName(raw: string | null): string | null;
export function dwarfDeviceName(raw: string | null): string | null {
  if (raw === null) return raw;
  const m = /^\s*dwarf\s*[-_]?\s*(iii|ii|3|2)(?![a-z0-9])/i.exec(raw);
  if (!m) return raw;
  const model = /^(iii|3)$/i.test(m[1]) ? 'DWARF 3' : 'DWARF 2';
  return (model + raw.slice(m[0].length)).trim();
}
