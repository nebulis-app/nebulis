/** Whether a key pressed here belongs to a text field. A slider, a checkbox and a radio button take no text. */
export const isTypingInto = (target: EventTarget | null) =>
  target instanceof HTMLElement && !!target.closest('textarea, select, input:not([type="range"], [type="checkbox"], [type="radio"])');
