import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Activity, Bell, Check, ClipboardPaste, Copy, Loader2, MapPin, Pause, Play, Plug, Plus, RefreshCw, KeyRound, Sparkles, Trash2 } from 'lucide-react';
import {
  approvePlugin, checkPlugin, getPluginDemo, installPlugin, type ManifestSource, listPlugins, pluginActivity, pluginHealth, previewPlugin, removePlugin, rotatePluginKey,
  updatePlugin, PLUGIN_EVENTS, PLUGINS_QUERY_KEY, type Plugin, type PluginEventType, type PluginManifest, type PluginScope,
} from '../../lib/api/plugins';

const isKnownEvent = (e: string): e is PluginEventType => (PLUGIN_EVENTS as readonly string[]).includes(e);
const UI_SLOTS = ['object.tab', 'observation.side', 'observation.actions', 'dashboard.card', 'planner.suggestions'];
import { Sec, Toggle, getInputClass } from './SettingsUI';
import { ConfirmModal } from '../ConfirmModal';

/** Shape of a manifest, as a hint in the paste box. The reference schema has every field. */
const PASTE_PLACEHOLDER = `{
  "apiVersion": 1,
  "id": "dev.example.my-tool",
  "name": "My tool",
  "version": "1.0.0",
  "scopes": [{ "scope": "library:read", "reason": "Read my nights" }]
}`;

function hostOf(url: string | null | undefined): string | null {
  try { return url ? new URL(url).host : null; } catch { return null; }
}

/**
 * Settings → Plugins: tools that run on their own and call Nebulis with a key limited to the scopes approved here. A plugin
 * key reads only; it never acts as a user. Paste the address of the plugin's manifest, read what it asks for, approve.
 */
export function PluginsSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const inputClass = getInputClass(isDark);
  const muted = isDark ? 'text-slate-500' : 'text-slate-500';
  const border = isDark ? 'border-slate-800/70' : 'border-slate-100';

  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<'url' | 'paste'>('url');
  const [pasted, setPasted] = useState('');
  const [allowLocal, setAllowLocal] = useState(false);
  const [preview, setPreview] = useState<PluginManifest | null>(null);
  const [ticked, setTicked] = useState<PluginScope[]>([]);
  const [fresh, setFresh] = useState<{ id: string; name: string; apiKey: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [toRemove, setToRemove] = useState<Plugin | null>(null);
  const [toRotate, setToRotate] = useState<Plugin | null>(null);
  const [openActivity, setOpenActivity] = useState<string | null>(null);

  const plugins = useQuery({ queryKey: PLUGINS_QUERY_KEY, queryFn: listPlugins });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: PLUGINS_QUERY_KEY });

  const source = (): ManifestSource => mode === 'url' ? { manifestUrl: url.trim() } : { manifestJson: pasted };
  const read = useMutation({
    mutationFn: () => previewPlugin(source(), allowLocal),
    onSuccess: ({ manifest }) => { setPreview(manifest); setTicked(manifest.scopes.map(s => s.scope)); },
  });
  const install = useMutation({
    mutationFn: () => installPlugin(source(), allowLocal, ticked),
    onSuccess: ({ plugin, apiKey }) => {
      setFresh({ id: plugin.id, name: plugin.name, apiKey });
      resetForm();
      void invalidate();
    },
  });
  // The demo is installed like any plugin: its manifest URL, read on the consent screen, the local network allowed.
  const demo = useQuery({ queryKey: [...PLUGINS_QUERY_KEY, 'demo'], queryFn: getPluginDemo, staleTime: Infinity });
  const tryDemo = useMutation({
    mutationFn: async () => {
      const { manifestUrl } = demo.data ?? await getPluginDemo();
      return { manifestUrl, ...(await previewPlugin({ manifestUrl }, true)) };
    },
    onSuccess: ({ manifestUrl, manifest }) => {
      resetForm();
      setFresh(null);
      setAdding(true);
      setMode('url');
      setUrl(manifestUrl);
      setAllowLocal(true);
      setPreview(manifest);
      setTicked(manifest.scopes.map(s => s.scope));
    },
  });
  const change = useMutation({ mutationFn: (v: { id: string; body: Parameters<typeof updatePlugin>[1] }) => updatePlugin(v.id, v.body), onSuccess: () => void invalidate() });
  const check = useMutation({ mutationFn: (v: { id: string; manifestJson?: string }) => checkPlugin(v.id, v.manifestJson), onSuccess: () => void invalidate() });
  const approve = useMutation({ mutationFn: (p: Plugin) => approvePlugin(p.id, p.pendingManifest!.scopes.map(s => s.scope)), onSuccess: () => void invalidate() });
  const rotate = useMutation({
    mutationFn: rotatePluginKey,
    onSuccess: ({ plugin, apiKey }) => { setFresh({ id: plugin.id, name: plugin.name, apiKey }); setToRotate(null); void invalidate(); },
  });
  const remove = useMutation({ mutationFn: removePlugin, onSuccess: () => { setToRemove(null); void invalidate(); } });

  function resetForm() {
    setAdding(false);
    setUrl('');
    setPasted('');
    setMode('url');
    setAllowLocal(false);
    setPreview(null);
    setTicked([]);
    read.reset();
    install.reset();
  }

  const copyKey = () => {
    if (!fresh) return;
    void navigator.clipboard.writeText(fresh.apiKey).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => { /* clipboard blocked: the key is selectable in the field */ });
  };

  const scopeLabel = (s: PluginScope) => t(`plugins.scope.${s.replace(':', '_')}`);
  const error = (e: unknown) => (e instanceof Error ? e.message : t('plugins.failed'));
  const list = plugins.data ?? [];

  return (
    <>
      <Sec
        title={t('plugins.title')}
        description={t('plugins.description')}
        isDark={isDark}
        actions={!adding ? (
          <div className="flex items-center gap-2">
          {demo.data && !(plugins.data ?? []).some(p => p.id === demo.data.id) && (
            <button
              type="button"
              onClick={() => tryDemo.mutate()}
              disabled={tryDemo.isPending}
              data-testid="plugin-try-demo"
              className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-[0.8125rem] font-medium border transition-colors disabled:opacity-50 ${isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}
            >
              {tryDemo.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {t('plugins.tryDemo')}
            </button>
          )}
          <button
            type="button"
            onClick={() => { resetForm(); setAdding(true); setFresh(null); }}
            className="shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-[0.8125rem] font-medium bg-action text-action-ink hover:bg-action-hover transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" />
            {t('plugins.add')}
          </button>
          </div>
        ) : undefined}
      >
        <p className={`px-5 py-3.5 border-b text-xs ${border} ${muted}`}>{t('plugins.note')}</p>
        <p className={`px-5 py-2.5 border-b text-xs ${border} ${muted}`} data-testid="plugin-schemas">
          {t('plugins.schemas')}{' '}
          {(['manifest', 'panel', 'action'] as const).map((name, i) => (
            <span key={name}>
              {i > 0 && ' · '}
              <a href={`/api/v1/plugins/schema/${name}.json`} target="_blank" rel="noopener noreferrer" className="underline hover:text-action">
                {t(`plugins.schema.${name}`)}
              </a>
            </span>
          ))}
        </p>

        <div className="p-4 space-y-4 empty:hidden">
          {fresh && (
            <div className={`rounded-xl border p-4 space-y-2 ${isDark ? 'border-emerald-800/70 bg-emerald-950/30' : 'border-emerald-300 bg-emerald-50'}`} data-testid="plugin-key">
              <div className="flex items-center justify-between gap-3">
                <p className={`text-sm font-semibold ${isDark ? 'text-emerald-300' : 'text-emerald-800'}`}>{t('plugins.keyTitle', { name: fresh.name })}</p>
                <button type="button" onClick={() => setFresh(null)} className={`text-xs underline ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                  {t('plugins.dismiss')}
                </button>
              </div>
              <p className={`text-xs ${isDark ? 'text-emerald-400/90' : 'text-emerald-700'}`}>{t(fresh.id === demo.data?.id ? 'plugins.demoKey' : 'plugins.keyOnce')}</p>
{fresh.id !== demo.data?.id && (
              <div className="flex items-center gap-2">
                <input readOnly value={fresh.apiKey} onFocus={e => e.currentTarget.select()} aria-label={t('plugins.keyLabel')} className={`${inputClass} font-mono text-xs`} />
                <button type="button" onClick={copyKey} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 transition-colors">
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? t('plugins.copied') : t('plugins.copy')}
                </button>
              </div>
              )}
            </div>
          )}

          {adding && (
            <div className={`rounded-xl border p-4 space-y-3 ${isDark ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
              {!preview ? (
                <form onSubmit={e => { e.preventDefault(); read.mutate(); }} className="space-y-3">
                  <div role="radiogroup" aria-label={t('plugins.sourceLabel')} className={`inline-flex rounded-lg p-0.5 text-xs ${isDark ? 'bg-slate-800' : 'bg-slate-200/70'}`}>
                    {(['url', 'paste'] as const).map(m => (
                      <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => { setMode(m); read.reset(); }}
                        className={`px-3 py-1 rounded-lg font-medium transition-colors ${mode === m ? (isDark ? 'bg-slate-700 text-slate-100' : 'bg-white text-slate-900 shadow-sm') : muted}`}>
                        {t(m === 'url' ? 'plugins.sourceUrl' : 'plugins.sourcePaste')}
                      </button>
                    ))}
                  </div>
                  {mode === 'url' ? (
                    <label className="block">
                      <span className={`block text-xs font-medium mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.urlLabel')}</span>
                      <input autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder={t('plugins.urlPlaceholder')} className={inputClass} />
                    </label>
                  ) : (
                    <label className="block">
                      <span className={`block text-xs font-medium mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.pasteLabel')}</span>
                      <textarea autoFocus value={pasted} onChange={e => setPasted(e.target.value)} rows={10} spellCheck={false}
                        placeholder={PASTE_PLACEHOLDER} className={`${inputClass} font-mono text-xs`} data-testid="plugin-manifest-paste" />
                      <span className={`block text-xs mt-1 ${muted}`}>{t('plugins.pasteHint')}</span>
                    </label>
                  )}
                  <div className="flex items-start gap-3">
                    <Toggle checked={allowLocal} onChange={setAllowLocal} label={t('plugins.localLabel')} />
                    <div className="text-xs">
                      <div className={isDark ? 'text-slate-200' : 'text-slate-800'}>{t('plugins.localLabel')}</div>
                      <div className={muted}>{t('plugins.localHint')}</div>
                    </div>
                  </div>
                  {read.isError && <p className="text-xs text-rose-500">{error(read.error)}</p>}
                  <div className="flex gap-2">
                    <button type="submit" disabled={!(mode === 'url' ? url.trim() : pasted.trim()) || read.isPending} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[0.8125rem] font-medium bg-action text-action-ink hover:bg-action-hover transition-colors disabled:opacity-50">
                      {read.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                      {t('plugins.read')}
                    </button>
                    <button type="button" onClick={resetForm} className={`px-3 py-2 rounded-lg text-[0.8125rem] font-medium ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                      {t('plugins.cancel')}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-3" data-testid="plugin-consent">
                  <div>
                    <div className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                      {preview.name} <span className={`font-normal ${muted}`}>{preview.version}</span>
                    </div>
                    <div className={`text-xs ${muted}`}>
                      {[preview.author, preview.baseUrl ? new URL(preview.baseUrl).host : t('plugins.keyOnly')].filter(Boolean).join(' · ')}
                    </div>
                    {preview.description && <p className={`text-xs mt-1 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{preview.description}</p>}
                  </div>
                  <div>
                    <div className={`text-xs font-medium mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.asks')}</div>
                    <ul className="space-y-1.5">
                      {preview.scopes.map(s => (
                        <li key={s.scope}>
                          <label className="flex items-start gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={ticked.includes(s.scope)}
                              onChange={e => setTicked(prev => e.target.checked ? [...prev, s.scope] : prev.filter(x => x !== s.scope))}
                            />
                            <span>
                              <span className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                                {s.scope === 'location:read' && <MapPin className="inline w-3.5 h-3.5 mr-1 text-amber-500" aria-hidden="true" />}
                                {scopeLabel(s.scope)}
                              </span>
                              <span className={`block ${muted}`}>{s.reason}</span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {(preview.events ?? []).some(isKnownEvent) && (
                    <div data-testid="plugin-consent-events">
                      <div className={`text-xs font-medium mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.events.asks')}</div>
                      <ul className={`text-xs list-disc pl-5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                        {(preview.events ?? []).filter(isKnownEvent).map(e => <li key={e}>{t(`plugins.events.type.${e.replace('.', '_')}`)}</li>)}
                      </ul>
                    </div>
                  )}
                  {(preview.ui ?? []).some(u => UI_SLOTS.includes(u.slot)) && (
                    <div data-testid="plugin-consent-ui">
                      <div className={`text-xs font-medium mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.ui.asks')}</div>
                      <ul className={`text-xs list-disc pl-5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                        {(preview.ui ?? []).filter(u => UI_SLOTS.includes(u.slot)).map(u => (
                          <li key={u.id}><span className="font-medium">{u.title}</span>: {t(`plugins.ui.slot.${u.slot.replace('.', '_')}`)}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <p className={`text-xs ${muted}`}>{t('plugins.consentNote')}</p>
                  {install.isError && <p className="text-xs text-rose-500">{error(install.error)}</p>}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => install.mutate()} disabled={!ticked.length || install.isPending} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[0.8125rem] font-medium bg-action text-action-ink hover:bg-action-hover transition-colors disabled:opacity-50">
                      {install.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
                      {t('plugins.install')}
                    </button>
                    <button type="button" onClick={resetForm} className={`px-3 py-2 rounded-lg text-[0.8125rem] font-medium ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                      {t('plugins.cancel')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {plugins.isLoading && (
            <div className={`flex items-center gap-2 text-sm py-4 ${muted}`}><Loader2 className="w-4 h-4 animate-spin" />{t('plugins.loading')}</div>
          )}
          {!plugins.isLoading && list.length === 0 && !adding && (
            <div className={`text-center py-10 rounded-xl border-2 border-dashed ${isDark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-400'}`}>
              <Plug className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">{t('plugins.none')}</p>
              <p className="text-xs mt-1">{t('plugins.noneHint')}</p>
              {tryDemo.isError && <p className="text-xs mt-2 text-rose-500">{error(tryDemo.error)}</p>}
            </div>
          )}
        </div>

        {list.length > 0 && (
          <ul>
            {list.map(p => (
              <PluginRow
                key={p.id}
                plugin={p}
                isDark={isDark}
                activityOpen={openActivity === p.id}
                onToggleActivity={() => setOpenActivity(openActivity === p.id ? null : p.id)}
                onPause={() => change.mutate({ id: p.id, body: { status: p.status === 'paused' ? 'active' : 'paused' } })}
                onLocal={v => change.mutate({ id: p.id, body: { allowLocalNetwork: v } })}
                onCheck={manifestJson => check.mutate({ id: p.id, manifestJson })}
                checking={check.isPending && check.variables?.id === p.id}
                checkError={check.isError && check.variables?.id === p.id ? error(check.error) : null}
                onApprove={() => approve.mutate(p)}
                onRotate={() => setToRotate(p)}
                onRemove={() => setToRemove(p)}
              />
            ))}
          </ul>
        )}
      </Sec>

      {toRemove && (
        <ConfirmModal
          title={t('plugins.removeTitle', { name: toRemove.name })}
          message={t('plugins.removeMessage')}
          confirmLabel={t('plugins.remove')}
          pending={remove.isPending}
          onCancel={() => setToRemove(null)}
          onConfirm={() => remove.mutate(toRemove.id)}
        />
      )}
      {toRotate && (
        <ConfirmModal
          title={t('plugins.rotateTitle', { name: toRotate.name })}
          message={t('plugins.rotateMessage')}
          confirmLabel={t('plugins.rotate')}
          pending={rotate.isPending}
          onCancel={() => setToRotate(null)}
          onConfirm={() => rotate.mutate(toRotate.id)}
        />
      )}
    </>
  );
}

function PluginRow(props: {
  plugin: Plugin;
  isDark: boolean;
  activityOpen: boolean;
  onToggleActivity: () => void;
  onPause: () => void;
  onLocal: (allow: boolean) => void;
  /** A plugin installed from a pasted manifest passes the newer one. */
  onCheck: (manifestJson?: string) => void;
  checking: boolean;
  checkError: string | null;
  onApprove: () => void;
  onRotate: () => void;
  onRemove: () => void;
}) {
  const { plugin: p, isDark } = props;
  const { t, i18n } = useTranslation('settings');
  const [pasting, setPasting] = useState(false);
  const [update, setUpdate] = useState('');
  const muted = isDark ? 'text-slate-500' : 'text-slate-500';
  const health = useQuery({ queryKey: [...PLUGINS_QUERY_KEY, p.id, 'health'], queryFn: () => pluginHealth(p.id), enabled: p.status === 'active', staleTime: 60_000 });
  const activity = useQuery({ queryKey: [...PLUGINS_QUERY_KEY, p.id, 'activity'], queryFn: () => pluginActivity(p.id), enabled: props.activityOpen });
  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const newScopes = p.pendingManifest?.scopes.filter(s => !p.scopes.includes(s.scope)) ?? [];
  const button = `inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors ${isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`;
  const dot = p.status === 'paused' ? 'bg-slate-400' : health.data?.ok === true ? 'bg-emerald-500' : health.data?.ok === false ? 'bg-rose-500' : 'bg-slate-400';
  const state = p.status === 'paused' ? t('plugins.paused')
    : health.data?.ok === true ? t('plugins.up', { ms: health.data.ms })
    : health.data?.ok === false ? t('plugins.down')
    : health.data && health.data.ok === null ? t('plugins.noHealth') : '';

  return (
    <li className={`px-5 py-3.5 border-b last:border-b-0 ${isDark ? 'border-slate-800/70' : 'border-slate-100'}`} data-testid="plugin-row">
      <div className="flex items-start gap-3.5">
        <div className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'}`}>
          <Plug className="w-[18px] h-[18px]" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <div className={`text-[0.8125rem] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
            {p.name} <span className={`font-normal ${muted}`}>{p.version}</span>
            {p.keyPrefix && <code className={`ml-2 text-[0.6875rem] px-1.5 py-0.5 rounded-lg font-mono ${isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-600'}`}>{p.keyPrefix}</code>}
          </div>
          <div className={`text-xs mt-0.5 flex items-center gap-1.5 ${muted}`}>
            <span className={`inline-block w-2 h-2 rounded-full ${dot}`} aria-hidden="true" />
            {[state, p.lastUsedAt ? t('plugins.lastUsed', { when: when(p.lastUsedAt) }) : t('plugins.neverUsed')].filter(Boolean).join(' · ')}
          </div>
          <div className="flex flex-wrap gap-1 mt-1.5">
            {p.scopes.map(s => (
              <span key={s} className={`text-[0.6875rem] px-2 py-0.5 rounded-full ${s === 'location:read' ? (isDark ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-50 text-amber-700') : (isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-600')}`}>
                {t(`plugins.scope.${s.replace(':', '_')}`)}
              </span>
            ))}
          </div>
        </div>
        <div className="shrink-0 flex items-center gap-1.5">
          <button type="button" onClick={props.onPause} className={button}>
            {p.status === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {p.status === 'paused' ? t('plugins.resume') : t('plugins.pause')}
          </button>
          <button type="button" onClick={props.onRemove} aria-label={t('plugins.removeAria', { name: p.name })}
            className={`inline-flex items-center h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors ${isDark ? 'border-rose-500/30 text-rose-400 hover:bg-rose-500/10' : 'border-rose-300 text-rose-600 hover:bg-rose-50'}`}>
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {p.events && p.events.subscribed.length > 0 && <EventsLine plugin={p} isDark={isDark} when={when} />}

      {p.pendingManifest && (
        <div className={`mt-3 ml-12 rounded-lg border p-3 text-xs space-y-1.5 ${isDark ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-800'}`}>
          <div className="font-medium">{t('plugins.pending', { version: p.pendingManifest.version })}</div>
          {newScopes.length > 0 && <div>{t('plugins.pendingScopes', { scopes: newScopes.map(s => t(`plugins.scope.${s.scope.replace(':', '_')}`)).join(', ') })}</div>}
          {p.pendingManifest.baseUrl && hostOf(p.pendingManifest.baseUrl) !== hostOf(p.manifest.baseUrl) && (
            <div>{t('plugins.pendingHost', { host: hostOf(p.pendingManifest.baseUrl) })}</div>
          )}
          <button type="button" onClick={props.onApprove} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-action text-action-ink hover:bg-action-hover">
            <Check className="w-3.5 h-3.5" />{t('plugins.approve')}
          </button>
        </div>
      )}

      <div className="mt-3 ml-12 flex flex-wrap items-center gap-2">
        <button type="button" onClick={props.onToggleActivity} className={button} aria-expanded={props.activityOpen}>
          <Activity className="w-3.5 h-3.5" />{t('plugins.activity')}
        </button>
        {p.manifestUrl ? (
          <button type="button" onClick={() => props.onCheck()} className={button} disabled={props.checking}>
            {props.checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}{t('plugins.check')}
          </button>
        ) : (
          <button type="button" onClick={() => setPasting(v => !v)} className={button} aria-expanded={pasting}>
            <ClipboardPaste className="w-3.5 h-3.5" />{t('plugins.pasteUpdate')}
          </button>
        )}
        <button type="button" onClick={props.onRotate} className={button}>
          <KeyRound className="w-3.5 h-3.5" />{t('plugins.rotate')}
        </button>
        {(p.manifestUrl || p.manifest.baseUrl) && (
          <label className={`inline-flex items-center gap-2 text-xs ${muted}`}>
            <Toggle checked={p.allowLocalNetwork} onChange={props.onLocal} label={t('plugins.localLabel')} />
            {t('plugins.localLabel')}
          </label>
        )}
      </div>
      {pasting && (
        <form className="mt-3 ml-12 space-y-2" onSubmit={e => { e.preventDefault(); props.onCheck(update); }}>
          <textarea value={update} onChange={e => setUpdate(e.target.value)} rows={8} spellCheck={false} aria-label={t('plugins.pasteLabel')}
            className={`w-full rounded-lg border px-3 py-2 font-mono text-xs ${isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'}`} />
          <button type="submit" disabled={!update.trim() || props.checking} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-action text-action-ink hover:bg-action-hover disabled:opacity-50">
            {props.checking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{t('plugins.pasteApply')}
          </button>
        </form>
      )}
      {props.checkError && <p className="mt-2 ml-12 text-xs text-rose-500">{props.checkError}</p>}

      {props.activityOpen && (
        <div className={`mt-3 ml-12 rounded-lg border text-xs ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          {activity.isLoading ? (
            <div className={`p-3 ${muted}`}><Loader2 className="inline w-3.5 h-3.5 animate-spin mr-1" />{t('plugins.loading')}</div>
          ) : !activity.data?.length ? (
            <div className={`p-3 ${muted}`}>{t('plugins.noActivity')}</div>
          ) : (
            <table className="w-full">
              <tbody>
                {activity.data.map((a, i) => (
                  <tr key={i} className={`border-b last:border-b-0 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                    <td className={`px-3 py-1.5 whitespace-nowrap ${muted}`}>{when(a.at)}</td>
                    <td className="px-3 py-1.5 font-mono">{a.method} {a.path}</td>
                    <td className={`px-3 py-1.5 text-right font-mono ${a.status >= 400 ? 'text-rose-500' : muted}`}>{a.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className={`px-3 py-1.5 border-t ${isDark ? 'border-slate-800' : 'border-slate-100'} ${muted}`}>{t('plugins.activityKept')}</div>
        </div>
      )}
    </li>
  );
}

/** The events a plugin gets, and how their delivery stands: delivered, given up, waiting, the last failure. */
function EventsLine({ plugin: p, isDark, when }: { plugin: Plugin; isDark: boolean; when: (iso: string) => string }) {
  const { t } = useTranslation('settings');
  const muted = isDark ? 'text-slate-500' : 'text-slate-500';
  const ev = p.events!;
  const d = p.deliveries ?? { delivered: 0, dropped: 0, lastAt: null, lastError: null };
  const counts = ev.delivery === 'webhook'
    ? [t('plugins.events.delivered', { count: d.delivered }), d.dropped > 0 ? t('plugins.events.dropped', { count: d.dropped }) : null, ev.pending > 0 ? t('plugins.events.pending', { count: ev.pending }) : null]
    : [];
  return (
    <div className={`mt-2 ml-12 text-xs space-y-1 ${muted}`} data-testid="plugin-events">
      <div className="flex items-start gap-1.5">
        <Bell className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
        <span>
          <span className={isDark ? 'text-slate-300' : 'text-slate-700'}>{t('plugins.events.title')}</span>
          {' ('}{t(`plugins.events.${ev.delivery}`)}{'): '}
          {ev.subscribed.map(e => t(`plugins.events.type.${e.replace('.', '_')}`)).join(', ')}
        </span>
      </div>
      {counts.length > 0 && (
        <div className="ml-5">
          {counts.filter(Boolean).join(' · ')}
        </div>
      )}
      {ev.openUntil && <div className={`ml-5 ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>{t('plugins.events.resting', { when: when(ev.openUntil) })}</div>}
      {d.lastError && <div className="ml-5 text-rose-500">{t('plugins.events.lastError', { error: d.lastError })}</div>}
      {ev.ignored.length > 0 && <div className="ml-5">{t('plugins.events.ignored', { events: ev.ignored.join(', ') })}</div>}
    </div>
  );
}
