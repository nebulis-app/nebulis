import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LB_ACTIVE, LB_ICON_BTN } from './chrome';

/** Details, in the header's toolbar. Both picture viewers use it. */
export function DetailsButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation('library');
  return (
    <button
      type="button"
      onClick={onToggle}
      title={t('lightboxFrame.infoToggle')}
      aria-label={t('lightboxFrame.infoToggle')}
      aria-pressed={open}
      className={`${LB_ICON_BTN} ${open ? LB_ACTIVE : ''}`}
    >
      <Info className="h-4 w-4" />
    </button>
  );
}
