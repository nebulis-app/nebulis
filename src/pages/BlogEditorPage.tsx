/**
 * Writing a blog post: `/blog/new?kind=…` starts one (from the Blog page, a processed image's menu, a night page or an
 * object page, which pass `image`, `night` and `object`), `/blog/:id` edits it. The text is Markdown with a preview
 * rendered by the same rules as the built blog; the facts come from the library and each can be hidden; the tags are the
 * user's own plus automatic ones that can be switched off.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Eye, EyeOff, ImageOff, Loader2, Plus, Save, Send, Trash2, Undo2, X } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { formatDate, formatNumber } from '../lib/formatLocale';
import { renderBlogMarkdown } from '../lib/blogMarkdown';
import {
  BLOG_FACTS, createBlogPost, deleteBlogPost, getBlogPost, updateBlogPost,
  type BlogFact, type BlogFacts, type BlogPost, type BlogPostInput, type BlogPostKind,
} from '../lib/api/blog';
import { getAllProcessedImagesForObject, getLibraryObjects } from '../lib/api/library';
import { KIND_ICON, POST_PATH, hoursMinutes } from '../components/blog/blogUi';
import { Select } from '../components/ui/Select';

const isKind = (v: string | null): v is BlogPostKind => v === 'picture' || v === 'night' || v === 'note';

/** The fields the editor keeps while typing; saved together. */
interface Draft {
  kind: BlogPostKind;
  title: string;
  slug: string;
  body: string;
  processedImageId: string | null;
  objectId: string | null;
  night: string | null;
  publishedAt: string | null;
  hiddenFacts: BlogFact[];
  tags: string[];
  autoTagsOff: string[];
  fullSize: boolean;
}

function draftOf(post: BlogPost): Draft {
  return {
    kind: post.kind, title: post.title, slug: post.slug, body: post.body,
    processedImageId: post.processedImageId, objectId: post.objectId, night: post.night, publishedAt: post.publishedAt,
    hiddenFacts: post.hiddenFacts, tags: post.tags, autoTagsOff: post.autoTagsOff, fullSize: post.fullSize,
  };
}

/** `2026-10-01T05:00:00.000Z` as the value of a datetime-local input, in this browser's time. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function BlogEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const isNew = !id || id === 'new';
  const post = useQuery({ queryKey: ['blog', 'post', id], queryFn: () => getBlogPost(id!), enabled: !isNew });

  if (isNew) {
    const kind = isKind(params.get('kind')) ? params.get('kind') as BlogPostKind : 'note';
    const start: Draft = {
      kind, title: params.get('title') ?? '', slug: '', body: '',
      processedImageId: params.get('image'), objectId: params.get('object'), night: params.get('night'), publishedAt: null,
      hiddenFacts: [], tags: [], autoTagsOff: [], fullSize: false,
    };
    return <Editor key={`new-${kind}-${start.processedImageId ?? ''}-${start.night ?? ''}`} post={null} start={start} />;
  }
  if (post.isError) return <NotFound />;
  if (!post.data) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-accent-500" aria-hidden="true" /></div>;
  return <Editor key={post.data.id} post={post.data} start={draftOf(post.data)} />;
}

function NotFound() {
  const { t } = useTranslation('blog');
  return (
    <div className="mx-auto max-w-3xl space-y-3 py-8 text-center">
      <p>{t('editor.notFound')}</p>
      <Link to="/blog" className="text-accent-500 hover:underline">{t('editor.back')}</Link>
    </div>
  );
}

function Editor({ post, start }: { post: BlogPost | null; start: Draft }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(start);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [newTag, setNewTag] = useState('');
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }));
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(start), [draft, start]);

  const afterSave = (saved: BlogPost) => {
    void queryClient.invalidateQueries({ queryKey: ['blog'] });
    queryClient.setQueryData(['blog', 'post', saved.id], saved);
    setError(null);
    if (!post) navigate(`/blog/${saved.id}`, { replace: true });
  };
  const fail = (err: unknown) => setError(err instanceof Error ? err.message : t('failed'));

  const input = (extra: BlogPostInput = {}): BlogPostInput => ({
    title: draft.title, body: draft.body,
    processedImageId: draft.processedImageId, objectId: draft.kind === 'night' ? draft.objectId : null, night: draft.kind === 'night' ? draft.night : null,
    hiddenFacts: draft.hiddenFacts, tags: draft.tags, autoTagsOff: draft.autoTagsOff, fullSize: draft.fullSize,
    ...(post?.firstPublishedAt ? {} : { slug: draft.slug || undefined }),
    ...(post?.status === 'published' && draft.publishedAt !== start.publishedAt ? { publishedAt: draft.publishedAt } : {}),
    ...extra,
  });
  const save = useMutation({
    mutationFn: (extra: BlogPostInput) => post
      ? updateBlogPost(post.id, input(extra))
      : createBlogPost({ ...input(extra), kind: draft.kind, title: draft.title }),
    onSuccess: afterSave,
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => deleteBlogPost(post!.id),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['blog'] }); navigate('/blog'); },
    onError: fail,
  });

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const field = `w-full rounded-lg border px-3 py-2 text-sm ${isDark ? 'border-slate-700 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-900'}`;
  const panel = `space-y-3 rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const ghost = `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition disabled:opacity-50 ${
    isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
  }`;
  const primary = 'inline-flex items-center gap-1.5 rounded-lg bg-accent-500 px-3 py-1.5 text-sm font-semibold text-slate-900 transition hover:bg-accent-400 disabled:opacity-60';
  const Icon = KIND_ICON[draft.kind];
  const canSave = draft.title.trim() !== '' && (draft.kind !== 'picture' || !!draft.processedImageId) && (draft.kind !== 'night' || !!draft.night);
  const published = post?.status === 'published';

  const addTag = () => {
    const v = newTag.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (v && !draft.tags.some(x => x.toLowerCase() === v.toLowerCase())) set({ tags: [...draft.tags, v] });
    setNewTag('');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/blog" className={`inline-flex items-center gap-1.5 text-sm ${muted} hover:text-accent-500`}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t('editor.back')}</Link>
        <div className="flex flex-wrap gap-2">
          {post && (
            <button type="button" className={`${ghost} text-red-500`} disabled={remove.isPending}
              onClick={() => { if (window.confirm(t('editor.confirmDelete', { title: post.title }))) remove.mutate(); }}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />{t('editor.delete')}
            </button>
          )}
          {published && (
            <button type="button" className={ghost} disabled={save.isPending} onClick={() => save.mutate({ status: 'draft' })}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />{t('editor.unpublish')}
            </button>
          )}
          <button type="button" className={ghost} disabled={!canSave || save.isPending || (!!post && !dirty)} onClick={() => save.mutate({})} data-testid="blog-save">
            <Save className="h-4 w-4" aria-hidden="true" />{published ? t('editor.saveChanges') : t('editor.saveDraft')}
          </button>
          {!published && (
            <button type="button" className={primary} disabled={!canSave || save.isPending} onClick={() => save.mutate({ status: 'published' })} data-testid="blog-publish">
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}{t('editor.publish')}
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <div className={panel}>
            <div className={`flex items-center gap-2 text-xs font-semibold uppercase tracking-wide ${muted}`}>
              <Icon className="h-4 w-4" aria-hidden="true" />{t(`kind.${draft.kind}`)}
              {post && <span className={`rounded-full px-2 py-0.5 ${post.status === 'draft' ? 'bg-amber-500/15 text-amber-500' : 'bg-emerald-500/15 text-emerald-500'}`}>{t(`status.${post.status}`)}</span>}
            </div>
            <input value={draft.title} onChange={e => set({ title: e.target.value })} maxLength={200} placeholder={t('editor.titlePlaceholder')}
              className={`${field} font-display text-lg font-semibold`} aria-label={t('editor.title')} data-testid="blog-title" />
            <label className="block space-y-1">
              <span className={`text-xs ${muted}`}>{t('editor.address')}</span>
              <span className="flex items-center gap-1 text-sm">
                <span className={muted}>{POST_PATH.before}</span>
                <input value={draft.slug} onChange={e => set({ slug: e.target.value })} disabled={!!post?.firstPublishedAt} maxLength={80}
                  placeholder={t('editor.addressAuto')} className={`${field} py-1`} />
                <span className={muted}>{POST_PATH.after}</span>
              </span>
              {post?.firstPublishedAt && <span className={`block text-xs ${muted}`}>{t('editor.addressFixed')}</span>}
            </label>
            {published && (
              <label className="block space-y-1">
                <span className={`text-xs ${muted}`}>{t('editor.date')}</span>
                <input type="datetime-local" value={toLocalInput(draft.publishedAt)} className={`${field} w-auto`}
                  onChange={e => set({ publishedAt: e.target.value ? new Date(e.target.value).toISOString() : start.publishedAt })} />
              </label>
            )}
          </div>

          {(draft.kind === 'picture' || draft.kind === 'note') && (
            <PictureField post={post} imageId={draft.processedImageId} optional={draft.kind === 'note'} initialObject={draft.kind === 'picture' ? start.objectId : null}
              onChange={processedImageId => set({ processedImageId })} />
          )}
          {draft.kind !== 'night' && draft.processedImageId && (
            <label className={`flex items-start gap-2 text-sm ${muted}`}>
              <input type="checkbox" checked={draft.fullSize} onChange={e => set({ fullSize: e.target.checked })} className="mt-0.5" data-testid="blog-full-size" />
              <span>{t('editor.fullSize')}</span>
            </label>
          )}
          {draft.kind === 'night' && (
            <div className={panel}>
              <label className="block space-y-1">
                <span className={`text-xs ${muted}`}>{t('editor.night')}</span>
                <input type="date" value={draft.night ?? ''} onChange={e => set({ night: e.target.value || null })} className={`${field} w-auto`} data-testid="blog-night" />
              </label>
              {!post && <p className={`text-xs ${muted}`}>{t('editor.nightFromLogbook')}</p>}
            </div>
          )}

          <div className={panel}>
            <div className="flex gap-1" role="tablist">
              {(['write', 'preview'] as const).map(x => (
                <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
                  className={`rounded-lg px-3 py-1 text-sm font-medium ${tab === x ? 'bg-accent-500/15 text-accent-500' : muted}`}>{t(`editor.${x}`)}</button>
              ))}
              <span className={`ml-auto self-center text-xs ${muted}`}>{t('editor.markdown')}</span>
            </div>
            {tab === 'write'
              ? <textarea value={draft.body} onChange={e => set({ body: e.target.value })} rows={16} placeholder={t('editor.bodyPlaceholder')}
                  className={`${field} font-mono`} aria-label={t('editor.body')} data-testid="blog-body" />
              : <div className="blog-prose min-h-[12rem]" data-testid="blog-preview"
                  // The renderer escapes raw HTML and drops unsafe links (src/lib/blogMarkdown.ts).
                  dangerouslySetInnerHTML={{ __html: renderBlogMarkdown(draft.body || `*${t('editor.empty')}*`) }} />}
          </div>
        </div>

        <aside className="space-y-4">
          {post ? (
            <FactsPanel facts={post.facts} hidden={draft.hiddenFacts} onToggle={f => set({
              hiddenFacts: draft.hiddenFacts.includes(f) ? draft.hiddenFacts.filter(x => x !== f) : [...draft.hiddenFacts, f],
            })} />
          ) : (
            <div className={panel}><p className={`text-sm ${muted}`}>{t('facts.afterSave')}</p></div>
          )}
          <div className={panel}>
            <h2 className="text-sm font-semibold">{t('tags.title')}</h2>
            <div className="flex flex-wrap gap-1.5">
              {draft.tags.map(x => (
                <span key={x} className="inline-flex items-center gap-1 rounded-full bg-accent-500/15 px-2 py-0.5 text-xs text-accent-500">
                  {x}
                  <button type="button" onClick={() => set({ tags: draft.tags.filter(y => y !== x) })} aria-label={t('tags.remove', { tag: x })}><X className="h-3 w-3" aria-hidden="true" /></button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input value={newTag} onChange={e => setNewTag(e.target.value)} maxLength={40} placeholder={t('tags.add')}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }} className={`${field} py-1`} data-testid="blog-tag" />
              <button type="button" onClick={addTag} className={ghost} aria-label={t('tags.add')}><Plus className="h-4 w-4" aria-hidden="true" /></button>
            </div>
            {post && post.autoTags.length > 0 && (
              <div className="space-y-1">
                <span className={`text-xs ${muted}`}>{t('tags.auto')}</span>
                <div className="flex flex-wrap gap-1.5">
                  {post.autoTags.map(x => {
                    const off = draft.autoTagsOff.some(y => y.toLowerCase() === x.toLowerCase());
                    return (
                      <button key={x} type="button" aria-pressed={!off}
                        onClick={() => set({ autoTagsOff: off ? draft.autoTagsOff.filter(y => y.toLowerCase() !== x.toLowerCase()) : [...draft.autoTagsOff, x] })}
                        className={`rounded-full border px-2 py-0.5 text-xs ${off
                          ? `line-through ${isDark ? 'border-slate-700 text-slate-500' : 'border-slate-200 text-slate-400'}`
                          : `${isDark ? 'border-slate-600 text-slate-200' : 'border-slate-300 text-slate-700'}`}`}>
                        {x}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** The post's picture, and a way to pick or change it: an object, then one of its processed images. */
function PictureField({ post, imageId, optional, initialObject, onChange }: {
  post: BlogPost | null; imageId: string | null; optional: boolean; initialObject: string | null; onChange: (id: string | null) => void;
}) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const [picking, setPicking] = useState(!imageId && !optional);
  const [objectId, setObjectId] = useState(initialObject ?? '');
  const objects = useQuery({ queryKey: ['library', 'objects'], queryFn: getLibraryObjects, enabled: picking });
  const images = useQuery({ queryKey: ['library', 'processed', objectId], queryFn: () => getAllProcessedImagesForObject(objectId), enabled: picking && !!objectId });
  const [chosen, setChosen] = useState<{ id: string; thumb: string | null; title: string } | null>(null);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const current = chosen && chosen.id === imageId ? chosen
    : post?.picture && post.picture.id === imageId ? { id: post.picture.id, thumb: post.picture.thumbUrl, title: post.picture.title ?? post.picture.objectName ?? '' }
      : null;
  const sorted = useMemo(() => [...(objects.data ?? [])].sort((a, b) => (a.name || a.catalogId).localeCompare(b.name || b.catalogId)), [objects.data]);

  return (
    <div className={`space-y-3 rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`} data-testid="blog-picture">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t('picture.title')}{optional && <span className={`ml-1 font-normal ${muted}`}>{t('picture.optional')}</span>}</h2>
        <div className="flex gap-2 text-sm">
          {imageId && optional && <button type="button" onClick={() => onChange(null)} className="text-red-500 hover:underline">{t('picture.remove')}</button>}
          <button type="button" onClick={() => setPicking(p => !p)} className="text-accent-500 hover:underline">{picking ? t('picture.done') : imageId ? t('picture.change') : t('picture.choose')}</button>
        </div>
      </div>
      {imageId && (
        <div className="flex items-center gap-3">
          <span className={`flex h-20 w-28 items-center justify-center overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
            {current?.thumb ? <img src={current.thumb} alt="" className="h-full w-full object-cover" /> : <ImageOff className={`h-5 w-5 ${muted}`} aria-hidden="true" />}
          </span>
          <span className="text-sm">{current?.title || (post ? '' : t('picture.selected'))}</span>
        </div>
      )}
      {picking && (
        <div className="space-y-2">
          <Select value={objectId} onChange={e => setObjectId(e.target.value)} aria-label={t('picture.object')}>
            <option value="">{t('picture.object')}</option>
            {sorted.map(o => <option key={o.id} value={o.id}>{o.name || o.catalogId}</option>)}
          </Select>
          {objectId && images.data?.length === 0 && <p className={`text-sm ${muted}`}>{t('picture.none')}</p>}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {images.data?.map(img => {
              const thumb = img.thumbUrl ?? img.previewUrl ?? img.url;
              return (
                <button key={img.id} type="button" title={img.title || img.originalName}
                  onClick={() => { setChosen({ id: img.id, thumb, title: img.title || img.originalName }); onChange(img.id); setPicking(false); }}
                  className={`aspect-[4/3] overflow-hidden rounded-lg border-2 ${img.id === imageId ? 'border-accent-500' : 'border-transparent'}`}>
                  <img src={thumb} alt={img.title || img.originalName} className="h-full w-full object-cover" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** What the library knows for the post, each fact with an eye to hide it from the blog. */
/** "14–23" over the nights, or one value; empty when no night has it. */
function span(values: (number | null)[]): string {
  const known = values.filter((v): v is number => v !== null).map(Math.round);
  if (known.length === 0) return '';
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

/** Values once each, in order: a rig named like its telescope reads once. */
function distinct(values: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const v of values) if (v && !out.some(x => x.toLowerCase() === v.toLowerCase())) out.push(v);
  return out;
}

function FactsPanel({ facts, hidden, onToggle }: { facts: BlogFacts; hidden: BlogFact[]; onToggle: (f: BlogFact) => void }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const day = (d: string) => formatDate(new Date(`${d}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' });

  const value: Record<BlogFact, ReactNode | null> = {
    object: facts.object
      ? [facts.object.name, facts.object.type, facts.object.constellation].filter(Boolean).join(' · ')
      : facts.shot.length > 0 ? facts.shot.map(s => s.name).join(', ') : null,
    // Several nights read as a summary here; the blog shows them night by night.
    nights: facts.nights.length === 1 ? day(facts.nights[0]!)
      : facts.nights.length > 1 ? t('facts.nightsSpan', { n: facts.nights.length, first: day(facts.nights[0]!), last: day(facts.nights[facts.nights.length - 1]!) })
        : null,
    integration: facts.integration && facts.integration.frames > 0
      ? (
        <ul className="space-y-0.5">
          {facts.integration.rows.map(r => (
            <li key={r.filter ?? '-'}>{`${r.filter ?? t('facts.noFilter')}${r.filterGear ? ` (${r.filterGear})` : ''}: ${formatNumber(r.frames)} × · ${hoursMinutes(r.exposureSec)}`}</li>
          ))}
          <li className="font-medium">{t('facts.total', { time: hoursMinutes(facts.integration.exposureSec) })}</li>
        </ul>
      )
      : facts.shot.length > 0 ? facts.shot.map(s => `${s.name}: ${hoursMinutes(s.exposureSec)}`).join(', ') : null,
    rig: facts.rig && facts.rig.length > 0
      ? facts.rig.map(g => distinct([g.telescope, g.optics, g.camera, g.filterWheel, g.mount]).join(' · ')).join(' / ')
      : null,
    moon: facts.moon.length === 1
      ? t('facts.moonValue', { illumination: facts.moon[0]!.illumination, phase: t(`moonPhase.${facts.moon[0]!.phase.replace(/\s+/g, '')}`, { defaultValue: facts.moon[0]!.phase }) })
      : facts.moon.length > 1 ? t('facts.moonRange', { range: span(facts.moon.map(m => m.illumination)) }) : null,
    weather: facts.weather.length > 0
      ? [
        span(facts.weather.map(w => w.temperature)) && `${span(facts.weather.map(w => w.temperature))} °C`,
        span(facts.weather.map(w => w.cloudCover)) && t('facts.clouds', { value: span(facts.weather.map(w => w.cloudCover)) }),
        span(facts.weather.map(w => w.humidity)) && t('facts.humidity', { value: span(facts.weather.map(w => w.humidity)) }),
        span(facts.weather.map(w => w.windSpeed)) && `${span(facts.weather.map(w => w.windSpeed))} km/h`,
      ].filter(Boolean).join(' · ') || null
      : null,
  };

  const present = BLOG_FACTS.filter(f => value[f] !== null);
  return (
    <div className={`space-y-3 rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`} data-testid="blog-facts">
      <div>
        <h2 className="text-sm font-semibold">{t('facts.title')}</h2>
        <p className={`text-xs ${muted}`}>{t('facts.intro')}</p>
      </div>
      {present.length === 0 && <p className={`text-sm ${muted}`}>{t('facts.none')}</p>}
      <ul className="space-y-2">
        {present.map(f => {
          const off = hidden.includes(f);
          return (
            <li key={f} className={`flex items-start gap-2 text-sm ${off ? 'opacity-50' : ''}`}>
              <button type="button" onClick={() => onToggle(f)} aria-pressed={!off} aria-label={off ? t('facts.show', { fact: t(`facts.${f}`) }) : t('facts.hide', { fact: t(`facts.${f}`) })}
                className={`mt-0.5 ${muted} hover:text-accent-500`}>
                {off ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
              <span className="min-w-0">
                <span className={`block text-xs ${muted}`}>{t(`facts.${f}`)}</span>
                <span className={off ? 'line-through' : ''}>{value[f]}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
