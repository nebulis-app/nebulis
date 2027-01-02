/**
 * OpenAPI paths for the Seestar control surface: the control page (`/telescopes/{id}/control`), the telescope's own channel
 * (`/telescopes/{id}/scope`), the live stack, the connection key and plan runs. They live here so `openapi.ts` does not grow by
 * another seventy entries; `openapi.ts` spreads `seestarControlPaths` into `paths`.
 *
 * Request bodies are written by hand so each field keeps its prose, but they must match the Zod schemas the routes validate with
 * (`server/lib/seestar/controlSchemas.ts` and the config schemas next to it): tests/backend/openapiSeestarBodies.test.ts fails when a
 * documented body's fields, required list or allowed values differ, and when a body the route ignores is documented.
 */
import { PLANET_ZOOMS } from '../lib/seestar/native/commands.js';
import { DEC_BANDS } from '../lib/seestar/polarAlign.js';
import { KEEP_DAYS_OPTIONS } from '../lib/seestar/scopeLogStore.js';

type Json = Record<string, unknown>;

const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
const telescopeIdParam = { name: 'telescopeId', in: 'path', required: true, schema: { type: 'string' } };
const sessionIdParam = { name: 'sessionId', in: 'path', required: true, schema: { type: 'string' } };
const brightnessParam = { name: 'brightness', in: 'query', required: false, schema: { type: 'string', enum: ['darker', 'seestar', 'brighter'], default: 'seestar' } };
const widthParam = { name: 'width', in: 'query', required: false, schema: { type: 'integer', minimum: 0, maximum: 4096, default: 1080 }, description: '0 is full size.' };

const num = (description?: string): Json => ({ type: 'number', ...(description ? { description } : {}) });
const bool = (description?: string): Json => ({ type: 'boolean', ...(description ? { description } : {}) });
const raHours = num('J2000 right ascension in hours, 0 up to 24.');
const decDegrees = num('J2000 declination in degrees, -90 to 90.');

function body(properties: Json, required: string[] = []): Json {
  return {
    required: true,
    content: { 'application/json': { schema: { type: 'object', properties, ...(required.length ? { required } : {}) } } },
  };
}

const empty: Json = body({});

const ok = (description: string): Json => ({ description });

/** Every control and scope route answers these when the telescope cannot be reached or does not take the command. */
const telescopeErrors: Record<number, Json> = {
  400: { description: 'NOT_SUPPORTED. Only Seestar telescopes.' },
  404: { description: 'Telescope profile not found' },
  409: { description: 'NO_ADDRESS, DEVICE_ERROR, NO_CONNECTION_KEY, CONNECTION_KEY_REJECTED or CAMERA_BUSY' },
  502: { description: 'TELESCOPE_UNREACHABLE' },
  504: { description: 'TELESCOPE_TIMEOUT' },
};

interface OpOptions {
  admin?: boolean;
  body?: Json;
  params?: Json[];
  query?: Json[];
  ok?: string;
  extra?: Record<number, Json>;
  content?: Json;
}

function op(tag: string, summary: string, description: string, o: OpOptions = {}): Json {
  const prefix = o.admin ? 'Admin only. ' : '';
  return {
    summary,
    tags: [tag],
    description: `${prefix}${description}`,
    parameters: [...(o.params ?? [idParam]), ...(o.query ?? [])],
    ...(o.body ? { requestBody: o.body } : {}),
    responses: {
      200: o.content ? { description: o.ok ?? 'OK', content: o.content } : ok(o.ok ?? 'OK'),
      ...(o.body ? { 422: { description: 'VALIDATION_ERROR' } } : {}),
      ...telescopeErrors,
      ...(o.extra ?? {}),
    },
  };
}

const CONTROL = 'Seestar control';
const SCOPE = 'Seestar scope';

const STATUS = 'The telescope\'s status, fresh after the command.';
const jpeg = (): Json => ({ 'image/jpeg': { schema: { type: 'string', format: 'binary' } } });
const noImage = { 404: { description: 'NO_IMAGE. Nothing has been drawn yet.' } };

const planRunErrors: Record<number, Json> = {
  400: { description: 'NOT_SUPPORTED. Only Seestar telescopes.' },
  404: { description: 'Telescope profile not found' },
  409: { description: 'NO_ADDRESS, NO_CONNECTION_KEY, DEVICE_ERROR or a run already going' },
  422: { description: 'VALIDATION_ERROR' },
  502: { description: 'TELESCOPE_UNREACHABLE' },
  504: { description: 'TELESCOPE_TIMEOUT' },
};

const control = (path: string, ops: Record<string, Json>): [string, Record<string, Json>] => [`/telescopes/{id}/control${path}`, ops];

export const seestarControlPaths: Record<string, Record<string, Json>> = Object.fromEntries([
  // ---- Telescope control (native channel; Alpaca is turned off) ----------------------------------------------------------
  control('/status', {
    get: op(CONTROL, 'Telescope status', 'Mount, camera, focuser and filter wheel state from the telescope\'s own channel (port 4700). Alpaca is turned off; a read that fails answers unreachable.', { ok: 'Status' }),
  }),
  control('/stream', {
    get: op(CONTROL, 'Live updates (Server-Sent Events)', 'One long-lived text/event-stream of what the Control page polls, sent only when it changes: `status` (as GET /control/status), `native` (GET /control/native/imaging), `live` (GET /live-stack/status, main camera), `guard` (GET /control/native/focus-guard), `dew` (GET /control/native/dew-heater) and, for an admin, `telemetry` (GET /scope/telemetry). Each event\'s data is the same JSON the route answers with, without the envelope. The first read of each is sent at once. A comment line goes out every 15 seconds. Nothing here asks the telescope for more than the polled routes do.', { ok: 'text/event-stream' }),
  }),
  control('/connect', { post: op(CONTROL, 'Connect to the telescope', 'Picks the telescope up again after Disconnect: it reads the telescope and starts its picture again. There is no Alpaca connection.', { admin: true, body: empty, ok: STATUS }) }),
  control('/disconnect', { post: op(CONTROL, 'Disconnect from the telescope', 'Lets go of the telescope: stops reading, watching and measuring it, stops both live-stack cameras and the planet preview, and closes the control connection. Until Connect, control commands answer 409 DISCONNECTED, also after a server restart. The telescope carries on with whatever it is doing.', { admin: true, body: empty, ok: STATUS }) }),
  control('/slew', {
    post: op(CONTROL, 'Go to coordinates', 'Goes to the position: the telescope slews, plate solves and corrects, then the stack that its view starts is ended. Alpaca is turned off; this always runs natively.', { admin: true, body: body({ ra: raHours, dec: decDegrees, name: { type: 'string', maxLength: 80, description: 'Names the target and its folder on the telescope.' } }, ['ra', 'dec']), ok: STATUS }),
  }),
  control('/sync', {
    post: op(CONTROL, 'Sync the mount to coordinates', 'Tells the mount it is pointing at these coordinates.', { admin: true, body: body({ ra: raHours, dec: decDegrees, name: { type: 'string', maxLength: 80, description: 'Names the target and its folder on the telescope.' } }, ['ra', 'dec']), ok: STATUS }),
  }),
  control('/abort', { post: op(CONTROL, 'Stop slewing', 'Aborts a slew in progress.', { admin: true, body: empty, ok: STATUS }) }),
  control('/park', { post: op(CONTROL, 'Park the mount', 'Parks the mount.', { admin: true, body: empty, ok: STATUS }) }),
  control('/unpark', { post: op(CONTROL, 'Unpark the mount', 'Unparks the mount.', { admin: true, body: empty, ok: STATUS }) }),
  control('/tracking', {
    post: op(CONTROL, 'Turn tracking on or off', 'Starts or stops sidereal tracking.', { admin: true, body: body({ on: bool() }, ['on']), ok: STATUS }),
  }),
  control('/nudge', {
    post: op(CONTROL, 'Move an axis for a moment', 'Moves one axis at a signed rate for a number of seconds. The rate is clamped to the mount\'s maximum.', {
      admin: true,
      body: body({ axis: { type: 'integer', enum: [0, 1], description: '0 is RA or azimuth, 1 is Dec or altitude.' }, rate: num('Degrees per second, signed.'), seconds: num() }, ['axis', 'rate', 'seconds']),
      ok: STATUS,
    }),
  }),
  control('/focus', { post: op(CONTROL, 'Move the focuser', 'Moves the focuser to a position.', { admin: true, body: body({ position: num() }, ['position']), ok: STATUS }) }),
  control('/gain', { post: op(CONTROL, 'Set the camera gain', 'Sets the camera gain.', { admin: true, body: body({ gain: num() }, ['gain']), ok: STATUS }) }),
  control('/filter', { post: op(CONTROL, 'Select a filter', 'Moves the filter wheel to a position.', { admin: true, body: body({ position: num() }, ['position']), ok: STATUS }) }),

  // ---- centering ----------------------------------------------------------------------------------------------------------
  control('/centre', {
    post: op(CONTROL, 'Center on a target', 'Runs the telescope\'s own AutoGoto: it slews, plate solves and corrects until the target is near the middle. Refuses while the telescope is imaging.', {
      admin: true,
      body: body({ ra: raHours, dec: decDegrees, mode: { type: 'string', enum: ['centre', 'center'], default: 'centre' }, exposureS: { type: 'number', minimum: 0.5, maximum: 30 }, name: { type: 'string', maxLength: 80, description: 'Names the target for the telescope\'s own view.' } }, ['ra', 'dec']),
      ok: 'The centering run, started',
      extra: { 422: { description: 'VALIDATION_ERROR or BAD_COORDINATES' }, 409: { description: 'IMAGING_RUNNING, STACK_RUNNING' } },
    }),
    get: op(CONTROL, 'Centering progress', 'The newest centering run for this telescope, or null when there has not been one since the server started.', { ok: 'The run, or null' }),
  }),
  control('/centre/preview.jpg', {
    get: op(CONTROL, 'Picture from centering', 'Always 404: native centering takes no picture to show.', { ok: 'JPEG', content: jpeg(), extra: noImage }),
  }),
  control('/centre/cancel', { post: op(CONTROL, 'Cancel centering', 'Stops the centering run.', { admin: true, body: empty, ok: 'The run' }) }),

  // The American spelling of the same routes. Both work; the older one stays for apps already installed.
  control('/center', {
    post: op(CONTROL, 'Center on a target (American spelling of /centre)', 'Runs the telescope\'s own AutoGoto: it slews, plate solves and corrects until the target is near the middle. Refuses while the telescope is imaging.', {
      admin: true,
      body: body({ ra: raHours, dec: decDegrees, mode: { type: 'string', enum: ['center', 'centre'], default: 'centre', description: 'Either spelling runs the same solve-and-correct.' }, exposureS: { type: 'number', minimum: 0.5, maximum: 30 }, name: { type: 'string', maxLength: 80, description: 'Names the target for the telescope\'s own view.' } }, ['ra', 'dec']),
      ok: 'The centering run, started',
      extra: { 422: { description: 'VALIDATION_ERROR or BAD_COORDINATES' }, 409: { description: 'IMAGING_RUNNING, STACK_RUNNING' } },
    }),
    get: op(CONTROL, 'Centering progress', 'The newest centering run for this telescope, or null when there has not been one since the server started.', { ok: 'The run, or null' }),
  }),
  control('/center/preview.jpg', {
    get: op(CONTROL, 'Picture from centering', 'Always 404: native centering takes no picture to show.', { ok: 'JPEG', content: jpeg(), extra: noImage }),
  }),
  control('/center/cancel', { post: op(CONTROL, 'Cancel centering', 'Stops the centering run.', { admin: true, body: empty, ok: 'The run' }) }),

  // ---- autofocus -------------------------------------------------------------------
  control('/autofocus', {
    post: op(CONTROL, 'Start autofocus', 'Runs the telescope\'s own autofocus and reports where it started and ended.', {
      admin: true,
      body: empty,
      ok: 'The run, started',
    }),
    get: op(CONTROL, 'Autofocus progress', 'The newest autofocus run for this telescope, or null.', { ok: 'The run, or null' }),
  }),
  control('/autofocus/cancel', { post: op(CONTROL, 'Cancel autofocus', 'Stops the autofocus run.', { admin: true, body: empty, ok: 'The run' }) }),
  // ---- what the telescope is doing -----------------------------------------------------------------------------------------
  control('/target', {
    get: op(CONTROL, 'What the telescope is imaging', 'The target the telescope is writing frames for (read from its share), or the catalog object nearest where the mount points, with the shots so far tonight.', { ok: 'The target and tonight\'s totals' }),
  }),
  control('/health', {
    get: op(CONTROL, 'Tonight\'s frame health', 'Admin only: asking keeps the measuring going (16 MB reads from the share). The night\'s measured frames and the trend: star count, star size, roundness, a verdict on how it is going now (`assessment`) and one on the whole run (`run`), which leaves out frames taken after dawn.', { admin: true, ok: 'Frames, pending count, assessment and run' }),
  }),
  control('/conditions', {
    get: op(CONTROL, 'Sky conditions now', 'The sky now at the observing site (cloud, dew risk, wind, seeing) and the Moon\'s distance from where the telescope points.', { ok: 'Conditions' }),
  }),

  control('/settings', {
    put: op(CONTROL, 'Change a telescope setting', 'Writes one setting from the allowlist (heater, autofocus-after-goto, expert mode, saving discrete frames, dark-library switches, display brightness) and returns a refreshed snapshot. A safe few may change while the telescope is imaging; the rest wait for it to be idle.', {
      admin: true,
      body: body({
        key: { type: 'string', maxLength: 120, description: 'One of the writable setting keys.' },
        value: { type: ['boolean', 'number', 'string'], description: 'The new value, of the type the setting takes.' },
      }, ['key', 'value']),
      ok: 'The refreshed snapshot',
      extra: { 422: { description: 'VALIDATION_ERROR, UNKNOWN_SETTING or BAD_SETTING' }, 409: { description: 'TELESCOPE_BUSY, IMAGING_RUNNING or PLAN_RUNNING' } },
    }),
  }),
  control('/native/imaging', {
    post: op(CONTROL, 'Start imaging with the telescope\'s own pipeline', 'The telescope goes to the target, solves, focuses if asked, stacks and saves its own files. Needs the connection key.', {
      admin: true,
      body: body({
        target: { type: ['object', 'null'], properties: { name: { type: 'string', maxLength: 80 }, ra: raHours, dec: decDegrees }, required: ['name', 'ra', 'dec'] },
        solarSystem: { type: 'string', enum: ['moon', 'sun', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'], description: 'The telescope\'s own Moon, Sun or planet view instead of a deep-sky stack. A planet is sent its position, worked out for the active observing site.' },
        solarFilterConfirmed: bool('Required for the Sun: confirms the solar filter is fitted.'),
        exposureS: { type: 'number', minimum: 1, maximum: 60 },
        mosaic: { type: 'object', properties: { scale: { type: 'number', minimum: 1.1, maximum: 2, description: 'Field multiplier: 1.1 to 2.0, in 0.1 steps. 1 is an ordinary frame, so it is not a mosaic.' }, angle: { type: 'number', minimum: -180, maximum: 180 }, starMapAngle: { type: 'number', minimum: -180, maximum: 180 } }, required: ['scale'], description: 'A native mosaic around the target: the telescope lays out and overlaps the panels.' },
        lightPollutionFilter: bool(),
        autofocus: bool(),
        dither: bool('Dither between frames, for the telescope\'s own stack.'),
        focusGuard: bool('Watch the star size and, when the focus drifts, stop the stack, focus again and start it again. Deep-sky runs only.'),
        dewHeater: bool('Switch the dew heater on and off by itself from the site forecast while the run goes.'),
        centerOnTarget: bool('Planets only: turn on the telescope\'s "Center on target" as soon as the view starts.'),
      }, ['exposureS']),
      ok: 'The imaging state, started',
    }),
    get: op(CONTROL, 'Telescope imaging state', 'What the telescope says about the imaging it is doing.', { ok: 'The imaging state' }),
  }),
  control('/native/camera', {
    get: op(CONTROL, 'Telescope camera', 'Which camera the telescope uses, main or wide, as it last announced. Null until it has announced one since this server connected, because the telescope does not report it when asked.', { ok: 'The camera' }),
    post: op(CONTROL, 'Switch the telescope camera', 'Switches between the main (telephoto) camera and the wide field camera, as the Seestar app\'s camera button does.', {
      admin: true, body: body({ camera: { type: 'string', enum: ['main', 'wide'] } }, ['camera']), ok: 'The camera', extra: { 409: { description: 'DEVICE_ERROR' } },
    }),
  }),
  control('/native/planet/scan/confirm', {
    post: op(CONTROL, 'Confirm the Moon or Sun is in frame', 'The "yes, it is in the frame" answer to the telescope\'s Moon or Sun scan, as the Seestar app\'s Yes button gives it: ends the scan and turns tracking on. Does nothing, and returns the state, when no scan is waiting for an answer. Refuses with NOT_PLANET_VIEW unless a solar-system view is showing.', {
      admin: true, body: empty, ok: 'The imaging state', extra: { 409: { description: 'NOT_PLANET_VIEW or DEVICE_ERROR' } },
    }),
  }),
  control('/native/planet/correction', {
    post: op(CONTROL, 'Center on the planet', 'Turns the planet view\'s pointing correction on or off, so the telescope holds the planet in the middle of the frame. Refuses with NOT_PLANET_VIEW unless a planet is showing.', {
      admin: true, body: body({ on: bool() }, ['on']), ok: 'The imaging state', extra: { 409: { description: 'NOT_PLANET_VIEW or DEVICE_ERROR' } },
    }),
  }),
  control('/native/planet/zoom', {
    post: op(CONTROL, 'Zoom the planet view', 'Sets the zoom of the planet view\'s live stream: 1, 2 or 4.', {
      admin: true, body: body({ scale: { type: 'number', enum: [...PLANET_ZOOMS] } }, ['scale']), ok: 'The imaging state', extra: { 409: { description: 'NOT_PLANET_VIEW or DEVICE_ERROR' } },
    }),
  }),
  control('/native/planet/photo', {
    post: op(CONTROL, 'Save a planet picture', 'Saves one picture of the live view on the telescope. The state carries where it was saved.', {
      admin: true, body: empty, ok: 'The imaging state', extra: { 409: { description: 'NOT_PLANET_VIEW or DEVICE_ERROR' } },
    }),
  }),
  control('/native/planet/recording', {
    post: op(CONTROL, 'Record the planet view', 'Starts or stops a recording on the telescope: an mp4, or with raw set the raw frames.', {
      admin: true,
      body: body({ action: { type: 'string', enum: ['start', 'stop'] }, raw: bool('Start only: record the raw frames instead of an mp4.') }, ['action']),
      ok: 'The imaging state',
      extra: { 409: { description: 'NOT_PLANET_VIEW, ALREADY_RECORDING, NOT_RECORDING or DEVICE_ERROR' } },
    }),
  }),
  control('/solar-system', {
    get: op(CONTROL, 'Find the Moon, the Sun or a planet', 'The solar system bodies a typed search names, such as "jup" or "go to uranus", with where each is now at the active observing site. They are not in the deep-sky catalog because they move. Anything else returns an empty list.', {
      query: [{ name: 'q', in: 'query', required: false, schema: { type: 'string', maxLength: 80 } }],
      ok: 'Matching bodies with their J2000 position, altitude and magnitude',
    }),
  }),
  control('/native/focus-guard', {
    get: op(CONTROL, 'Focus guard state', 'Whether the focus guard is watching this run, the star sizes it compares, how many times it has refocused and, if it gave up, why.', { ok: 'The focus guard state' }),
    post: op(CONTROL, 'Turn the focus guard on or off', 'Switches the guard for the run that is going. Turning it on needs a stack running (NOT_STACKING otherwise); its baseline is taken from the frames that follow.', {
      admin: true, body: body({ enabled: bool() }, ['enabled']), ok: 'The focus guard state', extra: { 409: { description: 'NOT_STACKING' } },
    }),
  }),
  control('/focus-guard/settings', {
    get: op(CONTROL, 'Focus guard settings', 'How far the stars may soften, how many frames are compared, the cooldown, the cap on refocuses and the retry settings, with the defaults and the allowed range of each.', { ok: 'The settings, defaults and limits' }),
    put: op(CONTROL, 'Change the focus guard settings', 'Saves any of the settings. Each is a whole number inside its allowed range.', {
      admin: true,
      body: body({
        softerPercent: num('Refocus when the stars are this many percent larger than at the start.'),
        confirmFrames: num('Newest frames read together before acting.'),
        cooldownMin: num('Least minutes between two refocuses.'),
        maxRefocuses: num('Most refocuses in one run.'),
        retries: num('Extra tries when a focus fails.'),
        retryWaitMin: num('Minutes before the first retry; each next wait doubles, up to 15.'),
        maxRecoveryMin: num('The whole recovery gives up after this many minutes.'),
      }),
      ok: 'The settings, defaults and limits',
    }),
  }),
  control('/focus-guard/settings/reset', { post: op(CONTROL, 'Reset the focus guard settings', 'Puts every setting back to its default.', { admin: true, body: empty, ok: 'The settings, defaults and limits' }) }),
  control('/native/dew-heater', {
    get: op(CONTROL, 'Dew heater guard state', 'Whether the automatic dew heater is following this run, the heater state, the forecast margin to the dew point and why it switched.', { ok: 'The dew heater guard state' }),
    post: op(CONTROL, 'Turn the dew heater guard on or off', 'Switches the guard for the run that is going. Turning it on needs a run (NOT_RUNNING otherwise). A guard on a plan is chosen when the plan is sent.', {
      admin: true, body: body({ enabled: bool() }, ['enabled']), ok: 'The dew heater guard state', extra: { 409: { description: 'NOT_RUNNING' } },
    }),
  }),
  control('/dew-heater/settings', {
    get: op(CONTROL, 'Dew heater settings', 'The margins, look-ahead, minimum on time and battery floor of the automatic dew heater, and whether closing the arm switches the heater off, with the defaults and the allowed range of each.', { ok: 'The settings, defaults and limits' }),
    put: op(CONTROL, 'Change the dew heater settings', 'Saves any of the settings. The numbers are whole numbers inside their allowed range.', {
      admin: true,
      body: body({
        onMarginC: num('The heater goes on when the optics are this many degrees or less above the dew point.'),
        offMarginC: num('It goes off only at this many degrees or more.'),
        lookAheadMin: num('Minutes ahead the forecast is also checked.'),
        minOnMin: num('Least minutes the heater stays on once switched on.'),
        batteryFloorPercent: num('Below this battery percent, and not charging, the heater stays off.'),
        offOnArmClose: bool('Closing the arm from Nebulis switches the heater off afterwards.'),
      }),
      ok: 'The settings, defaults and limits',
    }),
  }),
  control('/dew-heater/settings/reset', { post: op(CONTROL, 'Reset the dew heater settings', 'Puts every setting back to its default.', { admin: true, body: empty, ok: 'The settings, defaults and limits' }) }),
  control('/sync-settings', {
    get: op(CONTROL, 'Sync after imaging settings', 'Which automatic syncs are on for this telescope: after a plan target finishes, after a manual run is stopped or ends, whether sub-frames are copied too (all off until switched on), whether the telescope\'s Save every frame is turned on before imaging (on by default), and whether old copied sub-frame folders are deleted from the telescope when storage runs low while imaging (off by default); and frameSaving, the last such check ({ at, before: plan|mosaic|run, outcome: alreadyOn|turnedOn|failed|skipped, detail }) or null.', { ok: '{ config, defaults, frameSaving }' }),
    put: op(CONTROL, 'Change the sync after imaging settings', 'Saves any of the five switches. Each is a boolean.', {
      admin: true,
      body: body({
        syncAfterPlanTarget: bool('Sync an object once the telescope reports its plan target complete. A target stopped for a refocus is not complete.'),
        syncAfterManualRun: bool('Sync an object when a manual run is stopped or the telescope ends the stack. Never when a run fails.'),
        syncSubFrames: bool('Also copy the sub-frame files, for both syncs above. Independent of the telescope profile.'),
        keepFramesSaved: bool('Before a plan, mosaic or run starts, turn on the telescope\'s Save every frame when it saves no frames. On by default. Each check is logged; a change or a failure also goes to the System Log.'),
        autoDeleteSubFrames: bool('While the telescope is imaging and free space is low, delete the oldest sub-frame folders whose files are already in the library. Off by default. Each cleanup is logged.'),
      }),
      ok: 'The settings and their defaults',
    }),
  }),
  control('/native/imaging/stop', { post: op(CONTROL, 'Stop the telescope\'s imaging', 'Ends the imaging the telescope is doing.', { admin: true, body: empty, ok: 'The imaging state' }) }),

  // ---- the scope's own channel (port 4700) -------------------------------------------------------------------------------
  ['/telescopes/{id}/scope', {
    get: op(SCOPE, 'Scope state', 'Power, arm and dew heater state, read over the telescope\'s own control channel. Needs the connection key.', { admin: true, ok: 'State' }),
  }],
  ['/telescopes/{id}/scope/telemetry', {
    get: op(SCOPE, 'Scope telemetry', 'Everything the scope reports in one snapshot at most a few seconds old: battery, Wi-Fi, storage, mount, pointing, cameras, last solve, last polar alignment, clock, settings and events. The Wi-Fi name, serial number and anything that looks like a credential are never included.', { admin: true, ok: 'Snapshot' }),
  }],
  ['/telescopes/{id}/scope/storage-forecast', {
    get: op(SCOPE, 'Storage left, in minutes of imaging', 'Free space on the volume the telescope saves to, how fast imaging fills it (megabytes per minute, from the telescope\'s own past sessions, else from the size of one frame) and the minutes left before it stops saving. Query exposureS says what is about to run.', { admin: true, params: [idParam], ok: '{ freeMb, mbPerMinute, minutesLeft, basis: history|estimate, sessions }' }),
  }],
  ['/telescopes/{id}/scope/arm', {
    post: op(SCOPE, 'Raise or fold the arm', 'Refuses with CAMERA_BUSY while a job is using the camera.', {
      admin: true,
      body: body({ action: { type: 'string', enum: ['open', 'close'] }, eqMode: bool('Closing with this set parks the scope ready for a wedge, which polar alignment starts from. Left out, the scope parks in the mode it is in now.') }, ['action']),
      ok: 'The scope state',
    }),
  }],
  ['/telescopes/{id}/scope/dew-heater', {
    post: op(SCOPE, 'Set the dew heater', 'Turns the heater on or off.', {
      admin: true,
      body: body({ on: bool(), power: { type: 'integer', minimum: 0, maximum: 100, default: 100 } }, ['on']),
      ok: 'The scope state',
    }),
  }],
  ['/telescopes/{id}/scope/reboot', {
    post: op(SCOPE, 'Reboot the telescope', 'Refuses with CAMERA_BUSY while a job is using the camera.', { admin: true, body: body({ confirm: { type: 'boolean', enum: [true] } }, ['confirm']), ok: '{ ok: true }' }),
  }],
  ['/telescopes/{id}/scope/shutdown', {
    post: op(SCOPE, 'Shut the telescope down', 'Refuses with CAMERA_BUSY while a job is using the camera.', { admin: true, body: body({ confirm: { type: 'boolean', enum: [true] } }, ['confirm']), ok: '{ ok: true }' }),
  }],
  ['/telescopes/{id}/scope/location', {
    post: op(SCOPE, 'Send the site location', 'Sends the active observing site\'s latitude and longitude to the telescope, for its own pointing and planning. Refuses when the site has no position or the telescope is busy.', { admin: true, body: empty, ok: 'The refreshed snapshot', extra: { 409: { description: 'NO_SITE, TELESCOPE_BUSY or DEVICE_ERROR' } } }),
  }],
  ['/telescopes/{id}/scope/time', {
    post: op(SCOPE, 'Set the telescope clock', 'Sets the clock to now in the time zone the telescope already reports. Refuses when it has not reported a zone. The write uses the shape `pi_get_time` returns and is not yet verified on hardware.', { admin: true, body: empty, ok: 'The refreshed snapshot', extra: { 409: { description: 'NO_TIME_ZONE or DEVICE_ERROR' } } }),
  }],
  ['/telescopes/{id}/scope/solve', {
    post: op(SCOPE, 'Solve now', 'Asks the telescope to plate-solve the frame it is looking at; the result arrives in the next telemetry snapshot. UNVERIFIED on hardware.', { admin: true, body: empty, ok: '{ started: true }', extra: { 409: { description: 'DEVICE_ERROR' } } }),
  }],
  ['/telescopes/{id}/scope/dark-library', {
    get: op(SCOPE, 'Dark library state', 'Whether the telescope is building its dark library. The command is not yet verified on hardware; it blocks imaging while it runs.', { admin: true, ok: 'State' }),
    post: op(SCOPE, 'Build the dark library', 'Starts the telescope\'s own dark-library build. Refuses while the telescope is busy; it blocks imaging until it finishes. UNVERIFIED on hardware.', { admin: true, body: empty, ok: 'State', extra: { 409: { description: 'TELESCOPE_BUSY, DARK_LIBRARY_RUNNING or DEVICE_ERROR' } } }),
    delete: op(SCOPE, 'Stop the dark library', 'Stops a dark-library build.', { admin: true, ok: 'State' }),
  }],
  ['/telescopes/{id}/scope/polar-align', {
    get: op(SCOPE, 'Polar alignment progress', 'The state of the scope\'s own polar alignment.', { admin: true, ok: 'State' }),
    post: op(SCOPE, 'Start polar alignment', 'Runs the scope\'s own polar alignment.', {
      admin: true,
      body: body({ restart: { type: 'boolean', default: true }, decBand: { type: 'integer', enum: [...DEC_BANDS], default: 3 } }),
      ok: 'State',
    }),
  }],
  ['/telescopes/{id}/scope/polar-align/cancel', {
    post: op(SCOPE, 'Cancel polar alignment', 'Stops polar alignment.', { admin: true, body: empty, ok: 'State' }),
  }],
  ['/telescopes/{id}/scope/log', {
    get: op(SCOPE, 'Session log', 'Whether recording is on, the logged sessions (each with objectId, inLibrary (the library has the object, from any night), syncedSince (files of it came in after the session ended), pictureUrl, the run and star figures kept for it, and libraryFrames and libraryExposureS: the sub-frames the library holds for its object inside its time window, worked out when the log is read for a finished session with no figures of its own, null when there are none) and syncsSubFrames. The server samples the scope every 15 seconds while a Nebulis capture or plan run uses it, or while recording is switched on by hand.', { admin: true, ok: 'recording state and sessions[]' }),
  }],
  ['/telescopes/{id}/scope/log/recording', {
    post: op(SCOPE, 'Switch recording on or off', 'Starts or stops recording readings by hand.', { admin: true, body: body({ on: bool() }, ['on']), ok: 'recording state and sessions[]' }),
  }],
  ['/telescopes/{id}/scope/subs', {
    get: op(SCOPE, 'Sub-frame folders on the telescope', 'The `_sub` folders on the scope\'s share and the space each takes, read live. syncsSubFrames says whether Nebulis copies sub-frames from this telescope.', { admin: true, params: [idParam], ok: '{ folders[], totalBytes, syncsSubFrames }', extra: { 502: { description: 'SHARE_UNREACHABLE.' } } }),
  }],
  ['/telescopes/{id}/scope/subs/delete', {
    post: op(SCOPE, 'Delete sub-frame folders from the telescope', 'Permanently deletes the named `_sub` folders, and only those listed on the share right now. Refused while the scope is busy or a sync is running.', {
      admin: true,
      params: [idParam],
      body: body({ folders: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 255 }, minItems: 1, maxItems: 1000, description: 'Folder names as the share lists them.' } }, ['folders']),
      ok: '{ results[], bytesFreed, filesDeleted }', extra: { 409: { description: 'TELESCOPE_BUSY, CAMERA_BUSY or IMPORT_BUSY.' } } }),
  }],
  ['/telescopes/{id}/scope/log/settings', {
    put: op(SCOPE, 'Set how long logs are kept', '0 keeps finished sessions for good. Older sessions are dropped at start-up and every few hours.', {
      admin: true,
      params: [idParam],
      body: body({ keepDays: { type: 'integer', enum: [...KEEP_DAYS_OPTIONS], description: 'Days to keep finished sessions, or 0 for good.' } }, ['keepDays']),
      ok: '{ keepDays }',
    }),
  }],
  ['/telescopes/{id}/scope/log/{sessionId}', {
    get: op(SCOPE, 'One logged session', 'The session, its samples, and targets[]: where the mount settled, with the catalog object there, and events[]: what the scope reported besides the per-frame heartbeat. A sample holds readings only.', { admin: true, params: [idParam, sessionIdParam], ok: 'session, samples[], targets[] and events[]', extra: { 404: { description: 'NOT_FOUND. Telescope or session.' } } }),
    delete: op(SCOPE, 'Delete a logged session', 'Removes the session and its samples.', { admin: true, params: [idParam, sessionIdParam], ok: '{ deleted: true }', extra: { 404: { description: 'NOT_FOUND. Telescope or session.' } } }),
  }],
  ['/telescopes/{id}/scope/log/{sessionId}/picture.jpg', {
    get: op(SCOPE, 'A logged session\'s last stacked picture', 'The stack picture kept for the session, saved about once a minute while a page showed the stack. 404 when none was kept.', {
      admin: true,
      params: [idParam, sessionIdParam],
      ok: 'JPEG',
      content: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } },
      extra: { 404: { description: 'NOT_FOUND. Telescope, session, or no picture.' } },
    }),
  }],
  ['/telescopes/{id}/scope/log/{sessionId}/sync', {
    post: op(SCOPE, 'Sync a session\'s object to the library', 'Body { includeSubFrames }. Syncs the object the finished session is about, every night of it on this telescope, through the standard sync; sub-frames follow when asked for. Progress is GET /library/import/status.', {
      admin: true,
      params: [idParam, sessionIdParam],
      body: body({ includeSubFrames: bool() }, ['includeSubFrames']),
      ok: '{ started: true, objectId }',
      extra: { 404: { description: 'NOT_FOUND. Telescope or session.' }, 409: { description: 'SESSION_OPEN or IMPORT_BUSY.' }, 422: { description: 'VALIDATION_ERROR or NO_TARGET.' } },
    }),
  }],
  ['/telescopes/{id}/scope/log/{sessionId}/csv', {
    get: op(SCOPE, 'Download a logged session as CSV', 'The samples as a CSV download.', {
      admin: true,
      params: [idParam, sessionIdParam],
      ok: 'CSV',
      content: { 'text/csv': { schema: { type: 'string' } } },
      extra: { 404: { description: 'NOT_FOUND. Telescope or session.' } },
    }),
  }],

  // ---- live stack ------------------------------------------------------------------------------------------------------------
  ['/telescopes/{id}/live-stack/status', {
    get: op('Seestar live stack', 'Live stack status', 'Whether the stack is running, paused or has nothing yet. The control page asks every few seconds while it is open, so a request counts as someone looking.', { ok: 'Status' }),
  }],
  ['/telescopes/{id}/live-stack/watch', {
    post: op('Seestar live stack', 'A page opened', 'Starts fetching the picture unless it was paused. Open to every signed-in user, because it only reads.', { body: empty, ok: 'Status' }),
  }],
  ['/telescopes/{id}/live-stack/start', {
    post: op('Seestar live stack', 'Resume the live stack', 'Resumes fetching for everyone.', { admin: true, body: empty, ok: 'Status' }),
  }],
  ['/telescopes/{id}/live-stack/stop', {
    post: op('Seestar live stack', 'Pause the live stack', 'Stops fetching for everyone until resumed.', { admin: true, body: empty, ok: 'Status' }),
  }],
  ['/telescopes/{id}/live-stack/view', {
    get: op('Seestar live stack', 'Is the preview running', 'Whether the preview view that Nebulis started is running. The telescope\'s own view state is in its telemetry.', { ok: 'Status' }),
  }],
  ['/telescopes/{id}/live-stack/view/start', {
    post: op('Seestar live stack', 'Start the live preview', 'Starts the telescope\'s live view where it points: no slew, no stacking, nothing saved, so the live picture has frames while nothing is imaged. Refused (409) while the telescope is busy or parked. Imaging, a plan, Stop and closing the page end it.', { admin: true, body: empty, ok: 'Status' }),
  }],
  ['/telescopes/{id}/live-stack/view/stop', {
    post: op('Seestar live stack', 'Stop the live preview', 'Ends the preview if Nebulis started it. Leaves a view that something else started alone.', { admin: true, body: empty, ok: 'Status' }),
  }],
  ['/telescopes/{id}/live-stack/annotate', {
    get: op('Seestar live stack', 'Objects in the live picture', 'Where the catalog objects are in the picture on show, in the same shape as GET /annotate. The picture is not a library file, so this is an estimate from where the telescope says it looked (its own solve, or its pointing) and the quality is never better than approximate.', { query: [{ name: 'camera', in: 'query', required: false, schema: { type: 'string', enum: ['main', 'wide'] }, description: 'The wide camera has no known field and answers unavailable.' }], ok: 'Annotations' }),
  }],
  ['/telescopes/{id}/live-stack/preview.jpg', {
    get: op('Seestar live stack', 'Live stack picture', 'The stack the telescope is building, as a JPEG.', { query: [brightnessParam, widthParam], ok: 'JPEG', content: jpeg(), extra: { ...noImage, 500: { description: 'RENDER_FAILED' } } }),
  }],

  // ---- connection key ------------------------------------------------------------------------------------------------------
  ['/seestar/connection-key', {
    get: {
      summary: 'Connection key status',
      tags: ['Seestar scope'],
      description: 'Admin only. Whether a key is imported, and its fingerprint. The key itself is never sent anywhere.',
      responses: { 200: ok('Status'), 403: { description: 'FORBIDDEN. Admin only.' } },
    },
    post: {
      summary: 'Import the connection key',
      tags: ['Seestar scope'],
      description: 'Admin only. Newer Seestar firmware (7.18 and later) only takes commands from an app that holds ZWO\'s key. Upload the official Seestar app file (.apk or .xapk) as the `file` field; the key is read out of it and only the key is kept.',
      requestBody: {
        required: true,
        content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } } },
      },
      responses: {
        200: ok('Status'),
        400: { description: 'UPLOAD_FAILED' },
        403: { description: 'FORBIDDEN. Admin only.' },
        413: { description: 'FILE_TOO_LARGE' },
        422: { description: 'VALIDATION_ERROR, or the file holds no key' },
        500: { description: 'IMPORT_FAILED' },
      },
    },
    delete: {
      summary: 'Remove the connection key',
      tags: ['Seestar scope'],
      description: 'Admin only.',
      responses: { 200: ok('Status'), 403: { description: 'FORBIDDEN. Admin only.' } },
    },
  }],

  ['/seestar/connection-key/downloaded', {
    get: {
      summary: 'The downloaded Seestar app file',
      tags: ['Seestar scope'],
      description: 'Admin only. The name of the newest Seestar app file in the Downloads folder of the server\'s computer, or null. Always null for a browser on another computer.',
      responses: { 200: ok('`{ name }`'), 403: { description: 'FORBIDDEN. Admin only.' } },
    },
    post: {
      summary: 'Import the key from the downloaded app file',
      tags: ['Seestar scope'],
      description: 'Admin only. Reads the key out of that file and leaves the file where it is.',
      responses: { 200: ok('Status'), 403: { description: 'FORBIDDEN. Admin only.' }, 404: { description: 'NOT_FOUND. No such file, or a browser on another computer.' }, 422: { description: 'The file holds no key' } },
    },
  }],

  // ---- plan runs -------------------------------------------------------------------------------------------------------------
  ['/plan-runs/preflight', {
    post: {
      summary: 'Check a plan before running it',
      tags: ['Plan runs'],
      description: 'Admin only. Is the telescope connected, is a target too low or too near the Moon, does the forecast look cloudy. Read-only.',
      requestBody: planRunBody(),
      responses: { 200: ok('The check, with its items and an overall ok'), 403: { description: 'FORBIDDEN. Admin only.' }, ...planRunErrors },
    },
  }],
  ['/plan-runs/telescope-plan', {
    post: {
      summary: 'Send a plan to the telescope',
      tags: ['Plan runs'],
      description: 'Admin only. Nebulis\'s safety check runs first and a blocking item refuses the plan; otherwise the plan lives on the telescope and no run is tracked here. Needs the connection key.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                telescopeId: { type: 'string' },
                sessionIds: { type: 'array', items: { type: 'integer' }, maxItems: 100, description: 'The Planner blocks. Empty when the night is all mosaics.' },
                date: { type: 'string', description: 'The site-local calendar date the panel start minutes count from. Required when panels is set.' },
                panels: {
                  type: 'array',
                  maxItems: 100,
                  description: 'Mosaic panels, laid out and timed by the app.',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      raHours: { type: 'number' },
                      decDegrees: { type: 'number' },
                      lightPollutionFilter: { type: 'boolean' },
                      startMinute: { type: 'integer' },
                      durationMinutes: { type: 'integer' },
                    },
                    required: ['name', 'raHours', 'decDegrees', 'lightPollutionFilter', 'startMinute', 'durationMinutes'],
                  },
                },
                lightPollutionFilter: { type: 'boolean', default: false },
                autofocus: { type: 'boolean', default: false, description: 'Focus again at every target.' },
                parkWhenDone: { type: 'boolean', default: false, description: 'Fold the arm and park when the plan ends.' },
                focusGuard: { type: 'boolean', default: false, description: 'Watch the star size while the plan runs and, if the focus drifts, stop the plan, refocus and send the rest of it again.' },
                dewHeater: { type: 'boolean', default: false, description: 'Switch the dew heater on and off by itself from the site forecast until the plan ends.' },
                exposureS: { type: 'integer', minimum: 1, maximum: 60, description: 'Seconds per frame for the whole plan, set before it is sent.' },
              },
              required: ['telescopeId'],
            },
          },
        },
      },
      responses: {
        200: ok('{ sent, preflight, plan }. `sent` is false when the check refused the plan.'),
        ...planRunErrors,
        409: { description: 'NO_ADDRESS, NO_CONNECTION_KEY or DEVICE_ERROR' },
        422: { description: 'VALIDATION_ERROR or NOTHING_TO_RUN' },
      },
    },
  }],
  ['/plan-runs/telescope-plan/{telescopeId}', {
    get: {
      summary: 'The plan the telescope is running',
      tags: ['Plan runs'],
      description: 'What the telescope says about the plan it is running, or null.',
      parameters: [telescopeIdParam],
      responses: { 200: ok('The plan, or null'), ...planRunErrors },
    },
  }],
  ['/plan-runs/telescope-plan/{telescopeId}/stop', {
    post: {
      summary: 'Stop the telescope\'s plan',
      tags: ['Plan runs'],
      description: 'Admin only.',
      parameters: [telescopeIdParam],
      responses: { 200: ok('{ stopped: true }'), ...planRunErrors },
    },
  }],
]);

function planRunBody(): Json {
  return {
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            telescopeId: { type: 'string' },
            sessionIds: { type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 100 },
            centre: { type: 'boolean', default: true, description: 'Plate solve and nudge the aim after each slew.' },
            center: { type: 'boolean', description: 'The same switch under its American name. Either is accepted.' },
            parkWhenDone: { type: 'boolean', default: false },
          },
          required: ['telescopeId', 'sessionIds'],
        },
      },
    },
  };
}
