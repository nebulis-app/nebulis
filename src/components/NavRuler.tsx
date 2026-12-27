import type { Ref } from 'react';
import { navStripGap, navTabSize } from '../lib/navFit';

/**
 * Every tab of the bar, and the More button last, drawn invisibly at both sizes so the bar can tell what fits without
 * trying it on screen. The labels are CSS content, so neither a screen reader nor find-in-page meets them twice.
 */
export function NavRuler({ labels, more, ref }: { labels: string[]; more: string; ref: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 h-0 w-0 overflow-hidden">
      {[false, true].map(compact => (
        <div key={String(compact)} className={`flex w-max ${navStripGap(compact)}`}>
          {labels.map((label, i) => (
            <span key={i} data-label={label} className={`shrink-0 font-medium before:content-[attr(data-label)] ${navTabSize(compact)}`} />
          ))}
          {/* The chevron and the gap before it: 14px and 4px at the usual text size. */}
          <span data-label={more} className={`flex shrink-0 items-center gap-1 font-medium before:content-[attr(data-label)] ${navTabSize(compact)}`}>
            <span className="w-3.5" />
          </span>
        </div>
      ))}
    </div>
  );
}
