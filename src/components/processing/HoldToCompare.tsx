import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye } from 'lucide-react';
import { Button } from '../ui/Button';

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && !!target.closest('textarea, select, input:not([type="range"], [type="checkbox"], [type="radio"])');

interface Props {
  label: string;
  /** Told when the press starts and ends. Keep it the same function between renders, or a press ends by itself. */
  onHold: (holding: boolean) => void;
  /** The B key presses this one too. */
  keyed?: boolean;
}

/** Shows another picture for as long as it is pressed. */
export function HoldToCompare({ label, onHold, keyed }: Props) {
  const { t } = useTranslation('projects');

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'b' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)) onHold(true);
    };
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'b') onHold(false); };
    // Leaving the window with a key or a finger down sends no release.
    const release = () => onHold(false);
    if (keyed) {
      window.addEventListener('keydown', down);
      window.addEventListener('keyup', up);
    }
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
      release();
    };
  }, [onHold, keyed]);

  const pressing = (e: React.KeyboardEvent) => e.key === ' ' || e.key === 'Enter';
  return (
    <Button
      variant="secondary"
      size="sm"
      title={keyed ? t('edit.holdCompareTip') : undefined}
      className="touch-none select-none"
      onPointerDown={e => { if (e.button > 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); onHold(true); }}
      onPointerUp={() => onHold(false)}
      onPointerCancel={() => onHold(false)}
      onLostPointerCapture={() => onHold(false)}
      onKeyDown={e => { if (pressing(e)) { e.preventDefault(); onHold(true); } }}
      onKeyUp={e => { if (pressing(e)) onHold(false); }}
      onBlur={() => onHold(false)}
      onContextMenu={e => e.preventDefault()}
    >
      <Eye className="h-4 w-4" aria-hidden="true" />
      {label}
    </Button>
  );
}
