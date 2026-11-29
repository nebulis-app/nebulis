/**
 * The one HTML escaper for server-rendered pages.
 *
 * It covers all five characters that matter in text and in attributes
 * (`& < > " '`), so a value is safe whether it lands between tags or inside a
 * single- or double-quoted attribute. Four hand-written copies had drifted here
 * before: two skipped the apostrophe, which is only harmless while no attribute
 * uses single quotes.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c
  ));
}
