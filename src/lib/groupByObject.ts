/** Rows grouped by object, in the order each object first appears. */
export function groupByObject<T extends { objectId: string }>(rows: T[]): Array<[string, T[]]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.objectId);
    if (group) group.push(row); else groups.set(row.objectId, [row]);
  }
  return [...groups];
}
