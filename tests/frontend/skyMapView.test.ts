/**
 * The sky map's view and scene logic, without a canvas: pan and zoom, tap hit-testing, the night scrubber, the
 * Moon's glare circle, and which objects the filter and the site's horizon let through.
 */
import { describe, it, expect } from 'vitest';
import {
  clampView, domeToScreen, screenToDome, zoomAbout, panBy, hitTest, glareCircle,
  scrubSteps, timeAtStep, stepAtTime, SKY_VIEW_HOME, SKY_MAX_ZOOM, STATUS_FILTER_ALL,
  parseSkyMapFolds, baseScale, dragMinutes, darkStep, thumbPosition,
} from '../../src/lib/skyMapView';
import { buildScene, projectScene, objectStates, frameAltAz, OBJECT_BLOCKED, OBJECT_HIDDEN, OBJECT_SHOWN } from '../../src/lib/skyMapScene';
import { horizonMatrix, projectAltAz, unprojectToAltAz, separationDeg } from '../../src/lib/skyProjection';
import { altAz } from '../../src/lib/altaz';
import { SKY_STARS } from '../../src/data/skyChartData';
import type { SkyDomeObject } from '../../src/lib/api/catalog';

const W = 800, H = 600;

describe('view', () => {
  it('maps the dome to the screen and back', () => {
    const view = { zoom: 2.5, cx: 0.2, cy: -0.1 };
    const p = { x: 0.31, y: -0.42 };
    const back = screenToDome(view, W, H, domeToScreen(view, W, H, p));
    expect(back.x).toBeCloseTo(p.x, 12);
    expect(back.y).toBeCloseTo(p.y, 12);
    // At home the zenith is the middle of the canvas.
    expect(domeToScreen(SKY_VIEW_HOME, W, H, { x: 0, y: 0 })).toEqual({ x: W / 2, y: H / 2 });
  });

  it('zooms about the pointer, keeping the sky under it still', () => {
    const at = { x: 520, y: 230 };
    const before = screenToDome(SKY_VIEW_HOME, W, H, at);
    const zoomed = zoomAbout(SKY_VIEW_HOME, W, H, at, 3);
    expect(zoomed.zoom).toBe(3);
    const after = screenToDome(zoomed, W, H, at);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('keeps the zoom in range and the dome in place', () => {
    expect(zoomAbout(SKY_VIEW_HOME, W, H, { x: 400, y: 300 }, 0.1).zoom).toBe(1);
    expect(zoomAbout({ zoom: 10, cx: 0, cy: 0 }, W, H, { x: 400, y: 300 }, 100).zoom).toBe(SKY_MAX_ZOOM);
    // The whole dome cannot be dragged off center at all.
    expect(panBy(SKY_VIEW_HOME, W, H, -5000, 300)).toEqual(SKY_VIEW_HOME);
    // Zoomed in to 2, the middle travels at most half a radius, so the horizon stays at the circle's edge.
    const flung = panBy({ zoom: 2, cx: 0, cy: 0 }, W, H, -5000, 0);
    expect(Math.hypot(flung.cx, flung.cy)).toBeCloseTo(0.5, 9);
    expect(clampView({ zoom: 4, cx: 0.3, cy: 0.4 })).toEqual({ zoom: 4, cx: 0.3, cy: 0.4 });
  });

  it('turns a sideways drag into time: left is later, right earlier, a radius about six hours', () => {
    expect(dragMinutes(-300, 300)).toBeCloseTo(359, 0);
    expect(dragMinutes(150, 300)).toBeCloseTo(-179.5, 0);
    // Zoomed in, the dome is bigger, so the same drag is less time.
    expect(Math.abs(dragMinutes(100, 1200))).toBeLessThan(Math.abs(dragMinutes(100, 300)));
  });

  it('pans the way the finger moves', () => {
    const moved = panBy({ zoom: 2, cx: 0, cy: 0 }, W, H, 50, -20);
    // Dragging right brings what was on the left to the middle.
    expect(moved.cx).toBeLessThan(0);
    expect(moved.cy).toBeGreaterThan(0);
  });
});

describe('hit-testing a tap', () => {
  const xy = Float32Array.of(100, 100, 130, 100, 400, 400);
  it('picks the nearest drawn object within reach', () => {
    expect(hitTest(xy, Uint8Array.of(1, 1, 1), { x: 112, y: 101 }, 22)).toBe(0);
    expect(hitTest(xy, Uint8Array.of(1, 1, 1), { x: 120, y: 101 }, 22)).toBe(1);
  });
  it('skips what was not drawn, and misses beyond the radius', () => {
    expect(hitTest(xy, Uint8Array.of(0, 1, 1), { x: 112, y: 100 }, 22)).toBe(1);
    expect(hitTest(xy, Uint8Array.of(1, 1, 1), { x: 250, y: 250 }, 22)).toBe(-1);
  });
});

describe('the night scrubber', () => {
  const start = new Date('2026-11-29T00:55:00Z');
  const end = new Date('2026-11-29T15:10:00Z');

  it('steps five minutes at a time, the last step on the end', () => {
    const n = scrubSteps(start, end);
    expect(n).toBe(171);
    expect(timeAtStep(start, end, 1).getTime() - start.getTime()).toBe(5 * 60_000);
    expect(timeAtStep(start, end, n)).toEqual(end);
    expect(timeAtStep(start, end, n + 10)).toEqual(end);
    expect(timeAtStep(start, end, -3)).toEqual(start);
  });

  it('finds the step for a moment, clamped into the night', () => {
    expect(stepAtTime(start, end, new Date('2026-11-29T01:07:00Z'))).toBe(2);
    expect(stepAtTime(start, end, new Date('2026-11-28T12:00:00Z'))).toBe(0);
    expect(stepAtTime(start, end, new Date('2026-11-30T12:00:00Z'))).toBe(scrubSteps(start, end));
  });
});

describe('the Moon glare circle', () => {
  it('is the image of the small circle around the Moon', () => {
    for (const [alt, az, r] of [[30, 120, 40], [70, 300, 55], [5, 10, 85], [85, 200, 30]]) {
      const c = glareCircle(alt, az, r);
      // Points at the glare radius from the Moon, all round it, land on the drawn circle.
      for (let k = 0; k < 12; k++) {
        const bearing = (k * 30 * Math.PI) / 180;
        // Walk r degrees from the Moon along a bearing, by spherical trig on the alt/az sphere.
        const a1 = (alt * Math.PI) / 180, d = (r * Math.PI) / 180;
        const a2 = Math.asin(Math.sin(a1) * Math.cos(d) + Math.cos(a1) * Math.sin(d) * Math.cos(bearing));
        const dz = Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(a1), Math.cos(d) - Math.sin(a1) * Math.sin(a2));
        const alt2 = (a2 * 180) / Math.PI, az2 = az + (dz * 180) / Math.PI;
        expect(separationDeg({ alt, az }, { alt: alt2, az: az2 })).toBeCloseTo(r, 6);
        const p = projectAltAz(alt2, az2);
        expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeCloseTo(c.r, 6);
      }
      // And the Moon itself is inside it.
      const m = projectAltAz(alt, az);
      expect(Math.hypot(m.x - c.x, m.y - c.y)).toBeLessThan(c.r);
    }
  });
});

describe('the scene', () => {
  const obj = (id: string, ra: number, dec: number, status: SkyDomeObject['status']): SkyDomeObject => ({
    id, name: id, type: 'Galaxy', typeCode: 'G', constellation: null, ra, dec, magnitude: 8, sizeArcmin: 10,
    status, libraryObjectId: null, thumbnailUrl: null,
  });
  const at = new Date('2026-11-30T05:00:00Z');
  const lat = 37.77, lon = -122.42;
  // NGC188 never sets from here; an object at dec -80 never rises.
  const objects = [obj('NGC188', 0.7975, 85.255, 'imaged'), obj('SOUTH', 3, -80, 'catalog'), obj('M81', 9.93, 69.07, 'wishlist')];
  const scene = buildScene(objects);
  const frame = projectScene(scene, horizonMatrix(at, lat, lon));

  it('carries every bundled star and constellation figure', () => {
    expect(scene.starMags.length).toBe(SKY_STARS.length);
    expect(scene.lineSegments.length % 2).toBe(0);
    expect(scene.lineSegments.length).toBeGreaterThan(500);
  });

  it('projects objects to the same alt/az as the planner', () => {
    objects.forEach((o, i) => {
      const got = frameAltAz(frame.objects, i);
      const ref = altAz(o.ra, o.dec, lat, lon, at);
      expect(got.alt).toBeCloseTo(ref.alt, 3);
      if (ref.alt > -80) expect(separationDeg(got, ref)).toBeLessThan(1e-3);
      const back = unprojectToAltAz({ x: frame.objects[i * 3], y: frame.objects[i * 3 + 1] });
      expect(back.alt).toBeCloseTo(ref.alt, 3);
    });
  });

  it('hides what is below the horizon or filtered out, and counts the rest', () => {
    const all = objectStates(scene, frame, STATUS_FILTER_ALL, null, null);
    expect([...all.state]).toEqual([OBJECT_SHOWN, OBJECT_HIDDEN, OBJECT_SHOWN]);
    expect(all.counts).toEqual({ imaged: 1, wishlist: 1, catalog: 0 });
    const noWishlist = objectStates(scene, frame, { ...STATUS_FILTER_ALL, wishlist: false }, null, null);
    expect(noWishlist.state[2]).toBe(OBJECT_HIDDEN);
    expect(noWishlist.counts.wishlist).toBe(0);
  });

  it('dims an object behind the horizon profile or in a blocked cell of the visible-sky map', () => {
    const { alt, az } = frameAltAz(frame.objects, 0);
    const profile = Array.from({ length: 36 }, () => 0);
    profile[Math.floor(az / 10)] = Math.ceil(alt) + 1;
    expect(objectStates(scene, frame, STATUS_FILTER_ALL, profile, null).state[0]).toBe(OBJECT_BLOCKED);
    const mask = Array.from({ length: 288 }, () => true);
    mask[Math.floor(az / 10) * 8 + Math.min(7, Math.floor(alt / 10))] = false;
    expect(objectStates(scene, frame, STATUS_FILTER_ALL, null, mask).state[0]).toBe(OBJECT_BLOCKED);
  });
});

describe('panel folds', () => {
  it('reads saved folds and treats anything else as open', () => {
    expect(parseSkyMapFolds('{"mine":true,"bottom":true}')).toEqual({ mine: true, card: false, bottom: true, minimap: false });
    for (const raw of [null, '', 'not json', 'null', '42', '[]', '{"mine":"yes","card":1}']) {
      expect(parseSkyMapFolds(raw)).toEqual({ mine: false, card: false, bottom: false, minimap: false });
    }
  });
});

describe('dome size', () => {
  it('leaves room for the compass letters, on a phone too', () => {
    // 18% of the half is left around the dome.
    expect(baseScale(1000, 800)).toBeCloseTo(328, 6);
    // 390 px wide: half is 195, and at least 28 px stay outside the horizon for the letters.
    expect(baseScale(390, 600)).toBeCloseTo(159.9, 6);
  });
});

describe('the marks on the time bar', () => {
  const start = new Date('2026-12-31T23:00:00Z');
  const end = new Date('2027-01-01T13:00:00Z'); // 168 five-minute steps
  const dusk = new Date('2027-01-01T00:56:00Z');
  const dawn = new Date('2027-01-01T11:52:00Z');

  it('puts dusk on the first step that is dark and dawn on the last', () => {
    expect(timeAtStep(start, end, darkStep(start, end, dusk, 'up')).toISOString()).toBe('2027-01-01T01:00:00.000Z');
    expect(timeAtStep(start, end, darkStep(start, end, dawn, 'down')).toISOString()).toBe('2027-01-01T11:50:00.000Z');
  });

  it('draws a step where the slider thumb sits for it, so a press on the mark picks that step', () => {
    // A range input moves its thumb's center from half a thumb in to half a thumb short of the far end.
    const width = 500;
    const steps = 168;
    for (const step of [0, 23, 84, 154, 168]) {
      const { percent, px } = thumbPosition(step / steps);
      const x = (percent / 100) * width + px;
      expect(x).toBeCloseTo(3 + (step / steps) * (width - 6), 6);
    }
  });
});
