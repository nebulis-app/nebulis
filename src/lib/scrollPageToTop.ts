/** Jump, never glide: a smooth scroll back over thousands of pictures is slow and dizzying. */
export function scrollPageToTop(): void {
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
}
