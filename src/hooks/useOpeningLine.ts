import { useTranslation } from 'react-i18next';
import { lightAge } from '../lib/bookDesign';
import { formatNumber } from '../lib/formatLocale';

/** The large line under a name: when the light in the picture set out, from the object's distance. */
export function useOpeningLine(distanceLy: number | null | undefined, year: number): string | null {
  const { t } = useTranslation('catalogs');
  const age = lightAge(distanceLy, year);
  if (!age) return null;
  if (age.kind === 'year') return t('books.opening.year', { year: String(age.year) });
  if (age.kind === 'years') return t('books.opening.years', { years: formatNumber(age.years) });
  return t('books.opening.millions', { millions: formatNumber(age.millions) });
}
