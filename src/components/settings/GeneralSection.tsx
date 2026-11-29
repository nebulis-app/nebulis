/* eslint-disable local/no-off-scale-radius -- miniature theme previews, drawn at 1/10 scale */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme, type Theme, THEME_OPTIONS } from '../../hooks/useTheme';
import { useLanguage } from '../../hooks/useLanguage';
import { useUiScale, UI_SCALE_MIN, UI_SCALE_MAX, UI_SCALE_STEP } from '../../hooks/useUiScale';
import { useCompactBanners } from '../../hooks/useCollapsedHero';
import { useNavVisibility, type NavItemId } from '../../hooks/useNavVisibility';
import type { Settings as SettingsType } from '../../types';
import { Sec, Row, Seg, RadioCard, Toggle, getInputClass } from './SettingsUI';
import { browserTimeZone, knownTimeZones } from '../../lib/timeZones';
import { Library, Images, Calendar, CloudMoon, Crosshair, Map as MapIcon, Compass, BookOpen, Aperture, Telescope, Settings as SettingsIcon, HelpCircle, GripVertical, Lock } from 'lucide-react';
import { Select } from '../ui/Select';

const NAV_ITEM_ICONS: Record<NavItemId, React.ReactNode> = {
  library:       <Library className="w-4 h-4" />,
  gallery:       <Images className="w-4 h-4" />,
  observations:  <Calendar className="w-4 h-4" />,
  forecast:      <CloudMoon className="w-4 h-4" />,
  planner:       <Crosshair className="w-4 h-4" />,
  sky:           <MapIcon className="w-4 h-4" />,
  control:       <Telescope className="w-4 h-4" />,
  explore:       <Compass className="w-4 h-4" />,
  catalogs:      <BookOpen className="w-4 h-4" />,
  calibrations:  <Aperture className="w-4 h-4" />,
  settings:      <SettingsIcon className="w-4 h-4" />,
  help:          <HelpCircle className="w-4 h-4" />,
};

/** Tiny mini-UI swatches that hint at what the theme looks like. */
function ThemePreview({ id }: { id: Theme }) {
  const { isNight } = useTheme();
  const palette: Record<Theme, { bg: string; surface: string; line: string; accent: string; text: string }> = {
    light: { bg: '#f4f6fa', surface: '#ffffff', line: '#e2e8f0', accent: '#f59e0b', text: '#0f172a' },
    dark:  { bg: '#0a0e17', surface: '#0f1524', line: '#1a2235', accent: '#fbbf24', text: '#e2e8f0' },
    space: { bg: '#06050f', surface: '#0d0b1f', line: '#1e1a40', accent: '#a78bfa', text: '#c8c3e0' },
    night: { bg: '#000000', surface: '#0a0000', line: '#2a0808', accent: '#cc3333', text: '#cc3333' },
  };
  // Red-light mode: these are inline hex, so the `.night` token overrides
  // can't reach them, and a white "Light" tile or violet "Space" tile would
  // blow out dark adaptation. Keep each tile distinguishable by brightness
  // only, all within the red ladder (index.css --night-*).
  const nightPalette: Record<Theme, { bg: string; surface: string; line: string; accent: string; text: string }> = {
    light: { bg: '#3a0f0f', surface: '#4d1414', line: '#661a1a', accent: '#a02828', text: '#b82e2e' },
    dark:  { bg: '#1a0505', surface: '#2a0808', line: '#3a0f0f', accent: '#882222', text: '#a02828' },
    space: { bg: '#0d0202', surface: '#1a0505', line: '#2a0808', accent: '#661a1a', text: '#882222' },
    night: palette.night,
  };
  const p = (isNight ? nightPalette : palette)[id];
  return (
    <div className="relative h-20 w-full" style={{ background: p.bg }}>
      <div className="absolute inset-x-2 top-2 h-3 rounded" style={{ background: p.surface, border: `1px solid ${p.line}` }} />
      <div className="absolute inset-x-2 top-7 bottom-2 rounded" style={{ background: p.surface, border: `1px solid ${p.line}` }}>
        <div className="absolute left-2 top-2 h-1.5 w-10 rounded" style={{ background: p.text, opacity: 0.55 }} />
        <div className="absolute left-2 top-5 h-1 w-14 rounded" style={{ background: p.text, opacity: 0.25 }} />
        <div className="absolute right-2 bottom-2 h-2 w-6 rounded" style={{ background: p.accent }} />
      </div>
    </div>
  );
}

export function GeneralSection({
  isDark,
  form,
  setForm,
}: {
  isDark: boolean;
  form: Partial<SettingsType>;
  setForm: React.Dispatch<React.SetStateAction<Partial<SettingsType>>>;
}) {
  const { t } = useTranslation('common');
  const { t: tSettings } = useTranslation('settings');
  const { theme, setTheme, nebulaBackdrop, setNebulaBackdrop } = useTheme();
  const [compactBanners, setCompactBanners] = useCompactBanners();
  const [uiScale, setUiScale] = useUiScale();
  // The slider drags a draft value and applies it on release: resizing the page
  // under the pointer while it is held makes the thumb jump away from the cursor.
  const [scaleDraft, setScaleDraft] = useState<number | null>(null);
  const shownScale = scaleDraft ?? uiScale;
  const commitScale = () => {
    if (scaleDraft !== null) setUiScale(scaleDraft);
    setScaleDraft(null);
  };
  const { language, setLanguage, languages } = useLanguage();
  const { isVisible, toggle, isLocked, orderedItems, reorderItems, moveItem } = useNavVisibility();
  const [draggedId, setDraggedId] = useState<NavItemId | null>(null);
  const [dragOverId, setDragOverId] = useState<NavItemId | null>(null);
  // Matches the server default (server/lib/types/appSettings.ts /
  // saveSettingsRow's 'fahrenheit' fallback) and every other reader of this
  // field (ForecastPage, PlannerPage, ObservationDetail) — this used to say
  // 'celsius' and disagreed with all of them while the setting was unset.
  const tempUnit = form.temperatureUnit ?? 'fahrenheit';
  const windUnit = form.windSpeedUnit ?? 'mph';

  return (
    <>
      {/* Language */}
      <Sec title={t('settings.language.title')} description={t('settings.language.description')} isDark={isDark}>
        <Row label={t('settings.language.label')} isDark={isDark}>
          <Select
            aria-label={t('settings.language.label')}
            value={language}
            onChange={(e) => {
              const code = e.target.value;
              const match = languages.find(l => l.code === code);
              if (match) setLanguage(match.code);
            }}
            isDark={isDark} className="w-auto"
          >
            {languages.map(l => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </Select>
        </Row>
      </Sec>

      {/* Appearance — theme cards only. The nav toggles used to share this card
          via a second nested card; they are their own section now. */}
      <Sec
        title={tSettings('appearance.title')}
        description={tSettings('appearance.description')}
        isDark={isDark}
      >
        <div className={`p-4 grid grid-cols-2 md:grid-cols-4 gap-3 border-b ${
          isDark ? 'border-slate-800/70' : 'border-slate-100'
        }`}>
          {THEME_OPTIONS.map(opt => (
            <RadioCard
              key={opt.id}
              id={opt.id}
              active={theme === opt.id}
              onSelect={(id) => setTheme(id)}
              title={tSettings(opt.labelKey)}
              description={tSettings(opt.descriptionKey)}
              preview={<ThemePreview id={opt.id} />}
              isDark={isDark}
            />
          ))}
        </div>
        <Row
          label={tSettings('appearance.nebulaBackdrop.label')}
          description={tSettings('appearance.nebulaBackdrop.description')}
          isDark={isDark}
        >
          <Toggle
            checked={nebulaBackdrop}
            onChange={setNebulaBackdrop}
            disabled={theme !== 'dark'}
            label={tSettings('appearance.nebulaBackdrop.label')}
          />
        </Row>
        <Row
          label={tSettings('appearance.uiScale.label')}
          description={tSettings('appearance.uiScale.description')}
          isDark={isDark}
        >
          <div className="flex items-center gap-3">
            <input
              type="range"
              aria-label={tSettings('appearance.uiScale.label')}
              min={UI_SCALE_MIN}
              max={UI_SCALE_MAX}
              step={UI_SCALE_STEP}
              value={shownScale}
              onChange={(e) => setScaleDraft(Number(e.target.value))}
              onPointerUp={commitScale}
              onKeyUp={commitScale}
              onBlur={commitScale}
              className="w-36 accent-accent-500"
            />
            <span className={`w-10 text-right text-[0.8125rem] tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
              {Math.round(shownScale * 100)}%
            </span>
            <button
              type="button"
              onClick={() => { setScaleDraft(null); setUiScale(1); }}
              disabled={shownScale === 1}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tSettings('appearance.uiScale.reset')}
            </button>
          </div>
        </Row>
        <Row
          label={tSettings('appearance.compactBanners.label')}
          description={tSettings('appearance.compactBanners.description')}
          isDark={isDark}
        >
          <Toggle checked={compactBanners} onChange={setCompactBanners} label={tSettings('appearance.compactBanners.label')} />
        </Row>
      </Sec>

      {/* Navigation — every top-menu tab, reorderable by drag-and-drop (or the
          grip handle's arrow keys) and toggleable except Settings, which stays
          locked on since it's the only way back to this screen. */}
      <Sec
        title={tSettings('navigation.title')}
        description={tSettings('navigation.description')}
        isDark={isDark}
      >
        {/* Two columns from md up, filled column by column (1-6 down the left,
            7-11 down the right) so the order reads top to bottom, and each row
            carries its position number so it is never ambiguous. -mb-px hides
            the last row's divider. md:grid-rows-6 must stay ceil(items / 2). */}
        <div className="-mb-px grid grid-cols-1 md:grid-flow-col md:grid-cols-2 md:grid-rows-6">
        {orderedItems.map((item, index) => {
          const locked = isLocked(item.id);
          const isDragging = draggedId === item.id;
          const isDragOver = dragOverId === item.id && draggedId !== null && draggedId !== item.id;
          return (
            <div
              key={item.id}
              draggable
              onDragStart={() => setDraggedId(item.id)}
              onDragOver={(e) => {
                e.preventDefault();
                if (draggedId && draggedId !== item.id) setDragOverId(item.id);
              }}
              onDragLeave={() => setDragOverId(prev => (prev === item.id ? null : prev))}
              onDrop={(e) => {
                e.preventDefault();
                if (draggedId && draggedId !== item.id) reorderItems(draggedId, item.id);
                setDraggedId(null);
                setDragOverId(null);
              }}
              onDragEnd={() => {
                setDraggedId(null);
                setDragOverId(null);
              }}
              className={`relative flex items-center gap-3 px-4 py-2.5 border-b ${index < Math.ceil(orderedItems.length / 2) ? 'md:border-r' : ''} transition-colors ${
                isDark ? 'border-slate-800/70' : 'border-slate-100'
              } ${isDragging ? 'opacity-40' : ''}`}
            >
              {/* Drop indicator: the item always lands directly above whichever
                  row is currently dragged over (reorderItems' "insert before"
                  semantics), so this line marks the real landing spot, not just
                  a generic hover state. */}
              {isDragOver && (
                <div className="pointer-events-none absolute -top-px left-5 right-5 z-10 flex items-center">
                  <span className="h-1.5 w-1.5 -ml-5 shrink-0 rounded-full bg-accent-500" />
                  <span className="h-0.5 flex-1 rounded-full bg-accent-500 shadow-[0_0_6px_var(--color-accent-500)]" />
                </div>
              )}
              <button
                type="button"
                aria-label={tSettings('navigation.reorder', { item: t(item.labelKey) })}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp') { e.preventDefault(); moveItem(item.id, -1); }
                  if (e.key === 'ArrowDown') { e.preventDefault(); moveItem(item.id, 1); }
                }}
                className={`shrink-0 p-1 rounded-lg cursor-grab active:cursor-grabbing touch-none ${
                  isDark ? 'text-slate-600 hover:text-slate-400' : 'text-slate-300 hover:text-slate-500'
                }`}
              >
                <GripVertical className="w-4 h-4" />
              </button>
              <div className="min-w-0 flex-1 flex items-center gap-2">
                <span className={`w-5 shrink-0 text-right text-[0.6875rem] tabular-nums ${isDark ? 'text-slate-600' : 'text-slate-400'}`}>
                  {index + 1}
                </span>
                <span className={isDark ? 'text-slate-500' : 'text-slate-400'}>
                  {NAV_ITEM_ICONS[item.id]}
                </span>
                <span className={`text-[0.8125rem] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  {t(item.labelKey)}
                </span>
                {locked && (
                  <span className={`inline-flex items-center gap-1 text-[0.6875rem] font-medium px-1.5 py-0.5 rounded-full ${
                    isDark ? 'bg-slate-800 text-slate-500' : 'bg-slate-100 text-slate-400'
                  }`}>
                    <Lock className="w-2.5 h-2.5" />
                    {tSettings('navigation.alwaysOn')}
                  </span>
                )}
              </div>
              <div className="shrink-0 flex items-center">
                <Toggle checked={isVisible(item.id)} onChange={() => toggle(item.id)} disabled={locked} label={t(item.labelKey)} />
              </div>
            </div>
          );
        })}
        </div>
      </Sec>

      {/* Units */}
      <Sec
        title={tSettings('units.title')}
        description={tSettings('units.description')}
        isDark={isDark}
      >
        <Row label={tSettings('units.temperature.label')} description={tSettings('units.temperature.description')} isDark={isDark}>
          <Seg
            value={tempUnit}
            options={[
              { id: 'celsius',    label: '°C' },
              { id: 'fahrenheit', label: '°F' },
            ]}
            onChange={(id) => setForm(f => ({ ...f, temperatureUnit: id }))}
            isDark={isDark}
          />
        </Row>
        <Row label={tSettings('units.windSpeed.label')} description={tSettings('units.windSpeed.description')} isDark={isDark}>
          <Seg
            value={windUnit}
            options={[
              { id: 'mph', label: 'mph' },
              { id: 'kmh', label: 'km/h' },
            ]}
            onChange={(id) => setForm(f => ({ ...f, windSpeedUnit: id }))}
            isDark={isDark}
          />
        </Row>
      </Sec>

      <ScheduleTimeZoneSection isDark={isDark} form={form} setForm={setForm} />
    </>
  );
}

/**
 * Settings → General → Time zone: the zone every scheduler runs in (disk archive,
 * nightly maintenance). It belongs to the installation, not to
 * an observing site, because schedules run once for the whole server.
 */
function ScheduleTimeZoneSection({
  isDark,
  form,
  setForm,
}: {
  isDark: boolean;
  form: Partial<SettingsType>;
  setForm: React.Dispatch<React.SetStateAction<Partial<SettingsType>>>;
}) {
  const { t: tSettings } = useTranslation('settings');
  const zones = knownTimeZones();
  const browserZone = browserTimeZone();
  const value = form.scheduleTimeZone ?? '';
  // Only refuse what the browser can tell is wrong; the server checks again on save.
  const unknown = value !== '' && zones.length > 0 && !zones.includes(value);
  const inUse = form.scheduleTimeZoneInUse;
  const server = form.serverTimeZone ?? 'UTC';

  return (
    <Sec title={tSettings('scheduleTimeZone.title')} description={tSettings('scheduleTimeZone.description')} isDark={isDark}>
      <Row label={tSettings('scheduleTimeZone.label')} isDark={isDark}>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            list="schedule-time-zones"
            value={value}
            placeholder={tSettings('scheduleTimeZone.placeholder')}
            aria-label={tSettings('scheduleTimeZone.label')}
            aria-invalid={unknown}
            spellCheck={false}
            onChange={e => setForm(f => ({ ...f, scheduleTimeZone: e.target.value.trim() }))}
            className={`w-56 ${getInputClass(isDark)}`}
          />
          <datalist id="schedule-time-zones">
            {zones.map(zone => <option key={zone} value={zone} />)}
          </datalist>
          {browserZone && browserZone !== value && (
            <button
              type="button"
              onClick={() => setForm(f => ({ ...f, scheduleTimeZone: browserZone }))}
              className={`text-[0.75rem] underline underline-offset-2 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}
            >
              {tSettings('scheduleTimeZone.useBrowser', { zone: browserZone })}
            </button>
          )}
        </div>
      </Row>
      {/* Only when there is something to say: an empty block here still drew a divider and a blank strip. */}
      {(unknown || value === '') && (
        <div className="px-5 py-3 text-[0.75rem]">
          {unknown && <p className={isDark ? 'text-red-400' : 'text-red-600'}>{tSettings('scheduleTimeZone.unknown')}</p>}
          {!unknown && inUse?.source === 'site' && (
            <p className={isDark ? 'text-slate-400' : 'text-slate-500'}>{tSettings('scheduleTimeZone.fromSite', { zone: inUse.timeZone })}</p>
          )}
          {!unknown && inUse?.source !== 'site' && (
            <p className={isDark ? 'text-amber-300' : 'text-amber-700'}>{tSettings('scheduleTimeZone.fromServer', { zone: server })}</p>
          )}
        </div>
      )}
    </Sec>
  );
}
