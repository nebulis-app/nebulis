import { useState, memo } from 'react';
import { Tip } from '../ui/Tip';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Heart, Images, Pencil, Send, Sparkles } from 'lucide-react';
import type { LibraryImage } from '../../lib/api/library';
import { formatDate } from '../../lib/formatLocale';
import { ObjectIdentity } from '../ui/ObjectIdentity';

interface ImageCardProps {
  image: LibraryImage;
  isDark: boolean;
  /** Takes the image, not a bound callback, so the page can pass one stable
   *  handler for every card — a fresh arrow per card would re-render the
   *  whole (unpaginated, potentially thousand-image) grid on every render. */
  onOpen: (image: LibraryImage) => void;
  onToggleFavorite: (img: LibraryImage) => void;
  /** Set while the grid is picking pictures: a click picks instead of opening. */
  selected?: boolean;
}

export const ImageCard = memo(function ImageCard({ image, isDark, onOpen, onToggleFavorite, selected }: ImageCardProps) {
  const picking = selected !== undefined;
  const { t } = useTranslation('library');
  const [imgError, setImgError] = useState(false);
  return (
    <div className={`group relative overflow-hidden rounded-2xl border transition-all ${selected ? 'ring-2 ring-accent-500' : ''} ${
      isDark ? 'bg-slate-900 border-slate-800 hover:border-accent-400'
             : 'bg-white border-slate-200 hover:border-accent-400 hover:shadow-md'
    }`}>
      <button
        type="button"
        onClick={() => onOpen(image)}
        aria-label={image.name}
        aria-pressed={selected}
        disabled={picking && !image.albumImageId}
        className={`relative block w-full aspect-square overflow-hidden disabled:opacity-40 ${picking ? 'cursor-pointer' : 'cursor-zoom-in'}`}
      >
        {imgError ? (
          <div className={`w-full h-full flex items-center justify-center ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
            <Images className={`w-10 h-10 opacity-30 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
          </div>
        ) : (
          <img src={image.thumbUrl} alt={image.name} loading="lazy"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
        )}
        {(image.isProcessed || image.isEdited || !!image.publishedOn?.length) && (
          <div className="absolute top-2 left-2 flex gap-1">
            {image.isProcessed && (
              <Tip text={t('imageCard.processedImage')} describe={false} className="inline-flex">
                <div className="p-1 rounded-full bg-accent-500/90 text-white shadow">
                  <Sparkles className="w-3 h-3" />
                </div>
              </Tip>
            )}
            {image.isEdited && (
              <Tip text={t('imageCard.editedImage')} describe={false} className="inline-flex">
                <div className="p-1 rounded-full bg-sky-500/90 text-white shadow">
                  <Pencil className="w-3 h-3" />
                </div>
              </Tip>
            )}
            {!!image.publishedOn?.length && (
              <Tip text={t('imageCard.published', { sites: image.publishedOn.map(s => (s === 'astrobin' ? 'AstroBin' : 'Reddit')).join(' · ') })} describe={false} className="inline-flex">
                <div className="p-1 rounded-full bg-emerald-600/90 text-white shadow">
                  <Send className="w-3 h-3" />
                </div>
              </Tip>
            )}
          </div>
        )}
      </button>
      {picking && image.albumImageId && (
        <span aria-hidden="true" className={`pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full ring-2 ring-white/80 ${selected ? 'bg-accent-500 text-slate-950' : 'bg-black/40'}`}>
          {selected && <Check className="w-4 h-4" />}
        </span>
      )}
      {/* The circle is 24px, in line with the Processed and Edited badges; the button around it is 40px, so it stays easy to hit. */}
      {!picking && <Tip text={image.isFavorite ? t('imageCard.removeFromFavorites') : t('imageCard.addToFavorites')} describe={false} className="absolute right-0 top-0 inline-flex">
        <button
          type="button"
          onClick={() => onToggleFavorite(image)}
          aria-label={image.isFavorite ? t('imageCard.removeFromFavorites') : t('imageCard.addToFavorites')}
          className={`group/fav rounded-full p-2 outline-none ${image.isFavorite ? 'opacity-100' : 'max-md:opacity-100 opacity-0 group-hover:opacity-100 touch:opacity-100 focus-visible:opacity-100'}`}
        >
          <span
            className={`flex rounded-full p-1 backdrop-blur-sm transition-all group-focus-visible/fav:ring-2 group-focus-visible/fav:ring-accent-500/60 ${
              image.isFavorite
                ? 'bg-accent-500/90 text-white group-hover/fav:bg-accent-600'
                : isDark
                  ? 'bg-black/50 text-white/70 group-hover/fav:bg-black/70 group-hover/fav:text-white'
                  : 'bg-white/70 text-slate-500 group-hover/fav:bg-white group-hover/fav:text-accent-600'
            }`}
          >
            <Heart className={`h-4 w-4 ${image.isFavorite ? 'fill-current' : ''}`} />
          </span>
        </button>
      </Tip>}

      <Link to={`/object/${encodeURIComponent(image.objectId)}`}
        className="block px-3 py-2.5 hover:bg-accent-500/5 transition-colors">
        <ObjectIdentity
          as="p"
          designation={image.objectId}
          name={image.objectName || image.objectId}
          hideDesignationFromAT
          size="sm"
          nameClassName={isDark ? 'text-slate-200' : 'text-slate-800'}
          designationClassName={isDark ? 'text-slate-400' : 'text-slate-500'}
          meta={image.date !== 'unknown'
            ? formatDate(new Date(image.date + 'T12:00:00'), { month: 'short', day: 'numeric', year: 'numeric' })
            : t('imageCard.unknownDate')}
          metaClassName={isDark ? 'text-slate-400' : 'text-slate-500'}
          title={image.objectName}
        />
      </Link>
    </div>
  );
});
