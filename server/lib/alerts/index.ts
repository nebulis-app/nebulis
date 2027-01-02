/**
 * Alerts: started by the composition root (server/index.ts).
 *
 * Events come from:
 *   - imports: writeImportHistory (library/importHistory.ts) emits
 *     `import.finished` / `import.failed` directly, and an automatic import joins one summary for people (importDigest.ts);
 *   - the evening clear-night check (clearNight.ts);
 *   - dew warnings, each destination at its own lead time before the dew (dewWarning.ts);
 *   - a Seestar that stopped writing frames while capturing (imagingStalled.ts);
 *   - a Seestar whose storage will be full within minutes while it images (storageLow.ts);
 *   - a low battery, a large share of frames dropped, or clouds on the forecast, while it images (runAlerts.ts);
 *   - an integration goal reached, or within reach of tonight's imaging (goalAlerts.ts);
 *   - a night whose measured frames came out well below the object's other nights (poorNight.ts);
 *   - calibration sets tonight's planned targets will need and the library lacks (calibrationMissing.ts);
 *   - dark and bias sets about to expire or just expired (calibrationExpiring.ts);
 *   - ISS passes, each destination at its own lead time and minimum altitude (issPass.ts);
 *   - ISS transits of the Moon and the Sun, a day and two hours ahead, within each destination's radius (issTransit.ts);
 *   - the update checker, through onUpdateAvailable (appUpdate/state.ts),
 *     announced once per version.
 */
import { onUpdateAvailable, type UpdateStatus } from '../appUpdate/state.js';
import { startClearNightScheduler } from './clearNight.js';
import { startDewWarningScheduler } from './dewWarning.js';
import { startImagingStalledScheduler } from './imagingStalled.js';
import { startStorageLowScheduler } from './storageLow.js';
import { startRunAlertScheduler } from './runAlerts.js';
import { startNightWatchdogScheduler } from './nightWatchdog.js';
import { startAsiairTroubleScheduler } from './asiairTrouble.js';
import { startGoalAlertScheduler } from './goalAlerts.js';
import { startPoorNightScheduler } from './poorNight.js';
import { startCalibrationMissingScheduler } from './calibrationMissing.js';
import { startCalibrationExpiringScheduler } from './calibrationExpiring.js';
import { startImportDigestScheduler } from './importDigest.js';
import { startIssPassScheduler } from './issPass.js';
import { startIssTransitScheduler } from './issTransit.js';
import { emitAlert } from './delivery.js';
import { getAlertState, setAlertState } from './store.js';

const UPDATE_KEY = 'update.lastAnnounced';

export function announceUpdate(status: UpdateStatus): void {
  if (!status.latestVersion || getAlertState<string>(UPDATE_KEY) === status.latestVersion) return;
  setAlertState(UPDATE_KEY, status.latestVersion);
  emitAlert({
    type: 'update.available',
    occurredAt: new Date().toISOString(),
    data: { currentVersion: status.currentVersion, latestVersion: status.latestVersion, notesUrl: status.notesUrl },
  });
}

export function startAlerts(): void {
  onUpdateAvailable(announceUpdate);
  startImportDigestScheduler();
  startClearNightScheduler();
  startDewWarningScheduler();
  startImagingStalledScheduler();
  startStorageLowScheduler();
  startRunAlertScheduler();
  startNightWatchdogScheduler();
  startAsiairTroubleScheduler();
  startGoalAlertScheduler();
  startPoorNightScheduler();
  startCalibrationMissingScheduler();
  startCalibrationExpiringScheduler();
  startIssPassScheduler();
  startIssTransitScheduler();
}
