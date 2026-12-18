/* eslint-disable local/no-off-scale-radius -- tiny edit handles on the mosaic wall */
/**
 * Edit-mode controls drawn over one imaged tile: a size picker, an image
 * chooser button, a reset, and a corner handle that resizes by dragging.
 *
 * The handle snaps to whole cells and writes the new span straight into the
 * draft, so the grid reflows live under the pointer. Tapping the size button
 * is the touch-friendly path to the same change.
 */
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageIcon, RotateCcw, Scaling } from 'lucide-react';
import type { WallSpan, WallTile } from '../../../lib/api/catalogs';
import { WALL_GAP } from './WallGrid';
import { SPAN_CHOICES } from '../../../lib/catalogWallTile';
import { Tip } from '../../ui/Tip';

const MAX_SPAN = 4;

interface Props {
  tile: WallTile;
  placed: WallSpan;
  /** The span currently saved in the draft, or null while on Auto. */
  override: WallSpan | null;
  columns: number;
  cell: number;
  accent: string;
  hasEdits: boolean;
  onSpan: (span: WallSpan | null) => void;
  onPickImage: () => void;
  onReset: () => void;
}

export function WallEditControls({
  tile, placed, override, columns, cell, accent, hasEdits, onSpan, onPickImage, onReset,
}: Props) {
  const { t } = useTranslation('catalogs');
  const [menuOpen, setMenuOpen] = useState(false);
  const drag = useRef<{ x: number; y: number; cols: number; rows: number } | null>(null);
  const stride = cell + WALL_GAP;

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, cols: placed.cols, rows: placed.rows };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || stride <= 0) return;
    const cols = Math.min(Math.min(MAX_SPAN, columns), Math.max(1, d.cols + Math.round((e.clientX - d.x) / stride)));
    const rows = Math.min(MAX_SPAN, Math.max(1, d.rows + Math.round((e.clientY - d.y) / stride)));
    if (cols !== placed.cols || rows !== placed.rows) onSpan({ cols, rows });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const btn = `flex h-6 w-6 items-center justify-center rounded-lg bg-black/60 text-white ring-1 ring-inset ring-white/20 backdrop-blur-md
    transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70`;

  return (
    <div className="pointer-events-none absolute inset-0 z-10" style={{ boxShadow: `inset 0 0 0 1.5px ${accent}b3` }}>
      <div className="pointer-events-auto absolute right-1 top-1 flex gap-1">
        {hasEdits && (
          <Tip text={t('wall.edit.resetTile')} describe={false} className="inline-flex">
            <button type="button" className={btn} onClick={onReset} aria-label={t('wall.edit.resetTile')}>
              <RotateCcw className="h-3 w-3" />
            </button>
          </Tip>
        )}
        <Tip text={t('wall.edit.chooseImage')} describe={false} className="inline-flex">
          <button type="button" className={btn} onClick={onPickImage} aria-label={t('wall.edit.chooseImage')}>
            <ImageIcon className="h-3 w-3" />
          </button>
        </Tip>
        <Tip text={t('wall.edit.size')} describe={false} className="inline-flex">
          <button
            type="button"
            className={btn}
            onClick={() => setMenuOpen(o => !o)}
            aria-expanded={menuOpen}
            aria-label={t('wall.edit.sizeAria', { id: tile.id })}
          >
            <Scaling className="h-3 w-3" />
          </button>
        </Tip>
      </div>

      {menuOpen && (
        <>
          <div className="pointer-events-auto fixed inset-0 z-20" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <div className="pointer-events-auto absolute right-1 top-8 z-30 w-40 rounded-xl bg-slate-900 p-2 shadow-2xl ring-1 ring-white/15">
            <div className="grid grid-cols-4 gap-1.5">
              {SPAN_CHOICES.map(s => {
                const active = override?.cols === s.cols && override?.rows === s.rows;
                return (
                  <Tip key={`${s.cols}x${s.rows}`} text={`${s.cols} × ${s.rows}`} describe={false} className="inline-flex w-full">
                    <button
                      type="button"
                      onClick={() => { onSpan(s); setMenuOpen(false); }}
                      aria-pressed={active}
                      aria-label={`${s.cols} × ${s.rows}`}
                      className="flex h-8 w-full items-center justify-center rounded-lg bg-white/5 ring-1 ring-inset ring-white/10 hover:bg-white/10
                        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                      style={active ? { background: `${accent}33`, boxShadow: `inset 0 0 0 1.5px ${accent}` } : undefined}
                    >
                      {/* A little picture of the shape itself */}
                      <span
                        className="block rounded-full bg-white/70"
                        style={{ width: s.cols * 5, height: s.rows * 5 }}
                      />
                    </button>
                  </Tip>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => { onSpan(null); setMenuOpen(false); }}
              aria-pressed={override == null}
              className="mt-2 w-full rounded-lg bg-white/5 py-1 text-[0.6875rem] font-medium text-white/80 ring-1 ring-inset ring-white/10 hover:bg-white/10"
              style={override == null ? { boxShadow: `inset 0 0 0 1.5px ${accent}` } : undefined}
            >
              {t('wall.edit.auto')}
            </button>
          </div>
        </>
      )}

      {/* Corner drag handle */}
      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        aria-label={t('wall.edit.dragAria', { id: tile.id })}
        className="group/handle pointer-events-auto absolute bottom-0 right-0 h-6 w-6 cursor-nwse-resize touch-none"
        style={{ '--handle': accent } as React.CSSProperties}
      >
        {/* A quiet corner mark that turns amber under the pointer: a bright square on every tile competed with the pictures. */}
        <span
          className="absolute bottom-1 right-1 h-3 w-3 rounded-br-[3px] border-b-2 border-r-2 border-white/60 transition-colors group-hover/handle:border-[var(--handle)] group-active/handle:border-[var(--handle)]"
          style={{ filter: 'drop-shadow(0 0 1px rgba(0,0,0,0.8))' }}
        />
      </button>
    </div>
  );
}
