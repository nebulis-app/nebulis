/** Fills in the words of a shared picture from the library (the Mac's `PictureShareFacts.swift`). */
import type { SessionFile } from '../types';
import { exposureSeconds, formatDuration } from './captureMetrics';
import { formatDate, formatNumber } from './formatLocale';
import { dateFromKey } from './nightWindow';
import type { ObservationDetail } from './api/observations';
import type { ShareWords } from './pictureShareCard';

export interface SharedPicture {
  path: string | null;
  fileName: string;
  /** The picture's own file, for a clean full-size download. */
  originalUrl: string;
  /** What to draw from, tried in order. */
  sources: string[];
  objectId: string | null;
  objectName: string;
  date: string | null;
  isProcessed: boolean;
}

type Facts = ShareWords['facts'];
type InPlace = (kind: string, place: string) => string;

const sameName = (a: string, b: string) => a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();

/** "M42 · Emission nebula in Orion". The catalog number is left out when it is already the name. */
export function shareSubtitle(o: { name: string; catalogId: string; type: string; constellation: string }, inPlace: InPlace): string {
  const kind = !o.type || o.type === 'Unknown' ? '' : o.type[0].toUpperCase() + o.type.slice(1).toLowerCase();
  const place = o.constellation === 'Unknown' ? '' : o.constellation ?? '';
  const what = kind && place ? inPlace(kind, place) : kind || place;
  const number = !o.catalogId || sameName(o.catalogId, o.name) ? '' : o.catalogId;
  return [number, what].filter(Boolean).join(' · ');
}

export function frameText(count: number, exposureSec: number | null | undefined): string {
  return exposureSec && exposureSec > 0
    ? `${formatNumber(count)} × ${formatNumber(exposureSec, { maximumFractionDigits: 1 })} s` : formatNumber(count);
}

/** What the telescope recorded for this one stack. */
export function factsOfFile(file: Pick<SessionFile, 'fileType' | 'frameCount' | 'exposure' | 'filter'> | undefined): Facts {
  if (!file || file.fileType !== 'stacked' || !file.frameCount) return {};
  const exposure = file.exposure ? exposureSeconds(file.exposure) : null;
  return {
    frames: frameText(file.frameCount, exposure),
    ...(exposure ? { integration: formatDuration(file.frameCount * exposure) } : {}),
    ...(file.filter ? { filter: file.filter } : {}),
  };
}

export const dateFact = (date: string) => formatDate(dateFromKey(date), { month: 'short', day: 'numeric', year: 'numeric' });

export function wordsForNight(night: ObservationDetail, path: string | null, telescope: string | null, inPlace: InPlace): ShareWords {
  const facts: Facts = {};
  const integration = night.night?.integrationSec ?? night.capture?.integrationSec;
  const frames = night.night?.framesStacked ?? night.capture?.framesStacked;
  if (integration) facts.integration = formatDuration(integration);
  if (frames) facts.frames = frameText(frames, night.capture?.exposureSec);
  if (night.capture?.filter) facts.filter = night.capture.filter;
  if (telescope) facts.telescope = telescope;
  if (night.locationLabel) facts.place = night.locationLabel;
  // The stack's own record says exactly what went into it, where the night may hold several.
  Object.assign(facts, factsOfFile(night.files.find(f => f.path === path)));
  facts.date = dateFact(night.date);
  return { title: night.objectName, subtitle: shareSubtitle({ ...night, name: night.objectName }, inPlace), facts };
}
