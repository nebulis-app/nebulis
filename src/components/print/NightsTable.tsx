import { useTranslation } from 'react-i18next';
import type { ObjectStoryData } from '../../hooks/useObjectStory';
import { formatTemp } from '../../lib/forecastScore';
import { formatDuration } from '../../lib/captureMetrics';
import { formatNumber } from '../../lib/formatLocale';
import { nightLabel, nightRows, storyYears } from '../../lib/objectStory';

/**
 * The nights of one object, one to a row, or by year for an object followed for long. `whole`: the table never splits
 * over two pages. `fixedHead`: the headings print once, for a book, whose pages are counted from the screen.
 * The telescope has a column only when there is more than one, the weather only when a night has it.
 */
export function NightsTable({ story, moon, weather: wantsWeather, whole = false, fixedHead = false }: {
  story: ObjectStoryData; moon: boolean; weather: boolean; whole?: boolean; fixedHead?: boolean;
}) {
  const { t } = useTranslation('observations');
  const { nights, detailOf, scopeName, moonOf, filterName, rigs, tempUnit } = story;
  const quiet = 'text-[var(--paper-quiet)]';
  const percent = (value: number) => formatNumber(value / 100, { style: 'percent', maximumFractionDigits: 0 });
  const thead = fixedHead ? '[display:table-row-group]' : '';
  const head = 'border-b border-[var(--paper-rule)] text-left text-[8pt] text-[var(--paper-quiet)]';
  const row = 'break-inside-avoid border-b border-[var(--paper-rule)] align-top';
  const cell = 'py-1 pr-3';
  const th = `${cell} font-medium`;
  const filters = (fs: { filter: string | null; exposureSec: number }[]) => fs.map(f => `${filterName(f.filter)} ${formatDuration(f.exposureSec)}`).join(', ');
  const time = (sec: number, fs: { filter: string | null; exposureSec: number }[]) => (
    <td className={`${cell} tabular-nums`}>
      {sec ? formatDuration(sec) : '–'}
      {fs.length > 1 && <span className={quiet}>{' '}({filters(fs)})</span>}
    </td>
  );
  const scopes = rigs.length > 1;
  const weather = wantsWeather && nights.some(n => {
    const w = detailOf(n.date)?.weather;
    return w != null && (w.cloudCover != null || w.temperature != null || w.humidity != null);
  });
  const byYear = nightRows(nights.length) === 'years' ? storyYears(nights, date => {
    const d = detailOf(date);
    return d && { moonPercent: moonOf(date), cloudPercent: d.weather?.cloudCover ?? null };
  }) : null;

  return (
    <table className="mt-3 w-full border-collapse text-[9.5pt]">
      <thead className={thead}>
        <tr className={`${head} break-after-avoid`} data-keep={whole ? undefined : 'next'}>
          <th className={th}>{t(byYear ? 'objectStory.table.year' : 'objectStory.table.night')}</th>
          {byYear && <th className={th}>{t('objectStory.table.nights')}</th>}
          {scopes && <th className={th}>{t('objectStory.table.rig')}</th>}
          <th className={th}>{t('objectStory.table.integration')}</th>
          {moon && <th className={th}>{t(byYear ? 'objectStory.table.moonMean' : 'objectStory.table.moon')}</th>}
          {weather && <th className={th}>{t(byYear ? 'objectStory.table.cloudsMean' : 'objectStory.table.weather')}</th>}
        </tr>
      </thead>
      <tbody>
        {byYear ? byYear.map(y => (
          <tr key={y.year} className={row} data-keep={whole ? undefined : true}>
            <td className={cell}>{y.year}</td>
            <td className={`${cell} tabular-nums`}>{formatNumber(y.nights)}</td>
            {scopes && <td className={cell}>{y.telescopeIds.map(scopeName).filter(Boolean).join(', ') || '–'}</td>}
            {time(y.exposureSec, y.filters)}
            {moon && <td className={`${cell} tabular-nums`}>{y.moonPercent != null ? percent(y.moonPercent) : '–'}</td>}
            {weather && <td className={`${cell} tabular-nums`}>{y.cloudPercent != null ? percent(y.cloudPercent) : '–'}</td>}
          </tr>
        )) : nights.map(n => {
          const w = detailOf(n.date)?.weather;
          const lit = moon ? moonOf(n.date) : null;
          return (
            <tr key={n.date} className={row} data-keep={whole ? undefined : true}>
              <td className={`${cell} whitespace-nowrap`}>{nightLabel(n.date)}</td>
              {scopes && <td className={cell}>{scopeName(n.telescopeId) ?? '–'}</td>}
              {time(n.exposureSec, n.filters)}
              {moon && <td className={`${cell} tabular-nums`}>{lit != null ? percent(lit) : '–'}</td>}
              {weather && (
                <td className={cell}>
                  {w ? [
                    w.cloudCover != null ? t('objectStory.clouds', { percent: Math.round(w.cloudCover) }) : null,
                    w.temperature != null ? formatTemp(w.temperature, tempUnit) : null,
                    w.humidity != null ? t('objectStory.humidity', { percent: Math.round(w.humidity) }) : null,
                  ].filter(Boolean).join(', ') || '–' : '–'}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
