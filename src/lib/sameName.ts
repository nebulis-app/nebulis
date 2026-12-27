const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Whether two labels say the same thing apart from spaces and punctuation: "C/2025 R3 (PANSTARRS)" and "C2025R3PANSTARRS",
 *  "My Field" and "MyField". An object's catalog number is not shown beside a name that already says it. */
export function isSameName(a: string | null | undefined, b: string | null | undefined): boolean {
  return letters(a ?? '') === letters(b ?? '');
}
