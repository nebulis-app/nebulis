import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Clock, Star, Telescope, Trophy } from 'lucide-react';
import type { SeasonHighlight, SeasonMoment } from '../../lib/api/season';
import { hours, nightLabel } from './format';

/** The large tile spans as many rows as there are small ones beside it. Written out so Tailwind sees each class. */
const LARGE_SPAN = ['lg:col-span-3 h-[28rem]', 'lg:col-span-2 h-72 lg:h-80', 'lg:col-span-2 lg:row-span-2 h-72 lg:h-auto', 'lg:col-span-2 lg:row-span-3 h-72 lg:h-auto'];
const PHONE_COLUMNS = ['grid-cols-1', 'grid-cols-1', 'grid-cols-2', 'grid-cols-3'];

/** Up to four pictures across the top, each saying why it is there. */
export function Highlights({ tiles }: { tiles: SeasonHighlight[] }) {
  const { t } = useTranslation('observations');
  if (tiles.length === 0) return null;
  const small = tiles.length - 1;
  const detail = (tile: SeasonHighlight) => {
    if (tile.kind === 'mostTime') return t('season.hoursShort', { hours: hours(tile.exposureSec) });
    if (tile.kind === 'mostNights') return t('season.nightsCount', { count: tile.nights });
    if (tile.kind === 'bestNight') return t('season.lookBack.score', { score: tile.score });
    return null;
  };
  return (
    <section aria-label={t('season.lookBack.highlights')} className={`grid gap-2 ${PHONE_COLUMNS[small]} lg:grid-cols-3 lg:auto-rows-[9.5rem] ${small === 0 || small === 1 ? '!auto-rows-auto' : ''} print:break-inside-avoid`}>
      {tiles.map((tile, i) => {
        const large = i === 0;
        const extra = detail(tile);
        return (
          <figure key={tile.kind} className={`relative min-w-0 overflow-hidden rounded-2xl bg-slate-900 ${large ? `col-span-full ${LARGE_SPAN[small]}` : small === 1 ? 'h-48 lg:h-80' : 'h-36 lg:h-auto'}`}>
            <Link to={`/object/${encodeURIComponent(tile.objectId)}`} className="block h-full">
              <img src={large ? tile.previewUrl : tile.url} alt={tile.objectName} className="h-full w-full object-cover" />
              <figcaption className="absolute inset-x-1 bottom-1 w-fit max-w-[calc(100%-0.5rem)] rounded-lg bg-black/30 px-1.5 py-1 text-white backdrop-blur-sm sm:inset-x-2 sm:bottom-2 sm:max-w-[calc(100%-1rem)] sm:px-2.5 print:!text-white">
                <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide opacity-80">
                  {tile.favorite && <Star className="h-3 w-3 shrink-0 fill-current" aria-label={t('season.lookBack.favorite')} />}
                  <span className="min-w-0 sm:truncate">{t(`season.lookBack.${tile.kind === 'favorite' ? 'yourFavorite' : tile.kind}`)}</span>
                </span>
                {/* A third of a phone is too narrow for one line, so a small tile stacks the name and the number there. */}
                <span className={`font-medium ${large ? 'flex gap-1 text-base' : 'block text-xs sm:flex sm:gap-1'}`}>
                  <span className={`min-w-0 ${large ? 'truncate' : 'line-clamp-2 sm:line-clamp-1'}`}>{tile.objectName}</span>
                  {extra && (
                    <span className="block shrink-0">
                      <span aria-hidden className={large ? '' : 'hidden sm:inline'}>· </span>{extra}
                    </span>
                  )}
                </span>
              </figcaption>
            </Link>
          </figure>
        );
      })}
    </section>
  );
}

const ICONS = { longestNight: Clock, firstLight: Telescope, hours: Trophy } as const;

export function Moments({ moments, card, muted }: { moments: SeasonMoment[]; card: string; muted: string }) {
  const { t } = useTranslation('observations');
  const text = (m: SeasonMoment) => {
    if (m.kind === 'longestNight') return t('season.lookBack.longestNight', { hours: hours(m.exposureSec) });
    if (m.kind === 'firstLight') return t('season.lookBack.firstLight', { name: m.telescopeName });
    return t('season.lookBack.passed', { hours: m.hours });
  };
  return (
    <section className={card} aria-labelledby="season-moments">
      <h2 id="season-moments" className="mb-3 text-sm font-semibold">{t('season.lookBack.moments')}</h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {moments.map(m => {
          const Icon = ICONS[m.kind];
          return (
            <li key={`${m.kind}-${m.night}-${text(m)}`} className="flex gap-3 print:break-inside-avoid">
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-accent-500" />
              <div className="min-w-0">
                <div className="text-sm font-medium">{text(m)}</div>
                <Link to={`/observations/${encodeURIComponent(m.objectId)}/${m.night}`} className={`text-xs hover:underline ${muted}`}>
                  {nightLabel(m.night)} · {m.objectName}
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
