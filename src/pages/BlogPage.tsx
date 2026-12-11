/**
 * The blog: every post, drafts first, with a search and filters by kind and tag, and the way to write a new one.
 * The blog itself is built as a static site and published elsewhere (Settings → Blog); nothing here is public.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Images, PenLine, Plus, Search } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { formatDate } from '../lib/formatLocale';
import { listBlogPosts, listBlogTags, type BlogPost, type BlogPostKind } from '../lib/api/blog';
import { KIND_ICON } from '../components/blog/blogUi';
import { BlogSitePanel } from '../components/blog/BlogSitePanel';
import { Select } from '../components/ui/Select';


export function BlogPage() {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const posts = useQuery({ queryKey: ['blog', 'posts'], queryFn: listBlogPosts });
  const tags = useQuery({ queryKey: ['blog', 'tags'], queryFn: listBlogTags });
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<BlogPostKind | ''>('');
  const [tag, setTag] = useState('');

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (posts.data ?? []).filter(p =>
      (!kind || p.kind === kind)
      && (!tag || p.allTags.some(x => x.toLowerCase() === tag.toLowerCase()))
      && (!needle || [p.title, p.body, ...p.allTags].some(s => s.toLowerCase().includes(needle))));
  }, [posts.data, q, kind, tag]);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const field = `rounded-lg border px-3 py-1.5 text-sm ${isDark ? 'border-slate-700 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-900'}`;
  const newButton = `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
    isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
  }`;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl font-semibold"><PenLine className="h-5 w-5 text-accent-500" aria-hidden="true" />{t('page.title')}</h1>
          <p className={`text-sm ${muted}`}>{t('page.intro')}</p>
        </div>
        <div className="flex flex-wrap gap-2" data-testid="blog-new">
          {(['picture', 'night', 'note'] as const).map(k => {
            const Icon = KIND_ICON[k];
            return (
              <Link key={k} to={`/blog/new?kind=${k}`} className={newButton}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /><Icon className="h-4 w-4" aria-hidden="true" />{t(`new.${k}`)}
              </Link>
            );
          })}
          <Link to="/albums" className={newButton}><Images className="h-4 w-4" aria-hidden="true" />{t('page.albums')}</Link>
        </div>
      </header>

      <BlogSitePanel />

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[12rem] flex-1">
          <span className="sr-only">{t('filter.search')}</span>
          <Search className={`pointer-events-none absolute left-2.5 top-2 h-4 w-4 ${muted}`} aria-hidden="true" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('filter.search')} className={`${field} w-full pl-8`} data-testid="blog-search" />
        </label>
        <Select className="w-auto" value={kind} onChange={e => setKind(e.target.value as BlogPostKind | '')} aria-label={t('filter.kind')}>
          <option value="">{t('filter.allKinds')}</option>
          {(['picture', 'night', 'note'] as const).map(k => <option key={k} value={k}>{t(`kind.${k}`)}</option>)}
        </Select>
        <Select className="w-auto" value={tag} onChange={e => setTag(e.target.value)} aria-label={t('filter.tag')}>
          <option value="">{t('filter.allTags')}</option>
          {tags.data?.map(x => <option key={x.tag} value={x.tag}>{`${x.tag} (${x.count})`}</option>)}
        </Select>
      </div>

      {posts.isError && <p role="alert" className="text-sm text-red-500">{t('failed')}</p>}
      {posts.data && posts.data.length === 0 && <p className={`text-sm ${muted}`}>{t('page.empty')}</p>}
      {posts.data && posts.data.length > 0 && shown.length === 0 && <p className={`text-sm ${muted}`}>{t('filter.none')}</p>}

      <ul className="space-y-2" data-testid="blog-posts">
        {shown.map(p => <PostRow key={p.id} post={p} />)}
      </ul>
    </div>
  );
}

function PostRow({ post }: { post: BlogPost }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const Icon = KIND_ICON[post.kind];
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const date = post.status === 'published' && post.publishedAt
    ? t('row.published', { date: formatDate(new Date(post.publishedAt), { day: 'numeric', month: 'short', year: 'numeric' }) })
    : t('row.edited', { date: formatDate(new Date(post.updatedAt), { day: 'numeric', month: 'short', year: 'numeric' }) });
  return (
    <li>
      <Link to={`/blog/${post.id}`} className={`flex items-center gap-3 rounded-2xl border p-3 transition ${
        isDark ? 'border-slate-800 bg-slate-900 hover:border-slate-700' : 'border-slate-200 bg-white hover:border-slate-300'
      }`}>
        <span className={`flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
          {post.picture?.thumbUrl
            ? <img src={post.picture.thumbUrl} alt="" className="h-full w-full object-cover" />
            : <Icon className={`h-5 w-5 ${muted}`} aria-hidden="true" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-semibold">{post.title}</span>
            <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide ${
              post.status === 'draft' ? 'bg-amber-500/15 text-amber-500' : 'bg-emerald-500/15 text-emerald-500'
            }`}>{t(`status.${post.status}`)}</span>
          </span>
          <span className={`block text-xs ${muted}`}>{[t(`kind.${post.kind}`), date].join(' · ')}</span>
          {post.allTags.length > 0 && (
            <span className="mt-1 flex flex-wrap gap-1">
              {post.allTags.slice(0, 6).map(x => (
                <span key={x} className={`rounded-full px-2 py-0.5 text-[0.6875rem] ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>{x}</span>
              ))}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
