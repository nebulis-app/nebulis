import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { isSupportAskDue } from '../lib/supportAsk.js';
import {
  getWatermarkPresets,
  setWatermarkPresets,
  getLastSeenVersion,
  setLastSeenVersion,
  getSupportAskSeenAt,
  setSupportAskSeen,
  getControlIntroSeenAt,
  setControlIntroSeen,
  getUiSettings,
  patchUiSettings,
  UiSettingsLimitError,
  LastSeenVersionBodySchema,
  UiSettingsPatchSchema,
  WatermarkPresetsBodySchema,
} from '../lib/userPreferences.js';
import { bestRuleOn } from '../lib/best/switch.js';
import { BestSettingsPatchSchema, getBestSettings, isDefaultBestSettings, saveBestSettings } from '../lib/best/settings.js';

export const preferencesRouter = Router();

// Fall back to 'default' when auth is disabled (no-user / API-key mode)
function resolveUserId(req: { userId?: string }): string {
  return req.userId ?? 'default';
}

/** GET /preferences/watermarks — return saved presets for the current user */
preferencesRouter.get('/watermarks', (req, res) => {
  const userId = resolveUserId(req);
  res.apiSuccess(getWatermarkPresets(userId));
});

/** PUT /preferences/watermarks — overwrite the full presets array */
preferencesRouter.put('/watermarks', requireAdmin, (req, res) => {
  const parsed = WatermarkPresetsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Expected an array of watermark presets');
    return;
  }
  const userId = resolveUserId(req);
  const presets = parsed.data;
  setWatermarkPresets(userId, presets);
  res.apiSuccess(presets);
});

/** GET /preferences/last-seen-version — the app version this user last
 *  acknowledged in the What's New popup. Null when they've never seen it. */
preferencesRouter.get('/last-seen-version', (req, res) => {
  const userId = resolveUserId(req);
  res.apiSuccess({ lastSeenVersion: getLastSeenVersion(userId) });
});

/** GET /preferences/support-ask — when this user dismissed the "Enjoying Nebulis?" ask (null if they have not), and
 *  whether it is time to show it. */
preferencesRouter.get('/support-ask', (req, res) => {
  const userId = resolveUserId(req);
  res.apiSuccess({ seenAt: getSupportAskSeenAt(userId), due: isSupportAskDue(userId) });
});

/** PUT /preferences/support-ask — record that the ask was seen (closed, or the coffee link opened). Takes no body.
 *  Idempotent: the first dismissal keeps its date. */
preferencesRouter.put('/support-ask', (req, res) => {
  res.apiSuccess({ seenAt: setSupportAskSeen(resolveUserId(req)) });
});

/** PUT /preferences/last-seen-version — mark this version as seen. Called
 *  when the user clicks "Got it" on the What's New modal. "Remind me later"
 *  does not hit this endpoint so the modal will reappear on next login. */
preferencesRouter.put('/last-seen-version', (req, res) => {
  const parsed = LastSeenVersionBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid version');
    return;
  }
  const userId = resolveUserId(req);
  setLastSeenVersion(userId, parsed.data.version);
  res.apiSuccess({ lastSeenVersion: parsed.data.version });
});

/** GET /preferences/control-intro — when this user dismissed the "About Control" popup, or null if they have not. */
preferencesRouter.get('/control-intro', (req, res) => {
  res.apiSuccess({ seenAt: getControlIntroSeenAt(resolveUserId(req)) });
});

/** PUT /preferences/control-intro — record that the popup was seen. Takes no body; the first call keeps its date. */
preferencesRouter.put('/control-intro', (req, res) => {
  res.apiSuccess({ seenAt: setControlIntroSeen(resolveUserId(req)) });
});

/** GET /preferences/ui — the web client's saved UI settings, a flat key → string map ({} when none). */
preferencesRouter.get('/ui', (req, res) => {
  res.apiSuccess(getUiSettings(resolveUserId(req)));
});

/** PATCH /preferences/ui — merge settings into the saved map: a string sets a key, null removes it. Returns the
 *  merged map. Open to viewers: these are the caller's own UI choices, not library data. */
preferencesRouter.patch('/ui', (req, res) => {
  const parsed = UiSettingsPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Expected an object of string or null values');
    return;
  }
  try {
    res.apiSuccess(patchUiSettings(resolveUserId(req), parsed.data));
  } catch (err) {
    if (err instanceof UiSettingsLimitError) {
      res.apiError(422, 'VALIDATION_ERROR', err.message);
      return;
    }
    throw err;
  }
});

/** GET /preferences/best — what this account wants "best" to lean toward, in every list and in Plan My Night. */
preferencesRouter.get('/best', (req, res) => {
  const settings = getBestSettings(resolveUserId(req));
  res.apiSuccess({ settings, isDefault: isDefaultBestSettings(settings), ruleOn: bestRuleOn() });
});

/** PUT /preferences/best — change some of them; keys not sent are kept. Open to viewers, except `countStacked`, which
 *  is one setting for the whole server. */
preferencesRouter.put('/best', (req, res) => {
  const parsed = BestSettingsPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid settings');
    return;
  }
  if (parsed.data.countStacked !== undefined && req.userRole !== 'admin') {
    res.apiError(403, 'FORBIDDEN', 'Only an admin can change whether stacked hours count.');
    return;
  }
  const settings = saveBestSettings(resolveUserId(req), parsed.data);
  res.apiSuccess({ settings, isDefault: isDefaultBestSettings(settings), ruleOn: bestRuleOn() });
});
