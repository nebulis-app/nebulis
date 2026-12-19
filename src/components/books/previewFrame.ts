/**
 * The look of one page in the preview, the same for the cover and every other page so one swaps for another without
 * anything moving: the paper's own colors (data-tone), rounded corners and a soft shadow. Its size comes from the box
 * around it (PreviewBox.tsx), so it fills that box.
 */
export const PREVIEW_LOOK =
  'relative block w-full overflow-hidden rounded-lg bg-[var(--paper-bg)] text-[var(--paper-ink)] ' +
  'shadow-[0_24px_60px_-28px_rgba(0,0,0,.9)] ring-1 ring-inset ring-black/10';
