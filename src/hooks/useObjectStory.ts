import { useTranslation } from 'react-i18next';
import { useQueries, useQuery } from '@tanstack/react-query';
import { getIntegrationByFilter, getLibraryObjects } from '../lib/api/library';
import { getCatalogEntry } from '../lib/api/catalog';
import { getObservationDetail, getObservations } from '../lib/api/observations';
import { listTelescopes } from '../lib/api/telescopes';
import { getSettings } from '../lib/api/settings';
import { formatDuration } from '../lib/captureMetrics';
import { formatNumber } from '../lib/formatLocale';
import { familyIds } from '../lib/variantFamily';
import { filterLabel, nightLabel, nightMoonPercent, storyNights } from '../lib/objectStory';
import type { BookFact } from '../lib/bookDesign';

/**
 * Everything a page says about one object: what the catalog has, its nights, and the facts as they print. Shared by the
 * one-object page and every kind of page in a book. `details` also reads each night's weather, times and note.
 */
export function useObjectStory(objectId: string, { details: needDetails = false }: { details?: boolean } = {}) {
  const { t } = useTranslation('observations');
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const object = objects.data?.find(o => o.id === objectId);
  const catalog = useQuery({
    queryKey: ['catalog', object?.catalogId],
    queryFn: () => getCatalogEntry(object!.catalogId),
    enabled: !!object?.catalogId,
    retry: false,
  });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const integration = useQuery({ queryKey: ['integration-filters', objectId], queryFn: () => getIntegrationByFilter(objectId) });
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  const settings = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });

  const nights = storyNights(observations.data ?? [], familyIds(objects.data, objectId), integration.data);
  const details = useQueries({
    queries: nights.map(n => ({
      queryKey: ['observation', n.objectId, n.date],
      queryFn: () => getObservationDetail(n.objectId, n.date),
      enabled: needDetails,
      staleTime: 5 * 60 * 1000,
    })),
  });
  const detailOf = (date: string) => details[nights.findIndex(n => n.date === date)]?.data;
  const scopeName = (id: string | null) => telescopes.data?.find(s => s.id === id)?.name ?? null;
  const totalSec = nights.reduce((s, n) => s + n.exposureSec, 0) || integration.data?.totalExposureSec || 0;
  const totalFrames = nights.reduce((s, n) => s + n.frames, 0) || integration.data?.totalFrames || 0;
  const rigs = [...new Set(nights.map(n => scopeName(n.telescopeId)).filter((n): n is string => !!n))];
  const name = object?.name ?? objectId;
  // The catalog's own text first (with any correction the user made). An object's stored text is otherwise the
  // Wikipedia summary fetched for it, which may be printed only with its credit (CC BY-SA 4.0).
  const ownText = catalog.data?.description?.trim() ?? '';
  const about = ownText || object?.description?.trim() || '';
  const aka = (catalog.data?.alsoKnownAs ?? object?.aliases ?? []).filter(a => a !== name && a !== object?.catalogId);
  const filterName = (filter: string | null) => filterLabel(filter, t);
  const span = nights.length === 0 ? null
    : nights.length > 1 ? `${nightLabel(nights[0].date)} – ${nightLabel(nights[nights.length - 1].date)}` : nightLabel(nights[0].date);
  const distance = object?.distanceLy ? t('objectStory.lightYears', { value: formatNumber(object.distanceLy, { maximumFractionDigits: 0 }) }) : null;

  const facts: Record<BookFact, [label: string, value: string | null]> = {
    type: [t('objectStory.facts.type'), object?.type || null],
    constellation: [t('objectStory.facts.constellation'), object?.constellation || null],
    magnitude: [t('objectStory.facts.magnitude'), object?.magnitude != null ? formatNumber(object.magnitude, { maximumFractionDigits: 1 }) : null],
    size: [t('objectStory.facts.size'), catalog.data?.size ?? null],
    distance: [t('objectStory.facts.distance'), distance],
    position: [t('objectStory.facts.position'), object?.ra && object.dec ? `${object.ra}, ${object.dec}` : null],
    names: [t('objectStory.facts.alsoKnownAs'), aka.length ? aka.join(', ') : null],
    integration: [t('objectStory.facts.integration'), totalSec ? formatDuration(totalSec) : null],
    frames: [t('objectStory.facts.frames'), totalFrames ? formatNumber(totalFrames) : null],
    dates: [t('objectStory.facts.span'), span],
    telescopes: [t('objectStory.facts.rig'), rigs.length ? rigs.join(', ') : null],
    filters: [t('objectStory.facts.filters'), integration.data?.filters.length
      ? integration.data.filters.map(f => `${filterName(f.filter)} ${formatDuration(f.exposureSec)}`).join(' · ') : null],
  };

  return {
    object, name, catalog: catalog.data, about, aboutFromWikipedia: !ownText && !!about, nights, detailOf, scopeName, rigs, totalSec, totalFrames,
    span, facts, filterName, integration: integration.data,
    tempUnit: settings.data?.temperatureUnit ?? ('fahrenheit' as const),
    moonOf: (date: string) => { const d = detailOf(date); return nightMoonPercent(date, d?.startTime ?? null, d?.endTime ?? null); },
    notes: nights.map(n => ({ date: n.date, text: detailOf(n.date)?.note?.notes?.trim() ?? '' })).filter(n => n.text),
  };
}

export type ObjectStoryData = ReturnType<typeof useObjectStory>;
