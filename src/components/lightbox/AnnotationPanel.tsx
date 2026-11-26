import { useTranslation } from 'react-i18next';
import { ChevronsLeft, Download, Info, Loader2, RotateCw, ScanSearch } from 'lucide-react';
import type { AnnotateQuality, SolarSystemData } from '../../lib/api/annotate';
import type { useImageAnnotations } from './useImageAnnotations';

type AnnotationState = ReturnType<typeof useImageAnnotations>;

const BADGE: Record<AnnotateQuality, string> = {
  solved: 'bg-emerald-500/20 text-emerald-300',
  header: 'bg-emerald-500/20 text-emerald-300',
  approximate: 'bg-accent-500/20 text-accent-300',
  unavailable: 'bg-white/10 text-white/60',
};

type Translate = ReturnType<typeof useTranslation<'library'>>['t'];

/** One line on the asteroid and comet layer: what was found, or why nothing could be looked up. */
function solarSystemStatusText(
  t: Translate,
  quality: AnnotateQuality,
  result: SolarSystemData | null,
  loading: boolean,
  error: unknown,
): string {
  if (quality !== 'solved' && quality !== 'header') return t('annotate.solarSystem.inexact');
  if (loading) return t('annotate.solarSystem.loading');
  if (error || !result) return t('annotate.solarSystem.unavailable');
  switch (result.status) {
    case 'disabled': return t('annotate.solarSystem.disabled');
    case 'inexact': return t('annotate.solarSystem.inexact');
    case 'no-time': return t('annotate.solarSystem.noTime');
    case 'unavailable': return t('annotate.solarSystem.unavailable');
    case 'ok': {
      const found = result.annotations.length > 0
        ? t('annotate.solarSystem.found', { count: result.annotations.length })
        : t('annotate.solarSystem.none');
      return result.fainter > 0 ? `${found} ${t('annotate.solarSystem.fainter', { count: result.fainter })}` : found;
    }
  }
}

const BTN =
  'inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[0.75rem] font-medium '
  + 'text-white/90 outline-none transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 '
  + 'disabled:pointer-events-none disabled:opacity-40';

/**
 * What the annotation layer is doing and how far to trust it, as a small glass
 * card: the quality of the positions, the object count, and (when the estimate
 * can be improved) the one button that does it. It is placed by
 * `AnnotationDock`, which keeps it clear of the picture. Pointer events are
 * stopped so a click here never starts a pan.
 * Only an admin can start the install (the endpoint is admin-only), so the
 * button is hidden for everyone else.
 */
export function AnnotationPanel({ annotations, canInstall, zoomedPastEstimate = false, onMinimize }: {
  annotations: AnnotationState;
  canInstall: boolean;
  /** The picture is zoomed well past fit, where an estimate shows its error. */
  zoomedPastEstimate?: boolean;
  /** Tucks the tile against the side; the dock leaves a tab to bring it back. */
  onMinimize?: () => void;
}) {
  const { t } = useTranslation('library');
  const { data, isLoading, error, install, installPending, retrySolve, hiddenIds, setShown, setAllShown, selectedId, select } = annotations;
  const { layers, setLayer, hasNotable, solarSystem, solarSystemLoading, solarSystemError } = annotations;

  const installing = !!data && (data.solver.state === 'downloading' || data.solver.state === 'extracting');
  const percent = data ? Math.round(data.solver.progress * 100) : 0;

  return (
    <div
      onPointerDown={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      className="on-photo w-full cursor-default select-none rounded-xl bg-black/60 p-3
        text-xs text-white/80 ring-1 ring-inset ring-white/10 backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        <ScanSearch className="h-3.5 w-3.5 flex-shrink-0 text-accent-400" aria-hidden="true" />
        <span className="font-medium text-white">{t('annotate.title')}</span>
        {onMinimize && (
          <button
            type="button"
            onClick={onMinimize}
            aria-label={t('annotate.minimize')}
            title={t('annotate.minimize')}
            className="-mr-1 ml-auto rounded-full p-1 text-white/60 outline-none transition hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      {data && (
        <div className="mt-2 flex justify-center">
          <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.6875rem] font-medium ${BADGE[data.quality]}`}>
            {t(`annotate.quality.${data.quality}`)}
          </span>
        </div>
      )}

      {isLoading && (
        <p className="mt-2 flex items-center gap-1.5 text-white/60">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          {t('annotate.loading')}
        </p>
      )}

      {error && !data && <p className="mt-2 text-red-300">{error instanceof Error ? error.message : String(error)}</p>}

      {data && (
        <div className="mt-2 space-y-2 leading-snug">
          {data.quality === 'unavailable' && data.reason && (
            <p className="text-white/70">{t(`annotate.reason.${data.reason}`)}</p>
          )}
          {data.quality === 'approximate' && <p className="text-white/70">{t('annotate.approximateHelp')}</p>}
          {data.quality === 'approximate' && zoomedPastEstimate && <p className="text-accent-300">{t('annotate.zoomedHint')}</p>}
          {data.quality !== 'unavailable' && (
            data.annotations.length > 0
              ? <p className="text-white/60">{t('annotate.foundCount', { count: data.annotations.length })}</p>
              : <p className="text-white/60">{t('annotate.none')}</p>
          )}
          {data.quality !== 'unavailable' && (
            <div className="space-y-0.5">
              {hasNotable && (
                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-white/5">
                  <input type="checkbox" checked={layers.notable} onChange={e => setLayer('notable', e.target.checked)}
                    className="h-3.5 w-3.5 flex-shrink-0 accent-violet-400" />
                  <span className="text-white/90">{t('annotate.layers.notable')}</span>
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-white/5">
                <input type="checkbox" checked={layers.solarSystem} onChange={e => setLayer('solarSystem', e.target.checked)}
                  className="h-3.5 w-3.5 flex-shrink-0 accent-orange-400" />
                <span className="text-white/90">{t('annotate.layers.solarSystem')}</span>
              </label>
              {layers.solarSystem && (
                <p className="px-1 text-[0.6875rem] leading-snug text-white/60" role="status">
                  {solarSystemStatusText(t, data.quality, solarSystem, solarSystemLoading, solarSystemError)}
                </p>
              )}
            </div>
          )}
          {data.quality !== 'unavailable' && data.annotations.length > 0 && (
            <div>
              {data.annotations.length > 1 && (
                <div className="mb-1 flex items-center gap-1.5 text-[0.6875rem] text-accent-300">
                  <button type="button" className="outline-none hover:underline focus-visible:underline disabled:opacity-40"
                    disabled={hiddenIds.size === 0} onClick={() => setAllShown(true)}>{t('annotate.all')}</button>
                  <span className="text-white/30" aria-hidden="true">·</span>
                  <button type="button" className="outline-none hover:underline focus-visible:underline disabled:opacity-40"
                    disabled={hiddenIds.size === data.annotations.length} onClick={() => setAllShown(false)}>{t('annotate.noneShown')}</button>
                </div>
              )}
              <ul className="max-h-48 space-y-0.5 overflow-y-auto">
                {data.annotations.map(a => {
                  const on = !hiddenIds.has(a.id);
                  return (
                    <li key={a.id} className="flex items-center gap-1">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-white/5">
                        <input type="checkbox" checked={on} onChange={e => setShown(a.id, e.target.checked)}
                          className="h-3.5 w-3.5 flex-shrink-0 accent-accent-400" />
                        <span className={`min-w-0 truncate ${on ? 'text-white/90' : 'text-white/40'}`}>{a.label}</span>
                        {a.designation && <span className="flex-shrink-0 text-white/50">{a.designation}</span>}
                        {a.isTarget && <span className="ml-auto flex-shrink-0 text-accent-300">{t('annotate.target')}</span>}
                      </label>
                      {/* The ring's own (i) is out of reach when zoomed past it, so every row can open its details too. */}
                      <button
                        type="button"
                        disabled={!on}
                        onClick={() => select(selectedId === a.id ? null : a.id)}
                        title={t('annotate.info.open', { name: a.label })}
                        aria-label={t('annotate.info.open', { name: a.label })}
                        aria-pressed={selectedId === a.id}
                        className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-white/60 outline-none transition
                          hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-30
                          aria-pressed:bg-accent-500 aria-pressed:text-black"
                      >
                        <Info className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {data.solve.state === 'running' && (
            <p className="flex items-center gap-1.5 text-accent-300">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              {t('annotate.solving')}
            </p>
          )}

          {data.solve.state === 'failed' && (
            <div className="space-y-1.5">
              <p className="text-white/70">{t('annotate.solveFailed')}</p>
              <button type="button" className={BTN} onClick={retrySolve}>
                <RotateCw className="h-3 w-3" aria-hidden="true" />
                {t('annotate.retry')}
              </button>
            </div>
          )}

          {installing && (
            <div className="space-y-1.5" role="status">
              <p className="flex items-center gap-1.5 text-accent-300">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                {data.solver.state === 'extracting' ? t('annotate.install.extracting') : t('annotate.install.downloading')}
              </p>
              <div className="h-1 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-accent-400 transition-[width] duration-500" style={{ width: `${percent}%` }} />
              </div>
            </div>
          )}

          {data.solver.state === 'error' && data.solver.error && (
            <p className="text-red-300">{t('annotate.install.failed', { error: data.solver.error })}</p>
          )}

          {canInstall && data.solver.supported && !data.solver.ready && !installing && data.quality !== 'solved' && (
            <div className="space-y-1.5">
              <button type="button" className={BTN} onClick={() => install()} disabled={installPending}>
                <Download className="h-3 w-3" aria-hidden="true" />
                {t('annotate.install.cta')}
              </button>
              <p className="text-[0.6875rem] text-white/50">{t('annotate.install.detail')}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
