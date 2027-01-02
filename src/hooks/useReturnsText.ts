import { useTranslation } from 'react-i18next';
import { formatDate } from '../lib/formatLocale';

/** When nautical dark comes back, in a sentence. */
export function useReturnsText(nextDarkDate: string | null | undefined): string | null {
  const { t } = useTranslation('common');
  if (!nextDarkDate) return null;
  const [year, month, day] = nextDarkDate.split('-').map(Number);
  return t('nightLevel.returns', { date: formatDate(new Date(year, month - 1, day, 12), { month: 'long', day: 'numeric' }) });
}
