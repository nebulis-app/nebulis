import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { Copy, Images, Link2, Pencil, RefreshCw, Share2, Sparkles, Trash2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { buttonClass } from '../ui/buttonClass';
import type { AlbumSummary } from '../../lib/api/shares';
import { formatShareExpiry, SHARE_DOT, type AlbumShare } from './shareState';
import { AlbumMenu } from './AlbumMenu';
import { CoverImage } from './CoverImage';

interface Props {
  album: AlbumSummary;
  share: AlbumShare;
  /** Sharing is on for this server. Off, the card is only the album. */
  sharing: boolean;
  copied: boolean;
  updating: boolean;
  onOpen: () => void;
  onShare: () => void;
  onCopy: () => void;
  onUpdate: () => void;
  onRename: () => void;
  onDelete: () => void;
}

export function AlbumCard({ album, share, sharing, copied, updating, onOpen, onShare, onCopy, onUpdate, onRename, onDelete }: Props) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const { state, link } = share;
  const title = album.title || t('sharing.untitled');
  const expires = link ? new Date(link.expiresAt) : null;
  const date = expires ? formatShareExpiry(expires) : '';
  const status = {
    none: t('sharing.statusNone'),
    live: t('sharing.sharedUntil', { date }),
    changed: t('sharing.statusChanged'),
    broken: t('sharing.statusBroken'),
    expired: t('sharing.expiredOn', { date }),
  }[state];
  const empty = album.imageCount === 0;
  const main = buttonClass(state === 'changed' || state === 'broken' ? 'quiet' : 'secondary', 'md', isDark, 'min-w-0 flex-1');

  const menu = (
    <AlbumMenu
      label={t('sharing.albumActions', { title })}
      items={[
        ...(sharing && state !== 'none' ? [{ label: t('sharing.shareOptions'), icon: <Share2 className="h-4 w-4" aria-hidden="true" />, onSelect: onShare }] : []),
        { label: t('sharing.rename'), icon: <Pencil className="h-4 w-4" aria-hidden="true" />, onSelect: onRename },
        { label: t('sharing.deleteAlbum'), icon: <Trash2 className="h-4 w-4" aria-hidden="true" />, onSelect: onDelete, danger: true },
      ]}
    />
  );

  return (
    <li className={`relative flex flex-col overflow-hidden rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      <button type="button" onClick={onOpen} className="group flex flex-1 flex-col justify-start text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500">
        <span className={`relative flex aspect-[4/3] items-center justify-center overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
          {sharing && (state === 'live' || state === 'changed') && (
            <span className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-accent-300 ring-1 ring-inset ring-accent-300/50" title={t('sharing.filterShared')}>
              <Link2 className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">{t('sharing.filterShared')}</span>
            </span>
          )}
          {album.rules && (
            <span className="absolute left-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-accent-300 ring-1 ring-inset ring-accent-300/50" title={t('sharing.smart.badge')}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">{t('sharing.smart.badge')}</span>
            </span>
          )}
          <CoverImage src={album.coverUrl ?? null} fallback={<Images className="h-8 w-8 text-slate-500" aria-hidden="true" />} />
        </span>
        <span className={`block space-y-1 pl-4 pt-3 ${sharing ? 'pr-4' : 'pb-4 pr-16'}`}>
          <span className={`block truncate font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</span>
          <span className="block text-xs text-slate-500">{t('sharing.pictureCount', { count: album.imageCount })}</span>
          {sharing && (
            <span className={`flex items-center gap-2 text-[0.8125rem] ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              <span className={`h-2 w-2 shrink-0 rounded-full ${SHARE_DOT[state]}`} aria-hidden="true" />
              <span className="truncate">
                {status}
                {link?.countViews && state !== 'expired' && state !== 'broken' && <> &middot; {t('sharing.viewCount', { count: link.views })}</>}
              </span>
            </span>
          )}
        </span>
      </button>
      {sharing ? (
        <div className="flex justify-end gap-2 p-4">
          {state === 'none' && (
            <Tip text={empty ? t('sharing.hint') : undefined} describe={false} className="inline-flex">
              <button type="button" className={main} onClick={onShare} disabled={empty} aria-label={t('sharing.share')}>
                <Share2 className="h-4 w-4" aria-hidden="true" /> {t('sharing.share')}
              </button>
            </Tip>
          )}
          {state === 'expired' && (
            <button type="button" className={main} onClick={onShare} disabled={empty}>
              <Share2 className="h-4 w-4" aria-hidden="true" /> {t('sharing.shareAgain')}
            </button>
          )}
          {state === 'live' && link && (
            <button type="button" className={main} onClick={onCopy}>
              <Copy className="h-4 w-4" aria-hidden="true" /> {copied ? t('sharing.copied') : t('sharing.copy')}
            </button>
          )}
          {(state === 'changed' || state === 'broken') && (
            <button type="button" className={main} onClick={onUpdate} disabled={updating || empty}>
              <RefreshCw className={`h-4 w-4 ${updating ? 'animate-spin' : ''}`} aria-hidden="true" /> {t(state === 'broken' ? 'sharing.republish' : 'sharing.publishChanges')}
            </button>
          )}
          {menu}
        </div>
      ) : (
        // With no share button to sit beside, the menu goes next to the title instead of in a row of its own.
        <div className="absolute bottom-4 right-3">{menu}</div>
      )}
    </li>
  );
}
