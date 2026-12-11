/**
 * The blog as a site: build it, look at it as a visitor would, download it as a zip, and set what it is called, its
 * colour, its language, the About page and the avatar. The site is built on the server (server/lib/blog/build.ts).
 */
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Download, ExternalLink, Globe, Hammer, Settings2, Trash2, Upload } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Select } from '../ui/Select';
import { BlogPrivacyCheck } from './BlogPrivacyCheck';
import { BlogPublishPanel } from './BlogPublishPanel';
import {
  BLOG_LANGS, blogPreviewUrl, blogZipUrl, buildBlog, checkBlog, getBlogSettings, removeBlogAvatar, updateBlogSettings, uploadBlogAvatar,
  type BlogBuild, type BlogSettings,
} from '../../lib/api/blog';

const LANG_NAMES: Record<string, string> = { en: 'English', fr: 'Français', de: 'Deutsch', nl: 'Nederlands', es: 'Español' };

export function BlogSitePanel() {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const settings = useQuery({ queryKey: ['blog', 'settings'], queryFn: getBlogSettings });
  const [open, setOpen] = useState(false);
  const [built, setBuilt] = useState<BlogBuild | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = (err: unknown) => setError(err instanceof Error ? err.message : t('failed'));
  const queryClient = useQueryClient();
  // Checked on the built site: again after each build.
  const check = useQuery({ queryKey: ['blog', 'check'], queryFn: checkBlog });
  const build = useMutation({
    mutationFn: () => buildBlog(),
    onSuccess: r => { setBuilt(r); setError(null); void queryClient.invalidateQueries({ queryKey: ['blog', 'check'] }); },
    onError: fail,
  });
  const held = (check.data?.blocking ?? 0) > 0;

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const button = `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
    isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
  }`;

  return (
    <section className={`space-y-3 rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`} data-testid="blog-site">
      <div className="flex flex-wrap items-center gap-2">
        <Globe className="h-4 w-4 text-accent-500" aria-hidden="true" />
        <h2 className="mr-auto text-sm font-semibold">{settings.data?.title ?? t('site.title')}</h2>
        <button type="button" className={button} onClick={() => build.mutate()} disabled={build.isPending} data-testid="blog-build">
          <Hammer className="h-4 w-4" aria-hidden="true" />{build.isPending ? t('site.building') : t('site.build')}
        </button>
        <a className={button} href={blogPreviewUrl()} target="_blank" rel="noopener" data-testid="blog-site-preview">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />{t('site.preview')}
        </a>
        {held ? (
          <button type="button" className={`${button} cursor-not-allowed opacity-50`} disabled title={t('check.zipHeld')} data-testid="blog-zip">
            <Download className="h-4 w-4" aria-hidden="true" />{t('site.zip')}
          </button>
        ) : (
          <a className={button} href={blogZipUrl()} download data-testid="blog-zip">
            <Download className="h-4 w-4" aria-hidden="true" />{t('site.zip')}
          </a>
        )}
        <button type="button" className={button} onClick={() => setOpen(o => !o)} aria-expanded={open} data-testid="blog-settings-toggle">
          <Settings2 className="h-4 w-4" aria-hidden="true" />{t('site.settings')}
        </button>
      </div>
      <p className={`text-xs ${muted}`}>{t('site.intro')}</p>
      {built && (
        <p className={`text-xs ${muted}`} role="status" data-testid="blog-built">
          {t('site.built', { posts: built.posts, written: built.written, removed: built.removed })}
          {built.missingPictures.length > 0 && ` ${t('site.missingPictures', { titles: built.missingPictures.join(', ') })}`}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <BlogPrivacyCheck check={check} />
      <BlogPublishPanel held={held} />
      {open && settings.data && <SettingsForm key={JSON.stringify(settings.data)} settings={settings.data} />}
    </section>
  );
}

function SettingsForm({ settings }: { settings: BlogSettings }) {
  const { t } = useTranslation('blog');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(settings);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const done = (next: BlogSettings) => {
    queryClient.setQueryData(['blog', 'settings'], next);
    setError(null);
    setSaved(true);
  };
  const fail = (err: unknown) => setError(err instanceof Error ? err.message : t('failed'));
  const save = useMutation({
    mutationFn: () => updateBlogSettings({
      title: form.title, subtitle: form.subtitle, author: form.author, accent: form.accent, about: form.about, lang: form.lang, publicUrl: form.publicUrl,
    }),
    onSuccess: done,
    onError: fail,
  });
  const avatar = useMutation({ mutationFn: (f: File) => uploadBlogAvatar(f), onSuccess: done, onError: fail });
  const dropAvatar = useMutation({ mutationFn: removeBlogAvatar, onSuccess: done, onError: fail });

  const set = (patch: Partial<BlogSettings>) => { setForm(f => ({ ...f, ...patch })); setSaved(false); };
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const field = `w-full rounded-lg border px-3 py-1.5 text-sm ${isDark ? 'border-slate-700 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-900'}`;
  const small = `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`;

  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate(); }} data-testid="blog-settings">
      <label className="space-y-1">
        <span className={`text-xs ${muted}`}>{t('site.name')}</span>
        <input value={form.title} onChange={e => set({ title: e.target.value })} maxLength={120} className={field} data-testid="blog-settings-title" />
      </label>
      <label className="space-y-1">
        <span className={`text-xs ${muted}`}>{t('site.subtitle')}</span>
        <input value={form.subtitle} onChange={e => set({ subtitle: e.target.value })} maxLength={200} className={field} />
      </label>
      <label className="space-y-1 sm:col-span-2">
        <span className={`text-xs ${muted}`}>{t('site.author')}</span>
        <input value={form.author} onChange={e => set({ author: e.target.value })} maxLength={120} className={field} data-testid="blog-settings-author" />
        <span className={`block text-xs ${muted}`}>{t('site.authorHint')}</span>
      </label>
      <label className="space-y-1">
        <span className={`text-xs ${muted}`}>{t('site.lang')}</span>
        <Select value={form.lang} onChange={e => set({ lang: e.target.value as BlogSettings['lang'] })}>
          {BLOG_LANGS.map(l => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
        </Select>
      </label>
      <label className="space-y-1">
        <span className={`text-xs ${muted}`}>{t('site.accent')}</span>
        <span className="flex items-center gap-2">
          <input type="color" value={form.accent} onChange={e => set({ accent: e.target.value })} className="h-8 w-12 cursor-pointer rounded-lg border-0 bg-transparent" />
          <code className={`text-xs ${muted}`}>{form.accent}</code>
        </span>
      </label>
      <label className="space-y-1 sm:col-span-2">
        <span className={`text-xs ${muted}`}>{t('site.publicUrl')}</span>
        <input type="url" value={form.publicUrl} onChange={e => set({ publicUrl: e.target.value })} className={field} />
        <span className={`block text-xs ${muted}`}>{t('site.publicUrlHint')}</span>
      </label>
      <label className="space-y-1 sm:col-span-2">
        <span className={`text-xs ${muted}`}>{t('site.about')}</span>
        <textarea value={form.about} onChange={e => set({ about: e.target.value })} rows={5} className={`${field} font-mono`} />
        <span className={`block text-xs ${muted}`}>{t('site.aboutHint')}</span>
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <span className={`text-xs ${muted}`}>{t('site.avatar')}</span>
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) avatar.mutate(f); e.target.value = ''; }} />
        <button type="button" className={small} onClick={() => file.current?.click()} disabled={avatar.isPending}>
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />{settings.hasAvatar ? t('site.avatarChange') : t('site.avatarAdd')}
        </button>
        {settings.hasAvatar && (
          <button type="button" className={small} onClick={() => dropAvatar.mutate()} disabled={dropAvatar.isPending}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />{t('site.avatarRemove')}
          </button>
        )}
        <span className={`text-xs ${muted}`}>{t('site.avatarHint')}</span>
      </div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={save.isPending} className="rounded-lg bg-accent-500 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-accent-400" data-testid="blog-settings-save">
          {t('site.save')}
        </button>
        {saved && <span className={`text-xs ${muted}`} role="status">{t('site.saved')}</span>}
        {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
      </div>
    </form>
  );
}
