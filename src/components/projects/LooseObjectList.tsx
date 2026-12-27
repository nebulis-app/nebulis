import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { getLibraryObjects, getLibraryObjectThumbnailUrl } from '../../lib/api/library';
import { getActiveSite } from '../../lib/api/sites';
import type { LooseObject } from '../../lib/api/projects';
import { isUpTonight } from '../../lib/bestImagingWindow';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate } from '../../lib/formatLocale';
import { windowPrefsOf } from '../../lib/imagingWindow';
import { dateFromKey } from '../../lib/nightWindow';
import { parseDecDegrees, parseRaHours } from '../../lib/observationDisplay';
import { setUiSetting } from '../../lib/uiSettings';
import type { AstroObject } from '../../types';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { ProjectPicture } from './ProjectPicture';
import { isSameName } from '../../lib/sameName';

const PAGE_SIZE = 20;
const SORT_KEY = 'nebulis-projects-loose-sort';
const SORTS = [
  { value: 'latest', labelKey: 'loose.sortLatest' },
  { value: 'time', labelKey: 'loose.sortTime' },
  { value: 'name', labelKey: 'loose.sortName' },
  { value: 'up', labelKey: 'loose.upTonight' },
] as const;
type Sort = typeof SORTS[number]['value'];

const readSort = (): Sort => SORTS.find(s => s.value === localStorage.getItem(SORT_KEY))?.value ?? 'latest';

interface Props {
  rows: LooseObject[];
  isAdmin: boolean;
  onStart: (row: LooseObject) => void;
  onAdd: (row: LooseObject) => void;
}

/** What has been imaged and is not part of any picture yet, with enough about each to pick one. */
export function LooseObjectList({ rows, isAdmin, onStart, onAdd }: Props) {
  const { t, i18n } = useTranslation('projects');
  const { isDark } = useTheme();
  const [sort, setSort] = useState<Sort>(readSort);
  const [shown, setShown] = useState(PAGE_SIZE);
  // The Library's own list: names, types, pictures and positions.
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 60_000 });
  const site = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 5 * 60_000 });

  const known = useMemo(() => new Map((objects.data ?? []).map(o => [o.id, o])), [objects.data]);

  /** The objects that climb above the site's lowest altitude while it is dark tonight. */
  const up = useMemo(() => {
    const s = site.data;
    const found = new Set<string>();
    if (s?.latitude == null || s.longitude == null) return found;
    const now = new Date();
    for (const row of rows) {
      const o = known.get(row.objectId);
      if (o && isUpTonight(parseRaHours(o.ra), parseDecDegrees(o.dec), s.latitude, s.longitude, s.minAlt ?? 20, now, s.timezone || undefined, windowPrefsOf(s))) {
        found.add(row.objectId);
      }
    }
    return found;
  }, [rows, known, site.data]);

  const sorted = useMemo(() => {
    const latest = (a: LooseObject, b: LooseObject) =>
      (b.nights[0] ?? '').localeCompare(a.nights[0] ?? '') || a.objectName.localeCompare(b.objectName, i18n.language);
    const by: Record<Sort, (a: LooseObject, b: LooseObject) => number> = {
      latest,
      time: (a, b) => b.exposureSec - a.exposureSec || latest(a, b),
      name: (a, b) => a.objectName.localeCompare(b.objectName, i18n.language, { numeric: true }),
      up: (a, b) => Number(up.has(b.objectId)) - Number(up.has(a.objectId)) || latest(a, b),
    };
    return [...rows].sort(by[sort]);
  }, [rows, sort, up, i18n.language]);

  const choose = (value: Sort) => {
    setSort(value);
    setShown(PAGE_SIZE);
    setUiSetting(SORT_KEY, value);
  };

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const surface = `rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;

  /** "M106 · Galaxy · Canes Venatici", without repeating the name the row already shows. */
  const about = (row: LooseObject, o: AstroObject | undefined) =>
    [isSameName(o?.catalogId, row.objectName) ? '' : o?.catalogId, o?.type, o?.constellation].filter(Boolean).join(' · ');

  const figure = (label: string, value: string, detail: string) => (
    <div className="text-sm tabular-nums">
      <p className={`text-[11px] uppercase tracking-wide ${quiet}`}>{label}</p>
      <p className="font-semibold">{value}</p>
      <p className={`text-xs ${quiet}`}>{detail}</p>
    </div>
  );

  const item = (row: LooseObject) => {
    const o = known.get(row.objectId);
    const last = row.nights[0];
    const page = `/object/${encodeURIComponent(row.objectId)}`;
    return (
      <li key={row.objectId} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 md:flex-nowrap">
        <Link to={page} tabIndex={-1} aria-hidden="true" className="shrink-0">
          <ProjectPicture
            objectId={row.objectId}
            pictureUrl={o ? getLibraryObjectThumbnailUrl(row.objectId, 160, 160, o.galleryImageVersion) : null}
            className={`h-16 w-16 rounded-xl ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`}
          />
        </Link>
        <div className="min-w-0 flex-1 space-y-1">
          <Link to={page} className="font-display font-semibold hover:underline">{row.objectName}</Link>
          <p className={`text-xs ${quiet}`}>
            {about(row, o)}
            {up.has(row.objectId) && (
              <span className={`ml-2 inline-flex items-center gap-1 whitespace-nowrap font-medium ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
                {t('loose.upTonight')}
              </span>
            )}
          </p>
          {row.goals.map(g => (
            <div key={g.filter ?? ''} className="flex max-w-md items-center gap-2">
              <div
                className={`h-1.5 w-24 shrink-0 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
                role="progressbar"
                aria-label={t('goalBar')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round((g.doneSec / g.goalSec) * 100))}
              >
                <div className="h-full rounded-full bg-accent-500" style={{ width: `${Math.min(100, (g.doneSec / g.goalSec) * 100)}%` }} />
              </div>
              <span className={`text-xs tabular-nums ${quiet}`}>
                {t('loose.goal', { filter: g.filter ?? t('loose.noFilter'), done: formatDuration(g.doneSec), goal: formatDuration(g.goalSec) })}
              </span>
            </div>
          ))}
          {row.projects.length > 0 && row.nights.length > 0 && (
            <p className={`text-xs ${quiet}`}>{t('loose.notIn', { count: row.nights.length, names: row.projects.map(p => p.name).join(', ') })}</p>
          )}
        </div>
        <div className="flex w-full gap-8 md:w-auto md:gap-4 md:[&>div]:w-32">
          {last ? (
            <>
              {figure(t('loose.lastNight'), formatDate(dateFromKey(last), { day: 'numeric', month: 'short', year: 'numeric' }), t('nights', { count: row.nights.length }))}
              {figure(t('loose.totalTime'), formatDuration(row.exposureSec), t('subs', { count: row.subFrames }))}
            </>
          ) : <p className={`text-xs md:!w-[17rem] ${quiet}`}>{t('loose.noNights')}</p>}
        </div>
        {isAdmin && (
          <div className="shrink-0 md:w-36 md:text-right">
            {row.projects.length > 0
              ? <Button size="sm" variant="secondary" onClick={() => onAdd(row)}>{t('loose.add')}</Button>
              : <Button size="sm" variant="secondary" onClick={() => onStart(row)}>{t('loose.start')}</Button>}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-3">
      <label className="flex items-center justify-end gap-2 text-sm">
        <span className={quiet}>{t('loose.sort')}</span>
        <Select size="sm" className="w-auto" value={sort} onChange={e => choose(e.target.value as Sort)}>
          {SORTS.map(s => <option key={s.value} value={s.value}>{t(s.labelKey)}</option>)}
        </Select>
      </label>
      <ul className={`divide-y ${surface} ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
        {sorted.slice(0, shown).map(item)}
      </ul>
      {sorted.length > shown && (
        <Button variant="secondary" onClick={() => setShown(n => n + PAGE_SIZE)}>{t('loose.more')}</Button>
      )}
    </div>
  );
}
