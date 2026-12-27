/**
 * One identity block for an object, wherever it is shown.
 *
 * The library card, the Explore card and an image tile all used to invent
 * their own arrangement of the same three facts — the catalog designation, the
 * common name and one line of context — and the library card printed the
 * designation over the photograph at the same optical weight as the name
 * underneath it, so the card stated its identity twice. The slots are fixed
 * here: designation as a quiet tracked eyebrow, the name in the display voice
 * on no more than two lines, then a single meta line. A surface may hide a
 * slot; it does not re-author it.
 */
import type { ReactNode } from 'react';
import { isSameName } from '../../lib/sameName';

type Size = 'sm' | 'md' | 'lg';

const NAME_SIZE: Record<Size, string> = {
  sm: 'text-sm',
  md: 'text-sm sm:text-lg',
  lg: 'text-base',
};

interface Props {
  /** Catalog number, e.g. "M31". Left out when `name` already says it. */
  designation?: string | null;
  name: string;
  /** One line of context: other names, type, or a date. */
  meta?: ReactNode;
  /** Sits over a photograph, so it uses white rather than theme ink. */
  onImage?: boolean;
  size?: Size;
  /** The name's element. A card title is a heading; an overlay inside a button cannot be. */
  as?: 'h2' | 'h3' | 'p' | 'div';
  /** Hide the designation from assistive technology when the surrounding link already names the object. */
  hideDesignationFromAT?: boolean;
  className?: string;
  nameClassName?: string;
  metaClassName?: string;
  designationClassName?: string;
  /** Full text for a truncated name. */
  title?: string;
}

export function ObjectIdentity({
  designation, name, meta, onImage = false, size = 'md', as: Tag = 'div',
  hideDesignationFromAT = false, className = '', nameClassName = '', metaClassName = '', designationClassName = '', title,
}: Props) {
  const showDesignation = !!designation && !isSameName(designation, name);
  return (
    <div className={className}>
      {showDesignation && (
        <div
          aria-hidden={hideDesignationFromAT || undefined}
          className={`font-display text-[0.6875rem] font-medium uppercase leading-none tracking-[0.14em] ${
            onImage ? 'text-white/70' : 'text-slate-500'
          } ${designationClassName}`}
        >
          {designation}
        </div>
      )}
      <Tag
        title={title}
        className={`font-display font-semibold leading-snug line-clamp-2 ${
          showDesignation ? 'mt-1' : ''
        } ${NAME_SIZE[size]} ${onImage ? 'text-white drop-shadow' : ''} ${nameClassName}`}
      >
        {name}
      </Tag>
      {meta && (
        <div className={`mt-0.5 truncate text-[0.6875rem] ${onImage ? 'text-white/70' : 'text-slate-500'} ${metaClassName}`}>
          {meta}
        </div>
      )}
    </div>
  );
}
