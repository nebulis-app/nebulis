import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SquareStack } from 'lucide-react';
import { useStacks } from '../../hooks/useStacks';
import type { ProcessedImage } from '../../types';
import { StackReportView } from './StackReport';

/** Marks a picture Nebulis stacked, and opens how it was made. `className` is the look of the page it sits on.
 *  With `iconOnly` the words are left to screen readers, so the caller wraps it in a tooltip. */
export function StackBadge({ image, className, iconOnly = false }: { image: ProcessedImage; className: string; iconOnly?: boolean }) {
  const { t } = useTranslation('observations');
  const { runs } = useStacks(image.objectId);
  const [open, setOpen] = useState(false);
  const run = runs.find(r => r.processedId === image.id && r.report);
  const label = t('stacking.badge');
  const inner = <><SquareStack className="h-3 w-3 shrink-0" aria-hidden="true" /><span className={iconOnly ? 'sr-only' : 'truncate'}>{label}</span></>;
  // The oldest records are no longer sent, so such a picture keeps its badge without the report.
  if (!run) return <span className={className} title={iconOnly ? undefined : label}>{inner}</span>;
  return (
    // A dialog's clicks reach its React parents, and the tile around this one opens the picture.
    <span className="contents" onClick={e => e.stopPropagation()}>
      <button type="button" onClick={() => setOpen(true)} aria-label={`${label}. ${t('stacking.report.title')}`} className={className}>{inner}</button>
      {open && <StackReportView run={run} onClose={() => setOpen(false)} />}
    </span>
  );
}
