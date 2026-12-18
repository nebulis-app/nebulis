import { formatDate, formatNumber } from '../../lib/formatLocale';

export const hours = (sec: number) => formatNumber(sec / 3600, { maximumFractionDigits: sec >= 36_000 ? 0 : 1 });

export const nightLabel = (night: string) =>
  formatDate(new Date(`${night}T12:00:00`), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
