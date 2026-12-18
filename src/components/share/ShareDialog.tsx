import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, Plus, QrCode, RefreshCw, Share2, Trash2, X } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Modal } from '../ui/Modal';
import { ConfirmModal } from '../ConfirmModal';
import { buttonClass } from '../ui/buttonClass';
import { getInputClass } from '../ui/formClasses';
import { Select } from '../ui/Select';
import { deleteShare, getShareSettings, updateShare, type AlbumSummary, type ShareLinkView } from '../../lib/api/shares';
import { PublishSheet } from './PublishSheet';
import { ShareProblem } from './ShareProblem';
import { copyLink } from './copyLink';
import { formatShareExpiry } from './shareState';
import { SHARE_MAX_IMAGES } from './albumPictures';

type Lifetime = 7 | 30 | 90;

/** The closest choice to what the link was published with. */
function lifetimeOf(link: ShareLinkView): Lifetime {
  const days = Math.round((link.expiresAt - (link.publishedAt ?? link.createdAt)) / 86_400_000);
  return days <= 7 ? 7 : days <= 30 ? 30 : 90;
}

interface LinkRowProps {
  link: ShareLinkView;
  now: number;
  title: string;
  albumUpdatedAt: number;
  onStop: () => void;
  /** With more than one link, each card owns its own stop action. */
  showStopInCard: boolean;
}

function LinkRow({ link, now, title, albumUpdatedAt, onStop, showStopInCard }: LinkRowProps) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const qc = useQueryClient();
  const expired = link.expiresAt <= now;
  const broken = !expired && !!link.pageMissing;
  const stale = !expired && !broken && (!!link.changed || (link.publishedAt ?? 0) < albumUpdatedAt);
  const settings = useQuery({ queryKey: ['share-settings'], queryFn: getShareSettings });
  const localOnly = !!settings.data && !settings.data.publicUrl;
  const address = useRef<HTMLInputElement>(null);
  const qrId = useId();
  const [copied, setCopied] = useState<boolean | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [lifetime, setLifetime] = useState<Lifetime>(() => lifetimeOf(link));

  const refresh = () => qc.invalidateQueries({ queryKey: ['shares'] });
  const update = useMutation({ mutationFn: () => updateShare(link.id, lifetime), onSuccess: refresh });

  const copy = async () => {
    const done = await copyLink(link.url);
    setCopied(done);
    if (!done) address.current?.select();
  };
  const toggleQr = async () => {
    if (qr) return setQr(null);
    // Loaded on demand: most visits never ask for a code.
    const { toDataURL } = await import('qrcode');
    setQr(await toDataURL(link.url, { width: 480, margin: 2 }));
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const ghost = buttonClass('ghost', 'md', isDark, '!px-3');
  const date = formatShareExpiry(new Date(link.expiresAt));

  return (
    <li className={`space-y-3 rounded-2xl border p-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem]">
        {expired ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-red-500">
            <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
            {t('sharing.expiredOn', { date })}
          </span>
        ) : broken ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-red-500">
            <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
            {t('sharing.statusBroken')}
          </span>
        ) : (
          <>
            <span className={`inline-flex items-center gap-1.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              <span className={`h-2 w-2 shrink-0 rounded-full ${stale ? 'bg-accent-500' : 'bg-emerald-500'}`} aria-hidden="true" />
              {stale ? t('sharing.statusChanged') : t('sharing.live')}
            </span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span className="text-slate-500">{t('sharing.expiresOn', { date })}</span>
          </>
        )}
        {link.countViews && <span className="text-slate-500">&middot; {t('sharing.viewCount', { count: link.views })}</span>}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input ref={address} readOnly value={link.url} aria-label={t('sharing.linkAddress')} onFocus={event => event.target.select()} className={`${getInputClass(isDark)} min-w-0 flex-1 ${expired ? 'line-through' : ''}`} />
        {!expired && !broken && (
          <button type="button" className={buttonClass('primary', 'md', isDark, 'w-full sm:w-auto')} onClick={copy}>
            <Copy className="h-4 w-4" aria-hidden="true" /> {copied ? t('sharing.copied') : t('sharing.copy')}
          </button>
        )}
      </div>
      {broken && <p className="text-xs text-slate-500">{t('sharing.brokenHint')}</p>}
      {!expired && !broken && localOnly && <p className="text-xs text-slate-500">{t('sharing.localOnly')}</p>}
      {copied === false && <p role="status" className="text-xs text-slate-500">{t('sharing.copyFailed')}</p>}
      {copied === true && <span role="status" className="sr-only">{t('sharing.linkCopied')}</span>}
      {!expired && !broken && (
        <div className="flex flex-wrap items-center gap-1">
          <a className={ghost} href={link.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" aria-hidden="true" /> {t('sharing.viewPage')}</a>
          <button type="button" className={ghost} onClick={toggleQr} aria-expanded={!!qr} aria-controls={qrId}>
            <QrCode className="h-4 w-4" aria-hidden="true" /> {qr ? t('sharing.hideQr') : t('sharing.qrCode')}
          </button>
          {canShare && (
            <button type="button" className={ghost} onClick={() => { navigator.share({ title, url: link.url }).catch(() => { /* dismissed */ }); }}>
              <Share2 className="h-4 w-4" aria-hidden="true" /> {t('sharing.sendTo')}
            </button>
          )}
        </div>
      )}
      {qr && !expired && !broken && (
        <div id={qrId} className="flex justify-center">
          <img src={qr} alt={t('sharing.qrAlt')} className="h-[148px] w-[148px] rounded-xl bg-white p-2 sm:h-[168px] sm:w-[168px]" />
        </div>
      )}
      {!expired && (
        <div className={`border-t pt-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[0.8125rem] text-slate-500">{t('sharing.lifetime')}</span>
            <Select className="w-auto" aria-label={t('sharing.lifetime')} value={lifetime} onChange={event => setLifetime(Number(event.target.value) as Lifetime)}>
              <option value={7}>{t('sharing.days7')}</option>
              <option value={30}>{t('sharing.days30')}</option>
              <option value={90}>{t('sharing.days90')}</option>
            </Select>
            <button type="button" className={buttonClass(stale || broken ? 'quiet' : 'secondary', 'md', isDark, 'ml-auto')} onClick={() => update.mutate()} disabled={update.isPending}>
              <RefreshCw className={`h-4 w-4 ${update.isPending ? 'animate-spin' : ''}`} aria-hidden="true" />
              {t(broken ? 'sharing.republish' : stale ? 'sharing.publishChanges' : 'sharing.renewLink')}
            </button>
          </div>
          {!broken && <p className="mt-2 text-xs text-slate-500">{t(stale ? 'sharing.publishHint' : 'sharing.renewHint')}</p>}
        </div>
      )}
      {showStopInCard && (
        <div className={`flex justify-end border-t pt-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <button type="button" className={`${ghost} !text-red-500`} onClick={onStop}>
            <Trash2 className="h-4 w-4" aria-hidden="true" /> {t('sharing.stopSharingLink')}
          </button>
        </div>
      )}
      <ShareProblem error={update.error} />
    </li>
  );
}

/** Every link an album has, and the way to make one. */
export function ShareDialog({ album, links, now, onClose }: { album: AlbumSummary; links: ShareLinkView[]; now: number; onClose: () => void }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [stopping, setStopping] = useState<ShareLinkView | null>(null);
  const title = album.title || t('sharing.untitled');
  const heading = t('sharing.shareTitle', { title });
  const showForm = adding || links.length === 0;
  const ghost = buttonClass('ghost', 'md', isDark, '!px-3');
  const refresh = () => qc.invalidateQueries({ queryKey: ['shares'] });
  const remove = useMutation({ mutationFn: (id: string) => deleteShare(id), onSuccess: refresh });
  const stopButton = (link: ShareLinkView) => (
    <button type="button" className={`${ghost} !text-red-500`} onClick={() => setStopping(link)}>
      <Trash2 className="h-4 w-4" aria-hidden="true" /> {t('sharing.stopSharingLink')}
    </button>
  );

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={heading}
      className={`flex max-h-[85vh] w-full max-w-lg flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 aria-hidden="true" className={`truncate font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{heading}</h2>
        <button type="button" className={buttonClass('ghost', 'md', isDark, 'w-10 !px-0')} onClick={onClose} aria-label={t('sharing.close')}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-4 overflow-y-auto p-5">
        {album.imageCount > SHARE_MAX_IMAGES && (
          <p className="text-xs text-slate-500">{t('sharing.firstOnPage', { max: SHARE_MAX_IMAGES, count: album.imageCount })}</p>
        )}
        {links.length > 0 && (
          <ul className="space-y-3">
            {links.map(link => (
              <LinkRow
                key={link.id}
                link={link}
                now={now}
                title={title}
                albumUpdatedAt={album.updatedAt}
                onStop={() => setStopping(link)}
                showStopInCard={links.length > 1}
              />
            ))}
          </ul>
        )}
        {showForm ? (
          <>
            <PublishSheet
              album={album}
              onCancel={() => (links.length === 0 ? onClose() : setAdding(false))}
              onDone={() => { setAdding(false); void qc.invalidateQueries({ queryKey: ['shares'] }); }}
            />
            {links.length === 1 && <div className="flex justify-end">{stopButton(links[0])}</div>}
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className={ghost} onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" /> {t('sharing.newLink')}
            </button>
            {links.length === 1 && stopButton(links[0])}
          </div>
        )}
      </div>
      {stopping && (
        <ConfirmModal
          title={t('sharing.stopSharingLink')}
          message={t('sharing.stopSharingConfirm')}
          confirmLabel={t('sharing.stopSharingLink')}
          pending={remove.isPending}
          onCancel={() => setStopping(null)}
          onConfirm={() => remove.mutate(stopping.id, { onSettled: () => setStopping(null) })}
        />
      )}
    </Modal>
  );
}
