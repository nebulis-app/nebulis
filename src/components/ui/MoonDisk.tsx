/**
 * The Moon drawn at its actual phase rather than a generic crescent icon.
 *
 * The terminator geometry lives in lib/moonPhase so its one load-bearing
 * property (lit area == illuminated fraction) can be asserted in a unit test.
 */
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { isWaningPhase, moonGeometry } from '../../lib/moonPhase';
import { translateMoonPhase } from '../../lib/moonPhaseLabel';
import { useTheme } from '../../hooks/useTheme';

interface Props {
  /** 0-100, as the forecast reports it. */
  illumination: number;
  /** Phase name from the API, e.g. "Waxing Gibbous". Selects which limb is lit. */
  phase: string;
  /** Rendered pixel size. */
  size?: number;
  className?: string;
}

/** The nearside seas as [cx, cy, rx, ry], laid out roughly as they sit: Procellarum down the western limb, Imbrium above it,
 *  Serenitatis and Tranquillitatis across the middle, Crisium alone near the east. */
const MARIA: readonly (readonly [number, number, number, number])[] = [
  [-25, -2, 15, 25],
  [-11, -25, 14, 11],
  [8, -19, 9, 8],
  [18, -6, 11, 10],
  [31, -20, 6, 5],
  [-7, 19, 12, 9],
  [-25, 24, 8, 6],
];

export function MoonDisk({ illumination, phase, size = 72, className = '' }: Props) {
  const { t } = useTranslation('common');
  const { isNight } = useTheme();
  const R = 50;
  const { path: litPath, fraction: f } = moonGeometry(illumination, R);
  const waning = isWaningPhase(phase);

  // One set of ids for each Moon: with a shared id, a Moon in a hidden part of the page left the visible one black.
  const gid = `moon-${useId().replace(/\W/g, '')}`;

  return (
    <svg
      viewBox="-56 -56 112 112"
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label={t('moonDisk.ariaLabel', { phase: translateMoonPhase(t, phase), percent: Math.round(illumination) })}
    >
      <defs>
        {/* Warm-white surface with a slight limb falloff so the disk reads
            as a sphere rather than a flat sticker. In night mode this warm
            white (and every other gradient below) is baked into the SVG as
            raw hex, so it can't be caught by the .night CSS overrides the
            way a Tailwind class can — it has to swap here instead. */}
        <radialGradient id={`${gid}-lit`} cx="38%" cy="32%" r="78%">
          <stop offset="0%" stopColor={isNight ? '#cc3333' : '#fffdf5'} />
          <stop offset="62%" stopColor={isNight ? '#992a2a' : '#f4e9cf'} />
          <stop offset="100%" stopColor={isNight ? '#661a1a' : '#cdbb98'} />
        </radialGradient>
        <radialGradient id={`${gid}-glow`} cx="50%" cy="50%" r="50%">
          <stop offset="55%" stopColor={isNight ? 'rgba(204,51,51,0.30)' : 'rgba(253,246,227,0.30)'} />
          <stop offset="100%" stopColor={isNight ? 'rgba(204,51,51,0)' : 'rgba(253,246,227,0)'} />
        </radialGradient>
        {/* Shading for the unlit disk. Flat fill made a new moon read as a hole
            rather than a sphere, and against a busy panel it read as nothing at
            all. Off-center so the shading agrees with the lit gradient above. */}
        <radialGradient id={`${gid}-dark`} cx="38%" cy="32%" r="80%">
          <stop offset="0%" stopColor={isNight ? '#2a0808' : '#2f3b5c'} />
          <stop offset="100%" stopColor={isNight ? '#000000' : '#121a31'} />
        </radialGradient>
        {/* Maria are clipped to the lit region, not the whole disk, so they
            never show as smudges on the shadowed side. The transform goes on
            the path itself: a <g> is not a permitted clipPath child, and
            browsers drop the whole clip region rather than ignoring the
            wrapper, which silently hid the maria entirely. */}
        <clipPath id={`${gid}-clip`}>
          <path d={litPath} transform={waning ? 'scale(-1,1)' : undefined} />
        </clipPath>
        {/* Softens the maria into seas. Hard ellipse edges read as craters or
            polka dots at the sizes this renders at. */}
        <filter id={`${gid}-soft`} x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
      </defs>

      {/* Earthshine halo, brighter the more of the disk is lit. */}
      <circle cx="0" cy="0" r="55" fill={`url(#${gid}-glow)`} opacity={0.25 + f * 0.75} />

      {/* Unlit disk. Always drawn, so a thin crescent still shows a full sphere.
          The rim is what carries a new moon: with nothing lit there is no other
          edge, and at 10% it disappeared entirely once the panels behind these
          gained artwork. It has to stay readable against a textured background
          without ever looking like light on the Moon itself. */}
      <circle cx="0" cy="0" r={R} fill={`url(#${gid}-dark)`} />
      <circle cx="0" cy="0" r={R} fill="none" stroke={isNight ? 'rgba(204,51,51,0.45)' : 'rgba(226,232,240,0.50)'} strokeWidth="2" />
      {/* Earthshine: the nearside seas faintly visible across the whole disk, so a new moon reads as the Moon and not as a hole. */}
      <g fill={isNight ? 'rgba(204,51,51,0.10)' : 'rgba(148,163,184,0.16)'} filter={`url(#${gid}-soft)`}>
        {MARIA.map(([cx, cy, rx, ry]) => <ellipse key={`${cx}-${cy}`} cx={cx} cy={cy} rx={rx} ry={ry} />)}
      </g>

      {f > 0.005 && (
        <path d={litPath} transform={waning ? 'scale(-1,1)' : undefined} fill={`url(#${gid}-lit)`} />
      )}

      {/* The nearside maria, laid out roughly as they actually sit: Procellarum
          down the western limb, Imbrium above it, Serenitatis and
          Tranquillitatis across the middle, Crisium alone near the east. */}
      <g fill={isNight ? 'rgba(102,26,26,0.35)' : 'rgba(88,81,66,0.30)'} clipPath={`url(#${gid}-clip)`} filter={`url(#${gid}-soft)`}>
        {MARIA.map(([cx, cy, rx, ry]) => <ellipse key={`${cx}-${cy}`} cx={cx} cy={cy} rx={rx} ry={ry} />)}
      </g>
    </svg>
  );
}
