/**
 * The Moon as both sky charts draw it: a disc with its phase, a soft glow, and an outline so it reads even when
 * new. Shared by the planner's finder chart (planner/SkyChart.tsx) and the sky map (skyMap/SkyDomeCanvas.tsx).
 *
 * Draw a Moon glyph with phase shading at (mx, my), radius R. `fraction` is the
 * illuminated fraction (0-1), `phase` is SunCalc's 0-1 phase (0 new, 0.5 full).
 * The lit area is bounded by the lit limb (a semicircle) and the terminator (a
 * half-ellipse whose width tracks the phase). Waning phases mirror horizontally.
 * Orientation of the bright limb isn't modeled: at finder-chart scale only the
 * crescent/gibbous read matters.
 *
 * `pureRed` draws the night look with no green or blue light at all, for the sky map's night mode; the finder
 * chart keeps the app's night-theme red, which carries a little of both.
 */
export function drawMoonGlyph(
  ctx: CanvasRenderingContext2D,
  mx: number,
  my: number,
  R: number,
  fraction: number,
  phase: number,
  isDark: boolean,
  isNight: boolean,
  pureRed = false,
) {
  const red = pureRed ? '204,0,0' : '204,51,51';
  const lit = isNight ? `rgb(${red})` : '#eef2f8';
  const dark = isNight ? 'rgba(0,0,0,0.92)' : isDark ? 'rgba(15,23,42,0.92)' : 'rgba(51,65,85,0.9)';

  ctx.save();
  ctx.translate(mx, my);

  // Soft glow scaled by how lit the Moon is, as it's the brightest thing up there.
  const glow = ctx.createRadialGradient(0, 0, R, 0, 0, R * 2.6);
  glow.addColorStop(0, isNight ? `rgba(${red},${0.18 + 0.22 * fraction})` : `rgba(226,232,240,${0.18 + 0.22 * fraction})`);
  glow.addColorStop(1, isNight ? `rgba(${red},0)` : 'rgba(226,232,240,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, R * 2.6, 0, Math.PI * 2);
  ctx.fill();

  // Dark base disc, then the lit lune on top.
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fillStyle = dark;
  ctx.fill();

  const waning = phase > 0.5;
  if (waning) ctx.scale(-1, 1); // draw as if lit-on-right, mirror for waning
  const c = 2 * Math.max(0, Math.min(1, fraction)) - 1; // -1 new .. +1 full
  ctx.beginPath();
  ctx.arc(0, 0, R, -Math.PI / 2, Math.PI / 2, false);                  // lit limb (right)
  ctx.ellipse(0, 0, R * Math.abs(c), R, 0, Math.PI / 2, -Math.PI / 2, c > 0 ? false : true); // terminator
  ctx.closePath();
  ctx.fillStyle = lit;
  ctx.fill();

  ctx.restore();

  // Outline so the full disc always reads, even at new moon.
  ctx.beginPath();
  ctx.arc(mx, my, R, 0, Math.PI * 2);
  ctx.strokeStyle = isNight ? (pureRed ? 'rgba(153,0,0,0.6)' : 'rgba(153,42,42,0.6)') : 'rgba(203,213,225,0.6)';
  ctx.lineWidth = 1;
  ctx.stroke();
}
