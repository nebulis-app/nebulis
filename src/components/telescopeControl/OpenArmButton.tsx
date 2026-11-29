import { ParkingSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { buttonClasses } from './styles';

/**
 * Opens the folded arm. It sits beside every note that says the telescope is parked, so the way out is on the note and not on another
 * card. `onOpen` is the page's own command runner, so a refusal shows in the bar like any other; `disabled` follows the same rule as the
 * Mount card's button (not an admin, not connected, busy, or imaging).
 */
export function OpenArmButton({ isDark, onOpen, disabled, className = '' }: { isDark: boolean; onOpen: () => void; disabled: boolean; className?: string }) {
  const { t } = useTranslation('settings');
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      title={t('telescopeControl.mount.openArmHint')}
      className={`${buttonClasses(isDark)} pointer-events-auto !px-2.5 !py-1 !text-xs ${className}`}
    >
      <ParkingSquare className="h-3.5 w-3.5" aria-hidden="true" />
      {t('telescopeControl.mount.openArm')}
    </button>
  );
}
