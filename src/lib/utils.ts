// Decimal (SI, /1000) rather than binary (/1024): this is what macOS Finder
// and Disk Utility use for both disk capacity and file sizes, and has been
// since Snow Leopard. A binary divisor with a decimal-looking "GB"/"MB"
// label reads as a real number but doesn't match what the OS reports for
// the same bytes (e.g. a 245,107,195,904-byte disk shows as "245.11 GB" in
// Disk Utility and would show as "228.27 GB" here under binary math, a
// gap that grows with disk size and looks like a bug even when the byte
// count itself is correct).
const KB = 1000;
const MB = KB * 1000;
const GB = MB * 1000;
const TB = GB * 1000;
const PB = TB * 1000;

export function formatBytes(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${(bytes / KB).toFixed(1)} KB`;
  if (bytes < GB) return `${(bytes / MB).toFixed(1)} MB`;
  if (bytes < TB) return `${(bytes / GB).toFixed(2)} GB`;
  if (bytes < PB) return `${(bytes / TB).toFixed(2)} TB`;
  return `${(bytes / PB).toFixed(2)} PB`;
}

/** Whole-number variant for headline stat tiles, where "222 GB" reads as a
 *  figure and "222.38 GB" reads as a spec sheet. Switches to one decimal at
 *  the TB tier, since "1 TB" vs "4 TB" throws away real information that
 *  "222" vs "223" GB does not. */
export function formatBytesCompact(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  if (bytes < GB) return `${Math.round(bytes / MB)} MB`;
  if (bytes < TB) return `${Math.round(bytes / GB)} GB`;
  return `${(bytes / TB).toFixed(1)} TB`;
}

/** Compile-time exhaustiveness guard for discriminated union switches. */
export function assertNever(x: never): never {
  throw new Error(`Unhandled variant: ${JSON.stringify(x)}`);
}

/** Escape every character that matters in HTML text and in an attribute
 *  (`& < > " '`), so one helper is safe in either position. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c
  ));
}

/**
 * Strip leading zeros from NGC/IC catalog IDs for display:
 * "NGC04884" → "NGC4884", "IC0434" → "IC434". No-op for other identifiers.
 */
export function cleanCatalogId(id: string): string {
  return id.replace(/^(NGC|IC)\s*0*(\d+)/i, (_, prefix, num) => `${prefix.toUpperCase()}${num}`);
}

/**
 * Returns "M81 - Bode's Galaxy" when the display name differs from the catalog
 * id (case-insensitive), or just the catalog id otherwise.
 * Mirrors iOS plannerObjectLabel().
 */
export function formatObjectName(id: string, name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.toLowerCase() === id.toLowerCase()) return id;
  // "Messier 61" is redundant when id is "M61"
  const messierMatch = trimmed.match(/^Messier\s+(\d+)$/i);
  if (messierMatch && id.toUpperCase() === `M${messierMatch[1]}`) return id;
  return `${id} - ${trimmed}`;
}


/**
 * Ink for text sitting on a solid, caller-supplied accent fill.
 *
 * Hero actions take the theme's accent as an inline hex, so the same button
 * is dark ink on bright amber in the dark theme and light ink on burnt amber
 * in the light theme. Hardcoding `text-slate-950` made the light-theme label
 * fail contrast (3.84:1 on `#b45309`); this picks whichever of the two reads.
 * The threshold sits between the two accents the app actually uses, not at a
 * theoretical midpoint.
 */
export function inkOnFill(hex: string): '#0a0e17' | '#ffffff' {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return '#0a0e17';
  const value = parseInt(match[1], 16);
  const channel = (shift: number) => {
    const v = ((value >> shift) & 0xff) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return luminance > 0.22 ? '#0a0e17' : '#ffffff';
}
