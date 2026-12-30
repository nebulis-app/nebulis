/** What the Settings search can find. Labels come from the same i18n keys the
 *  panes render, so a result always reads exactly like the row it opens (and is
 *  translated for free). Only the pane each key lives in is hand-maintained here.
 *
 *  `group` / `section` are SETTINGS_NAV ids; admin-only visibility is inherited
 *  from the nav (see useSettingsSearch), not repeated per entry. `keywords` are
 *  extra English terms people are likely to type for a setting whose label
 *  doesn't contain them. */
export interface SettingsSearchEntry {
  group: string;
  section?: string;
  /** i18n key of the label shown in results and matched against the row. */
  labelKey: string;
  ns?: 'settings' | 'common';
  keywords?: string;
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  // General
  { group: 'general', labelKey: 'settings.language.label', ns: 'common', keywords: 'language locale translation' },
  { group: 'general', labelKey: 'appearance.title', keywords: 'theme dark light night red space mode classic navy blue' },
  { group: 'general', labelKey: 'appearance.nebulaBackdrop.label', keywords: 'background animation' },
  { group: 'general', labelKey: 'appearance.uiScale.label', keywords: 'zoom scale size text bigger smaller larger font display' },
  { group: 'general', labelKey: 'navigation.title', keywords: 'tabs menu order reorder hide' },
  { group: 'general', labelKey: 'units.temperature.label', keywords: 'units celsius fahrenheit temperature metric imperial' },
  { group: 'general', labelKey: 'units.windSpeed.label', keywords: 'units mph kmh knots wind speed metric imperial distance miles kilometers' },
  { group: 'general', labelKey: 'scheduleTimeZone.label', keywords: 'timezone time zone utc schedule cron archive backup nightly clock hour' },

  // Planner (every user, web only)
  { group: 'planner', labelKey: 'bestTargets.title', keywords: 'best targets ranking plan my night tonight preferences restore defaults' },
  { group: 'planner', labelKey: 'bestTargets.quality.label', keywords: 'hours needed deep quick finished snr' },
  { group: 'planner', labelKey: 'bestTargets.nightStyle.label', keywords: 'plan my night blocks objects per night' },
  { group: 'planner', labelKey: 'bestTargets.lean.label', keywords: 'new unimaged imaged more data started goals' },
  { group: 'planner', labelKey: 'bestTargets.moonless.label', keywords: 'new moon dark nights galaxies' },
  { group: 'planner', labelKey: 'bestTargets.objects.label', keywords: 'famous popular named obscure surprise' },
  { group: 'planner', labelKey: 'bestTargets.countStacked.label', keywords: 'stacks sub-frames hours finished' },
  { group: 'planner', labelKey: 'bestTargets.goalsBy.label', keywords: 'snr signal noise goals clean stack' },
  { group: 'planner', labelKey: 'bestTargets.framing.label', keywords: 'field of view fov fit mosaic' },
  { group: 'planner', labelKey: 'plannerSection.avoidMeridian.label', keywords: 'meridian flip mount equatorial eq asiair plan my night' },
  { group: 'planner', labelKey: 'plannerSection.rememberChoices.label', keywords: 'remember keep last plan my night' },
  { group: 'planner', labelKey: 'librarySection.organization.comets.label', keywords: 'comet asteroid jpl horizons ephemeris planner' },

  // Library
  { group: 'library', section: 'display', labelKey: 'librarySection.display.cardPictures.label', keywords: 'reference image my telescope images catalog thumbnail hubble dss2 nasa captures object card' },
  { group: 'library', section: 'gallery', labelKey: 'librarySection.display.galleryProcessedOnly.label', keywords: 'gallery processed finished images filter' },
  { group: 'library', section: 'gallery', labelKey: 'librarySection.display.galleryFavorites.label', keywords: 'gallery favorites favourites starred stars filter' },
  { group: 'library', section: 'display', labelKey: 'librarySection.display.objectPages.label' },
  { group: 'library', section: 'display', labelKey: 'librarySection.display.newObjects.label', keywords: 'new badge recent first night started fresh days' },
  { group: 'library', section: 'slideshow', labelKey: 'librarySection.slideshow.title', keywords: 'slideshow slideshow screensaver play' },
  { group: 'library', section: 'slideshow', labelKey: 'librarySection.slideshow.style.label', keywords: 'slideshow zoom rotate motion animation ken burns' },
  { group: 'library', section: 'slideshow', labelKey: 'librarySection.display.slideshowShowInfo.label', keywords: 'slideshow' },
  { group: 'library', section: 'slideshow', labelKey: 'librarySection.display.slideshowProcessedOnly.label', keywords: 'slideshow' },
  { group: 'library', section: 'slideshow', labelKey: 'librarySection.imageBehavior.rotate.label', keywords: 'slideshow orientation flip sideways' },
  { group: 'library', section: 'organization', labelKey: 'librarySection.organization.preferCaldwell.label', keywords: 'messier ngc names' },
  { group: 'library', section: 'organization', labelKey: 'librarySection.organization.groupByNight.label' },
  { group: 'library', section: 'organization', labelKey: 'librarySection.organization.groupCompanions.label', keywords: 'same frame mosaic' },
  { group: 'library', section: 'organization', labelKey: 'librarySection.filterAliases.title', keywords: 'filter names narrowband' },
  { group: 'library', section: 'processing', labelKey: 'builtInTools.stacking', keywords: 'stack siril pixinsight export turn off disable' },
  { group: 'library', section: 'processing', labelKey: 'builtInTools.processing', keywords: 'process edit stretch pixinsight siril turn off disable' },
  { group: 'library', section: 'processing', labelKey: 'processingTools.title', keywords: 'graxpert starnet background denoise' },
  { group: 'library', section: 'processing', labelKey: 'processingTools.starColors', keywords: 'gaia color catalog esa photometric' },
  { group: 'library', section: 'analysis', labelKey: 'librarySection.organization.autoSolve.label', keywords: 'plate solve astrometry astap' },
  { group: 'library', section: 'analysis', labelKey: 'librarySection.organization.autoMeasure.label', keywords: 'fwhm hfr quality analyze' },
  { group: 'library', section: 'analysis', labelKey: 'librarySection.organization.snrGoal.label', keywords: 'snr signal noise goal hours left integration' },
  { group: 'library', section: 'analysis', labelKey: 'librarySection.organization.solarSystem.label', keywords: 'asteroid comet skybot imcce minor planet annotate' },

  // Equipment
  { group: 'hardware', labelKey: 'connectionSection.title', keywords: 'seestar dwarf connect add telescope import' },
  { group: 'hardware', labelKey: 'librarySection.calibration.expiryDays.label', keywords: 'darks bias flats calibration frames expire' },
  { group: 'sky', section: 'sites', labelKey: 'sitesSection.title', keywords: 'location latitude longitude bortle horizon imaging window narrowband nautical astronomical twilight dusk dawn' },
  { group: 'sky', section: 'catalogs', labelKey: 'offlineCatalog.title', keywords: 'download ngc offline' },
  { group: 'integrations', labelKey: 'featuresSection.pixinsight.label', keywords: 'pixinsight plugin xisf' },
  { group: 'integrations', labelKey: 'featuresSection.pixinsight.repoLabel', keywords: 'pixinsight repository repo url add server' },
  { group: 'sharing', labelKey: 'sharingSection.title', keywords: 'share sharing album albums link links public publish domain address url tunnel proxy security test' },

  // System
  { group: 'storage', section: 'location', labelKey: 'libraryLocation.title', keywords: 'folder path move drive disk' },
  { group: 'storage', section: 'archive', labelKey: 'archive.title', keywords: 'external disk backup nas' },
  { group: 'storage', section: 'archive', labelKey: 'archive.includeSubframes.label' },
  { group: 'storage', section: 'archive', labelKey: 'archive.minAge.label' },
  { group: 'storage', section: 'archive', labelKey: 'archive.retention.label' },
  { group: 'storage', section: 'archive', labelKey: 'archive.removeLocal.label' },
  { group: 'storage', section: 'linked', labelKey: 'linkedFolders.title', keywords: 'link watch rescan external' },
  { group: 'storage', section: 'backups', labelKey: 'databaseBackups.title', keywords: 'restore snapshot' },
  { group: 'storage', section: 'cleanup', labelKey: 'libraryCleanup.title', keywords: 'duplicates missing files health' },
  { group: 'storage', section: 'cleanup', labelKey: 'downloadedData.title', keywords: 'cache sky map tiles thumbnails satellite plate solver astap catalog pictures disk space clear' },
  { group: 'storage', section: 'maintenance', labelKey: 'nightlyMaintenance.title', keywords: 'schedule prefetch housekeeping' },
  { group: 'storage', section: 'maintenance', labelKey: 'nightlyMaintenance.tasks.plannerPrefetch.label' },
  { group: 'storage', section: 'maintenance', labelKey: 'nightlyMaintenance.tasks.catalogData.label' },
  { group: 'storage', section: 'maintenance', labelKey: 'nightlyMaintenance.tasks.housekeeping.label' },
  { group: 'storage', section: 'maintenance', labelKey: 'nightlyMaintenance.tasks.forecast.label' },
  { group: 'storage', section: 'maintenance', labelKey: 'nightlyMaintenance.frameAnalysis.label', keywords: 'analyze frames subframes measure fwhm quality backlog overnight' },
  { group: 'account', section: 'users', labelKey: 'usersSection.title', keywords: 'password accounts roles permissions' },
  { group: 'account', section: 'devices', labelKey: 'connectedDevices.title', keywords: 'phone pair link' },
  { group: 'account', section: 'api-keys', labelKey: 'apiKeys.title', keywords: 'token' },
  { group: 'account', section: 'sso', labelKey: 'sso.title', keywords: 'oidc sso openid authentik authelia keycloak pocket id google login provider' },
  { group: 'account', section: 'sso', labelKey: 'sso.enabled', keywords: 'oidc sso enable login provider' },
  { group: 'account', section: 'sso', labelKey: 'sso.matchByEmail', keywords: 'oidc sso email account match link' },
  { group: 'account', section: 'sso', labelKey: 'sso.autoCreate', keywords: 'oidc new users accounts viewer' },
  { group: 'account', section: 'sso', labelKey: 'signIn.title', keywords: 'oidc sso link login provider password' },
  { group: 'alerts', labelKey: 'alerts.title', keywords: 'notifications push telegram email sms' },
  { group: 'plugins', labelKey: 'plugins.title', keywords: 'plugin integration webhook extension scoped key agent' },
  { group: 'alerts', labelKey: 'alerts.clearNight.title', keywords: 'weather notification' },
  { group: 'alerts', labelKey: 'alerts.clearNight.checkTime', keywords: 'clear night weather check time hour' },
  { group: 'alerts', labelKey: 'alerts.clearNight.minClearHours', keywords: 'clear night weather hours minimum' },
  { group: 'alerts', labelKey: 'alerts.clearNight.maxCloud', keywords: 'clear night weather cloud cover percent' },
  { group: 'alerts', labelKey: 'alerts.language', keywords: 'notification language locale' },
  { group: 'alerts', labelKey: 'alerts.event.night.dew.label', keywords: 'dew heater' },
  { group: 'alerts', labelKey: 'alerts.event.night.watchdog.label', keywords: 'night watchdog frames focus clouds trails dew spots' },
  { group: 'alerts', labelKey: 'alerts.event.asiair.trouble.label', keywords: 'asiair guiding guide star lost autofocus focus drift live' },
  { group: 'alerts', labelKey: 'alerts.event.iss.pass.label', keywords: 'iss space station satellite pass visible' },
  { group: 'alerts', labelKey: 'alerts.event.iss.transit.label', keywords: 'iss space station transit moon sun' },
  { group: 'alerts', labelKey: 'alerts.event.imaging.stalled.label', keywords: 'seestar stopped capturing clouds tracking frames' },
  { group: 'alerts', labelKey: 'alerts.event.storage.low.label', keywords: 'seestar storage space full disk imaging stops saving' },
  { group: 'alerts', labelKey: 'alerts.event.battery.low.label', keywords: 'seestar battery power charging imaging' },
  { group: 'alerts', labelKey: 'alerts.event.frames.dropping.label', keywords: 'seestar dropped frames thrown away trails focus tracking' },
  { group: 'alerts', labelKey: 'alerts.event.clouds.arriving.label', keywords: 'seestar clouds forecast imaging weather' },
  { group: 'alerts', labelKey: 'alerts.event.goal.reached.label', keywords: 'integration goal hours filter done complete' },
  { group: 'alerts', labelKey: 'alerts.event.goal.close.label', keywords: 'integration goal hours left tonight finish' },
  { group: 'alerts', labelKey: 'alerts.event.night.poor.label', keywords: 'frame quality kept score bad night analysis' },
  { group: 'alerts', labelKey: 'alerts.event.calibration.missing.label', keywords: 'dark flat bias calibration missing plan tonight' },
  { group: 'alerts', labelKey: 'alerts.event.calibration.expiring.label', keywords: 'dark bias calibration expiry expired validity old days reshoot' },
  { group: 'alerts', labelKey: 'alerts.event.import.finished.label' },
  { group: 'alerts', labelKey: 'alerts.event.import.failed.label' },
  { group: 'alerts', labelKey: 'alerts.event.update.available.label' },
  { group: 'updates', labelKey: 'softwareUpdate.title', keywords: 'upgrade version' },
  { group: 'updates', labelKey: 'softwareUpdate.autoUpdate.label' },
  { group: 'updates', labelKey: 'softwareUpdate.channel.label', keywords: 'beta stable' },

  // Advanced
  { group: 'log', labelKey: 'systemLog.title', keywords: 'errors events history' },
  { group: 'danger', labelKey: 'dangerSection.debugLogging.title', keywords: 'verbose diagnostics' },
  { group: 'danger', labelKey: 'dangerSection.debugLogging.downloadLabel', keywords: 'download log debug file support' },
  { group: 'danger', labelKey: 'dangerSection.deleteAllData.title', keywords: 'reset wipe erase factory' },
  { group: 'about', labelKey: 'about.title', keywords: 'version credits licenses feedback support data sources' },
];
