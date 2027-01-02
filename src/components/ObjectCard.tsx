import { useState, memo } from 'react';
import { Tip } from './ui/Tip';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles, CalendarDays, Heart, FileArchive } from 'lucide-react';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { NoPicture } from './ui/NoPicture';
import { toggleFavorite, getLibraryObjectThumbnailUrl } from '../lib/api/library';
import type { TelescopeProfile } from '../lib/api/telescopes';
import type { AstroObject } from '../types';
import { processingStatusLabel } from '../lib/processingStatus';
import { formatDate } from '../lib/formatLocale';
import { useTheme } from '../hooks/useTheme';
import { nightSafeColor } from '../lib/nightSafeColor';
import { LibraryIntegrationRemainingChips } from './planner/IntegrationRemainingChips';
import { ObjectIdentity } from './ui/ObjectIdentity';
import { classOfType, type ObjectClass } from '../lib/objectCategories';
import { DWARF_STARTRAILS_OBJECT_TYPE, DWARF_STARTRAILS_PLACEHOLDER_IMAGE } from '../lib/dwarfStartrails';
import { isSameName } from '../lib/sameName';

interface ObjectCardProps {
  object: AstroObject;
  isDark: boolean;
  /** Telescopes from the parent's `['telescopes']` query — passed in so this
   *  card stays Tier 3 (Dumb UI): renders only from props, owns no data. */
  telescopes: TelescopeProfile[];
  /** Dense grid: square-ish preview, name only, no type/session chips. */
  compact?: boolean;
  /** First night within Settings → Library → "Mark new objects": shows the New pill. Worked out by the page. */
  isNew?: boolean;
}

/** The type is a quiet label with one small class dot, not a filled badge in
 *  its own color family. Sixteen tinted pills across a grid turned the cards
 *  into a color chart and made the type compete with the photograph. The dot
 *  keeps "what kind of object is this" scannable while the card's color stays
 *  the orange brand accent and the pale gray of secondary text.
 *
 *  The three colors match the Library hero's class breakdown exactly (violet
 *  galaxy, cyan nebula, amber cluster), so the same family reads the same way
 *  in both places. The mapping itself comes from classOfType, not a second
 *  substring table here. */
const TYPE_DOT: Record<ObjectClass, { dark: string; light: string }> = {
  galaxy:  { dark: 'bg-violet-400', light: 'bg-violet-600' },
  nebula:  { dark: 'bg-cyan-400',   light: 'bg-cyan-600' },
  cluster: { dark: 'bg-amber-400',  light: 'bg-amber-600' },
};

function getTypeDot(type: string, isDark: boolean): string {
  const cls = classOfType(type);
  if (!cls) return isDark ? 'bg-slate-500' : 'bg-slate-400';
  return isDark ? TYPE_DOT[cls].dark : TYPE_DOT[cls].light;
}

/** A night (YYYY-MM-DD) as a local date in the reader's language; the raw text when it is not a date. */
function formatNight(night: string): string {
  const [y, m, d] = night.split('-').map(Number);
  return y && m && d ? formatDate(new Date(y, m - 1, d), { day: 'numeric', month: 'short', year: 'numeric' }) : night;
}

export const ObjectCard = memo(function ObjectCard({ object, isDark, telescopes, compact = false, isNew = false }: ObjectCardProps) {
  const { isNight } = useTheme();
  const { t } = useTranslation('library');
  // Other names for the same object, so a card called "NGC188" can still be
  // recognized as "C1 · Polarissima Cluster". Never repeats the shown name.
  const alsoKnownAs = [...(object.aliases ?? []), ...(object.nicknames ?? [])]
    .filter((n, i, all) => n.toLowerCase() !== object.name.toLowerCase()
      && n.toLowerCase() !== object.catalogId.toLowerCase()
      && all.findIndex(o => o.toLowerCase() === n.toLowerCase()) === i)
    .slice(0, 3)
    .join(' · ');
  const [imgLoaded, setImgLoaded] = useState(false);
  // A failed load is remembered per picture: when the list refreshes and the card gets a new image URL, try again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // Pass `galleryImageVersion` as the cache-buster: it combines the user's
  // selection with the source file's mtime, so re-uploading a custom image
  // (which keeps the path identical) still changes the URL and defeats the
  // browser's 24h cache. Falls back to bare galleryImage on older payloads.
  const imageUrl = getLibraryObjectThumbnailUrl(
    object.id, 400, 400,
    object.galleryImageVersion ?? object.galleryImage,
  );
  // The server says up front when there is nothing to fetch, so the placeholder shows with no request.
  const thumbnailFailed = failedUrl === imageUrl || object.hasThumbnail === false;
  // Star Trails has no catalog image to fall back to, so a card with no capture picture shows the same bundled
  // cover as the object page rather than the generic sparkle.
  const showStartrailsCover = thumbnailFailed && object.type === DWARF_STARTRAILS_OBJECT_TYPE;
  const imgError = thumbnailFailed && !showStartrailsCover;
  const displayUrl = showStartrailsCover ? DWARF_STARTRAILS_PLACEHOLDER_IMAGE : imageUrl;

  // Unifying Lens, not a Cache Hack: no setQueryData, no rollback. `mutationKey`
  // is shared by every ObjectCard instance, so Gallery.tsx's useMutationState
  // can overlay every in-flight toggle (including this card's own) onto the
  // 'library-objects' list for the Favorites filter, while this card derives
  // its own optimistic heart icon directly from favMutation below. When the
  // mutation settles, invalidation makes object.isFavorite authoritative again
  // for both — no local state to go stale, and no unconfirmed write can ever
  // masquerade as server truth.
  const favMutation = useMutation({
    mutationKey: ['toggle-object-favorite'],
    mutationFn: ({ next }: { objectId: string; next: boolean }) => toggleFavorite(object.id, next),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
    },
  });

  const favorited = favMutation.isPending
    ? (favMutation.variables?.next ?? object.isFavorite ?? false)
    : (object.isFavorite ?? false);

  // Telescopes arrive as a prop from the parent's `['telescopes']` query.
  // Render the dot stack only when ≥2 are configured and at least one
  // captured this object.
  const showTelescopeDots = telescopes.length >= 2 && (object.telescopeIds?.length ?? 0) > 0;
  const dotEntries = showTelescopeDots
    ? (object.telescopeIds ?? [])
        .map(id => telescopes.find(t => t.id === id))
        .filter((t): t is NonNullable<typeof t> => !!t)
        .slice(0, 3)
    : [];
  const scopeNames = dotEntries.map(scope => scope.name).join(', ');

  // One deliberate name instead of every text node in reading order: the
  // designation, common name, type and what has been shot of it.
  const accessibleName = [
    isSameName(object.catalogId, object.name) ? null : object.catalogId,
    object.name,
    object.type,
    (object.sessionCount ?? 0) > 0
      ? t('objectCard.observationCount', { count: object.sessionCount })
      : null,
    (object.projectArchiveCount ?? 0) > 0
      ? t('objectCard.projectArchiveCount', { count: object.projectArchiveCount })
      : null,
    // The dots say which telescopes only by color and a hover tooltip, so the name says it in words.
    scopeNames ? t('objectCard.capturedWith', { names: scopeNames }) : null,
  ].filter(Boolean).join(', ');


  return (
    <Link
      to={`/object/${encodeURIComponent(object.id)}`}
      aria-label={accessibleName}
      className={`group card-hover flex flex-col h-full rounded-2xl overflow-hidden border transition-all ${
        isDark
          ? 'bg-slate-900 border-slate-800 hover:border-accent-400'
          : 'bg-white border-slate-200 hover:border-accent-400 hover:shadow-md'
      }`}
    >
      {/* Preview area with sky image. In the light theme it is inset like a print on a mat, so a dark sky reads as a picture on the card
          and not as a black slab cut into it. */}
      <div className={`relative overflow-hidden shrink-0 ${compact ? 'h-28 sm:h-auto sm:aspect-[4/3]' : 'h-28 sm:h-48'} ${
        isDark
          ? 'bg-gradient-to-br from-slate-800 via-slate-900 to-slate-800'
          : 'm-2 rounded-xl bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 ring-1 ring-slate-900/10'
      }`}>
        {/* Sky survey image */}
        {!imgError && (
          <img
            src={displayUrl}
            alt={object.name}
            loading="lazy"
            onLoad={() => setImgLoaded(true)}
            onError={() => setFailedUrl(imageUrl)}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {/* Catalog ID while the picture is still coming in. The finished card
            carries the designation in its identity block instead, so the
            photograph is never captioned twice. */}
        <div className="absolute inset-0 flex items-center justify-center z-10">
          {(!imgLoaded || imgError) && (
            imgError ? (
              // The name is under the picture already; saying it again here is what made an unpictured card read three times.
              <NoPicture small={compact} />
            ) : (
              <div className="text-center max-w-full px-2">
                <Sparkles className={`${compact ? 'w-6 h-6 sm:w-6 sm:h-6' : 'w-6 h-6 sm:w-10 sm:h-10'} mx-auto mb-1 sm:mb-2 ${isDark ? 'text-accent-500/40' : 'text-accent-400/50'}`} />
                <span className={`block truncate font-display font-bold text-lg ${compact ? 'sm:text-base' : 'sm:text-3xl'} tracking-tight ${
                  isDark ? 'text-slate-300' : 'text-slate-600'
                }`}>
                  {object.catalogId}
                </span>
              </div>
            )
          )}
        </div>

        {/* Top-right overlay row: favorite heart, then the processing-status
            pill to its right — same translucent glass idiom as the heart
            button and the telescope dot stack, since this sits over the
            photo, not the card's light/dark body. */}
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1.5">
          <button
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); favMutation.mutate({ objectId: object.id, next: !favorited }); }}
            className={`p-1.5 rounded-full bg-black/30 backdrop-blur-sm hover:bg-black/50 transition-all ${
              favorited ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 touch:opacity-100'
            }`}
            aria-label={favorited ? t('objectCard.removeFromFavorites') : t('objectCard.addToFavorites')}
          >
            <Heart
              className={`w-4 h-4 transition-colors ${favorited ? 'text-accent-400 fill-accent-400' : 'text-white/70'}`}
            />
          </button>
          {/* Only shown once the object has left its default state — a
              permanent "Unprocessed" pill on every untouched card would be
              pure noise, same reasoning the session-count line already
              follows. Always visible (not hover-gated like the heart above):
              this is a status to be seen at a glance, not an action to keep quiet. */}
          {/* New: the first night is recent (see lib/newObjects.ts). Plain glass like the other chrome on the photo:
              the accent is the same amber as the Processing pill beside it, and the two must not read alike. */}
          {isNew && (
            <Tip
              text={object.firstSessionDate ? t('objectCard.newSince', { date: formatNight(object.firstSessionDate) }) : undefined}
              describe={false}
              className="inline-flex"
            >
              <span className="px-2 py-1 rounded-full text-[0.6875rem] font-medium leading-none whitespace-nowrap backdrop-blur-sm ring-1 ring-inset bg-black/40 text-white ring-white/30">
                {t('objectCard.new')}
              </span>
            </Tip>
          )}
          {/* The title leaves out a folder's "_mosaic" ending when there is no catalog name (server tidyName.ts), so this says it. */}
          {/_mosaic$/i.test(object.id) && isSameName(object.name, object.id.replace(/_mosaic$/i, '')) && (
            <span className="px-2 py-1 rounded-full text-[0.6875rem] font-medium leading-none whitespace-nowrap backdrop-blur-sm ring-1 ring-inset bg-black/40 text-white ring-white/30">
              {t('objectCard.mosaic')}
            </span>
          )}
          {object.processingStatus && object.processingStatus !== 'unprocessed' && (
            <span
              className={`px-2 py-1 rounded-full text-[0.6875rem] font-medium leading-none whitespace-nowrap backdrop-blur-sm ring-1 ring-inset on-dark ${
                object.processingStatus === 'processing'
                  ? 'bg-amber-500/20 text-amber-300 ring-amber-400/30'
                  : 'bg-emerald-500/20 text-emerald-300 ring-emerald-400/30'
              }`}
            >
              {processingStatusLabel(object.processingStatus, t)}
            </span>
          )}
        </div>

        {/* Telescope dot stack — one dot per telescope that captured this
            object, only rendered when ≥2 telescopes are configured. */}
        {dotEntries.length > 0 && (
          <Tip text={scopeNames} describe={false} className="absolute top-2 left-2 z-10 inline-flex">
            <div
              className="flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-black/40 backdrop-blur-sm"
              role="img"
              aria-label={scopeNames}
            >
              {dotEntries.map((t, i) => (
                <span
                  key={t.id}
                  className="w-1.5 h-1.5 rounded-full ring-1 ring-white/20"
                  style={{ backgroundColor: nightSafeColor(t.color, isNight, i) }}
                />
              ))}
            </div>
          </Tip>
        )}
      </div>

      {/* Content */}
      <div className={`flex flex-col flex-1 ${compact ? 'p-2 sm:p-2.5' : 'p-3 sm:p-4'}`}>
        <ObjectIdentity
          as="h2"
          designation={object.catalogId}
          name={object.name}
          meta={!compact ? alsoKnownAs : undefined}
          size="md"
          nameClassName={compact ? 'sm:text-xs' : isDark ? 'text-slate-100' : 'text-slate-900'}
          designationClassName={isDark ? 'text-slate-400' : 'text-slate-500'}
          metaClassName={`hidden sm:block ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
          title={object.name}
        />

        {/* Footer pinned to the bottom so cards in a row line up. Campaign
            progress ("4h left · D2", nothing when no goals) sits above the
            type chip and count; both are hidden on the compact grid. */}
        <div className={`${compact ? 'hidden' : 'block'} mt-auto pt-2 sm:pt-3`}>
        {!compact && (
          <div className="mb-2 flex flex-wrap items-center gap-1 empty:hidden">
            <LibraryIntegrationRemainingChips libraryObjectId={object.id} isDark={isDark} />
          </div>
        )}
        {/* Wraps on a phone, where two cards share 390px, so the type keeps
            its full name and the count drops below it. From sm up it is always
            one line, so footers align across a row: each count is its icon and
            number, with the words in the tooltip, and a long type truncates. */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-1">
          <span title={object.type} className={`inline-flex min-w-0 max-w-full items-center gap-1.5 text-[0.6875rem] sm:text-xs ${
            isDark ? 'text-slate-400' : 'text-slate-500'
          }`}>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${getTypeDot(object.type, isDark)}`} aria-hidden="true" />
            <span className="truncate">{object.type}</span>
          </span>

{((object.sessionCount ?? 0) > 0 || (object.projectArchiveCount ?? 0) > 0) && (
            <span className="ml-auto shrink-0 whitespace-nowrap flex flex-col items-end gap-0.5 sm:flex-row sm:items-center sm:gap-2.5">
              {object.sessionCount !== undefined && object.sessionCount > 0 && (
                <Tip
                  text={t('objectCard.observationCount', { count: object.sessionCount })}
                  describe={false}
                  className="inline-flex"
                >
                  <span className={`inline-flex items-center gap-1 text-xs tabular-nums ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}>
                    <CalendarDays className="w-3 h-3" aria-hidden="true" />
                    <span className="sm:hidden">{t('objectCard.observationCount', { count: object.sessionCount })}</span>
                    <span className="hidden sm:inline">{object.sessionCount}</span>
                  </span>
                </Tip>
              )}
              {/* Only shown once a processing project (Siril/PixInsight .zip) has
                  actually been archived for this object — most objects have none,
                  and a permanent "0 projects" line would just be noise. */}
              {(object.projectArchiveCount ?? 0) > 0 && (
                <Tip
                  text={t('objectCard.projectArchiveCount', { count: object.projectArchiveCount })}
                  describe={false}
                  className="inline-flex"
                >
                  <span className={`inline-flex items-center gap-1 text-xs tabular-nums ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}>
                    <FileArchive className="w-3 h-3" aria-hidden="true" />
                    <span className="sm:hidden">{t('objectCard.projectArchiveCount', { count: object.projectArchiveCount })}</span>
                    <span className="hidden sm:inline">{object.projectArchiveCount}</span>
                  </span>
                </Tip>
              )}
            </span>
          )}
        </div>

        </div>

      </div>
    </Link>
  );
});
