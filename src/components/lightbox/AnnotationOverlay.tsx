import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AnnotationData } from '../../lib/api/annotate';
import { ringKind, type RingKind } from '../../lib/annotateBurn';
import type { ZoomPan } from './useZoomPan';
import { fadesEstimate, zoomRatio } from '../../lib/annotateFade';
import { calloutWidth, DESIGNATION_SCALE, estimateText, placeCallouts, type MeasureText } from '../../lib/annotateLabels';

/** Stroke and label size on screen, in CSS pixels, whatever the zoom. */
const LABEL_PX = 12.5;
const STROKE_PX = 1.6;
/** Least height of a label's pressable area, in CSS pixels: a mouse, and a finger. */
const MIN_HIT_PX = 30;
const MIN_HIT_TOUCH_PX = 44;
/** Tailwind classes, so the rings follow the theme (the night theme remaps the
 *  palette) instead of carrying hex values of their own. */
const RING_CLASS: Record<RingKind, string> = {
  target: 'stroke-accent-400',
  galaxy: 'stroke-sky-300',
  cluster: 'stroke-emerald-300',
  nebula: 'stroke-rose-300',
  notable: 'stroke-violet-300',
  solarSystem: 'stroke-orange-300',
};

/**
 * Rings and names over an image, in the same box as the image so they follow it
 * through zoom, pan and rotation. Positions are in the server's pixel grid
 * (`data.imageWidth` x `imageHeight`); line weight and text size are converted
 * to that grid from screen pixels, so they stay readable at any zoom.
 */
export function AnnotationOverlay({ data, zp, selectedId, onSelect }: {
  data: AnnotationData;
  /** How the picture is shown: a viewer's zoom engine, or a fixed fit (`fixedFit`) for a picture that cannot zoom. */
  zp: Pick<ZoomPan, 'zoom' | 'fitZoom' | 'natural' | 'rotation'>;
  /** The ring whose details card is open. */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { imageWidth: W, imageHeight: H } = data;
  const naturalW = zp.natural?.w ?? W;
  // CSS pixels on screen per unit of the server grid.
  const unit = (naturalW * zp.zoom) / W;

  // Past a couple of times fit an estimate shows its error, so it recedes instead of pointing at the wrong thing.
  const faded = fadesEstimate(data.quality, zoomRatio(zp.zoom, zp.fitZoom));

  if (data.annotations.length === 0) return null;
  const stroke = { vectorEffect: 'non-scaling-stroke' as const };

  return (
    <>
    {/* Clipped to the picture. A ring whose object sits partly off the frame is cut at the edge, which still
        says "it carries on past here", rather than drawn across the empty panel, the nav arrows and the strip,
        where it would mark sky the frame does not contain. Rounded like the picture (`rounded-xl` in LightboxImage). Labels
        are held inside already. */}
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden rounded-xl"
      data-annotation-overlay=""
      aria-hidden="true"
    >
      {data.annotations.map(a => (
        <g key={a.id}>
          <circle cx={a.x} cy={a.y} r={a.r} fill="none" stroke="black" strokeOpacity={faded ? 0.2 : 0.45} strokeWidth={STROKE_PX + 2} style={stroke} />
          <circle
            data-annotation-ring={a.id}
            cx={a.x} cy={a.y} r={a.r} fill="none" strokeWidth={a.id === selectedId ? STROKE_PX + 1.4 : STROKE_PX}
            // Dotted and fainter when the object is bigger than the frame: the
            // ring then marks a region, not an outline. Dashed when positions
            // are only estimated.
            strokeDasharray={a.oversized ? '2 7' : data.quality === 'approximate' ? '6 4' : undefined}
            strokeLinecap={a.oversized ? 'round' : undefined}
            strokeOpacity={(a.oversized && !a.isTarget ? 0.75 : 1) * (faded ? 0.35 : 1)}
            className={RING_CLASS[ringKind(a)]} style={stroke}
          />
        </g>
      ))}
    </svg>

    <AnnotationLabels data={data} zp={zp} unit={unit} faded={faded} selectedId={selectedId} onSelect={onSelect} />
    </>
  );
}

/** The page's own font at the size asked for, or an estimate where nothing can measure (jsdom). */
const measureOnPage: MeasureText = (() => {
  let ctx: CanvasRenderingContext2D | null | undefined;
  const known = new Map<string, number>();
  return (text, px, bold) => {
    if (ctx === undefined) {
      try { ctx = document.createElement('canvas').getContext('2d'); } catch { ctx = null; }
    }
    if (!ctx) return estimateText(text, px, bold);
    const key = `${bold ? 600 : 500} ${px} ${text}`;
    let w = known.get(key);
    if (w === undefined) {
      ctx.font = `${bold ? 600 : 500} ${px}px Inter, system-ui, sans-serif`;
      w = ctx.measureText(text).width;
      // Measured before the font arrived, it would be kept wrong.
      if (document.fonts?.check(ctx.font) !== false) known.set(key, w);
    }
    return w;
  };
})();

/** Which corner each label took last time, per picture, so labels keep their side through a zoom. */
const sidesByData = new WeakMap<AnnotationData['annotations'], Map<string, number>>();
function sidesOf(annotations: AnnotationData['annotations']): Map<string, number> {
  let sides = sidesByData.get(annotations);
  if (!sides) sidesByData.set(annotations, sides = new Map<string, number>());
  return sides;
}

/**
 * The names: a line from each ring to a flat line with the name on it, the whole of it a button for the details card.
 * Laid out in screen pixels and turned back upright, so a rotated picture keeps readable, level names.
 */
function AnnotationLabels({ data, zp, unit, faded, selectedId, onSelect }: {
  data: AnnotationData;
  zp: Pick<ZoomPan, 'rotation'>;
  unit: number;
  faded: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { t } = useTranslation('library');
  const { annotations, imageWidth: W, imageHeight: H } = data;
  const turns = ((Math.round(zp.rotation / 90) % 4) + 4) % 4;
  const width = (turns % 2 ? H : W) * unit;
  const height = (turns % 2 ? W : H) * unit;

  const callouts = useMemo(() => {
    if (!(width > 0 && height > 0)) return [];
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const byId = new Map(annotations.map(a => [a.id, a]));
    const rings = annotations.map(a => {
      const [x, y] = turns === 1 ? [H - a.y, a.x] : turns === 2 ? [W - a.x, H - a.y] : turns === 3 ? [a.y, W - a.x] : [a.x, a.y];
      return { id: a.id, x: x * unit, y: y * unit, r: a.r * unit, w: calloutWidth(a, LABEL_PX, true, measureOnPage), twoLine: !!a.designation };
    });
    return placeCallouts(rings, {
      bounds: { x: 0, y: 0, w: width, h: height }, fontSize: LABEL_PX, minHit: touch ? MIN_HIT_TOUCH_PX : MIN_HIT_PX, sides: sidesOf(annotations),
    }).flatMap(c => {
      const a = byId.get(c.id);
      return a ? [{ ...c, a }] : [];
    });
  }, [annotations, W, H, unit, turns, width, height]);

  return (
    <div
      className="pointer-events-none absolute left-1/2 top-1/2"
      style={{ width, height, transform: `translate(-50%, -50%) rotate(${-zp.rotation}deg)` }}
    >
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true" data-annotation-lines="">
        {callouts.map(({ a, leader, line }) => {
          // Ends at the far end of the flat line; the near end is where the leader meets it.
          const d = leader
            ? `M${leader.x1} ${leader.y1}L${leader.x2} ${leader.y2}M${line.x1} ${line.y}H${line.x2}`
            : `M${line.x1} ${line.y}H${line.x2}`;
          return (
            <g key={a.id} fill="none" strokeLinecap="round">
              <path d={d} stroke="black" strokeOpacity={faded ? 0.2 : 0.5} strokeWidth={STROKE_PX + 1.8} />
              <path d={d} className={RING_CLASS[ringKind(a)]} strokeOpacity={faded ? 0.35 : 1} strokeWidth={a.id === selectedId ? STROKE_PX + 1 : STROKE_PX - 0.2} />
            </g>
          );
        })}
      </svg>
      {callouts.map(({ a, box, hit }) => {
        const open = a.id === selectedId;
        return (
          <button
            key={a.id}
            type="button"
            data-annotation-info={a.id}
            // A press here must not start a pan or a double-click zoom.
            onPointerDown={e => e.stopPropagation()}
            onDoubleClick={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); onSelect(open ? null : a.id); }}
            aria-label={t('annotate.info.open', { name: a.label })}
            aria-pressed={open}
            style={{ left: hit.x, top: hit.y, width: hit.w, height: hit.h, fontSize: LABEL_PX, textShadow: '0 0 3px #000, 0 0 3px #000, 0 1px 2px #000' }}
            className={`on-photo group pointer-events-auto absolute rounded-lg text-left text-white outline-none
              focus-visible:ring-2 focus-visible:ring-white/70 ${faded ? 'opacity-60' : ''}`}
          >
            <span className="absolute left-0.5 whitespace-nowrap leading-4" style={{ top: box.y - hit.y }}>
              <span className={a.isTarget ? 'font-semibold' : 'font-medium'}>{a.label}</span>
              <span className="ml-1 opacity-70 transition group-hover:opacity-100" aria-hidden="true">›</span>
              {a.designation && (
                <span className="mt-1 block leading-3.5 font-medium text-white/80" style={{ fontSize: LABEL_PX * DESIGNATION_SCALE }}>{a.designation}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
