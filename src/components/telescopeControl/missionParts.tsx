/** The pieces the mission card's two forms share: a row of choices and a tick box, each with its detail in a tooltip. */
import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Tip } from '../ui/Tip';
import { Checkbox } from '../ui/Checkbox';
import { MICRO_LABEL, buttonClasses } from './styles';

/** A label that has more to say: a small info mark after it. A dotted underline read as a link. */
function HintedLabel({ label, hint }: { label: string; hint?: string }) {
  if (!hint) return <span>{label}</span>;
  return (
    <Tip text={hint} focusable className="inline-flex cursor-help items-center gap-1">
      {label}
      <Info className="h-3 w-3 opacity-50" aria-hidden="true" />
    </Tip>
  );
}

interface ChoiceRowProps<T> {
  isDark: boolean;
  label: string;
  hint?: string;
  /** Shown at the end of the label's line, such as what the choices add up to. */
  aside?: ReactNode;
  disabled: boolean;
  options: readonly { value: T; label: string }[];
  selected: T;
  onSelect: (value: T) => void;
  /** For a place whose headings are not Control's small capitals. */
  labelClassName?: string;
}

export function ChoiceRow<T>({ isDark, label, hint, aside, disabled, options, selected, onSelect, labelClassName = `opacity-80 ${MICRO_LABEL}` }: ChoiceRowProps<T>) {
  return (
    <div className="space-y-1.5">
      <div className={`flex items-baseline justify-between gap-2 ${labelClassName}`}>
        <HintedLabel label={label} hint={hint} />
        {aside && <span className="font-display tabular-nums">{aside}</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {options.map(option => (
          <button
            key={option.label}
            type="button"
            aria-pressed={selected === option.value}
            disabled={disabled}
            onClick={() => onSelect(option.value)}
            className={`${buttonClasses(isDark, selected === option.value ? 'selected' : 'neutral')} min-w-[3rem] flex-1 !px-2 !py-1 !text-xs sm:flex-none`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function OptionCheck({ label, hint, checked, disabled, onChange }: { isDark: boolean; label: string; hint?: string; checked: boolean; disabled: boolean; onChange: () => void }) {
  return (
    <span className="flex items-center gap-1.5 text-sm">
      <Checkbox
        ariaLabel={hint ? label : undefined}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="!min-h-0 !gap-2"
      >
        {!hint && <span>{label}</span>}
      </Checkbox>
      {hint && (
        <Tip text={hint} focusable className="inline-flex cursor-help items-center gap-1">
          <span aria-hidden="true">{label}</span>
          <Info className="h-3 w-3 opacity-50" aria-hidden="true" />
        </Tip>
      )}
    </span>
  );
}
