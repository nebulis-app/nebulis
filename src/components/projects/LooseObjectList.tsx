import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getLibraryObjects, getLibraryObjectThumbnailUrl } from '../../lib/api/library';
import { getActiveSite } from '../../lib/api/sites';
import type { LooseObject, NoSubsObject } from '../../lib/api/projects';
import { isUpTonight } from '../../lib/bestImagingWindow';
import { formatDuration } from '../../lib/captureMetrics';
import { windowPrefsOf } from '../../lib/imagingWindow';
import { parseDecDegrees, parseRaHours } from '../../lib/observationDisplay';
import { Button } from '../ui/Button';
import { ProjectPicture } from './ProjectPicture';
import type { LooseSort } from './looseSorts';
import { objectAbout } from './objectAbout';
import { ProjectRow, ProjectTable } from './ProjectRows';

const PAGE_SIZE = 20;
interface Props {
  rows: LooseObject[];
  /** Objects with nothing here to stack, kept closed under the list. */
  noSubs: NoSubsObject[];
  noSubsTotal: number;
  isAdmin: boolean;
  sort: LooseSort;
  onStart: (row: LooseObject) => void;
  onAdd: (row: LooseObject) => void;
}

/** The sub-frames that are not part of any picture yet, by object, with enough about each to pick one. */
export function LooseObjectList({ rows, noSubs, noSubsTotal, isAdmin, sort, onStart, onAdd }: Props) {
  const { t, i18n } = useTranslation('projects');
  const { isDark } = useTheme();
  const [shown, setShown] = useState(PAGE_SIZE);
  const [noSubsOpen, setNoSubsOpen] = useState(false);
  const [noSubsShown, setNoSubsShown] = useState(PAGE_SIZE);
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
    for (const row of [...rows, ...noSubs]) {
      const o = known.get(row.objectId);
      if (o && isUpTonight(parseRaHours(o.ra), parseDecDegrees(o.dec), s.latitude, s.longitude, s.minAlt ?? 20, now, s.timezone || undefined, windowPrefsOf(s))) {
        found.add(row.objectId);
      }
    }
    return found;
  }, [rows, noSubs, known, site.data]);

  const order = useMemo(() => {
    const latest = (a: NoSubsObject, b: NoSubsObject) =>
      (b.nights[0] ?? '').localeCompare(a.nights[0] ?? '') || a.objectName.localeCompare(b.objectName, i18n.language);
    // The time each row shows: what can be stacked, or what was shot when nothing is here.
    const time = (o: NoSubsObject | LooseObject) => ('subFrameSec' in o ? o.subFrameSec : o.exposureSec);
    const by: Record<LooseSort, (a: NoSubsObject, b: NoSubsObject) => number> = {
      latest,
      time: (a, b) => time(b) - time(a) || latest(a, b),
      name: (a, b) => a.objectName.localeCompare(b.objectName, i18n.language, { numeric: true }),
      up: (a, b) => Number(up.has(b.objectId)) - Number(up.has(a.objectId)) || latest(a, b),
    };
    return by[sort];
  }, [sort, up, i18n.language]);
  const sorted = useMemo(() => [...rows].sort(order), [rows, order]);
  const sortedNoSubs = useMemo(() => [...noSubs].sort(order), [noSubs, order]);

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';

  /** What a row of either list shows about its object. */
  const objectProps = (row: NoSubsObject) => {
    const o = known.get(row.objectId);
    return {
      name: row.objectName,
      to: `/object/${encodeURIComponent(row.objectId)}`,
      picture: (
        <ProjectPicture
          objectId={row.objectId}
          pictureUrl={o ? getLibraryObjectThumbnailUrl(row.objectId, 192, 128, o.galleryImageVersion) : null}
          className={`h-16 w-24 rounded-xl ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`}
        />
      ),
      latestNight: row.nights[0],
      nightsNote: t('nights', { count: row.nights.length }),
    };
  };
  const aboutLine = (row: NoSubsObject) => {
    const about = objectAbout(known.get(row.objectId), row.objectName);
    return (about || up.has(row.objectId)) && (
      <p className={`flex flex-wrap items-center gap-x-2 text-xs ${quiet}`}>
        {about && <span>{about}</span>}
        {up.has(row.objectId) && (
          <span className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {t('loose.upTonight')}
          </span>
        )}
      </p>
    );
  };

  const item = (row: LooseObject) => (
    <ProjectRow
      key={row.objectId}
      {...objectProps(row)}
      totalTime={formatDuration(row.subFrameSec)}
      timeNote={t('subs', { count: row.subFrames })}
      action={isAdmin && (row.projects.length > 0
        ? <Button size="sm" variant="secondary" onClick={() => onAdd(row)}>{t('loose.add')}</Button>
        : <Button size="sm" variant="secondary" onClick={() => onStart(row)}>{t('loose.start')}</Button>)}
    >
      {aboutLine(row)}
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
    </ProjectRow>
  );

  return (
    <div className="space-y-3">
      {sorted.length > 0 && <ProjectTable>{sorted.slice(0, shown).map(item)}</ProjectTable>}
      {sorted.length > shown && (
        <Button variant="secondary" onClick={() => setShown(n => n + PAGE_SIZE)}>{t('loose.more')}</Button>
      )}
      {noSubsTotal > 0 && (
        <div className="space-y-3">
          <Button variant="ghost" size="sm" aria-expanded={noSubsOpen} onClick={() => setNoSubsOpen(open => !open)}>
            <ChevronRight className={`h-4 w-4 transition-transform ${noSubsOpen ? 'rotate-90' : ''}`} />
            {t('loose.noSubs', { count: noSubsTotal })}
          </Button>
          {noSubsOpen && (
            <>
              <p className={`text-sm ${quiet}`}>{t('loose.noSubsHint')}</p>
              <ProjectTable>
                {sortedNoSubs.slice(0, noSubsShown).map(row => (
                  <ProjectRow
                    key={row.objectId}
                    {...objectProps(row)}
                    totalTime={formatDuration(row.exposureSec)}
                    timeNote={t('framesShot', { count: row.frames })}
                    action={null}
                  >
                    {aboutLine(row)}
                  </ProjectRow>
                ))}
              </ProjectTable>
              {sortedNoSubs.length > noSubsShown && (
                <Button variant="secondary" onClick={() => setNoSubsShown(n => n + PAGE_SIZE)}>{t('loose.more')}</Button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
