/**
 * A public, read-only link to an album: a gallery with a page per image, or the image's page for an album of one.
 * Pick what each page shows, how large the pictures are and how long the link lasts, then copy the link or download
 * the pages as a static zip. The server builds the pages; nothing private (site position, file names, telescope
 * address) is ever on them.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Download, ExternalLink, Link2, Loader2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { useTheme } from '../../hooks/useTheme';
import {
  SHARE_BLOCKS, createShare, shareExportUrl, shareUrl, type ShareBlock, type ShareImageSize, type ShareLink,
} from '../../lib/api/shares';

const EXPIRIES = [null, 7, 30, 365] as const;

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** The album the link opens: a gallery with a page per image, or the image's page for an album of one. */
  albumId: string;
  imageCount: number;
  /** The page's suggested title: the album's. The owner can change it. */
  suggestedTitle: string;
}

export function ShareLinkDialog({ isOpen, onClose, albumId, imageCount, suggestedTitle }: Props) {
  const { t, i18n } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [blocks, setBlocks] = useState<ShareBlock[]>([...SHARE_BLOCKS]);
  const [imageSize, setImageSize] = useState<ShareImageSize>('screen');
  const [expiresInDays, setExpiresInDays] = useState<number | null>(null);
  // Null until the owner types: each opening starts from the suggestion of the image it is opened on.
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const title = typedTitle ?? suggestedTitle;
  const [note, setNote] = useState('');
  const [created, setCreated] = useState<ShareLink | null>(null);
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: () => createShare({ albumId, blocks, imageSize, title: title.trim() || undefined, note: note.trim() || undefined, expiresInDays }),
    onSuccess: share => {
      setCreated(share);
      void queryClient.invalidateQueries({ queryKey: ['shares'] });
    },
  });

  const close = () => {
    if (create.isPending) return;
    setCreated(null);
    setCopied(false);
    setTypedTitle(null);
    create.reset();
    onClose();
  };

  const toggle = (b: ShareBlock) => setBlocks(cur => (cur.includes(b) ? cur.filter(x => x !== b) : [...cur, b]));
  const link = created?.path ? shareUrl(created.path) : null;
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
  };

  const card = isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200 shadow-xl';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const field = isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900';
  const choice = (active: boolean) => `rounded-lg border px-3 py-1.5 text-sm transition ${
    active
      ? isDark ? 'border-accent-500/60 bg-accent-500/15 text-accent-300' : 'border-accent-400 bg-accent-50 text-accent-700'
      : isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
  }`;

  return (
    <Modal isOpen={isOpen} onClose={close} title={t('share.title')} layer="stacked" backdropClassName="bg-black/70">
      <div className={`mx-4 w-full max-w-lg space-y-4 rounded-2xl border p-6 ${card}`} data-testid="share-dialog">
        <div className="flex items-center gap-3">
          <Link2 className="h-5 w-5 text-accent-500" aria-hidden="true" />
          <h3 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('share.title')}</h3>
        </div>
        <p className={`text-sm ${muted}`}>{t(imageCount > 1 ? 'share.introAlbum' : 'share.intro', { title: title.trim() || suggestedTitle })}</p>

        {!created ? (
          <>
            <label className="block space-y-1">
              <span className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>{t('share.titleLabel')}</span>
              <input value={title} onChange={e => setTypedTitle(e.target.value)} maxLength={200} placeholder={suggestedTitle}
                className={`w-full rounded-lg border px-3 py-2 text-sm ${field}`} data-testid="share-title" />
            </label>

            <fieldset className="space-y-2">
              <legend className={`mb-1 text-xs font-semibold uppercase tracking-wide ${muted}`}>{t('share.blocksLabel')}</legend>
              <div className="flex flex-wrap gap-2">
                {SHARE_BLOCKS.map(b => (
                  <label key={b} className={`${choice(blocks.includes(b))} cursor-pointer`}>
                    <input type="checkbox" className="sr-only" checked={blocks.includes(b)} onChange={() => toggle(b)} />
                    {t(`share.block.${b}`)}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className={`mb-1 text-xs font-semibold uppercase tracking-wide ${muted}`}>{t('share.sizeLabel')}</legend>
              <div className="flex flex-wrap gap-2">
                {(['screen', 'full'] as const).map(s => (
                  <label key={s} className={`${choice(imageSize === s)} cursor-pointer`}>
                    <input type="radio" name="share-size" className="sr-only" checked={imageSize === s} onChange={() => setImageSize(s)} />
                    {t(`share.size.${s}`)}
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="block space-y-1">
              <span className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>{t('share.expiryLabel')}</span>
              <Select value={expiresInDays ?? ''} onChange={e => setExpiresInDays(e.target.value ? Number(e.target.value) : null)}>
                {EXPIRIES.map(d => <option key={d ?? 'never'} value={d ?? ''}>{d === null ? t('share.expiry.never') : t('share.expiry.days', { count: d })}</option>)}
              </Select>
            </label>

            <label className="block space-y-1">
              <span className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>{t('share.noteLabel')}</span>
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={2000}
                placeholder={t('share.notePlaceholder')} className={`w-full rounded-lg border px-3 py-2 text-sm ${field}`} />
            </label>

            <p className={`text-xs ${muted}`}>{t('share.privacy')}</p>
            {create.isError && <p role="alert" className="text-sm text-red-500">{create.error instanceof Error ? create.error.message : t('share.failed')}</p>}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={close} className={choice(false)}>{t('share.cancel')}</button>
              <button
                type="button"
                onClick={() => create.mutate()}
                disabled={create.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent-500 px-4 py-1.5 text-sm font-semibold text-slate-900 transition hover:bg-accent-400 disabled:opacity-60"
              >
                {create.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {t('share.create')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex gap-2">
              <input readOnly value={link ?? ''} aria-label={t('share.linkLabel')} onFocus={e => e.currentTarget.select()}
                className={`min-w-0 flex-1 rounded-lg border px-3 py-2 font-mono text-xs ${field}`} data-testid="share-link" />
              <button type="button" onClick={() => void copy()} className={`${choice(copied)} inline-flex items-center gap-1.5`}>
                {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                {copied ? t('share.copied') : t('share.copy')}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {link && (
                <a href={link} target="_blank" rel="noreferrer" className={`${choice(false)} inline-flex items-center gap-1.5`}>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />{t('share.open')}
                </a>
              )}
              <a href={shareExportUrl(created.id, i18n.language)} className={`${choice(false)} inline-flex items-center gap-1.5`}>
                <Download className="h-4 w-4" aria-hidden="true" />{t('share.export')}
              </a>
            </div>
            <p className={`text-xs ${muted}`}>{t('share.exportHint')}</p>
            <div className="flex items-center justify-between">
              <Link to="/shares" onClick={close} className="text-sm text-accent-500 hover:underline">{t('share.manage')}</Link>
              <button type="button" onClick={close} className={choice(false)}>{t('share.done')}</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
