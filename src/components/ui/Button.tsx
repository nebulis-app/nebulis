/**
 * The one button. Variants follow the design reference: 12px radius, 14px type, 40px tall
 * (`sm` is 32px for toolbars and cards). The primary fill and its ink come from the `--color-action`
 * tokens in index.css, which every theme redefines, so a primary button is never amber text-white.
 *
 * Use it for new buttons and migrate old ones as they are touched. Pass `as="a"` or `as={Link}` for
 * navigation, and an `aria-label` on icon-only buttons.
 */
import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useTheme } from '../../hooks/useTheme';
import { buttonClass, type ButtonSize, type ButtonVariant } from './buttonClass';


interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', className = '', type = 'button', ...rest },
  ref,
) {
  const { isDark } = useTheme();
  return <button ref={ref} type={type} className={buttonClass(variant, size, isDark, className)} {...rest} />;
});
