/**
 * The privacy check of the built blog (server/lib/blog/privacy.ts): what looks private, with the posts it comes from.
 * Each finding is fixed in its post (then built again) or accepted; the zip and the publish wait until none is left.
 */
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Check, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { acceptBlogFindings, type BlogCheck, type BlogFinding } from '../../lib/api/blog';

export function BlogPrivacyCheck({ check }: { check: UseQueryResult<BlogCheck> }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const accept = useMutation({
    mutationFn: ({ ids, accepted }: { ids: string[]; accepted: boolean }) => acceptBlogFindings(ids, accepted),
    onSuccess: next => queryClient.setQueryData(['blog', 'check'], next),
  });
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const data = check.data;
  if (!data) return null;
  const open = data.findings.filter(f => !f.accepted);
  const accepted = data.findings.filter(f => f.accepted);
  const small = `inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-medium ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`;

  const row = (f: BlogFinding) => (
    <li key={f.id} className={`rounded-lg border p-2.5 text-sm ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`} data-testid="blog-finding">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-amber-500">{t(`check.kind.${f.kind}`)}</span>
        <code className="break-all text-xs">{f.match}</code>
        <span className="ml-auto" />
        {f.accepted ? (
          <button type="button" className={small} onClick={() => accept.mutate({ ids: [f.id], accepted: false })} disabled={accept.isPending}>
            <RotateCcw className="h-3 w-3" aria-hidden="true" />{t('check.takeBack')}
          </button>
        ) : (
          <button type="button" className={small} onClick={() => accept.mutate({ ids: [f.id], accepted: true })} disabled={accept.isPending} data-testid="blog-finding-accept">
            <Check className="h-3 w-3" aria-hidden="true" />{t('check.accept')}
          </button>
        )}
      </div>
      {f.kind !== 'metadata' && <p className={`mt-1 text-xs ${muted}`}>{f.context}</p>}
      <p className={`mt-1 text-xs ${muted}`}>
        {f.posts.length > 0
          ? <>{t('check.inPosts')} {f.posts.map((p, i) => <span key={p.id}>{i > 0 && ', '}<Link className="text-accent-500 hover:underline" to={`/blog/${p.id}`}>{p.title}</Link></span>)}</>
          : t('check.inFiles', { files: f.files.slice(0, 3).join(', '), count: f.files.length })}
      </p>
    </li>
  );

  return (
    <div className="space-y-2" data-testid="blog-check">
      <p className={`flex items-center gap-1.5 text-xs ${open.length > 0 ? 'text-amber-500' : muted}`} role="status">
        {open.length > 0 ? <ShieldAlert className="h-4 w-4" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4 text-emerald-500" aria-hidden="true" />}
        {open.length > 0 ? t('check.blocking', { count: open.length }) : t('check.clear', { files: data.files })}
        {accepted.length > 0 && ` ${t('check.acceptedCount', { count: accepted.length })}`}
      </p>
      {open.length > 0 && (
        <>
          <p className={`text-xs ${muted}`}>{t('check.intro')}</p>
          <ul className="space-y-2">{open.map(row)}</ul>
        </>
      )}
      {accepted.length > 0 && (
        <details>
          <summary className={`cursor-pointer text-xs ${muted}`}>{t('check.showAccepted')}</summary>
          <ul className="mt-2 space-y-2">{accepted.map(row)}</ul>
        </details>
      )}
      {accept.error && <p role="alert" className="text-xs text-red-500">{accept.error instanceof Error ? accept.error.message : t('failed')}</p>}
    </div>
  );
}
