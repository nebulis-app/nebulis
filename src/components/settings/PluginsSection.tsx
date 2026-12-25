import { useState } from 'react';
import { Checkbox } from '../ui/Checkbox';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Activity, Check, ClipboardPaste, Copy, Loader2, MapPin, Pause, Play, Plug, Plus, RefreshCw, KeyRound, Trash2 } from 'lucide-react';
import {
  approvePlugin, checkPlugin, installPlugin, listPlugins, pluginActivity, pluginHealth, previewPlugin, removePlugin, rotatePluginKey,
  updatePlugin, PLUGINS_QUERY_KEY, type ManifestSource, type Plugin, type PluginManifest, type PluginScope,
} from '../../lib/api/plugins';
import { Sec, Seg, Toggle, getInputClass } from './SettingsUI';
import { ConfirmModal } from '../ConfirmModal';

/** What a manifest looks like, shown in the empty paste box. */
const PASTE_PLACEHOLDER = `{
  "apiVersion": 1,
  "id": "dev.example.my-tool",
  "name": "My tool",
  "version": "1.0.0",
  "scopes": [{ "scope": "library:read", "reason": "Read my nights" }]
}`;

function hostOf(url: string | null | undefined): string | null {
  return url ? new URL(url).host : null;
}

/**
 * Settings → Plugins: tools that run on their own and call Nebulis with a key limited to the scopes approved here. A plugin
 * key reads only; it never acts as a user. Give the address of the plugin's manifest or paste its text, read what
 * it asks for, approve.
 */
export function PluginsSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const inputClass = getInputClass(isDark);
  const muted = 'text-slate-500';
  const border = isDark ? 'border-slate-800/70' : 'border-slate-100';

  const [adding, setAdding] = useState(false);
  const [mode, setMode] = useState<'url' | 'paste'>('url');
  const [url, setUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [allowLocal, setAllowLocal] = useState(false);
  const [preview, setPreview] = useState<PluginManifest | null>(null);
  const [ticked, setTicked] = useState<PluginScope[]>([]);
  const [fresh, setFresh] = useState<{ name: string; apiKey: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [toRemove, setToRemove] = useState<Plugin | null>(null);
  const [toRotate, setToRotate] = useState<Plugin | null>(null);
  const [openActivity, setOpenActivity] = useState<string | null>(null);

  const plugins = useQuery({ queryKey: PLUGINS_QUERY_KEY, queryFn: listPlugins });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: PLUGINS_QUERY_KEY });

  const source = (): ManifestSource => (mode === 'url' ? { manifestUrl: url.trim() } : { manifestJson: pasted.trim() });
  const read = useMutation({
    mutationFn: () => previewPlugin(source(), allowLocal),
    onSuccess: ({ manifest }) => { setPreview(manifest); setTicked(manifest.scopes.map(s => s.scope)); },
  });
  const install = useMutation({
    mutationFn: () => installPlugin(source(), allowLocal, ticked),
    onSuccess: ({ plugin, apiKey }) => {
      setFresh({ name: plugin.name, apiKey });
      resetForm();
      void invalidate();
    },
  });
  const change = useMutation({ mutationFn: (v: { id: string; body: Parameters<typeof updatePlugin>[1] }) => updatePlugin(v.id, v.body), onSuccess: () => void invalidate() });
  const check = useMutation({ mutationFn: (v: { id: string; manifestJson?: string }) => checkPlugin(v.id, v.manifestJson), onSuccess: () => void invalidate() });
  const approve = useMutation({ mutationFn: (id: string) => approvePlugin(id), onSuccess: () => void invalidate() });
  const rotate = useMutation({
    mutationFn: rotatePluginKey,
    onSuccess: ({ plugin, apiKey }) => { setFresh({ name: plugin.name, apiKey }); setToRotate(null); void invalidate(); },
  });
  const remove = useMutation({ mutationFn: removePlugin, onSuccess: () => { setToRemove(null); void invalidate(); } });

  function resetForm() {
    setAdding(false);
    setMode('url');
    setUrl('');
    setPasted('');
    setAllowLocal(false);
    setPreview(null);
    setTicked([]);
    read.reset();
    install.reset();
  }

  const localNetwork = (
    <div className="flex items-start gap-3">
      <Toggle checked={allowLocal} onChange={setAllowLocal} label={t('plugins.localLabel')} />
      <div className="text-xs">
        <div className={isDark ? 'text-slate-200' : 'text-slate-800'}>{t('plugins.localLabel')}</div>
        <div className={muted}>{t('plugins.localHint')}</div>
      </div>
    </div>
  );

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
          <button
            type="button"
            onClick={() => { resetForm(); setAdding(true); setFresh(null); }}
            className="shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-[0.8125rem] font-medium bg-action text-action-ink hover:bg-action-hover transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t('plugins.add')}
          </button>
        ) : undefined}
      >
        <p className={`px-5 py-3.5 border-b text-xs ${border} ${muted}`}>{t('plugins.note')}</p>

        <div className="p-4 space-y-4 empty:hidden">
          {fresh && (
            <div className={`rounded-xl border p-4 space-y-2 ${isDark ? 'border-emerald-800/70 bg-emerald-950/30' : 'border-emerald-300 bg-emerald-50'}`} data-testid="plugin-key">
              <div className="flex items-center justify-between gap-3">
                <p className={`text-sm font-semibold ${isDark ? 'text-emerald-300' : 'text-emerald-800'}`}>{t('plugins.keyTitle', { name: fresh.name })}</p>
                <button type="button" onClick={() => setFresh(null)} className={`text-xs underline ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                  {t('plugins.dismiss')}
                </button>
              </div>
              <p className={`text-xs ${isDark ? 'text-emerald-400/90' : 'text-emerald-700'}`}>{t('plugins.keyOnce')}</p>
              <div className="flex items-center gap-2">
                <input readOnly value={fresh.apiKey} onFocus={e => e.currentTarget.select()} aria-label={t('plugins.keyLabel')} className={`${inputClass} font-mono text-xs`} />
                <button type="button" onClick={copyKey} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 transition-colors">
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? t('plugins.copied') : t('plugins.copy')}
                </button>
              </div>
            </div>
          )}

          {adding && (
            <div className={`rounded-xl border p-4 space-y-3 ${isDark ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
              {!preview ? (
                <form onSubmit={e => { e.preventDefault(); read.mutate(); }} className="space-y-3">
                  <Seg
                    label={t('plugins.sourceLabel')}
                    value={mode}
                    options={[{ id: 'url', label: t('plugins.sourceUrl') }, { id: 'paste', label: t('plugins.sourcePaste') }]}
                    onChange={next => { setMode(next); setAllowLocal(false); read.reset(); }}
                    isDark={isDark}
                  />
                  {mode === 'url' ? (
                    <>
                      <label className="block">
                        <span className={`block text-xs font-medium mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.urlLabel')}</span>
                        <input autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder={t('plugins.urlPlaceholder')} className={inputClass} />
                      </label>
                      {localNetwork}
                    </>
                  ) : (
                    <div>
                      <label className="block">
                        <span className={`block text-xs font-medium mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.pasteLabel')}</span>
                        <textarea autoFocus value={pasted} onChange={e => setPasted(e.target.value)} rows={10} spellCheck={false} placeholder={PASTE_PLACEHOLDER}
                          aria-describedby="plugin-paste-hint" className={`${inputClass} font-mono text-xs`} data-testid="plugin-manifest-paste" />
                      </label>
                      <p id="plugin-paste-hint" className={`text-xs mt-1 ${muted}`}>{t('plugins.pasteHint')}</p>
                    </div>
                  )}
                  {read.isError && <p className="text-xs text-rose-500">{error(read.error)}</p>}
                  <div className="flex gap-2">
                    <button type="submit" disabled={!(mode === 'url' ? url : pasted).trim() || read.isPending} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[0.8125rem] font-medium bg-action text-action-ink hover:bg-action-hover transition-colors disabled:opacity-50">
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
                      {[preview.author, hostOf(preview.baseUrl) ?? t('plugins.keyOnly')].filter(Boolean).join(' · ')}
                    </div>
                    {preview.description && <p className={`text-xs mt-1 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{preview.description}</p>}
                  </div>
                  <div>
                    <div className={`text-xs font-medium mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('plugins.asks')}</div>
                    <ul className="space-y-1.5">
                      {preview.scopes.map(s => (
                        <li key={s.scope}>
                          <Checkbox
                            className="!min-h-0 !items-start !gap-2 !text-xs"
                            checked={ticked.includes(s.scope)}
                            onChange={on => setTicked(prev => on ? [...prev, s.scope] : prev.filter(x => x !== s.scope))}
                            hint={<span className={muted}>{s.reason}</span>}
                          >
                            <span className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                              {s.scope === 'location:read' && <MapPin className="inline w-3.5 h-3.5 mr-1 text-accent-500" aria-hidden="true" />}
                              {scopeLabel(s.scope)}
                            </span>
                          </Checkbox>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {/* A pasted manifest shows only now whether Nebulis has an address to call. */}
                  {mode === 'paste' && preview.baseUrl && localNetwork}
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
                onCheck={(manifestJson, onDone) => check.mutate({ id: p.id, manifestJson }, { onSuccess: onDone })}
                checking={check.isPending && check.variables.id === p.id}
                checkError={check.isError && check.variables.id === p.id ? error(check.error) : null}
                onApprove={() => approve.mutate(p.id)}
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
  /** A plugin whose manifest was pasted hands over the newer one. */
  onCheck: (manifestJson?: string, onDone?: () => void) => void;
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
  const muted = 'text-slate-500';
  const called = !!p.manifest.baseUrl;
  const health = useQuery({ queryKey: [...PLUGINS_QUERY_KEY, p.id, 'health'], queryFn: () => pluginHealth(p.id), enabled: p.status === 'active' && called, staleTime: 60_000 });
  const activity = useQuery({ queryKey: [...PLUGINS_QUERY_KEY, p.id, 'activity'], queryFn: () => pluginActivity(p.id), enabled: props.activityOpen });
  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  // Only what it asks for the first time: a scope unticked earlier stays off, so it is not listed again.
  const newScopes = p.pendingManifest?.scopes.filter(s => !p.manifest.scopes.some(m => m.scope === s.scope)) ?? [];
  const button = `inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors ${isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`;
  const dot = p.status === 'paused' ? 'bg-slate-400' : health.data?.ok === true ? 'bg-emerald-500' : health.data?.ok === false ? 'bg-rose-500' : 'bg-slate-400';
  const state = p.status === 'paused' ? t('plugins.paused')
    : !called ? t('plugins.keyOnly')
    : health.data?.ok === true ? t('plugins.up', { ms: health.data.ms })
    : health.data?.ok === false ? t('plugins.down')
    : health.data && health.data.ok === null ? t('plugins.noHealth') : '';

  return (
    <li className={`px-5 py-3.5 border-b last:border-b-0 ${isDark ? 'border-slate-800/70' : 'border-slate-100'}`} data-testid="plugin-row">
      <div className="flex flex-wrap sm:flex-nowrap items-start gap-3.5">
        <div className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'}`}>
          <Plug className="w-[18px] h-[18px]" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0 basis-52 sm:basis-0">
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
              <span key={s} className={`text-[0.6875rem] px-2 py-0.5 rounded-full ${s === 'location:read' ? (isDark ? 'bg-accent-500/15 text-accent-300' : 'bg-accent-500/15 text-accent-700') : (isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-600')}`}>
                {t(`plugins.scope.${s.replace(':', '_')}`)}
              </span>
            ))}
          </div>
        </div>
        <div className="shrink-0 ml-12 sm:ml-0 flex items-center gap-1.5">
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

      {p.pendingManifest && (
        <div className={`mt-3 ml-12 rounded-lg border p-3 text-xs space-y-1.5 ${isDark ? 'border-accent-500/30 bg-accent-500/10 text-accent-300' : 'border-accent-500/40 bg-accent-500/10 text-accent-700'}`}>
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
          <button type="button" onClick={() => setPasting(on => !on)} className={button} aria-expanded={pasting}>
            <ClipboardPaste className="w-3.5 h-3.5" />{t('plugins.pasteUpdate')}
          </button>
        )}
        <button type="button" onClick={props.onRotate} className={button}>
          <KeyRound className="w-3.5 h-3.5" />{t('plugins.rotate')}
        </button>
        {(p.manifestUrl || called) && (
          <label className={`inline-flex items-center gap-2 text-xs ${muted}`}>
            <Toggle checked={p.allowLocalNetwork} onChange={props.onLocal} label={t('plugins.localLabel')} />
            {t('plugins.localLabel')}
          </label>
        )}
      </div>
      {pasting && (
        <form className="mt-3 ml-12 space-y-2" onSubmit={e => { e.preventDefault(); props.onCheck(update.trim(), () => { setPasting(false); setUpdate(''); }); }}>
          <textarea autoFocus value={update} onChange={e => setUpdate(e.target.value)} rows={8} spellCheck={false} aria-label={t('plugins.pasteLabel')}
            className={`${getInputClass(isDark)} font-mono text-xs`} />
          <button type="submit" disabled={!update.trim() || props.checking} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-action text-action-ink hover:bg-action-hover transition-colors disabled:opacity-50">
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
