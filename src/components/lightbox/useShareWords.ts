import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getIntegrationByFilter, getLibraryObjects, getLibrarySessions } from '../../lib/api/library';
import { getObservationDetail } from '../../lib/api/observations';
import { listTelescopes } from '../../lib/api/telescopes';
import { formatDuration } from '../../lib/captureMetrics';
import { formatNumber } from '../../lib/formatLocale';
import { dateFact, shareSubtitle, wordsForNight, type SharedPicture } from '../../lib/pictureShareFacts';
import type { ShareWords } from '../../lib/pictureShareCard';

const orNull = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/**
 * What the library knows about a picture. A telescope's own stack is described by its night; a processed picture by
 * the object's totals, since nothing says which nights went into it. Whatever could not be read is simply left empty.
 */
export function useShareWords(picture: SharedPicture): { words: ShareWords; pending: boolean } {
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();
  const { objectId, date, path, isProcessed, objectName } = picture;
  const { data, isPending } = useQuery({
    queryKey: ['picture-share-words', objectId, date, path, isProcessed],
    staleTime: 30_000,
    // Each call already gives up quietly; asking again would only hold the window up.
    retry: false,
    queryFn: async (): Promise<ShareWords> => {
      const words: ShareWords = { title: objectName, subtitle: '', facts: date ? { date: dateFact(date) } : {} };
      if (!objectId) return words;
      const inPlace = (kind: string, place: string) => t('shareDialog.kindInPlace', { kind, place });
      const telescopes = orNull(queryClient.fetchQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 30_000 }));
      const nameOf = async (id: string | null | undefined) => (await telescopes)?.find(s => s.id === id)?.name ?? null;

      if (!isProcessed && date) {
        const night = await orNull(getObservationDetail(objectId, date));
        if (night) return wordsForNight(night, path, await nameOf(night.telescopeId), inPlace);
      }
      const [objects, totals, nights] = await Promise.all([
        orNull(queryClient.fetchQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 60_000 })),
        orNull(getIntegrationByFilter(objectId)),
        orNull(getLibrarySessions(objectId, { includeVariants: true })),
      ]);
      const object = objects?.find(o => o.id === objectId);
      if (object) {
        words.title = object.name;
        words.subtitle = shareSubtitle(object, inPlace);
      }
      if (totals && totals.totalExposureSec > 0) words.facts.integration = formatDuration(totals.totalExposureSec);
      if (totals && totals.totalFrames > 0) words.facts.frames = formatNumber(totals.totalFrames);
      const ids = new Set((nights ?? []).flatMap(n => (n.telescopeId ? [n.telescopeId] : [])));
      const only = ids.size === 1 ? await nameOf([...ids][0]) : null;
      if (only) words.facts.telescope = only;
      return words;
    },
  });
  return { words: data ?? { title: objectName, subtitle: '', facts: {} }, pending: isPending };
}
