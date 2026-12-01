/**
 * One ISS transit on a real map: the center line, the band either side of it, the site and the point of the line nearest
 * to it. The same Leaflet and Esri gray tiles as the app's other maps, so tiles are asked for only once this is opened.
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, X } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { IssTransit } from '../../lib/api/iss';
import type { DistanceUnit } from '../../lib/distance';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { bandOutline } from '../../lib/transitMap';
import { useTheme } from '../../hooks/useTheme';
import { Modal } from '../ui/Modal';

export default function IssTransitMapDialog({ transit, site, unit, title, summary, onClose }: {
  transit: IssTransit;
  site: { latitude: number; longitude: number };
  unit: DistanceUnit;
  title: string;
  summary: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('forecast');
  const { isDark, isNight } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const { latitude, longitude } = site;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // The accent token is already remapped by each theme (red in Night).
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--color-accent-500').trim() || '#f59e0b';
    const map = L.map(el, { zoomControl: true, attributionControl: false });
    const variant = isDark ? 'Dark' : 'Light';
    for (const layer of [`World_${variant}_Gray_Base`, `World_${variant}_Gray_Reference`]) {
      L.tileLayer(`https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/${layer}/MapServer/tile/{z}/{y}/{x}`, {
        maxZoom: 19,
        maxNativeZoom: 16,
      }).addTo(map);
    }
    L.control.attribution({ prefix: false }).addAttribution('Tiles &copy; Esri').addTo(map);
    L.control.scale({ metric: unit === 'km', imperial: unit === 'mi' }).addTo(map);

    const center: L.LatLngTuple[] = transit.centerline.map(p => [p.lat, p.lon]);
    const band: L.LatLngTuple[] = bandOutline(transit.centerline, transit.bandHalfWidthKm).map(p => [p.lat, p.lon]);
    if (band.length) L.polygon(band, { color: accent, weight: 1, opacity: 0.5, fillColor: accent, fillOpacity: 0.22 }).addTo(map);
    if (center.length) L.polyline(center, { color: accent, weight: 2 }).addTo(map);

    const home: L.LatLngTuple = [latitude, longitude];
    const nearest: L.LatLngTuple = [transit.nearest.lat, transit.nearest.lon];
    L.polyline([home, nearest], { color: nightSafeColor('#94a3b8', isNight, 2), weight: 1.5, dashArray: '4 6' }).addTo(map);
    const dot = (at: L.LatLngTuple, color: string, label: string) =>
      L.circleMarker(at, { radius: 7, color: isDark ? '#0a0e17' : '#ffffff', weight: 2, fillColor: color, fillOpacity: 1 })
        .bindTooltip(label)
        .addTo(map);
    dot(home, nightSafeColor(isDark ? '#f8fafc' : '#0f172a', isNight, 0), t('issTransits.legendSite'));
    dot(nearest, nightSafeColor('#10b981', isNight, 1), t('issTransits.legendNearest'));

    map.fitBounds(L.latLngBounds([home, nearest]), { padding: [48, 48], maxZoom: 12 });
    const resize = setTimeout(() => map.invalidateSize(), 100);
    return () => {
      clearTimeout(resize);
      map.remove();
    };
  }, [transit, latitude, longitude, unit, isDark, isNight, t]);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const legend = [
    { key: 'legendSite', mark: <span className={`h-2.5 w-2.5 rounded-full ${isDark ? 'bg-slate-100' : 'bg-slate-900'}`} /> },
    { key: 'legendNearest', mark: <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> },
    { key: 'legendLine', mark: <span className="h-0.5 w-4 bg-accent-500" /> },
    { key: 'legendBand', mark: <span className="h-2.5 w-4 rounded-full bg-accent-500/25" /> },
  ];

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      className={`flex w-full max-w-3xl flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <div className="flex items-start justify-between gap-3 p-4 pb-3 sm:px-5">
        <div className="min-w-0">
          <p className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{title}</p>
          <p className={`mt-0.5 text-[0.8125rem] ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{summary}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('issTransits.close')}
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${muted} ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="relative mx-4 h-[min(60vh,28rem)] overflow-hidden rounded-xl sm:mx-5">
        <div ref={containerRef} role="region" aria-label={t('issTransits.mapLabel')} className="h-full w-full" data-transit-line-map />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4 pt-3 sm:px-5">
        <ul className={`flex flex-wrap gap-x-4 gap-y-1.5 text-[0.6875rem] ${muted}`}>
          {legend.map(item => (
            <li key={item.key} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-flex w-4 justify-center">{item.mark}</span>
              {t(`issTransits.${item.key}`)}
            </li>
          ))}
        </ul>
        <a
          href={`https://www.openstreetmap.org/?mlat=${transit.nearest.lat}&mlon=${transit.nearest.lon}#map=14/${transit.nearest.lat}/${transit.nearest.lon}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-flex min-h-9 items-center gap-1 text-xs hover:underline ${isDark ? 'text-accent-400' : 'text-accent-700'}`}
        >
          {t('issTransits.openPoint')}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
    </Modal>
  );
}
