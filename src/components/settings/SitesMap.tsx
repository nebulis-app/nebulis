import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { ObservingSite } from '../../lib/api/sites';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';

/**
 * Small overview map of the observing sites: one dot per site that has
 * coordinates, the default one in the accent color. Hovering or clicking a
 * dot selects the matching list row (and vice versa), so the map and list
 * read as one control. Tiles are the same Esri gray set the Observations map
 * uses.
 */
export function SitesMap({
  sites,
  selectedId,
  onSelect,
  isDark,
}: {
  sites: ObservingSite[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  isDark: boolean;
}) {
  const { t } = useTranslation('settings');
  const containerRef = useRef<HTMLDivElement>(null);
  const markersRef = useRef<Map<string, L.CircleMarker>>(new Map());
  const onSelectRef = useRef(onSelect);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);

  const { isNight } = useTheme();
  const located = sites.filter(s => s.latitude != null && s.longitude != null);
  const locatedKey = located.map(s => `${s.id}:${s.latitude}:${s.longitude}:${s.isDefault}`).join('|');

  useEffect(() => {
    const el = containerRef.current;
    if (!el || located.length === 0) return;
    // Night's 500 is darker than the other dots, so the default site would be the hardest to see.
    const accent = getComputedStyle(document.documentElement).getPropertyValue(isNight ? '--color-accent-400' : '--color-accent-500').trim() || '#f59e0b';
    const other = nightSafeColor('#94a3b8', isNight, 2);
    const map = L.map(el, { zoomSnap: 0.5, zoomControl: false, attributionControl: false, scrollWheelZoom: false });
    const variant = isDark ? 'Dark' : 'Light';
    for (const layer of [`World_${variant}_Gray_Base`, `World_${variant}_Gray_Reference`]) {
      L.tileLayer(`https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/${layer}/MapServer/tile/{z}/{y}/{x}`, {
        maxZoom: 19,
        maxNativeZoom: 16,
      }).addTo(map);
    }
    L.control.attribution({ prefix: false }).addAttribution('Tiles &copy; Esri').addTo(map);

    const markers = markersRef.current;
    markers.clear();
    const points: L.LatLngTuple[] = [];
    for (const site of located) {
      const point: L.LatLngTuple = [site.latitude as number, site.longitude as number];
      points.push(point);
      const marker = L.circleMarker(point, {
        radius: site.isDefault ? 8 : 6,
        color: site.isDefault ? accent : other,
        fillColor: site.isDefault ? accent : other,
        fillOpacity: 0.85,
        weight: 2,
      }).addTo(map);
      marker.bindTooltip(site.name, { direction: 'top' });
      marker.on('mouseover', () => onSelectRef.current(site.id));
      marker.on('mouseout', () => onSelectRef.current(null));
      marker.on('click', () => onSelectRef.current(site.id));
      markers.set(site.id, marker);
    }
    const fit = () => {
      if (points.length === 1) map.setView(points[0], 6, { animate: false });
      else map.fitBounds(L.latLngBounds(points), { padding: [20, 20], maxZoom: 8, animate: false });
      // Sites far north or south must not leave an empty strip past the pole.
      map.panInsideBounds([[-85, -720], [85, 720]], { animate: false });
    };
    fit();
    // The map changes shape when it moves between beside the list and above it.
    map.on('resize', fit);

    return () => { markers.clear(); map.remove(); };
    // locatedKey covers every field the map reads from `located`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locatedKey, isDark, isNight]);

  useEffect(() => {
    markersRef.current.forEach((marker, id) => {
      const active = id === selectedId;
      marker.setStyle({ weight: active ? 4 : 2, fillOpacity: active ? 1 : 0.85 });
    });
    // Two sites at one place share a spot: the default one stays on top.
    const top = selectedId ?? sites.find(s => s.isDefault)?.id;
    if (top) markersRef.current.get(top)?.bringToFront();
    // locatedKey covers which site is the default; the theme rebuilds the map, so it runs again then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, locatedKey, isDark, isNight]);

  if (located.length === 0) return null;
  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={t('siteManager.mapAria')}
      className={`h-40 w-full overflow-hidden rounded-xl border min-[90rem]:h-[22.5rem] ${isDark ? '!bg-slate-800 border-slate-700' : '!bg-slate-300 border-slate-200'}`}
    />
  );
}
