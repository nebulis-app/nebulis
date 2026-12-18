import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LB_ACTIVE, LB_ICON_BTN } from './chrome';
import { Tip } from '../ui/Tip';

/** Details, in the header's toolbar. Both picture viewers use it. */
export function DetailsButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation('library');
  return (
    <Tip text={t('lightboxFrame.infoToggle')} describe={false} className="inline-flex">
      <button
        type="button"
        onClick={onToggle}
        aria-label={t('lightboxFrame.infoToggle')}
        aria-pressed={open}
        data-lightbox-info-toggle
        className={`${LB_ICON_BTN} ${open ? LB_ACTIVE : ''}`}
      >
        <Info className="h-4 w-4" />
      </button>
    </Tip>
  );
}
