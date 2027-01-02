/**
 * One object in a catalog board grid.
 *
 * Imaged objects are shown in full color inside a 2px accent ring. Un-imaged
 * ones sit desaturated and dim, and come up to full color on hover, so a
 * board reads at a glance as "what I have caught" against "what is still out
 * there" without either state being invisible.
 */
import { memo, useState, type CSSProperties } from 'react';
import { NoPicture } from '../ui/NoPicture';
import { Tip } from '../ui/Tip';
import { getCatalogStaticThumbnailUrl, getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { catalogDisplayId } from '../../lib/catalogMeta';
import type { CatalogProgressObject } from '../../lib/api/catalogs';
import { Check, Layers, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FitAssessment } from '../../lib/telescopeFov';
import { fitDisplayStrings } from '../../lib/telescopeFov';
import { FitBadge } from '../FitBadge';

interface Props {
  object: CatalogProgressObject;
  isDark: boolean;
  /**
   * Theme accent as a color value. Passed in rather than taken from a
   * utility class because only a fixed whitelist of accent-* classes is
   * re-mapped for the night and space themes.
   */
  accent: string;
  /** How this object sits in the current telescope's frame, precomputed once
   *  per board render (`CatalogBoard`'s `fitById`) rather than per tile —
   *  `null` when the object's angular size isn't known. Explains the "Best
   *  frame fit" sort and is shown regardless of which sort is active. */
  fit: FitAssessment | null;
  /** Whether this object is on the wishlist, precomputed once per board
   *  render (`CatalogBoard`'s wishlist `idSet`) for the same reason as `fit`. */
  inWishlist: boolean;
  /** Takes the object id, not a bound callback, so the board can pass its
   *  setState setter directly — a stable reference `memo` can actually rely
   *  on, instead of a fresh arrow that would re-render every tile whenever
   *  the board re-renders (as-typed on a 400-object catalog like Herschel 400). */
  onSelect: (id: string) => void;
  /** Takes the object id for the same reason as `onSelect`. */
  onToggleWishlist: (id: string) => void;
}

export const CatalogTile = memo(function CatalogTile({ object, isDark, accent, fit, inWishlist, onSelect, onToggleWishlist }: Props) {
  const { t } = useTranslation('catalogs');
  const staticUrl = getCatalogStaticThumbnailUrl(object.id);
  const apiUrl = getCatalogThumbnailUrl(object.id, object.majorAxisArcmin);
  const imaged = object.isImaged;
  // Both the shipped picture and the server's fall back have failed: show the shared no-picture state.
  const [noPicture, setNoPicture] = useState(false);
  // Imaged through another object's frame (M43 when M42 was shot): same credit,
  // but say where the images actually are.
  const inFrameHost = object.imagedVia?.[0]?.name ?? null;
  const fitStrings = fit ? fitDisplayStrings(fit, t) : null;

  // Secondary line: prefer the common name. Without one, the type alone repeats down the board ("Globular Cluster" six
  // times in two rows), so the constellation goes beside it.
  const displayId = catalogDisplayId(object.id);
  const hasCommonName = object.name !== object.id && object.name !== displayId;
  const subtitle = hasCommonName
    ? object.name
    : object.constellation ? `${object.type} · ${object.constellation}` : object.type;

  return (
    // The tile and its wishlist star are two buttons side by side: one cannot sit inside the other.
    <div className="group relative aspect-square transition-transform duration-200 ease-out hover:-translate-y-0.5">
    <button
      type="button"
      onClick={() => onSelect(object.id)}
      className={`on-dark absolute inset-0 h-full w-full overflow-hidden rounded-2xl bg-slate-950 text-left
        transition-shadow duration-200 ease-out hover:shadow-[0_12px_40px_-8px_rgba(0,0,0,0.3)]
        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2
        ${isDark ? 'focus-visible:ring-offset-slate-950' : 'focus-visible:ring-offset-slate-50'}
        focus-visible:ring-accent-500/40`}
      aria-label={inFrameHost
        ? t('catalogTile.inFrameAriaLabel', { id: displayId, name: object.name, host: inFrameHost })
        : imaged
        ? t('catalogTile.imagedAriaLabel', { id: displayId, name: object.name })
        : t('catalogTile.notImagedAriaLabel', { id: displayId, name: object.name })}
    >
      {noPicture && <div className="absolute inset-0"><NoPicture small className="pb-10" /></div>}
      <img
        src={staticUrl}
        onError={(e) => {
          const img = e.currentTarget;
          if (img.src !== apiUrl) img.src = apiUrl;
          else setNoPicture(true);
        }}
        alt=""
        aria-hidden="true"
        loading="lazy"
        className={`w-full h-full object-cover transition-[filter,opacity] duration-150 ease-out ${noPicture ? 'hidden' : ''}
          ${imaged
            ? 'saturate-110 group-hover:brightness-110'
            : 'saturate-0 opacity-30 brightness-75 group-hover:saturate-100 group-hover:opacity-95 group-hover:brightness-100'
          }`}
      />

      {/* Scrim: holds the label legible over any sky field */}
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/55 to-transparent" />

      {/* Frame, an inset ring so geometry never shifts: a 2px accent ring for imaged,
          a 1px slate-800 hairline otherwise, lightening to white on hover so amber stays for imaged. */}
      <div
        className={`absolute inset-0 rounded-2xl pointer-events-none ring-inset ${imaged ? 'ring-2' : 'ring-1 ring-slate-800'}`}
        style={imaged ? { '--tw-ring-color': accent } as CSSProperties : undefined}
      />
      {!imaged && (
        <div
          className="absolute inset-0 rounded-2xl pointer-events-none opacity-0 ring-1 ring-inset ring-white/30 transition-opacity duration-150 group-hover:opacity-100"
        />
      )}

      {/* Imaged badge */}
      {imaged && (
        <div
          className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full"
          style={{ background: accent }}
        >
          <Check className="w-3.5 h-3.5 text-slate-950" strokeWidth={3.5} />
        </div>
      )}

      {/* Magnitude + frame-fit badge, kept out of the way until the tile is
          hovered. FitBadge is always passed isDark regardless of the app
          theme: the photo underneath is dark in every theme, so its
          translucent-on-dark variant is what reads, the same reasoning as
          the magnitude chip's fixed bg-slate-950/60 below. Shifted down to
          leave room for the wishlist star above it. */}
      {(object.magnitude != null || fitStrings) && (
        <div className="absolute top-9 left-2 flex flex-col items-start gap-1 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
          {object.magnitude != null && (
            <div className="rounded-full bg-black/30 px-1.5 py-0.5 text-[0.6875rem] font-medium tabular-nums text-white/90 ring-1 ring-inset ring-white/15 backdrop-blur-sm">
              {t('catalogTile.magnitude', { value: object.magnitude.toFixed(1) })}
            </div>
          )}
          {fit && fitStrings && (
            <FitBadge tag={fit.tag} label={fitStrings.short} title={fitStrings.label} isDark className="backdrop-blur-sm" />
          )}
        </div>
      )}

      {/* Label */}
      <div className="absolute inset-x-0 bottom-0 p-2.5">
        <div className="flex items-baseline gap-1.5">
          <span className={`font-display text-base font-bold leading-none tracking-wide sm:text-xl ${imaged ? 'text-white' : 'text-white/70'}`}>
            {displayId}
          </span>
          {object.constellation && hasCommonName && (
            <span className="ml-auto truncate text-[0.6875rem] text-white/80 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              {object.constellation}
            </span>
          )}
        </div>
        <div title={subtitle} className={`font-display mt-1 truncate text-sm font-semibold leading-tight ${imaged ? 'text-white' : 'text-white/60'}`}>
          {subtitle}
        </div>
        {inFrameHost && (
          <div className="mt-1 flex items-center gap-1 truncate text-[0.6875rem] font-medium text-white">
            <Layers className="w-3 h-3 shrink-0" style={{ color: accent }} aria-hidden="true" />
            <span className="truncate">{t('catalogTile.inFrame', { host: inFrameHost })}</span>
          </div>
        )}
        {imaged && object.sessionCount > 0 && (
          <div className="mt-1 hidden text-[0.6875rem] tabular-nums text-white/80 group-hover:block">
            {t('catalogTile.sessionCount', { count: object.sessionCount })}
          </div>
        )}
      </div>
    </button>

      {/* Wishlist toggle. Persistent once starred so a wishlisted object reads
          at a glance without hovering; hover-revealed otherwise, same as the
          magnitude/fit chips it sits above. */}
      <Tip text={inWishlist ? t('catalogTile.removeFromWishlist') : t('catalogTile.addToWishlist')} describe={false} className="absolute top-2 left-2 z-10 inline-flex">
        <button
          type="button"
          onClick={() => onToggleWishlist(object.id)}
          aria-pressed={inWishlist}
          aria-label={inWishlist
            ? t('catalogTile.removeFromWishlistAriaLabel', { name: object.name })
            : t('catalogTile.addToWishlistAriaLabel', { name: object.name })}
          className={`flex h-6 w-6 items-center justify-center rounded-full backdrop-blur-sm transition ${
            inWishlist
              ? 'bg-accent-500 text-slate-950 opacity-100'
              : 'bg-black/30 text-white/80 opacity-0 hover:text-accent-300 group-hover:opacity-100 touch:opacity-100'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${inWishlist ? 'fill-current' : ''}`} />
        </button>
      </Tip>
    </div>
  );
});
