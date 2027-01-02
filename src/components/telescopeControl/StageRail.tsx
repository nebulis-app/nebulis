import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Focus, Move, X, type LucideIcon } from 'lucide-react';
import { SessionPanel } from '../ui/Panel';
import type { SeestarStatus } from '../../lib/api/seestarControl';
import { CameraPanel, FocusPanel } from './EquipmentPanels';
import { NudgePad, type RunCommand } from './MountPanel';

type Tool = 'move' | 'focus' | 'camera';

const TOOLS: Array<{ id: Tool; icon: LucideIcon }> = [
  { id: 'move', icon: Move },
  { id: 'focus', icon: Focus },
  { id: 'camera', icon: Camera },
];

/** The open tool sits over the foot of the picture: see-through, so the stars above it stay in view while moving or focusing. */
const OVERLAY_PANEL = '!p-3 [&>div:first-child]:!mb-2 !border-slate-700/70 !bg-slate-950/80 backdrop-blur-md';
const OVERLAY_PANEL_LIGHT = '!p-3 [&>div:first-child]:!mb-2 !bg-white/90 backdrop-blur-md';

interface Props {
  isDark: boolean;
  id: string;
  /** Null while the telescope cannot be reached: no tools then, but the picture keeps its place (and its state). */
  status: SeestarStatus | null;
  disabled: boolean;
  /** Imaging is running, so autofocus would fight it. */
  imaging?: boolean;
  run: RunCommand;
  /** Which camera the picture shows, put at the top of the Camera tool's panel. */
  sources?: ReactNode;
  /** Small gauges at the foot of the rail, beside the picture. Shown only where the rail stands upright. */
  footer?: ReactNode;
  /** The tools in a row under the picture instead of a column beside it, for a narrow pane that needs the width. */
  horizontal?: boolean;
  /** The picture, which sits to the right of the rail. */
  children: ReactNode;
}

/**
 * The tools beside the picture: Move, Focus and Camera. The open tool lies over the bottom of the picture, next to the button that
 * opened it, so the rest of the page never moves or gets covered. Escape, the close button, a click elsewhere or the same button
 * again closes it. The things used all night are in QuickControls instead; the telescope's own gauges sit at the foot of the rail.
 */
export function StageRail({ isDark, id, status, disabled, imaging = false, run, sources, footer, horizontal = false, children }: Props) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState<Tool | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(null); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);

  const panelClass = isDark ? OVERLAY_PANEL : OVERLAY_PANEL_LIGHT;
  const close = open && (
    <button type="button" onClick={() => setOpen(null)} aria-label={t('telescopeControl.stage.close')} className="rounded-lg p-1 opacity-70 transition hover:opacity-100">
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  );
  const flyout = !status ? null : (() => {
    switch (open) {
      case 'move':
        return (
          <SessionPanel title={t('telescopeControl.stage.move')} icon={Move} aside={<div className="flex justify-end">{close}</div>} className={panelClass}>
            <NudgePad bare isDark={isDark} id={id} run={run} maxRate={status.limits.axisMaxRate} usable={status.mount.connected && !disabled && status.mount.atPark !== true && status.limits.axisMaxRate !== null} />
          </SessionPanel>
        );
      case 'focus': return <FocusPanel isDark={isDark} id={id} status={status} disabled={disabled} imaging={imaging} run={run} className={panelClass} close={close} />;
      case 'camera': return <CameraPanel isDark={isDark} id={id} status={status} disabled={disabled} run={run} className={panelClass} close={close} sources={sources} />;
      default: return null;
    }
  })();

  return (
    <div ref={root} className={`flex items-center gap-2 ${horizontal ? 'flex-col-reverse' : 'flex-col sm:flex-row sm:items-stretch sm:justify-center'}`}>
      {status && (
        <div className={`flex shrink-0 flex-row gap-2 ${horizontal ? '' : 'sm:flex-col'}`}>
          <div role="toolbar" aria-label={t('telescopeControl.stage.tools')} className={`flex flex-row gap-2 ${horizontal ? '' : 'sm:flex-col'}`}>
            {TOOLS.map(({ id: tool, icon: Icon }) => {
              const active = open === tool;
              return (
                <button
                  key={tool}
                  type="button"
                  aria-expanded={active}
                  aria-haspopup="dialog"
                  onClick={() => setOpen(active ? null : tool)}
                  className={`flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-xl border text-[0.625rem] transition ${
                    active
                      ? isDark ? 'border-slate-300 bg-slate-100/15 text-slate-100' : 'border-slate-700 bg-slate-800/10 text-slate-900'
                      : isDark ? 'border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-500' : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-400'
                  }`}
                >
                  <Icon className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
                  {t(`telescopeControl.stage.${tool}`)}
                </button>
              );
            })}
          </div>
          {footer && <div className="mt-auto hidden w-12 sm:block">{footer}</div>}
        </div>
      )}
      <div className={`relative min-w-0 ${horizontal ? 'w-full' : 'w-full sm:w-auto'}`}>
        {children}
        {flyout && (
          <div
            role="dialog"
            aria-label={t(`telescopeControl.stage.${open}`)}
            className="absolute inset-x-2 bottom-2 z-20 max-h-[calc(100%-1rem)] overflow-y-auto rounded-2xl shadow-2xl"
          >
            {flyout}
          </div>
        )}
      </div>
    </div>
  );
}
