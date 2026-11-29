/**
 * The one dropdown. A native <select> (so the keyboard, screen readers and the phone's own picker all work) with
 * the browser's look turned off and the input look of the design reference drawn instead, plus its chevron.
 * Never write a bare <select> on a page; use this.
 *
 * `className` sizes and places the box (it goes on the wrapper): the default fills its container, pass
 * `w-auto` for one that fits its text, or `flex-1 min-w-0` in a row. `size="sm"` is the 32px compact form.
 * `isDark` overrides the theme for a surface that is always dark (an image viewer).
 */
import { forwardRef } from 'react';
import type { SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { selectChevronClass, selectClass, type SelectSize } from './selectClass';

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: SelectSize;
  isDark?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { size = 'md', isDark: isDarkOverride, className = '', children, ...rest },
  ref,
) {
  const theme = useTheme();
  const isDark = isDarkOverride ?? theme.isDark;
  // A block wrapper fills its row even at w-auto, so a box that fits its text is inline-block.
  const width = /(^|\s)w-auto(\s|$)/.test(className) ? 'inline-block' : /(^|\s)(w-|flex-1)/.test(className) ? '' : 'w-full';
  return (
    <div className={`relative ${width} ${className}`.trim()}>
      <select ref={ref} className={selectClass(size, isDark)} {...rest}>
        {children}
      </select>
      <ChevronDown aria-hidden className={selectChevronClass(size, isDark)} />
    </div>
  );
});
