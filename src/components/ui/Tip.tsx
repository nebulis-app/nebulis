/**
 * A tooltip for anything: opens on hover, on keyboard focus and on a tap, so what it says is still reachable on a phone or a tablet,
 * where a native `title` never shows. The bubble is drawn in a portal with fixed coordinates, so no card or scroller can clip it, and it
 * keeps inside the window. The text is also in the page for screen readers, unless the wrapped control already names it (`describe`).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  /** Nothing to say leaves the children as they are. */
  text: string | null | undefined;
  children: ReactNode;
  className?: string;
  /** Lets the keyboard reach something that is not a control itself, such as a gauge. */
  focusable?: boolean;
  /** Set false when the wrapped control's own label already says this, so a screen reader does not read it twice. */
  describe?: boolean;
  /** Opens under the control instead of over it, for a control with something that must stay visible just above it. */
  below?: boolean;
  /** Positioning styles for an anchor that is placed inline (for example a map marker). */
  style?: CSSProperties;
}

const MARGIN = 8;
const GAP = 6;
const HIDDEN: CSSProperties = { position: 'fixed', top: -9999, left: -9999, visibility: 'hidden' };

export function Tip({ text, children, className = '', focusable = false, describe = true, below = false, style: anchorStyle }: Props) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [style, setStyle] = useState<CSSProperties>(HIDDEN);
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const id = useId();
  const open = Boolean(text) && (hover || pinned);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!anchor.current || !bubble.current) return;
      const a = anchor.current.getBoundingClientRect();
      const b = bubble.current.getBoundingClientRect();
      const above = a.top - GAP - b.height;
      const under = Math.min(a.bottom + GAP, window.innerHeight - b.height - MARGIN);
      const top = below || above < MARGIN ? under : above;
      const left = Math.min(Math.max(MARGIN, a.left + a.width / 2 - b.width / 2), window.innerWidth - b.width - MARGIN);
      setStyle({ position: 'fixed', top, left });
    };
    place();
    window.addEventListener('scroll', place, { capture: true, passive: true });
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, { capture: true });
      window.removeEventListener('resize', place);
    };
  }, [open, text, below]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setHover(false); setPinned(false); } };
    const onDown = (e: PointerEvent) => { if (!anchor.current?.contains(e.target as Node)) setPinned(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [open]);

  if (!text) return <span className={className} style={anchorStyle}>{children}</span>;

  return (
    <span
      ref={anchor}
      // `relative` keeps the screen reader text inside this element. Absolute text with no positioned parent escapes a scrolling column and makes the page taller.
      className={`${/\b(?:absolute|fixed|sticky|relative)\b/.test(className) ? '' : 'relative '}${className}`}
      style={anchorStyle}
      tabIndex={focusable ? 0 : undefined}
      aria-describedby={describe ? id : undefined}
      onPointerEnter={e => { if (e.pointerType === 'mouse') setHover(true); }}
      onPointerLeave={e => { if (e.pointerType === 'mouse') setHover(false); }}
      onPointerUp={e => { if (e.pointerType !== 'mouse') setPinned(p => !p); }}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      {children}
      {describe && <span id={id} className="sr-only">{text}</span>}
      {open && createPortal(
        <div ref={bubble} role="tooltip" style={style} className="pointer-events-none z-[110] max-w-[min(20rem,calc(100vw-1rem))] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-left text-xs font-normal normal-case leading-snug tracking-normal text-slate-100 shadow-xl whitespace-pre-line">
          {text}
        </div>,
        document.body,
      )}
    </span>
  );
}
