import { useEffect, useRef } from 'react';

interface LightboxKeyActions {
  onPrev: () => void;
  onNext: () => void;
  onFirst: () => void;
  onLast: () => void;
  onClose: () => void;
  onFit: () => void;
  onActualSize: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onRotate?: () => void;
  onDownload?: () => void;
  onDelete?: () => void;
  onToggleFavorite?: () => void;
  /** Open the image editor on the picture. */
  onEdit?: () => void;
  /**
   * Keep / reject the frame on screen. Only set where the viewer is reviewing a night's frames.
   * `stay` is true when Shift was held: the default moves on to the next frame, because the point
   * of opening the viewer is to work through the queue, and Shift is there for the one frame that
   * needs a second look.
   */
  onKeep?: (stay: boolean) => void;
  onReject?: (stay: boolean) => void;
  /** Put the last decision back. */
  onUndo?: () => void;
  /** Show or hide the shortcut card. */
  onHelp?: () => void;
  /**
   * Suspends every shortcut. Set while a nested dialog is open (a delete
   * confirmation, the FITS header modal) so Escape dismisses that dialog
   * instead of tearing down the whole viewer underneath it.
   */
  suspended?: boolean;
}

/**
 * True when the event should be left to the focused control.
 *
 * The FITS stretch slider is a `<input type="range">`: arrow keys are its only
 * keyboard interface. A viewer-level handler that calls `preventDefault` on
 * every arrow key makes the slider impossible to operate with the keyboard,
 * which is what the previous implementation did.
 */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function useLightboxKeys(actions: LightboxKeyActions, enabled = true) {
  // Held in a ref so the listener is bound once and never restarts as the
  // parent re-renders with fresh callbacks. Written in an effect rather than
  // during render: a keydown can only arrive after commit, so the ref is
  // always current by the time the listener reads it.
  const ref = useRef(actions);
  useEffect(() => { ref.current = actions; });

  useEffect(() => {
    if (!enabled) return;
    const handle = (e: KeyboardEvent) => {
      const a = ref.current;
      if (a.suspended) return;
      // The image editor opens over the viewer and has its own shortcuts (Escape closes only the editor).
      if (document.querySelector('[data-image-editor]')) return;
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // A focused button or link owns Space: Space is how it is activated from the keyboard, and
      // paging under it would take that away. Nothing else in the viewer takes focus on open.
      const onControl = e.target instanceof HTMLElement
        && !!e.target.closest('button, a[href], [role="button"], [role="menuitem"], summary');

      switch (e.key) {
        case 'ArrowLeft': e.preventDefault(); a.onPrev(); break;
        case 'ArrowRight': e.preventDefault(); a.onNext(); break;
        case 'Home': e.preventDefault(); a.onFirst(); break;
        case 'End': e.preventDefault(); a.onLast(); break;
        case 'Escape': e.preventDefault(); a.onClose(); break;
        case 'f': case 'F': e.preventDefault(); a.onFit(); break;
        case '1': e.preventDefault(); a.onActualSize(); break;
        case '+': case '=': e.preventDefault(); a.onZoomIn(); break;
        case '-': case '_': e.preventDefault(); a.onZoomOut(); break;
        case 'r': case 'R':
          if (a.onRotate) { e.preventDefault(); a.onRotate(); }
          break;
        case 'd': case 'D':
          if (a.onDownload) { e.preventDefault(); a.onDownload(); }
          break;
        case 'e': case 'E':
          if (a.onEdit) { e.preventDefault(); a.onEdit(); }
          break;
        case 'Delete': case 'Backspace':
          if (a.onDelete) { e.preventDefault(); a.onDelete(); }
          break;
        case 'k': case 'K':
          // A held key must not decide frame after frame, and one undo cannot put a night back.
          if (a.onKeep && !e.repeat) { e.preventDefault(); a.onKeep(e.shiftKey); }
          break;
        case 'x': case 'X':
          if (a.onReject && !e.repeat) { e.preventDefault(); a.onReject(e.shiftKey); }
          break;
        case 'z': case 'Z':
          if (a.onUndo && !e.repeat) { e.preventDefault(); a.onUndo(); }
          break;
        case ' ':
          // Space is "next", the key a person reaches for while paging, unless something focusable
          // is under it: then it belongs to that control.
          if (onControl) return;
          e.preventDefault();
          if (!e.repeat) a.onNext();
          break;
        case '?':
          if (a.onHelp) { e.preventDefault(); a.onHelp(); }
          break;
        case 'l': case 'L':
          if (a.onToggleFavorite) { e.preventDefault(); a.onToggleFavorite(); }
          break;
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [enabled]);
}
