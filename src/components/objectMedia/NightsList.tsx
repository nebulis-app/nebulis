import { useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowRight, ChevronDown, ImageOff, Layers, NotebookPen } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { variantBadgeClass, variantLabelOf } from '../../lib/variantLabel';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate } from '../../lib/formatLocale';
import { listJournal, type JournalEntry } from '../../lib/api/journal';
import { entriesFor } from '../../lib/logbook';
import { getStackingPlan, type MediaGroup, type MediaItem, type StackingPlanGroup } from '../../lib/api/library';
import { NightCalibration } from './NightCalibration';
import { NightQuality } from './SubframeNights';
import { isFinishedPicture } from './tileSizing';
import type { NightsLayout } from './MediaToolbar';

/** Thumbnail, night, pictures, frames, integration, quality, calibration and the way in. In a table narrower
 *  than 50rem the figures fold into one line, and under 64rem the columns stand closer, since the cards beside it take their width. Quality and calibration have a column only when a night has sub-frames; without any, a column of
 *  dashes said "broken" for every Seestar library. */
const COLUMNS_WITH_QUALITY = '@[50rem]:grid-cols-[5rem_minmax(9rem,1.6fr)_minmax(3rem,0.6fr)_minmax(6.5rem,1.1fr)_minmax(4.5rem,0.8fr)_minmax(7rem,1.2fr)_minmax(8rem,1.3fr)_1rem] @[64rem]:grid-cols-[6rem_minmax(12rem,2fr)_minmax(4rem,0.8fr)_minmax(7rem,1.2fr)_minmax(5rem,1fr)_minmax(8rem,1.3fr)_minmax(10.5rem,1.4fr)_2rem]';
const COLUMNS = '@[50rem]:grid-cols-[6rem_minmax(12rem,2fr)_minmax(5rem,1fr)_minmax(7rem,1.2fr)_minmax(5rem,1fr)_2rem]';

const NO_INTEGRATION_COLUMNS_WITH_QUALITY = '@[50rem]:grid-cols-[6rem_minmax(12rem,2fr)_minmax(5rem,1fr)_minmax(7rem,1.2fr)_minmax(8rem,1.3fr)_2rem]';
const NO_INTEGRATION_COLUMNS = '@[50rem]:grid-cols-[6rem_minmax(12rem,2fr)_minmax(5rem,1fr)_minmax(7rem,1.2fr)_2rem]';

/** The variant a night's files sit under (a mosaic, a filter run), as the Nights cards badge it; nothing for the object itself. */
function VariantBadge({ home, objectId, panels }: { home: string; objectId: string; panels: number }) {
  const { t } = useTranslation('library');
  const label = home !== objectId ? variantLabelOf(home) : null;
  if (!label && panels === 0) return null;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold leading-none ${variantBadgeClass(label ?? 'Mosaic')}`}>
      {(label ?? 'mosaic').toLowerCase().includes('mosaic') && <Layers className="h-3 w-3" aria-hidden="true" />}
      {[label, panels > 0 ? t('objectMedia.nights.panels', { count: panels }) : null].filter(Boolean).join(' · ')}
    </span>
  );
}

/** The objects a night's captures sit under: the object itself, or a variant of it (a mosaic, a filter run). The
 *  groups know them for every file; the loaded items are only the first page, and stand in for an older server. */
function objectsOf(night: Night, items: MediaItem[], objectId: string): string[] {
  const fromGroups = night.groups.flatMap(g => g.objectIds ?? []);
  const ids = fromGroups.length > 0 ? fromGroups : items.filter(i => i.kind !== 'processed').map(i => i.objectId);
  return ids.length > 0 ? [...new Set(ids)] : [objectId];
}

/** The mosaic panels a night's frames were shot for, across its exposure settings. */
const panelsOf = (settings: MediaGroup[]) => new Set(settings.flatMap(g => g.panels ?? [])).size;

/** The picture that stands for a night: a finished one, else the telescope's own, never a raw frame. */
function coverFor(items: MediaItem[]): MediaItem | undefined {
  const pictures = items.filter(i => i.isImage && !i.isFits && i.thumbUrl);
  return pictures.find(i => i.kind === 'processed') ?? pictures.find(i => i.kind === 'telescope') ?? pictures[0];
}

/** Observation groups carry `date|exposure`; pictures with no exposure (processed images, videos) sit under `date|`. */
const hasExposure = (g: MediaGroup): boolean => !g.key.endsWith('|');

/** The exposure a group is for, read from its key: `group.exposure` is only set when the group holds sub-frames, and a
 *  setting made of stacked pictures alone has none. */
const exposureOf = (g: MediaGroup): string => g.key.slice(g.key.indexOf('|') + 1);

/** One way of writing a night on this page: the tile corners use the same short month. */
function nightTitle(date: string): string {
  return formatDate(new Date(`${date}T12:00:00`), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
}

interface Night {
  date: string;
  /** Every observation group of the night, for the totals. */
  groups: MediaGroup[];
  /** One per exposure setting, shown when the night has more than one. */
  settings: MediaGroup[];
}

/** Folds observation groups back into nights. The server orders them already; a night keeps its first position. */
function nightsOf(groups: MediaGroup[]): Night[] {
  const byDate = new Map<string, Night>();
  for (const g of groups) {
    if (!g.date) continue;
    let night = byDate.get(g.date);
    if (!night) { night = { date: g.date, groups: [], settings: [] }; byDate.set(g.date, night); }
    night.groups.push(g);
    if (hasExposure(g)) night.settings.push(g);
  }
  return [...byDate.values()];
}

const sum = (groups: MediaGroup[], pick: (g: MediaGroup) => number): number => groups.reduce((n, g) => n + pick(g), 0);

/** What a night adds up to, from its observation groups and the loaded items. */
function totalsOf(groups: MediaGroup[], items: MediaItem[]) {
  const subCount = sum(groups, g => g.subCount);
  const pictures = sum(groups, g => g.count) - subCount;
  const processed = items.filter(isFinishedPicture).length;
  const frames = sum(groups, g => g.frames);
  const integrationSec = sum(groups, g => g.integrationSec ?? 0);
  const fromStacks = subCount === 0 && groups.some(g => g.integrationSource === 'stacks');
  return { subCount, pictures, processed, frames, integrationSec, fromStacks };
}

/**
 * The Nights tab: one row per night the object was shot, each opening that night's observation page. A night shot at
 * more than one exposure setting opens into one row per setting, so 30 s and 15 s frames are not run together. As a
 * grid, the same nights as cards led by their picture.
 */
export function NightsList({ objectId, observations, items, solar = false, layout = 'list', showIntegration = true }: {
  /** The object's own id, used for a night none of the loaded items can place. */
  objectId: string;
  /** The media groups with `group=observation`: a night at one exposure each. */
  observations: MediaGroup[];
  items: MediaItem[];
  /** The Sun: columns and links say day, not night. */
  solar?: boolean;
  layout?: NightsLayout;
  /** False for the Sun, Moon and planets, which have no integration time to report. */
  showIntegration?: boolean;
}) {
  const { t } = useTranslation('library');
  const { isDark, isNight } = useTheme();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const faint = isDark ? 'text-slate-600' : 'text-slate-300';
  const strong = isDark ? 'text-slate-200' : 'text-slate-700';

  const dateOfKey = new Map(observations.flatMap(g => (g.date ? [[g.key, g.date] as const] : [])));
  const byNight = new Map<string, MediaItem[]>();
  for (const i of items) {
    if (i.kind === 'project') continue;
    const date = dateOfKey.get(i.groupKey);
    if (!date) continue;
    const list = byNight.get(date);
    if (list) list.push(i); else byNight.set(date, [i]);
  }
  // Left out at the source, so no row, card or total can show one.
  const nights = nightsOf(showIntegration ? observations : observations.map(g => ({ ...g, integrationSec: null })));
  const anySubs = nights.some(n => n.groups.some(g => g.subCount > 0));
  // The logbook of every night listed, in one request: a mark on the nights where something was logged.
  const dates = nights.map(n => n.date).sort();
  const journal = useQuery({
    queryKey: ['journal', 'range', dates[0] ?? '', dates[dates.length - 1] ?? ''],
    queryFn: () => listJournal({ from: dates[0], to: dates[dates.length - 1] }),
    enabled: dates.length > 0,
    staleTime: 30_000,
    retry: false,
  });
  const logbookOf = (date: string, ids: string[]): JournalEntry[] =>
    entriesFor((journal.data ?? []).filter(e => e.night === date), ids);
  // The Sun, Moon and planets are not calibrated with darks and flats here: no column for them.
  const showCalibration = anySubs && showIntegration;
  // A night can sit under one of the object's variants (a mosaic, a filter), which has its own lights and so its own
  // plan. One plan per object, for all its nights: the calibration library is read once, not once a row.
  const nightsByObject = new Map<string, string[]>();
  for (const n of showCalibration ? nights : []) {
    if (!n.groups.some(g => g.subCount > 0)) continue;
    for (const id of objectsOf(n, byNight.get(n.date) ?? [], objectId)) {
      nightsByObject.set(id, [...(nightsByObject.get(id) ?? []), n.date]);
    }
  }
  const plans = useQueries({
    queries: [...nightsByObject].map(([id, dates]) => ({
      queryKey: ['night-calibration', id, dates.join(',')],
      queryFn: () => getStackingPlan(id, dates, false),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const planOf = new Map([...nightsByObject.keys()].map((id, index) => [id, plans[index]]));
  const calibrationOf = (date: string, ids: string[]): { groups: StackingPlanGroup[] | undefined; loading: boolean } => {
    const mine = ids.flatMap(id => planOf.get(id) ?? []);
    const loading = mine.some(p => p.isLoading);
    const loaded = mine.flatMap(p => (p.data ? [p.data] : []));
    return {
      groups: loading || loaded.length === 0 ? undefined : loaded.flatMap(d => d.groups.filter(g => g.night === date)),
      loading,
    };
  };
  const columns = showIntegration
    ? anySubs ? COLUMNS_WITH_QUALITY : COLUMNS
    : anySubs ? NO_INTEGRATION_COLUMNS_WITH_QUALITY : NO_INTEGRATION_COLUMNS;
  const header = `px-4 pb-2 pt-3 text-[0.6875rem] font-medium ${muted}`;
  const toggle = (date: string) => setOpen(prev => {
    const next = new Set(prev);
    if (!next.delete(date)) next.add(date);
    return next;
  });

  const cell = (value: React.ReactNode, title?: string, quiet = false) => (
    <span className={`hidden text-sm tabular-nums @[50rem]:block ${value ? (quiet ? muted : strong) : faint}`} title={title}>{value ?? '–'}</span>
  );
  const framesText = (frames: number, exposure: string | null): string =>
    exposure ? t('objectMedia.group.framesExposure', { count: frames, exposure }) : t('objectMedia.group.frames', { count: frames });
  const fromStacksTitle = t('objectMedia.nights.fromStacks');
  // The whole row is the link (the date carries it and stretches over the row); the settings chevron sits above it.
  const rowClass = `group relative grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-4 px-4 py-2.5 transition @[50rem]:gap-x-2 @[64rem]:gap-x-4 ${columns} ${
    isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
  }`;
  const stretchedLink = `after:absolute after:inset-0 after:content-[''] focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent-500`;
  const openLabel = t(solar ? 'objectMedia.nights.openDay' : 'objectMedia.nights.open');

  const all = nights.map(n => {
    const nightItems = byNight.get(n.date) ?? [];
    return { n, nightItems, totals: totalsOf(n.groups, nightItems) };
  });
  const grand = {
    pictures: all.reduce((s, x) => s + x.totals.pictures, 0),
    frames: all.reduce((s, x) => s + x.totals.frames, 0),
    integrationSec: all.reduce((s, x) => s + x.totals.integrationSec, 0),
  };

  const qualityHint = !anySubs && nights.length > 0 && (
    <p className={`mb-2 text-xs ${muted}`}>{t('objectMedia.nights.qualityNeedsSubs')}</p>
  );

  if (layout === 'grid') {
    return (
      <div>
        {qualityHint}
        <ul className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          {all.map(({ n, nightItems, totals }) => {
            const [home] = objectsOf(n, nightItems, objectId);
            const telescope = nightItems.find(i => i.telescope)?.telescope ?? null;
            const cover = coverFor(nightItems);
            const summary = [
              totals.pictures > 0 ? t('objectMedia.nights.pictures', { count: totals.pictures }) : null,
              totals.frames > 0 ? t('objectMedia.group.frames', { count: totals.frames }) : null,
              totals.integrationSec > 0 ? formatDuration(totals.integrationSec) : null,
            ].filter(Boolean).join(' · ');
            return (
              <li key={n.date}>
                <Link
                  to={`/observations/${encodeURIComponent(home)}/${encodeURIComponent(n.date)}`}
                  className={`group block overflow-hidden rounded-xl border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                    isDark ? 'border-slate-800 bg-slate-900/60 hover:bg-slate-800/60' : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <span className={`relative block aspect-video w-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                    {/* On the picture, as on the Nights cards, so the night's date keeps the whole line. */}
                    <span className="absolute left-2 top-2 z-10"><VariantBadge home={home} objectId={objectId} panels={panelsOf(n.settings)} /></span>
                    {cover?.thumbUrl
                      ? <img src={cover.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-cover" />
                      : <span className="flex h-full w-full items-center justify-center"><ImageOff className={`h-5 w-5 ${faint}`} aria-hidden="true" /></span>}
                  </span>
                  <span className="block p-3">
                    <span className={`block truncate text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{nightTitle(n.date)}</span>
                    <span className={`mt-0.5 flex items-center gap-1.5 truncate text-xs ${muted}`}>
                      {telescope && (
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: nightSafeColor(telescope.color, isNight) }} />
                      )}
                      <span className="truncate">{[telescope?.name, summary].filter(Boolean).join(' · ')}</span>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="@container">
      {qualityHint}
      <div className={`overflow-hidden rounded-xl border ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div className={`hidden gap-x-2 border-b @[50rem]:grid @[64rem]:gap-x-4 ${columns} ${header} ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <span />
          <span>{t(solar ? 'objectMedia.nights.col.day' : 'objectMedia.nights.col.night')}</span>
          <span>{t('objectMedia.nights.col.pictures')}</span>
          <span>{t('objectMedia.nights.col.frames')}</span>
          {showIntegration && <span>{t('objectMedia.nights.col.integration')}</span>}
          {anySubs && <span>{t('objectMedia.nights.col.quality')}</span>}
          {showCalibration && <span>{t('objectMedia.nights.col.calibration')}</span>}
          <span />
        </div>
        <ul className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
          {all.map(({ n, nightItems, totals }) => {
            const ids = objectsOf(n, nightItems, objectId);
            const [home] = ids;
            const telescope = nightItems.find(i => i.telescope)?.telescope ?? null;
            const cover = coverFor(nightItems);
            const exposures = new Set(n.settings.map(exposureOf));
            const expandable = n.settings.length > 1;
            const expanded = expandable && open.has(n.date);
            const frames = totals.frames > 0
              ? framesText(totals.frames, exposures.size === 1 ? [...exposures][0] : null)
              : null;
            const integration = totals.integrationSec > 0 ? formatDuration(totals.integrationSec) : null;
            const summary = [
              totals.pictures > 0 ? t('objectMedia.nights.pictures', { count: totals.pictures }) : null,
              frames,
              integration ? t('objectMedia.group.integration', { time: integration }) : null,
            ].filter(Boolean).join(' · ');
            const nightHref = `/observations/${encodeURIComponent(home)}/${encodeURIComponent(n.date)}`;
            // The ids the night page itself shows (it knows only `home`), so the count matches the tab it links to.
            const logged = logbookOf(n.date, [home]);
            const problems = logged.filter(e => e.kind === 'problem').length;
            return (
              <li key={n.date}>
                <div className={rowClass}>
                  {/* 16:9, like the pictures themselves: a square crop of a galaxy looks the same every night. */}
                  <span className={`flex h-14 w-24 items-center @[50rem]:w-20 @[64rem]:w-24 justify-center overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                    {cover?.thumbUrl
                      ? <img src={cover.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-cover" />
                      : <ImageOff className={`h-4 w-4 ${faint}`} aria-hidden="true" />}
                  </span>
                  <span className="min-w-0">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <Link to={nightHref} className={`block text-sm font-semibold ${stretchedLink} ${isDark ? 'text-slate-100' : 'text-slate-900'}`} aria-label={`${openLabel}: ${nightTitle(n.date)}`}>
                        {nightTitle(n.date)}
                      </Link>
                      <VariantBadge home={home} objectId={objectId} panels={panelsOf(n.settings)} />
                    </span>
                    <span className={`flex items-center gap-1.5 truncate text-xs ${muted}`}>
                      {telescope && (
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: nightSafeColor(telescope.color, isNight) }} />
                      )}
                      <span className="truncate">
                        {telescope?.name}
                        <span className="@[50rem]:hidden">{telescope && summary ? ' · ' : ''}{summary}</span>
                      </span>
                      {logged.length > 0 && (
                        // Above the row's own link, to the night's Logbook tab.
                        <Link
                          to={`${nightHref}?tab=logbook`}
                          title={problems > 0
                            ? t('objectMedia.nights.logbookProblems', { count: logged.length, problems })
                            : t('objectMedia.nights.logbook', { count: logged.length })}
                          className={`relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.6875rem] font-medium ${
                            problems > 0
                              ? isDark ? 'bg-red-500/10 text-red-300' : 'bg-red-50 text-red-700'
                              : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {problems > 0 ? <AlertTriangle className="h-3 w-3" aria-hidden="true" /> : <NotebookPen className="h-3 w-3" aria-hidden="true" />}
                          {logged.length}
                          <span className="sr-only">{problems > 0
                            ? t('objectMedia.nights.logbookProblems', { count: logged.length, problems })
                            : t('objectMedia.nights.logbook', { count: logged.length })}</span>
                        </Link>
                      )}
                    </span>
                  </span>
                  {/* Stacks and finished pictures told apart, since "2 images" never said which. */}
                  <span className="hidden min-w-0 @[50rem]:block">
                    {cell(totals.pictures > 0 ? String(totals.pictures) : null)}
                    {totals.processed > 0 && (
                      <span className={`block truncate text-[0.6875rem] ${muted}`}>{t('objectMedia.nights.processedCount', { count: totals.processed })}</span>
                    )}
                  </span>
                  <span className="hidden min-w-0 @[50rem]:block">
                    {cell(frames, totals.fromStacks ? fromStacksTitle : undefined, totals.fromStacks)}
                    {expandable && (
                      <button
                        type="button"
                        onClick={() => toggle(n.date)}
                        aria-expanded={expanded}
                        className={`relative z-10 mt-0.5 inline-flex items-center gap-1 rounded-lg text-[0.6875rem] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                          isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-700'
                        }`}
                      >
                        <ChevronDown className={`h-3 w-3 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                        {t('objectMedia.nights.settingsCount', { count: n.settings.length })}
                      </button>
                    )}
                  </span>
                  {showIntegration && cell(integration, totals.fromStacks ? fromStacksTitle : undefined, totals.fromStacks)}
                  {anySubs && (
                    <span className="hidden @[50rem]:block">
                      {totals.subCount > 0 ? <NightQuality objectId={home} date={n.date} /> : <span className={`text-sm ${faint}`}>–</span>}
                    </span>
                  )}
                  {showCalibration && (
                    <span className="hidden @[50rem]:block">
                      {totals.subCount > 0
                        ? <NightCalibration {...calibrationOf(n.date, ids)} />
                        : <span className={`text-sm ${faint}`}>–</span>}
                    </span>
                  )}
                  {/* The arrow shows on hover and focus: six "Open night" labels down a column said nothing six times. */}
                  <span className={`hidden w-4 items-center justify-end @[64rem]:w-8 opacity-0 @[50rem]:inline-flex transition group-hover:opacity-100 group-focus-within:opacity-100 ${isDark ? 'text-accent-400' : 'text-accent-600'}`} aria-hidden="true">
                    <ArrowRight className="h-4 w-4" />
                  </span>
                </div>

                {expandable && (
                  <button
                    type="button"
                    onClick={() => toggle(n.date)}
                    aria-expanded={expanded}
                    className={`flex w-full items-center gap-1.5 px-4 pb-2 pl-[8rem] text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500 @[50rem]:hidden ${
                      isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-700'
                    }`}
                  >
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                    {expanded ? t('objectMedia.nights.hideSettings') : t('objectMedia.nights.showSettings', { count: n.settings.length })}
                  </button>
                )}

                {expanded && (
                  <ul className={`border-t ${isDark ? 'border-slate-800 bg-slate-900/40' : 'border-slate-100 bg-slate-50/60'}`}>
                    {n.settings.map(g => {
                      const settingIntegration = g.integrationSec ? formatDuration(g.integrationSec) : null;
                      const settingPictures = g.count - g.subCount;
                      const quiet = g.integrationSource === 'stacks';
                      return (
                        <li key={g.key}>
                          <Link to={nightHref} className={`${rowClass} focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500`}>
                            <span />
                            <span className={`min-w-0 truncate pl-3 text-sm font-medium ${strong}`}>
                              {exposureOf(g)}
                              <span className={`@[50rem]:hidden ${muted}`}>
                                {' · '}{[
                                  settingPictures > 0 ? t('objectMedia.nights.pictures', { count: settingPictures }) : null,
                                  g.frames > 0 ? framesText(g.frames, exposureOf(g)) : null,
                                  settingIntegration,
                                ].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                            {cell(settingPictures > 0 ? String(settingPictures) : null)}
                            {cell(g.frames > 0 ? framesText(g.frames, exposureOf(g)) : null, quiet ? fromStacksTitle : undefined, quiet)}
                            {showIntegration && cell(settingIntegration, quiet ? fromStacksTitle : undefined, quiet)}
                            {anySubs && cell(null)}
                            {showCalibration && cell(null)}
                            <span className="hidden @[50rem]:block" />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {nights.length > 1 && (
          <div className={`hidden gap-x-2 border-t px-4 @[64rem]:gap-x-4 py-2.5 text-sm font-medium tabular-nums @[50rem]:grid ${columns} ${strong} ${isDark ? 'border-slate-800 bg-slate-900/40' : 'border-slate-200 bg-slate-50/60'}`}>
            <span />
            <span>{t(solar ? 'objectMedia.nights.totalDays' : 'objectMedia.nights.totalNights', { count: nights.length })}</span>
            <span>{grand.pictures > 0 ? grand.pictures : ''}</span>
            <span>{grand.frames > 0 ? t('objectMedia.group.frames', { count: grand.frames }) : ''}</span>
            {showIntegration && <span>{grand.integrationSec > 0 ? formatDuration(grand.integrationSec) : ''}</span>}
            {anySubs && <span />}
            {showCalibration && <span />}
            <span />
          </div>
        )}
      </div>
    </div>
  );
}
