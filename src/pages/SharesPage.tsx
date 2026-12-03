/**
 * "My shares": every public link, with what it shows, its views and its state, and the controls to copy, open,
 * download as a static page, revoke or delete it.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ban, Check, Copy, Download, ExternalLink, ImageOff, Link2, Trash2 } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { formatDate, formatNumber } from '../lib/formatLocale';
import { deleteShare, listShares, revokeShare, shareExportUrl, shareUrl, type ShareLink } from '../lib/api/shares';
import { AlbumsSection } from '../components/share/AlbumsSection';

const STATUS_TONE: Record<ShareLink['status'], string> = {
  active: 'bg-emerald-500/15 text-emerald-500',
  revoked: 'bg-slate-500/15 text-slate-400',
  expired: 'bg-amber-500/15 text-amber-500',
  missing: 'bg-red-500/15 text-red-500',
};

export function SharesPage() {
  const { t, i18n } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const shares = useQuery({ queryKey: ['shares'], queryFn: listShares });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['shares'] });
  const revoke = useMutation({ mutationFn: revokeShare, onSuccess: refresh });
  const remove = useMutation({ mutationFn: deleteShare, onSuccess: refresh });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const card = `rounded-2xl border p-3 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const action = `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
    isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
  }`;

  const copy = async (s: ShareLink) => {
    if (!s.path) return;
    try { await navigator.clipboard.writeText(shareUrl(s.path)); setCopiedId(s.id); } catch { setCopiedId(null); }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header>
        <h1 className="flex items-center gap-2 font-display text-2xl font-semibold"><Link2 className="h-5 w-5 text-accent-500" aria-hidden="true" />{t('share.page.title')}</h1>
        <p className={`text-sm ${muted}`}>{t('share.page.intro')}</p>
      </header>
      <AlbumsSection />
      <h2 className="pt-2 font-display text-lg font-semibold">{t('share.page.links')}</h2>
      {shares.isError && <p role="alert" className="text-sm text-red-500">{t('share.failed')}</p>}
      {shares.data && shares.data.length === 0 && <p className={`text-sm ${muted}`}>{t('share.page.empty')}</p>}
      <ul className="space-y-2" data-testid="shares-list">
        {shares.data?.map(s => (
          <li key={s.id} className={`${card} flex flex-wrap items-center gap-3`}>
            <span className={`flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
              {s.thumbUrl ? <img src={s.thumbUrl} alt="" className="h-full w-full object-cover" /> : <ImageOff className={`h-4 w-4 ${muted}`} aria-hidden="true" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                {s.kind === 'album'
                  ? <span className="truncate font-semibold">{s.imageTitle || s.objectName}</span>
                  : <Link to={`/object/${encodeURIComponent(s.objectId)}`} className="truncate font-semibold hover:underline">{s.imageTitle || s.objectName}</Link>}
                <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide ${STATUS_TONE[s.status]}`}>{t(`share.status.${s.status}`)}</span>
              </span>
              <span className={`block text-xs ${muted}`}>
                {[
                  s.kind === 'album' ? t('album.count', { count: s.imageCount ?? 0 }) : s.objectName,
                  t('share.page.created', { date: formatDate(new Date(s.createdAt), { day: 'numeric', month: 'short', year: 'numeric' }) }),
                  s.expiresAt ? t('share.page.expires', { date: formatDate(new Date(s.expiresAt), { day: 'numeric', month: 'short', year: 'numeric' }) }) : t('share.expiry.never'),
                  t('share.page.views', { count: s.views, formatted: formatNumber(s.views) }),
                ].join(' · ')}
              </span>
            </span>
            <span className="flex flex-wrap gap-1.5">
              {s.status === 'active' && s.path && (
                <>
                  <button type="button" onClick={() => void copy(s)} className={action}>
                    {copiedId === s.id ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                    {copiedId === s.id ? t('share.copied') : t('share.copy')}
                  </button>
                  <a href={shareUrl(s.path)} target="_blank" rel="noreferrer" className={action}><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />{t('share.open')}</a>
                </>
              )}
              {s.status !== 'missing' && (
                <a href={shareExportUrl(s.id, i18n.language)} className={action}><Download className="h-3.5 w-3.5" aria-hidden="true" />{t('share.export')}</a>
              )}
              {s.status === 'active' && (
                <button type="button" onClick={() => revoke.mutate(s.id)} disabled={revoke.isPending} className={action}>
                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />{t('share.revoke')}
                </button>
              )}
              <button type="button" onClick={() => remove.mutate(s.id)} disabled={remove.isPending} className={`${action} text-red-500`}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />{t('share.delete')}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
