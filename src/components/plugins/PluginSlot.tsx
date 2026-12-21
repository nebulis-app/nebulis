import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Plug, X } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getPluginPanel, type PluginActionResult, type PluginContext, type PluginSlot, type PluginSlotEntry } from '../../lib/api/pluginUi';
import { PluginBlocks } from './PluginBlocks';
import { usePluginEntries, type LastPluginAction } from './usePluginSlot';

/**
 * Where plugins show up in the page (jjmartres/nebulis#7). Each slot asks the server which plugins sit there; each panel
 * is fetched on its own, so a slow or broken plugin only ever shows "Plugin unavailable" in its own box, and the page
 * never waits for it. With no plugin installed nothing here renders.
 */

/** One plugin panel's content: loading, the blocks, or "Plugin unavailable". */
export function PluginPanelBody({ entry, context }: { entry: PluginSlotEntry; context: PluginContext }) {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-500' : 'text-slate-500';
  const panel = useQuery({
    queryKey: ['plugins', 'panel', entry.pluginId, entry.id, context.objectId ?? null, context.date ?? null],
    queryFn: () => getPluginPanel(entry, context),
    staleTime: 60_000,
    retry: false,
  });
  if (panel.isLoading) {
    return <div className={`flex items-center gap-2 text-xs ${muted}`}><Loader2 className="w-3.5 h-3.5 animate-spin" />{t('plugins.loading')}</div>;
  }
  if (!panel.data || !panel.data.available) {
    return <p className={`text-xs ${muted}`} data-testid="plugin-unavailable">{t('plugins.unavailable')}</p>;
  }
  if (panel.data.blocks.length === 0) return <p className={`text-xs ${muted}`}>{t('plugins.empty')}</p>;
  return <PluginBlocks blocks={panel.data.blocks} />;
}

/** A panel in its own box, titled, with the plugin it comes from. */
export function PluginPanelCard({ entry, context, className = '' }: { entry: PluginSlotEntry; context: PluginContext; className?: string }) {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  return (
    <section
      aria-label={entry.title}
      data-testid="plugin-panel"
      className={`rounded-2xl border p-3.5 space-y-2.5 ${isDark ? 'border-slate-800 bg-slate-900/40' : 'border-slate-200 bg-white/70'} ${className}`}
    >
      <header className="flex items-baseline justify-between gap-3">
        <h3 className={`text-[0.8125rem] font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{entry.title}</h3>
        <span className={`inline-flex items-center gap-1 text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`} title={t('plugins.fromTitle', { name: entry.pluginName })}>
          <Plug className="w-3 h-3" aria-hidden="true" />{entry.pluginName}
        </span>
      </header>
      <PluginPanelBody entry={entry} context={context} />
    </section>
  );
}

/** Every panel of a slot, one box each. Null when no plugin sits there. */
export function PluginPanels({ slot, context, className = '', itemClassName = '' }: { slot: PluginSlot; context: PluginContext; className?: string; itemClassName?: string }) {
  const entries = usePluginEntries(slot).filter(e => e.kind === 'panel');
  if (entries.length === 0) return null;
  return (
    <div className={className} data-plugin-slot={slot}>
      {entries.map(e => <PluginPanelCard key={`${e.pluginId}/${e.id}`} entry={e} context={context} className={itemClassName} />)}
    </div>
  );
}

/** What came back from the last plugin action: running, its message and panel, or a failure. */
export function PluginActionResultView({ last, onClose }: { last: LastPluginAction | null; onClose: () => void }) {
  if (!last) return null;
  return <ActionResult entry={last.entry} outcome={last.outcome} onClose={onClose} />;
}

function ActionResult({ entry, outcome, onClose }: { entry: PluginSlotEntry; outcome: PluginActionResult | null; onClose: () => void }) {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  const failed = outcome !== null && !outcome.ok;
  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="plugin-action-result"
      className={`rounded-2xl border p-3.5 space-y-2.5 ${failed
        ? isDark ? 'border-rose-500/30 bg-rose-500/10' : 'border-rose-200 bg-rose-50'
        : isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}
    >
      <header className="flex items-center justify-between gap-3">
        <h3 className={`inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
          {outcome === null ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" aria-hidden="true" />}
          {entry.title}
          <span className={`font-normal text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{entry.pluginName}</span>
        </h3>
        <button type="button" onClick={onClose} aria-label={t('plugins.dismiss')} className={`p-1 rounded-lg ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}>
          <X className="w-3.5 h-3.5" />
        </button>
      </header>
      {outcome === null && <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('plugins.running')}</p>}
      {failed && <p className={`text-xs ${isDark ? 'text-rose-300' : 'text-rose-700'}`}>{t('plugins.actionFailed', { name: entry.pluginName })}</p>}
      {outcome?.ok && (
        <>
          <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{outcome.message ?? t('plugins.actionDone')}</p>
          {outcome.blocks && outcome.blocks.length > 0 && <PluginBlocks blocks={outcome.blocks} />}
        </>
      )}
    </section>
  );
}
