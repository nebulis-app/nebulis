import { useCallback, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'button:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Accessible name for the dialog. Rendered as a visually-hidden heading
   *  unless the consumer overrides via the wrapper className/children. */
  title: string;
  children: React.ReactNode;
  /** Extra classes for the dialog panel (the centered card). The backdrop
   *  is always full-screen with a semi-transparent overlay. */
  className?: string;
  /** Inline style for the backdrop. Lets a consumer drive backdrop opacity
   *  from a gesture (the lightbox fades it out during swipe-to-close).
   *  Omitted leaves the default `bg-black/60` styling untouched. */
  backdropStyle?: React.CSSProperties;
  /** Where focus lands on open. `'first'` (default) focuses the first
   *  focusable child, which suits form dialogs. `'dialog'` focuses the panel
   *  itself, which suits viewers where the first control is an arbitrary
   *  toolbar button and a focus ring on it would be noise. */
  focusOnOpen?: 'first' | 'dialog';
  /** Extra classes for the backdrop element. */
  backdropClassName?: string;
  /** Inline style for the dialog panel. The lightbox uses it to size itself to
   *  the picture it is showing, which is a computed width Tailwind cannot
   *  generate a class for. */
  style?: React.CSSProperties;
  /** Drops the outer viewport padding, so the dialog panel touches every edge
   *  of the screen instead of floating centered with a margin. Used by the
   *  lightbox's fullscreen mode, where the picture itself should be the only
   *  thing on screen. */
  edgeToEdge?: boolean;
  /** `stacked` sits above another Modal (the site editor opened from the site
   *  manager). Nested portals mount earlier than their parent in the DOM, so
   *  equal z-index would leave the inner dialog behind the outer one. */
  layer?: 'base' | 'stacked';
}

/**
 * Accessible modal primitive: traps focus, restores focus on close, locks
 * body scroll, closes on Escape and backdrop click. Renders a backdrop and
 * a `role="dialog"` element labeled by a visually-hidden heading.
 *
 * The visual styling of the panel (rounded corners, background, padding) is
 * left to the consumer via `className` and `children`, so each modal keeps
 * its existing look. This primitive only owns accessibility plumbing.
 */
export function Modal({
  isOpen,
  onClose,
  title,
  children,
  className,
  backdropStyle,
  backdropClassName,
  style,
  focusOnOpen = 'first',
  edgeToEdge = false,
  layer = 'base',
}: ModalProps) {
  const labelId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Capture the trigger element on open so we can restore focus on close.
  // Done in a layout-stable effect that runs only when `isOpen` flips true.
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    // Focus the first focusable child, or the dialog itself as a fallback.
    const dialog = dialogRef.current;
    if (dialog) {
      const focusable = dialog.querySelectorAll<HTMLElement>(FOCUSABLE);
      // A dialog whose first control is a required checkbox still wants its safe action focused.
      const preferred = dialog.querySelector<HTMLElement>('[data-autofocus]');
      const target = focusOnOpen === 'dialog' ? dialog : (preferred ?? focusable[0] ?? dialog);
      target.focus();
    }

    return () => {
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen, focusOnOpen]);

  // Body scroll lock, shared with the hand-built overlays (see useBodyScrollLock).
  useBodyScrollLock(isOpen);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;

    const dialog = dialogRef.current;
    if (!dialog) return;

    // If the focused element belongs to a nested dialog (e.g. ConfirmModal
    // opened from inside another modal), let that inner modal handle its own
    // Tab logic — don't yank focus back into this outer dialog.
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (active && active !== dialog && !dialog.contains(active)) return;

    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter(el => !el.hasAttribute('disabled') && el.offsetParent !== null);
    if (focusable.length === 0) {
      e.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (e.shiftKey && (active === first || active === dialog)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }, [onClose]);

  if (!isOpen) return null;

  // Portal to <body> rather than rendering in place. A `fixed` element's
  // containing block becomes its nearest ancestor with a transform/filter/
  // backdrop-filter, so a Modal triggered from inside e.g. the nav bar's
  // `backdrop-blur-xl` would size and center itself against the ~64px nav
  // strip instead of the real viewport, shoving most of the dialog off
  // screen. Rendering at <body> sidesteps any such ancestor entirely.
  return createPortal(
    <div
      // Edge to edge spans the full 100vw: `inset-0` stops short of the scrollbar gutter that
      // `html { scrollbar-gutter: stable }` keeps reserved (about 10px with classic scrollbars,
      // as on Windows and Linux), which left a strip of the page beside a "fullscreen" picture.
      className={`fixed inset-y-0 ${layer === 'stacked' ? 'z-[100]' : 'z-[90]'} flex items-center justify-center ${edgeToEdge ? 'left-0 w-screen' : 'inset-x-0 p-4'}`}
      onKeyDown={handleKeyDown}
    >
      <div
        className={`absolute inset-0 backdrop-blur-sm ${backdropClassName ?? 'bg-black/60'}`}
        style={backdropStyle}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        tabIndex={-1}
        className={`relative z-10 outline-none ${className ?? ''}`}
        style={style}
      >
        <h2 id={labelId} className="sr-only">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
