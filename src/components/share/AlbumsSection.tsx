/**
 * The Albums page: hand-picked galleries of processed images from any objects. Each can be edited (title, description,
 * order, cover) or deleted. On the blog an album is a series: it can hold blog posts too, and be listed, unlisted (only
 * at its own address) or off.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listBlogPosts } from '../../lib/api/blog';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ImageOff, Images, Pencil, Plus, Star, Trash2, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useTheme } from '../../hooks/useTheme';
import { ALBUM_BLOG, createAlbum, deleteAlbum, listAlbums, updateAlbum, type Album, type AlbumBlog } from '../../lib/api/albums';
import { Select } from '../ui/Select';

export function AlbumsSection() {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const albums = useQuery({ queryKey: ['albums'], queryFn: listAlbums });
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<Album | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['albums'] });
  const create = useMutation({ mutationFn: () => createAlbum({ title: name.trim() }), onSuccess: album => { setName(''); refresh(); setEditing(album); } });
  const remove = useMutation({ mutationFn: deleteAlbum, onSuccess: () => { setConfirmId(null); refresh(); } });

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const card = `rounded-2xl border p-3 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const action = `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
    isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
  }`;
  const field = `rounded-lg border px-3 py-1.5 text-sm ${isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`;

  return (
    <section className="space-y-3" data-testid="albums-section">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl font-semibold"><Images className="h-5 w-5 text-accent-500" aria-hidden="true" />{t('album.section')}</h1>
          <p className={`text-sm ${muted}`}>{t('album.sectionIntro')}</p>
        </div>
        <div className="flex gap-2">
          <input value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder={t('album.newPlaceholder')}
            onKeyDown={e => { if (e.key === 'Enter' && name.trim()) create.mutate(); }} className={field} />
          <button type="button" onClick={() => create.mutate()} disabled={!name.trim() || create.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent-500 px-3 py-1.5 text-sm font-semibold text-slate-900 transition hover:bg-accent-400 disabled:opacity-60">
            <Plus className="h-4 w-4" aria-hidden="true" />{t('album.newAlbum')}
          </button>
        </div>
      </header>
      {albums.data?.length === 0 && <p className={`text-sm ${muted}`}>{t('album.empty')}</p>}
      <ul className="grid gap-2 sm:grid-cols-2" data-testid="albums-list">
        {albums.data?.map(a => {
          const cover = a.images.find(i => i.id === a.coverImageId && !i.missing) ?? a.images.find(i => !i.missing);
          return (
            <li key={a.id} className={`${card} flex items-center gap-3`}>
              <span className={`flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                {cover?.thumbUrl ? <img src={cover.thumbUrl} alt="" className="h-full w-full object-cover" /> : <ImageOff className={`h-4 w-4 ${muted}`} aria-hidden="true" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{a.title}</span>
                <span className={`block text-xs ${muted}`}>
                  {[t('album.count', { count: a.imageIds.length }), ...(a.postIds.length > 0 ? [t('album.postCount', { count: a.postIds.length })] : [])].join(' · ')}
                </span>
                {a.blog !== 'off' && (
                  <span className="mt-1 inline-block rounded-full bg-accent-500/15 px-2 py-0.5 text-[0.6875rem] font-semibold text-accent-500" data-testid="album-blog-chip">
                    {t(`album.blogChip.${a.blog}`)}
                  </span>
                )}
              </span>
              <span className="flex flex-wrap justify-end gap-1.5">
                <button type="button" className={action} onClick={() => setEditing(a)}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />{t('album.edit')}</button>
                {confirmId === a.id ? (
                  <button type="button" className={`${action} text-red-500`} onClick={() => remove.mutate(a.id)} disabled={remove.isPending}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />{t('album.confirmDelete')}
                  </button>
                ) : (
                  <button type="button" className={`${action} text-red-500`} onClick={() => setConfirmId(a.id)} aria-label={t('album.delete')} title={t('album.delete')}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {editing && <AlbumEditor album={editing} onClose={() => { setEditing(null); refresh(); }} />}
    </section>
  );
}

/** Title, description, and the images in order with the cover; saved with Save. */
function AlbumEditor({ album, onClose }: { album: Album; onClose: () => void }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [title, setTitle] = useState(album.title);
  const [description, setDescription] = useState(album.description);
  const [order, setOrder] = useState(album.images);
  const [cover, setCover] = useState(album.coverImageId);
  const [blog, setBlog] = useState<AlbumBlog>(album.blog);
  const [posts, setPosts] = useState(album.posts);
  const allPosts = useQuery({ queryKey: ['blog', 'posts'], queryFn: listBlogPosts });
  const save = useMutation({
    mutationFn: () => updateAlbum(album.id, {
      title: title.trim(), description, imageIds: order.map(i => i.id), coverImageId: cover, blog, postIds: posts.map(p => p.id),
    }),
    onSuccess: onClose,
  });
  const movePost = (i: number, by: -1 | 1) => setPosts(cur => {
    const next = [...cur];
    const [it] = next.splice(i, 1);
    next.splice(i + by, 0, it!);
    return next;
  });
  const addable = (allPosts.data ?? []).filter(p => !posts.some(x => x.id === p.id));

  const move = (i: number, by: -1 | 1) => setOrder(cur => {
    const next = [...cur];
    const [it] = next.splice(i, 1);
    next.splice(i + by, 0, it!);
    return next;
  });
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const panel = isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200 shadow-xl';
  const field = `w-full rounded-lg border px-3 py-2 text-sm ${isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`;
  const icon = `rounded-lg p-1.5 transition disabled:opacity-30 ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`;
  const label = `text-xs font-semibold uppercase tracking-wide ${muted}`;

  return (
    <Modal isOpen onClose={onClose} title={t('album.editTitle')} layer="stacked" backdropClassName="bg-black/70">
      <div className={`mx-4 flex max-h-[90vh] w-full max-w-2xl flex-col gap-4 rounded-2xl border p-6 ${panel}`} data-testid="album-editor">
        <div className="flex items-center justify-between">
          <h3 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('album.editTitle')}</h3>
          <button type="button" onClick={onClose} className={icon} aria-label={t('album.close')}><X className="h-4 w-4" aria-hidden="true" /></button>
        </div>
        <label className="block space-y-1">
          <span className={label}>{t('album.titleLabel')}</span>
          <input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} className={field} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t('album.descriptionLabel')}</span>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} maxLength={2000} className={field} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t('album.blogLabel')}</span>
          <Select value={blog} onChange={e => setBlog(e.target.value as AlbumBlog)} data-testid="album-blog">
            {ALBUM_BLOG.map(b => <option key={b} value={b}>{t(`album.blog.${b}`)}</option>)}
          </Select>
          <span className={`block text-xs ${muted}`}>{t('album.blogHint')}</span>
        </label>
        <div className="space-y-1.5">
          <span className={label}>{t('album.postsLabel')}</span>
          {posts.length === 0 && <p className={`text-sm ${muted}`}>{t('album.noPosts')}</p>}
          <ol className="space-y-1.5">
            {posts.map((p, i) => (
              <li key={p.id} className={`flex items-center gap-3 rounded-lg border px-2 py-1.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                <span className={`w-5 shrink-0 text-right text-xs tabular-nums ${muted}`}>{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.title}</span>
                {p.status === 'draft' && <span className={`text-xs ${muted}`}>{t('album.postDraft')}</span>}
                <button type="button" className={icon} disabled={i === 0} onClick={() => movePost(i, -1)} aria-label={t('album.up')} title={t('album.up')}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" className={icon} disabled={i === posts.length - 1} onClick={() => movePost(i, 1)} aria-label={t('album.down')} title={t('album.down')}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" className={icon} onClick={() => setPosts(posts.filter(x => x.id !== p.id))}
                  aria-label={t('album.removePost')} title={t('album.removePost')}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
              </li>
            ))}
          </ol>
          {addable.length > 0 && (
            <Select value="" aria-label={t('album.addPost')} data-testid="album-add-post"
              onChange={e => {
                const p = addable.find(x => x.id === e.target.value);
                if (p) setPosts([...posts, { id: p.id, title: p.title, kind: p.kind, status: p.status }]);
              }}>
              <option value="">{t('album.addPost')}</option>
              {addable.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
            </Select>
          )}
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          <span className={label}>{t('album.imagesLabel')}</span>
          {order.length === 0 && <p className={`text-sm ${muted}`}>{t('album.noImages')}</p>}
          <ol className="space-y-1.5">
            {order.map((img, i) => (
              <li key={img.id} className={`flex items-center gap-3 rounded-lg border px-2 py-1.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                <span className={`w-5 shrink-0 text-right text-xs tabular-nums ${muted}`}>{i + 1}</span>
                <span className={`flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                  {img.thumbUrl ? <img src={img.thumbUrl} alt="" className="h-full w-full object-cover" /> : <ImageOff className={`h-4 w-4 ${muted}`} aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{img.missing ? t('album.missing') : img.title}</span>
                  <span className={`block truncate text-xs ${muted}`}>{img.objectName}</span>
                </span>
                <button type="button" className={icon} onClick={() => setCover(img.id)} aria-pressed={cover === img.id}
                  title={cover === img.id ? t('album.isCover') : t('album.cover')} aria-label={cover === img.id ? t('album.isCover') : t('album.cover')}>
                  <Star className={`h-4 w-4 ${cover === img.id ? 'fill-accent-500 text-accent-500' : ''}`} aria-hidden="true" />
                </button>
                <button type="button" className={icon} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('album.up')} title={t('album.up')}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" className={icon} disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={t('album.down')} title={t('album.down')}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" className={icon} onClick={() => { setOrder(order.filter(o => o.id !== img.id)); if (cover === img.id) setCover(null); }}
                  aria-label={t('album.remove')} title={t('album.remove')}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
              </li>
            ))}
          </ol>
        </div>
        {save.isError && <p role="alert" className="text-sm text-red-500">{t('album.failed')}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`rounded-lg border px-3 py-1.5 text-sm ${isDark ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>{t('album.cancel')}</button>
          <button type="button" onClick={() => save.mutate()} disabled={!title.trim() || save.isPending}
            className="rounded-lg bg-accent-500 px-4 py-1.5 text-sm font-semibold text-slate-900 transition hover:bg-accent-400 disabled:opacity-60">{t('album.save')}</button>
        </div>
      </div>
    </Modal>
  );
}
