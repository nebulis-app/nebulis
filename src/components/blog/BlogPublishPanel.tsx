/**
 * Publishing the blog: its targets (a GitHub Pages branch, a Netlify site), what a publish would change before it
 * happens, the publish itself, its history, and putting an earlier version back. The server keeps the tokens; this
 * only ever sends a new one.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, ExternalLink, History, Loader2, Plus, RotateCcw, Send, Trash2, XCircle } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Select } from '../ui/Select';
import {
  createBlogTarget, deleteBlogTarget, listBlogPublishes, listBlogTargets, planBlogPublish, publishBlog, republishBlog, updateBlogTarget,
  type BlogPublish, type BlogPublishPlan, type BlogTarget, type BlogTargetKind,
} from '../../lib/api/blog';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const where = (t: BlogTarget) => (t.kind === 'github' ? `${t.config.owner}/${t.config.repo} · ${t.config.branch}` : t.config.siteId ?? '');

export function BlogPublishPanel({ held }: { held: boolean }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const targets = useQuery({ queryKey: ['blog', 'targets'], queryFn: listBlogTargets });
  const [adding, setAdding] = useState(false);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const small = `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`;

  return (
    <div className={`space-y-3 border-t pt-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`} data-testid="blog-publish">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold">{t('publish.title')}</h3>
        <button type="button" className={small} onClick={() => setAdding(a => !a)} aria-expanded={adding} data-testid="blog-target-add">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />{t('publish.add')}
        </button>
      </div>
      {targets.data && targets.data.length === 0 && !adding && <p className={`text-xs ${muted}`}>{t('publish.none')}</p>}
      {adding && <TargetForm onDone={() => setAdding(false)} />}
      <ul className="space-y-3">
        {targets.data?.map(target => <TargetRow key={target.id} target={target} held={held} />)}
      </ul>
    </div>
  );
}

function TargetRow({ target, held }: { target: BlogTarget; held: boolean }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [plan, setPlan] = useState<BlogPublishPlan | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fail = (err: unknown) => setError(err instanceof Error ? err.message : t('failed'));
  const history = useQuery({
    queryKey: ['blog', 'publishes', target.id],
    queryFn: () => listBlogPublishes(target.id),
    // Follow a running publish until it ends.
    refetchInterval: q => (q.state.data?.some(p => p.status === 'running') ? 2000 : false),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['blog', 'publishes', target.id] });
  const check = useMutation({ mutationFn: () => planBlogPublish(target.id), onSuccess: p => { setPlan(p); setError(null); }, onError: fail });
  const publish = useMutation({ mutationFn: () => publishBlog(target.id), onSuccess: () => { setPlan(null); setError(null); refresh(); }, onError: fail });
  const putBack = useMutation({ mutationFn: (id: string) => republishBlog(id), onSuccess: () => { setError(null); refresh(); }, onError: fail });
  const remove = useMutation({
    mutationFn: () => deleteBlogTarget(target.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['blog', 'targets'] }),
    onError: fail,
  });

  const publishes = history.data ?? [];
  const running = publishes.some(p => p.status === 'running');
  const last = publishes.find(p => p.status === 'done');
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const small = `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`;
  const changes = plan ? plan.added.length + plan.updated.length + plan.removed.length : 0;

  return (
    <li className={`space-y-2 rounded-lg border p-3 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`} data-testid="blog-target">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{target.name}</span>
        <span className={`text-xs ${muted}`}>{t(`publish.kind.${target.kind}`)} · {where(target)}</span>
        {!target.hasToken && <span className="text-xs text-amber-500">{t('publish.noToken')}</span>}
        <span className="ml-auto" />
        {last?.url && (
          <a className={small} href={last.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />{t('publish.open')}</a>
        )}
        <button type="button" className={small} onClick={() => check.mutate()} disabled={held || running || check.isPending || !target.hasToken} title={held ? t('check.zipHeld') : undefined} data-testid="blog-target-plan">
          {check.isPending || running ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Send className="h-3.5 w-3.5" aria-hidden="true" />}
          {running ? t('publish.running') : t('publish.publish')}
        </button>
        <button type="button" className={small} onClick={() => setShowHistory(s => !s)} aria-expanded={showHistory}>
          <History className="h-3.5 w-3.5" aria-hidden="true" />{t('publish.history')}
        </button>
        <button type="button" className={small} onClick={() => setEditing(e => !e)} aria-expanded={editing}>{t('publish.edit')}</button>
        <button type="button" className={small} onClick={() => { if (window.confirm(t('publish.confirmDelete', { name: target.name }))) remove.mutate(); }} aria-label={t('publish.delete')}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {editing && <TargetForm target={target} onDone={() => setEditing(false)} />}

      {plan && (
        <div className={`space-y-1.5 rounded-lg border p-2.5 text-xs ${isDark ? 'border-slate-700' : 'border-slate-300'}`} data-testid="blog-plan">
          {changes === 0 ? <p>{t('publish.upToDate')}</p> : (
            <>
              <p>{t('publish.plan', { added: plan.added.length, updated: plan.updated.length, removed: plan.removed.length, size: formatBytes(plan.bytes) })}</p>
              {plan.posts.added.length > 0 && <p className={muted}>{t('publish.postsAdded', { titles: plan.posts.added.join(', ') })}</p>}
              {plan.posts.updated.length > 0 && <p className={muted}>{t('publish.postsUpdated', { titles: plan.posts.updated.join(', ') })}</p>}
              {plan.posts.removed.length > 0 && <p className={muted}>{t('publish.postsRemoved', { titles: plan.posts.removed.join(', ') })}</p>}
            </>
          )}
          <div className="flex gap-2 pt-1">
            {changes > 0 && (
              <button type="button" className="rounded-lg bg-accent-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-accent-400" onClick={() => publish.mutate()} disabled={publish.isPending} data-testid="blog-publish-confirm">
                {t('publish.confirm')}
              </button>
            )}
            <button type="button" className={small} onClick={() => setPlan(null)}>{t('publish.cancel')}</button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}

      {(showHistory || running) && publishes.length > 0 && (
        <ul className="space-y-1.5" data-testid="blog-history">
          {publishes.slice(0, showHistory ? undefined : 1).map((p, i) => (
            <HistoryRow key={p.id} publish={p} latest={i === 0} canPutBack={!running && p.status === 'done' && !!p.remoteRef && p.id !== last?.id} onPutBack={() => putBack.mutate(p.id)} />
          ))}
        </ul>
      )}
      {showHistory && publishes.length === 0 && <p className={`text-xs ${muted}`}>{t('publish.noHistory')}</p>}
    </li>
  );
}

function HistoryRow({ publish, canPutBack, onPutBack }: { publish: BlogPublish; latest: boolean; canPutBack: boolean; onPutBack: () => void }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const s = publish.summary;
  const when = new Date(publish.startedAt).toLocaleString();
  const icon = publish.status === 'running'
    ? <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-500" aria-hidden="true" />
    : publish.status === 'done' ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" /> : <XCircle className="h-3.5 w-3.5 text-red-500" aria-hidden="true" />;
  const what = publish.kind === 'republish'
    ? t('publish.putBackFrom', { date: s.restoredFrom ? new Date(s.restoredFrom).toLocaleString() : '' })
    : s.added ? t('publish.sent', { added: s.added.length, updated: s.updated?.length ?? 0, removed: s.removed?.length ?? 0, size: formatBytes(s.bytes ?? 0) }) : '';
  return (
    <li className="flex flex-wrap items-center gap-2 text-xs">
      {icon}
      <span>{when}</span>
      <span className={muted}>{publish.status === 'running' ? t('publish.running') : what}</span>
      {publish.status === 'failed' && (
        <span className="text-red-500">{publish.errorCode ? t(`publish.reason.${publish.errorCode}`) : ''} {publish.error && <span className={muted}>({publish.error})</span>}</span>
      )}
      {canPutBack && (
        <button type="button" className="ml-auto inline-flex items-center gap-1 text-accent-500 hover:underline" onClick={() => { if (window.confirm(t('publish.confirmPutBack', { date: when }))) onPutBack(); }}>
          <RotateCcw className="h-3 w-3" aria-hidden="true" />{t('publish.putBack')}
        </button>
      )}
    </li>
  );
}

function TargetForm({ target, onDone }: { target?: BlogTarget; onDone: () => void }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<BlogTargetKind>(target?.kind ?? 'github');
  const [name, setName] = useState(target?.name ?? '');
  const [owner, setOwner] = useState(target?.config.owner ?? '');
  const [repo, setRepo] = useState(target?.config.repo ?? '');
  const [branch, setBranch] = useState(target?.config.branch ?? 'gh-pages');
  const [siteId, setSiteId] = useState(target?.config.siteId ?? '');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const config = kind === 'github' ? { owner: owner.trim(), repo: repo.trim(), branch: branch.trim() || 'gh-pages' } : { siteId: siteId.trim() };
  const save = useMutation({
    mutationFn: () => (target
      ? updateBlogTarget(target.id, { name: name.trim(), config, ...(token.trim() ? { token: token.trim() } : {}) })
      : createBlogTarget({ kind, name: name.trim() || (kind === 'github' ? 'GitHub Pages' : 'Netlify'), config, token: token.trim() })),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['blog', 'targets'] }); onDone(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : t('failed')),
  });
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const field = `w-full rounded-lg border px-3 py-1.5 text-sm ${isDark ? 'border-slate-700 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-900'}`;
  const label = (text: string, input: React.ReactNode, wide = false) => (
    <label className={`space-y-1 ${wide ? 'sm:col-span-2' : ''}`}><span className={`text-xs ${muted}`}>{text}</span>{input}</label>
  );

  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate(); }} data-testid="blog-target-form">
      {!target && label(t('publish.kindLabel'), (
        <Select value={kind} onChange={e => setKind(e.target.value as BlogTargetKind)}>
          <option value="github">{t('publish.kind.github')}</option>
          <option value="netlify">{t('publish.kind.netlify')}</option>
        </Select>
      ))}
      {label(t('publish.name'), <input value={name} onChange={e => setName(e.target.value)} maxLength={80} className={field} />)}
      {kind === 'github' ? (
        <>
          {label(t('publish.owner'), <input value={owner} onChange={e => setOwner(e.target.value)} required className={field} autoComplete="off" />)}
          {label(t('publish.repo'), <input value={repo} onChange={e => setRepo(e.target.value)} required className={field} autoComplete="off" />)}
          {label(t('publish.branch'), <input value={branch} onChange={e => setBranch(e.target.value)} className={field} autoComplete="off" />)}
        </>
      ) : label(t('publish.siteId'), <input value={siteId} onChange={e => setSiteId(e.target.value)} required className={field} autoComplete="off" />)}
      {label(target ? t('publish.newToken') : t('publish.token'), (
        <input type="password" value={token} onChange={e => setToken(e.target.value)} required={!target} className={field} autoComplete="new-password" />
      ), true)}
      <p className={`text-xs sm:col-span-2 ${muted}`}>{t(kind === 'github' ? 'publish.githubHint' : 'publish.netlifyHint')}</p>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={save.isPending} className="rounded-lg bg-accent-500 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-accent-400">
          {t('publish.save')}
        </button>
        <button type="button" className={`text-xs ${muted} hover:underline`} onClick={onDone}>{t('publish.cancel')}</button>
        {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
      </div>
    </form>
  );
}
