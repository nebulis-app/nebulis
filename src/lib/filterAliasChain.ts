/**
 * Filter aliases apply one step only: with "Duo-Band → HO" and "HO → Ha+OIII", files named Duo-Band count as HO,
 * not Ha+OIII. This finds, for an alias row, the alias its "count as" name is itself, so the editor can say so.
 * Names compare as the server compares them: spaces collapsed, case ignored.
 */
export interface AliasRow {
  alias: string;
  canonical: string;
}

function key(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The row whose alias is `rows[index]`'s "count as" name, or null. A row that maps to itself is not a chain. */
export function chainedAlias(rows: readonly AliasRow[], index: number): AliasRow | null {
  const row = rows[index];
  if (!row) return null;
  const target = key(row.canonical);
  if (!target || target === key(row.alias)) return null;
  for (let j = 0; j < rows.length; j++) {
    if (j === index) continue;
    const other = rows[j];
    if (key(other.alias) === target && other.canonical.trim() && key(other.canonical) !== target) return other;
  }
  return null;
}
