import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { getHelperClass, getLabelClass } from '../../ui/formClasses';

/**
 * A choice with its name above it. On one object's page, `onReset` is given once the choice differs from the book's, and
 * offers the way back.
 */
export function Field({ label, htmlFor, hint, onReset, children }: { label: string; htmlFor?: string; hint?: string | null; onReset?: (() => void) | null; children: ReactNode }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const name = `${getLabelClass(isDark)} !mb-0`;
  return (
    <div role={htmlFor ? undefined : 'group'} aria-label={htmlFor ? undefined : label} data-changed={onReset ? true : undefined}>
      <div className="mb-1.5 flex min-h-5 items-center justify-between gap-3">
        {htmlFor ? <label className={name} htmlFor={htmlFor}>{label}</label> : <span className={name}>{label}</span>}
        {onReset && (
          <button type="button" onClick={onReset} aria-label={t('books.design.resetOf', { name: label })} className={`shrink-0 text-xs font-medium underline-offset-2 hover:underline ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
            {t('books.design.reset')}
          </button>
        )}
      </div>
      {children}
      {hint && <p className={getHelperClass(isDark)}>{hint}</p>}
    </div>
  );
}
