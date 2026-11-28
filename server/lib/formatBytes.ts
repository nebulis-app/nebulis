// Decimal (SI, /1000) rather than binary (/1024): matches what Finder and
// Disk Utility report for disk capacity, so this figure lines up with what
// the user sees there for the same bytes. Keep in sync with the client copy
// in src/lib/utils.ts.
const SIZE_KB = 1000;
const SIZE_MB = SIZE_KB * 1000;
const SIZE_GB = SIZE_MB * 1000;
const SIZE_TB = SIZE_GB * 1000;
const SIZE_PB = SIZE_TB * 1000;

export function formatBytes(bytes: number): string {
  if (bytes < SIZE_KB) return `${bytes} B`;
  if (bytes < SIZE_MB) return `${(bytes / SIZE_KB).toFixed(1)} KB`;
  if (bytes < SIZE_GB) return `${(bytes / SIZE_MB).toFixed(1)} MB`;
  if (bytes < SIZE_TB) return `${(bytes / SIZE_GB).toFixed(2)} GB`;
  if (bytes < SIZE_PB) return `${(bytes / SIZE_TB).toFixed(2)} TB`;
  return `${(bytes / SIZE_PB).toFixed(2)} PB`;
}
