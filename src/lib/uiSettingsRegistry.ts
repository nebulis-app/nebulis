/**
 * Every setting the web app keeps in browser storage, each declared once with where it belongs:
 *
 *  - `user`: follows the signed-in user. Mirrored to the server (`/preferences/ui`, see uiSettings.ts), so clearing
 *    site data or opening another browser keeps it. Choices about what to show and how to sort, the theme and
 *    language, the navigation bar, rigs and imaging defaults, and notices already read.
 *  - `device`: stays in this browser. Choices that depend on the screen (layouts, column counts, tile sizes, panels
 *    folded away) and state that only makes sense here (which telescope this browser last controlled).
 *
 * A setting that already has its own server record (a column of `userPreferences`, a route of its own) is `device`
 * here: the browser copy is a cache, and syncing it as well would keep the same fact in two places on the server.
 *
 * `setUiSetting` and `removeUiSetting` take only a key declared here (`UiSettingKey`), and ESLint forbids writing
 * localStorage anywhere else, so a new setting cannot be added without deciding its scope. The sign-in token
 * (`api/client.ts`) is the one key kept out of this list: it is not a setting.
 */
export type UiSettingScope = 'user' | 'device';

export const UI_SETTINGS = {
  // Appearance and language
  'nebulis-theme': 'user',
  'nebulis-nebula-backdrop': 'user',
  'nebulis-language': 'user',
  'nebulis-ui-scale': 'device',
  'nebulis-home-tile-size': 'device',
  // Set while a tour's demo data is on the server, so a load that finds it removes it (TourProvider)
  'nebulis-tour-demo-planted': 'device',

  // Navigation bar. The seed markers go with the bar they shaped, or a new browser would seed it again.
  'nebulis-nav-hidden': 'user',
  'nebulis-nav-order': 'user',
  'nebulis-nav-forecast-default-seeded-v1': 'user',
  'nebulis-nav-calibrations-default-seeded-v1': 'user',
  'nebulis-nav-sky-default-seeded-v1': 'user',
  'nebulis-nav-logbook-default-seeded-v1': 'user',
  'nebulis-nav-wishlist-merged-into-explore-v1': 'user',
  'nebulis-nav-gallery-merged-into-library-v1': 'user',
  'nebulis-nav-catalogs-merged-into-explore-v1': 'user',

  // Library and gallery: what is shown and in which order follows the user, how it is laid out stays with the screen.
  'nebulis-home-layout-v2': 'user',
  'nebulis-home-dashboards-v1': 'user',
  'nebulis-library-sort': 'user',
  'nebulis-library-group': 'user',
  'nebulis-library-layout': 'device',
  'nebulis-catalogs-layout': 'device',
  'nebulis-projects-layout': 'device',
  'nebulis-wishlist-layout': 'device',
  'nebulis-library-columns': 'device',
  'nebulis-library-collapsed-groups': 'device',
  'nebulis-gallery-sort': 'user',
  'nebulis-projects-loose-sort': 'user',
  'nebulis-projects-sort': 'user',
  'nebulis-gallery-layout': 'device',
  'nebulis-mosaic-labels': 'device',
  'nebulis-edit-auto-method': 'user',
  'nebulis-edit-look': 'user',
  // The step each picture was left on in Process (src/components/processing/lastStep.ts)
  'nebulis-edit-last-steps': 'user',
  'nebulis_media_hide_fits': 'user',
  'nebulis_media_tile_size': 'device',
  'nebulis_media_nights_layout': 'device',
  'nebulis_frame_list_previews': 'device',
  'nebulis_annotation_layers': 'user',
  'nebulis_annotation_dock_minimized': 'device',
  'nebulis_import_recent_paths': 'user',

  // Objects, nights and the calendar
  // Export for stacking: rename the lights in the copies, and the template last written (StackingExportModal.tsx)
  'nebulis.stackingExport.rename': 'user',
  'nebulis.stackingExport.nameTemplate': 'user',
  'nebulis.objectDetail.observationsGroupBy': 'user',
  'nebulis.integrationSuggest.telescope': 'user',
  'nebulis_calendar_show_planned': 'user',

  // Catalogs, framing, planning and the sky
  'nebulis-explore-rig': 'user',
  'catalogs.observableOnly': 'user',
  'catalogs.wallObservableOnly': 'user',
  'nebulis_wall_poster_subtitle': 'user',
  // The size, layouts and details last chosen when sharing a picture (src/lib/pictureShareCard.ts)
  'nebulis_picture_share': 'user',
  'nebulis-fov-setup': 'user',
  'nebulis-saved-custom-rigs': 'user',
  'nebulis-planner-target-order': 'user',
  'planner.narrowbandCapable': 'user',
  // Settings → Planner, and Plan My Night's own choices when the user asks to keep them (src/lib/plannerPreferences.ts)
  'planner.preferences': 'user',
  'planner.planMyNightChoices': 'user',
  'nebulis_plan_run_telescope': 'user',
  // The DWARF 3's capture settings last sent with a plan (src/components/planner/DwarfRunPanel.tsx)
  'nebulis.dwarfExport.lastSettings': 'user',
  'nebulis-iss-transit-radius': 'user',
  // The Forecast page's last tab.
  // Forecast → Ten years of clear nights: the cloud limit for a clear hour, per site id (JSON object)
  'nebulis-climate-max-cloud': 'user',
  'nebulis-forecast-tab': 'user',
  'nebulis-sky-map-folds': 'device',

  // Telescope control
  'nebulis_native_exposure': 'user',
  'nebulis_native_options': 'user',
  'nebulis_control_best_filters': 'user',
  'nebulis_heater_power': 'user',
  // Per browser on purpose: the sky data loads through the page opened in this browser (SkyLauncher.tsx).
  'nebulis_sky_view_ack': 'device',
  'nebulis-control-telescope': 'device',
  'nebulis.control.hardwareOpen': 'device',

  // Notices already read, so they do not come back after site data is cleared
  // Home's setup card, once someone chose Hide (src/components/home/useSetupProgress.ts)
  'nebulis-setup-hidden': 'user',
  'nebulis_mobile_promo_dismissed': 'user',
  // A cache only: the server's own record (`/preferences/support-ask`) is what follows the user.
  'nebulis_support_ask_seen': 'device',
  'nebulis-asked-mark-processed': 'device',

  // This browser's own bookkeeping
  'nebulis_signed_out': 'device',
  'nebulis-ui-settings-owner': 'device',
} as const satisfies Record<string, UiSettingScope>;

/** Keys built at runtime, one per page, library migration or telescope. */
export const UI_SETTING_PATTERNS = [
  { pattern: /^nebulis-[a-z0-9-]+-hero-collapsed$/, scope: 'device' },
  { pattern: /^nebulis_migration_seen_.+$/, scope: 'user' },
  { pattern: /^nebulis_control_plan_seen_.+$/, scope: 'device' },
] as const satisfies readonly { pattern: RegExp; scope: UiSettingScope }[];

/** A key `setUiSetting` accepts: one listed above, or one built like a pattern above. */
export type UiSettingKey =
  | keyof typeof UI_SETTINGS
  | `nebulis-${string}-hero-collapsed`
  | `nebulis_migration_seen_${string}`
  | `nebulis_control_plan_seen_${string}`;

/** Where a key belongs, or null for a key this list does not hold. */
export function uiSettingScope(key: string): UiSettingScope | null {
  if (Object.hasOwn(UI_SETTINGS, key)) return UI_SETTINGS[key as keyof typeof UI_SETTINGS];
  return UI_SETTING_PATTERNS.find(p => p.pattern.test(key))?.scope ?? null;
}
