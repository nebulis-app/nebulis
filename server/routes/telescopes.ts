import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import fs from 'fs/promises';
import os from 'os';
import { randomUUID } from 'crypto';
import multer from 'multer';
import type { TelescopeProfile } from '../lib/telescopes.js';
import {
  getAllProfiles,
  getProfileById,
  createProfile,
  updateProfile,
  deleteProfile,
  archiveProfile,
  unarchiveProfile,
  getProfileByDeviceId,
  sessionCountsByTelescope,
} from '../lib/telescopes.js';
import { reassignAllSessionsTelescope } from '../lib/library/observations.js';
import { forgetScopeLink } from '../lib/seestar/scopeLink.js';
import { asiairLive } from '../lib/asiair/live.js';
import { getSkyConditions } from '../lib/seestar/skyConditions.js';
import { dropLiveStack } from '../lib/liveStack/session.js';
import { dropHealthTracker } from '../lib/seestar/sessionHealth.js';
import { smbListDir } from '../lib/smb.js';
import { parseShareName } from '../lib/smb.shared.js';
import { tcpProbe, getSmbOpHealth, invalidateSmbReachability, SMB_PORT } from '../lib/smbReachability.js';
import { ftpTestConnection, parseFtpHost } from '../lib/smb.ftp.js';
import { getWalkerConfig, isDwarfKind } from '../lib/walkers/index.js';
import { log } from '../lib/logger.js';
import { scanForDevices } from '../lib/deviceScan.js';
import { isObjectFolder } from '../lib/telescopeFiles.js';
import type { TelescopeKind } from '../lib/telescopes.js';
import { isAsiairKind } from '../lib/types/telescopeKind.js';
import { rigTrends } from '../lib/rigTrends.js';
import { MaintenanceBodySchema, MaintenancePatchSchema, addMaintenance, deleteMaintenance, getMaintenance, listMaintenance, updateMaintenance } from '../lib/telescopeMaintenance.js';
import {
  TelescopeProfileBodySchema,
  OpticalConfigBodySchema,
  TestConnectionBodySchema,
  ReassignBodySchema,
  TransportBodySchema,
  ProbeIdentityBodySchema,
  RigBodySchema,
} from '../lib/telescopeSchemas.js';
import { detectDwarfMounts } from '../lib/dwarfMounts.js';
import { detectDrives } from '../lib/driveEnumeration.js';
import { logEvent } from '../lib/systemLog.js';
import {
  getTransportsForProfile,
  getTransportById,
  addTransport,
  updateTransport,
  deleteTransport,
  selectActiveTransport,
  type TelescopeTransport,
  type TransportKind,
} from '../lib/telescopeTransports.js';
import { readIdentity, writeIdentityIfMissing } from '../lib/deviceIdentity.js';
import { clearImportError } from '../lib/library/import.js';
import { bindProfileToDrive, checkDriveForNewProfile, ownerOfDriveMark, refreshDriveBindings, type BindResult } from '../lib/driveBindings.js';
import { driveBlocksForProfile } from '../lib/driveBindingState.js';
import {
  TELESCOPE_PHOTO_LIMITS,
  TelescopePhotoError,
  deleteTelescopePhoto,
  getTelescopePhotoPath,
  setTelescopePhoto,
  telescopePhotoVersion,
} from '../lib/telescopePhotos.js';
import { invalidateDeviceCache } from '../lib/smbCache.js';
import { invalidateFtpCache } from '../lib/smb.ftp.js';
import {
  getOpticalConfigsForProfile,
  getOpticalConfigById,
  addOpticalConfig,
  updateOpticalConfig,
  deleteOpticalConfig,
  OpticalGearError,
} from '../lib/telescopeOpticalConfigs.js';
import { seenGearForTelescope } from '../lib/library/seenGear.js';
import { getRig, setRig, getUsedFilterNames } from '../lib/telescopeRig.js';
import { getTelescopeNightRate } from '../lib/trainRate.js';

const router = Router();

/** The placeholder `presentTransport` / the profile responses substitute for a
 *  stored password. The UI echoes it back verbatim when the user leaves the
 *  field untouched; every write path must treat it as "keep what's stored", and
 *  never as a literal password. */
const MASKED_PASSWORD = '••••••••';

/** Drop any cached SMB/FTP listings, reachability, and root-detection state
 *  for a transport after its address/share/kind changes or it's removed.
 *  Without this, an edited hostname keeps serving the previous device's
 *  cached entries until they age out on their own. */
function invalidateTransportCaches(t: Pick<TelescopeTransport, 'kind' | 'hostname' | 'shareName' | 'username' | 'password' | 'localPath'> | undefined | null): void {
  if (!t) return;
  invalidateDeviceCache({
    connectionType: t.kind,
    hostname: t.hostname,
    shareName: t.shareName,
    username: t.username,
    password: t.password,
    localPath: t.localPath,
  });
  if (t.hostname) {
    invalidateSmbReachability(t.hostname);
    invalidateFtpCache(t.hostname);
  }
}

/** Drop the runtime that was built around a profile before its address or identity changed. */
function forgetTelescopeRuntime(id: string, hosts: Array<string | undefined>): void {
  dropLiveStack(id);
  dropHealthTracker(id);
  for (const host of hosts) if (host?.trim()) forgetScopeLink(host.trim());
}

/** Mask passwords in transport responses; keep the encrypted-on-disk shape
 *  out of the API surface. The presence of a password is signaled via the
 *  same '••••••••' sentinel used for profiles. */
function presentTransport(t: TelescopeTransport): Omit<TelescopeTransport, 'password'> & { password: string } {
  return { ...t, password: t.password ? MASKED_PASSWORD : '' };
}

/** `DRIVE_BELONGS_TO_OTHER` has no way forward but a different drive; `DRIVE_SWAP_NEEDED` is the person's call to make. */
function conflictCode(r: Extract<BindResult, { status: 'conflict' }>): 'DRIVE_BELONGS_TO_OTHER' | 'DRIVE_SWAP_NEEDED' {
  return r.reason === 'other-telescope' || r.reason === 'wrong-kind' ? 'DRIVE_BELONGS_TO_OTHER' : 'DRIVE_SWAP_NEEDED';
}

/** The sentence for a drive that cannot be paired with the telescope the person picked it for. */
function conflictMessage(profileName: string, r: Extract<BindResult, { status: 'conflict' }>): string {
  switch (r.reason) {
    case 'wrong-kind':
      return `That looks like a ${r.looksLike} drive, not ${profileName}'s. Pick ${profileName}'s own drive, or unplug the other one first.`;
    case 'other-telescope':
      return `That drive belongs to ${r.ownerName ?? 'another telescope'}. Pick ${profileName}'s own drive, or unplug the other one first.`;
    case 'telescope-paired-elsewhere':
      return `${profileName} is already paired with the drive at ${r.otherPath ?? 'another path'}. If you have swapped that drive for this one, confirm the swap to pair this one instead.`;
    default:
      return `${profileName} is paired with a different drive. If you have swapped it for this one, confirm the swap to pair this one instead.`;
  }
}

// Enumerate Dwarf USB volumes currently mounted on the server host.
// Used by the AddTelescopeModal when the user picks a Dwarf telescope kind:
// the UI shows the detected mounts as a dropdown so they don't have to type
// the path manually. Empty array is a legitimate response — it means no Dwarf
// is plugged in right now (or the user is on a server they don't physically
// own, e.g. cloud-hosted Nebulis with no USB attached).
router.get('/dwarf-mounts', async (_req: Request, res: Response) => {
  const mounts = await detectDwarfMounts();
  res.apiSuccess({ mounts });
});

// List all telescope profiles, each with the inline transports[] needed to
// render the per-profile transports list in HardwareSection, and
// opticalConfigs[] for the Framing & Mosaic FOV preview's telescope picker.
router.get('/', (_req: Request, res: Response) => {
  const counts = sessionCountsByTelescope();
  const profiles = getAllProfiles().map(p => {
    // Fetched once and handed to selectActiveTransport below so a cold 30s
    // cache doesn't decrypt every transport's password twice per request.
    const transports = getTransportsForProfile(p.id);
    return {
      ...p,
      password: p.password ? MASKED_PASSWORD : '',
      sessionCount: counts.get(p.id) ?? 0,
      transports: transports.map(presentTransport),
      // Server-side resolution of which transport the import pipeline would
      // pick right now. Lets the UI highlight the active pill without
      // reimplementing the mount-presence check client-side.
      activeTransportId: selectActiveTransport(p.id, transports)?.id ?? null,
      opticalConfigs: getOpticalConfigsForProfile(p.id),
      // What a custom rig shoots with, and the filter names any telescope has really used, for the
      // suggested integration goals.
      rig: getRig(p.id),
      usedFilters: getUsedFilterNames(p.id),
      // Changes when the owner's picture of this telescope does; null when it has none. Fetch it from /:id/photo.
      photoVersion: telescopePhotoVersion(p.id),
    };
  });
  res.apiSuccess(profiles);
});

// Enumerate connected drives (any platform). The UI hits this from the
// AddTelescope scan flow; each entry tells the caller whether the volume
// looks like a Seestar or Dwarf and whether it's already paired to an
// existing profile (so we can show an "Already added as <name>" pill).
router.get('/drives', requireAdmin, async (_req: Request, res: Response) => {
  const drives = await detectDrives();
  res.apiSuccess({ drives });
});

// Probe a candidate transport for `.nebulis.dat`. Used by the add-telescope
// flow before profile creation: if the device already has a deviceId and a
// matching profile exists, the UI offers to attach this transport to that
// profile instead of creating a duplicate. When no identity is present and
// network storage is writable, the call seeds a fresh `.nebulis.dat`. A USB
// drive is only read: creating the telescope checks the drive and marks it, so
// one that is refused or never saved keeps nothing of ours.
router.post('/probe-identity', requireAdmin, async (req: Request, res: Response) => {
  const parsed = ProbeIdentityBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const t = parsed.data.transport;
  // Build a transport-shaped object the deviceIdentity module can use. We
  // don't persist this; it's transient state for the probe.
  const probe: TelescopeTransport = {
    id: 'probe',
    profileId: 'probe',
    kind: t.kind,
    priority: t.priority ?? (t.kind === 'local' ? 50 : t.kind === 'ftp' ? 75 : 100),
    hostname: t.hostname ?? '',
    shareName: t.kind === 'ftp' ? '' : (t.shareName ?? 'EMMC Images'),
    username: t.username ?? 'guest',
    password: t.password ?? '',
    localPath: t.localPath ?? '',
    lastSeenAt: null,
    createdAt: new Date().toISOString(),
  };
  try {
    const existing = await readIdentity(probe);
    if (existing) {
      const owner = probe.kind === 'local'
        ? await ownerOfDriveMark(existing.deviceId, probe.localPath)
        : getProfileByDeviceId(existing.deviceId);
      res.apiSuccess({
        deviceId: existing.deviceId,
        alreadyKnownProfileId: owner?.id ?? null,
        alreadyKnownProfileName: owner?.name ?? null,
        wrote: false,
        readonly: false,
      });
      return;
    }
    if (parsed.data.trackDeviceIdentity === false || probe.kind === 'local') {
      res.apiSuccess({ deviceId: '', alreadyKnownProfileId: null, alreadyKnownProfileName: null, wrote: false, readonly: false });
      return;
    }
    const result = await writeIdentityIfMissing(probe, { model: parsed.data.model ?? 'unknown' });
    res.apiSuccess({
      deviceId: result.identity.deviceId,
      alreadyKnownProfileId: null,
      alreadyKnownProfileName: null,
      wrote: result.wrote,
      readonly: result.readonly,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Probe failed';
    res.apiError(502, 'PROBE_FAILED', message);
  }
});

// Sweep the server's own LAN for SeeStar, ASIAIR and Dwarf devices, so the Add
// Telescope modal can offer "Find device" instead of making the user look up an
// IP. Read-only: it only opens TCP/UDP connections and an anonymous FTP login.
router.post('/scan', requireAdmin, async (_req: Request, res: Response) => {
  try {
    res.apiSuccess(await scanForDevices());
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Scan failed';
    log.warn({ error: message }, '[scan] device scan failed');
    res.apiError(500, 'SCAN_FAILED', message);
  }
});

// List transports for a profile.
router.get('/:id/transports', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  res.apiSuccess(getTransportsForProfile(id).map(presentTransport));
});

// Add a transport to a profile.
router.post('/:id/transports', requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const profile = getProfileById(id);
  if (!profile) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  const parsed = TransportBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (isDwarfKind(profile.kind) && parsed.data.kind === 'smb') {
    res.apiError(422, 'VALIDATION_ERROR',
      'Dwarf telescopes do not expose an SMB share. Use FTP over Wi-Fi, or USB storage.');
    return;
  }
  if (isAsiairKind(profile.kind) && parsed.data.kind === 'ftp') {
    res.apiError(422, 'VALIDATION_ERROR',
      'ASIAIR does not run an FTP server. Use the SMB share, or USB storage.');
    return;
  }
  // A blank Add form never carries the mask, but strip it defensively so a
  // future prefilled-form path can't store the bullet string as a password.
  const addData = { ...parsed.data };
  if (addData.password === MASKED_PASSWORD) delete addData.password;
  // A USB connection is paired with the drive it points at before it is saved, so a conflict never leaves a
  // connection behind that would import from another telescope's drive.
  const pairing = addData.kind === 'local' && addData.localPath
    ? await bindProfileToDrive(profile, addData.localPath, { replace: req.body?.replaceDrive === true })
    : null;
  if (pairing?.status === 'conflict') {
    res.apiError(409, conflictCode(pairing), conflictMessage(profile.name, pairing));
    return;
  }
  const transport = addTransport(id, addData);
  invalidateTransportCaches(transport);
  clearImportError(id);
  res.apiSuccess({ ...presentTransport(transport), pairing });
});

// Update a transport in place.
router.put('/:id/transports/:tid', requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const tid = String(req.params.tid);
  const profile = getProfileById(id);
  const existing = getTransportById(tid);
  if (!existing || existing.profileId !== id) {
    res.apiError(404, 'NOT_FOUND', 'Transport not found');
    return;
  }
  const parsed = TransportBodySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (profile && isDwarfKind(profile.kind) && parsed.data.kind === 'smb') {
    res.apiError(422, 'VALIDATION_ERROR',
      'Dwarf telescopes do not expose an SMB share. Use FTP over Wi-Fi, or USB storage.');
    return;
  }
  if (profile && isAsiairKind(profile.kind) && parsed.data.kind === 'ftp') {
    res.apiError(422, 'VALIDATION_ERROR',
      'ASIAIR does not run an FTP server. Use the SMB share, or USB storage.');
    return;
  }
  const updates = { ...parsed.data };
  // Mirror the profile's password-masking convention: the UI sends back
  // '••••••••' for unchanged passwords. Drop those so we don't encrypt the
  // sentinel string into the row.
  if (updates.password === MASKED_PASSWORD) delete updates.password;
  // Pair the telescope with the drive when the USB path is new or changed (see the matching comment on POST).
  const finalKind = updates.kind ?? existing.kind;
  const finalPath = updates.localPath ?? existing.localPath;
  const pathChanged = finalKind === 'local' && finalPath !== '' && (existing.kind !== 'local' || finalPath !== existing.localPath);
  const pairing = profile && pathChanged
    ? await bindProfileToDrive(profile, finalPath, { replace: req.body?.replaceDrive === true })
    : null;
  if (profile && pairing?.status === 'conflict') {
    res.apiError(409, conflictCode(pairing), conflictMessage(profile.name, pairing));
    return;
  }
  const updated = updateTransport(tid, updates);
  if (!updated) {
    res.apiError(404, 'NOT_FOUND', 'Transport not found');
    return;
  }
  // Invalidate both the prior identity (in case hostname/share/kind changed)
  // and the new one, so neither keeps serving stale cached entries.
  invalidateTransportCaches(existing);
  invalidateTransportCaches(updated);
  clearImportError(id);
  res.apiSuccess({ ...presentTransport(updated), pairing });
});

// Remove a transport from a profile. Refuses to delete the last remaining
// transport — every profile must have somewhere the import pipeline can reach.
router.delete('/:id/transports/:tid', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const tid = String(req.params.tid);
  const transports = getTransportsForProfile(id);
  const target = transports.find(t => t.id === tid);
  if (!target) {
    res.apiError(404, 'NOT_FOUND', 'Transport not found');
    return;
  }
  if (transports.length <= 1) {
    res.apiError(400, 'LAST_TRANSPORT',
      'Cannot delete the last transport on a telescope. Add another first, or archive the telescope.');
    return;
  }
  deleteTransport(tid);
  invalidateTransportCaches(target);
  const profile = getProfileById(id);
  if (profile?.pinnedTransportId === tid) {
    updateProfile(id, { pinnedTransportId: null });
  }
  clearImportError(id);
  res.apiSuccess({ deleted: true });
});

// "Use this drive": the drive at a USB connection carries an ID no telescope owns, and the person says it is this one's.
// Saving the same path again never re-pairs, so this is the way out of that refusal.
router.post('/:id/transports/:tid/use-drive', requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const profile = getProfileById(id);
  const transport = getTransportById(String(req.params.tid));
  if (!profile || !transport || transport.profileId !== id || transport.kind !== 'local') {
    res.apiError(404, 'NOT_FOUND', 'USB connection not found');
    return;
  }
  const pairing = await bindProfileToDrive(profile, transport.localPath, { replace: true });
  if (pairing.status === 'conflict') {
    res.apiError(409, conflictCode(pairing), conflictMessage(profile.name, pairing));
    return;
  }
  if (pairing.status === 'unmarked' && pairing.reason === 'missing') {
    res.apiError(409, 'DRIVE_NOT_CONNECTED', `No drive is connected at ${transport.localPath}. Plug it in and try again.`);
    return;
  }
  await refreshDriveBindings({ force: true });
  clearImportError(id);
  res.apiSuccess({ pairing });
});

// ─── The owner's picture of a telescope ─────────────────────────────────────

const photoUpload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, _file, cb) => cb(null, `nebulis_scopephoto_${randomUUID()}`),
  }),
  limits: { fileSize: TELESCOPE_PHOTO_LIMITS.bytes, files: 1 },
});

// GET /api/v1/telescopes/:id/photo   The picture (WebP). 404 when the telescope has none.
// What this telescope gathers in a night and keeps, for the planner's "nights left" estimate.
router.get('/:id/night-rate', (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  res.apiSuccess(getTelescopeNightRate(id));
});

// GET /api/v1/telescopes/:id/asiair/live   An ASIAIR's night as it happens (lib/asiair/live.ts). Listening only: asking
// opens the connections to its imager and guider events, and they close a minute and a half after the last ask. Admin
// only: asking connects to the device and reads its logs, which writes to the logbook.
router.get('/:id/asiair/live', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  const live = asiairLive(id);
  if (!live) {
    res.apiError(409, 'NOT_ASIAIR', 'This telescope is not an ASIAIR');
    return;
  }
  res.apiSuccess(live);
});

// GET /api/v1/telescopes/:id/asiair/conditions   The sky now at the observing site, as a Seestar's Control page shows it.
router.get('/:id/asiair/conditions', requireAdmin, async (req: Request, res: Response) => {
  const profile = getProfileById(String(req.params.id));
  if (!profile || profile.kind !== 'asiair') {
    res.apiError(404, 'NOT_FOUND', 'ASIAIR not found');
    return;
  }
  res.apiSuccess(await getSkyConditions({ pointing: null }));
});

// The rig's trends across nights (lib/rigTrends.ts): star size and shape, flagged frames, weather, guiding, focus
// against temperature, and its maintenance log.
router.get('/:id/trends', async (req: Request, res: Response) => {
  const trends = await rigTrends(String(req.params.id));
  if (!trends) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  res.apiSuccess(trends);
});

// The rig's maintenance log (lib/telescopeMaintenance.ts).
router.get('/:id/maintenance', (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  res.apiSuccess(listMaintenance(id));
});

router.post('/:id/maintenance', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  const parsed = MaintenanceBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  res.apiSuccess(addMaintenance(id, parsed.data));
});

router.put('/:id/maintenance/:mid', requireAdmin, (req: Request, res: Response) => {
  const existing = getMaintenance(String(req.params.mid));
  if (!existing || existing.telescopeId !== String(req.params.id)) {
    res.apiError(404, 'NOT_FOUND', 'Maintenance entry not found');
    return;
  }
  const parsed = MaintenancePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  res.apiSuccess(updateMaintenance(existing.id, parsed.data));
});

router.delete('/:id/maintenance/:mid', requireAdmin, (req: Request, res: Response) => {
  const existing = getMaintenance(String(req.params.mid));
  if (!existing || existing.telescopeId !== String(req.params.id)) {
    res.apiError(404, 'NOT_FOUND', 'Maintenance entry not found');
    return;
  }
  deleteMaintenance(existing.id);
  res.apiSuccess({ deleted: true });
});

router.get('/:id/photo', (req: Request, res: Response) => {
  const file = getTelescopePhotoPath(String(req.params.id));
  if (!file) {
    res.apiError(404, 'NOT_FOUND', 'This telescope has no picture');
    return;
  }
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // The client adds ?v=<photoVersion>, so a changed picture is a new URL and an unchanged one can be kept.
  res.setHeader('Cache-Control', 'private, max-age=86400');
  // The data folder may sit under a dot-folder (a Docker volume, ~/.nebulis), which sendFile refuses by default.
  res.sendFile(file, { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.apiError(404, 'NOT_FOUND', 'This telescope has no picture');
  });
});

// PUT /api/v1/telescopes/:id/photo   multipart: one picture in "file"
router.put('/:id/photo', requireAdmin, (req: Request, res: Response) => {
  photoUpload.single('file')(req, res, (err: unknown) => {
    void (async () => {
      if (err) {
        const tooBig = (err as { code?: string }).code === 'LIMIT_FILE_SIZE';
        res.apiError(tooBig ? 413 : 400, tooBig ? 'FILE_TOO_LARGE' : 'UPLOAD_FAILED',
          tooBig ? `Pictures can be up to ${TELESCOPE_PHOTO_LIMITS.bytes / 1024 / 1024} MB` : 'The upload could not be read');
        return;
      }
      const id = String(req.params.id);
      const tempPath = req.file?.path;
      if (!getProfileById(id)) {
        if (tempPath) await fs.rm(tempPath, { force: true });
        res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
        return;
      }
      if (!tempPath) {
        res.apiError(400, 'NO_IMAGE', 'No picture was uploaded');
        return;
      }
      try {
        res.apiSuccess({ photoVersion: await setTelescopePhoto(id, tempPath) });
      } catch (e) {
        if (e instanceof TelescopePhotoError) { res.apiError(422, e.code, e.message); return; }
        res.apiError(500, 'PHOTO_FAILED', e instanceof Error ? e.message : 'The picture could not be saved');
      }
    })();
  });
});

// DELETE /api/v1/telescopes/:id/photo
router.delete('/:id/photo', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  deleteTelescopePhoto(id);
  res.apiSuccess({ deleted: true });
});

// ─── Optical configurations (Framing & Mosaic FOV preview) ─────────────────
// One profile can carry several — e.g. the same ASIAIR-controlled OTA imaged
// natively and again through a reducer/flattener, each a different focal
// length. Only meaningful for `other`/`asiair` kinds (no route-level kind
// check, though: a config on any other kind is simply never read — see
// resolveFov in src/lib/telescopeFov.ts).

router.put('/:id/rig', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  const parsed = RigBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    res.apiSuccess(setRig(id, parsed.data));
  } catch (err) {
    if (err instanceof RangeError) {
      res.apiError(422, 'VALIDATION_ERROR', err.message);
      return;
    }
    throw err;
  }
});

router.get('/:id/optical-configs', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  res.apiSuccess(getOpticalConfigsForProfile(id));
});

// The cameras and filters this telescope's frames name, for linking an optical configuration's gear.
router.get('/:id/seen-gear', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  res.apiSuccess(seenGearForTelescope(id));
});

router.post('/:id/optical-configs', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getProfileById(id)) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  const parsed = OpticalConfigBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    res.apiSuccess(addOpticalConfig(id, parsed.data));
  } catch (err) {
    if (err instanceof OpticalGearError) { res.apiError(422, 'VALIDATION_ERROR', err.message); return; }
    throw err;
  }
});

router.put('/:id/optical-configs/:cid', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const cid = String(req.params.cid);
  const existing = getOpticalConfigById(cid);
  if (!existing || existing.profileId !== id) {
    res.apiError(404, 'NOT_FOUND', 'Optical configuration not found');
    return;
  }
  const parsed = OpticalConfigBodySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  let updated: ReturnType<typeof updateOpticalConfig>;
  try {
    updated = updateOpticalConfig(cid, parsed.data);
  } catch (err) {
    if (err instanceof OpticalGearError) { res.apiError(422, 'VALIDATION_ERROR', err.message); return; }
    throw err;
  }
  if (!updated) {
    res.apiError(404, 'NOT_FOUND', 'Optical configuration not found');
    return;
  }
  res.apiSuccess(updated);
});

// Deleting an optical configuration is always allowed, including the last one
// on a profile — unlike a transport, zero configs is a valid, meaningful
// state (the Framing preview just falls back to a generic default). If the
// deleted config was the profile's active pick, deleteOpticalConfig clears
// that reference itself.
router.delete('/:id/optical-configs/:cid', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const cid = String(req.params.cid);
  const existing = getOpticalConfigById(cid);
  if (!existing || existing.profileId !== id) {
    res.apiError(404, 'NOT_FOUND', 'Optical configuration not found');
    return;
  }
  deleteOpticalConfig(cid);
  res.apiSuccess({ deleted: true });
});

// Create new telescope profile
router.post('/', requireAdmin, async (req: Request, res: Response) => {
  const parsed = TelescopeProfileBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  // A drive that already belongs to another telescope is refused before anything is created, so no profile is left
  // pointing at it. A telescope with identity tracking off never pairs, so it is not checked.
  const wantedUsbPath = parsed.data.connectionType === 'local' ? (parsed.data.localPath ?? '').trim() : '';
  if (wantedUsbPath && parsed.data.trackDeviceIdentity !== false) {
    const taken = await checkDriveForNewProfile(wantedUsbPath, parsed.data.kind);
    if (taken) {
      res.apiError(409, conflictCode(taken), conflictMessage(parsed.data.name ?? 'this telescope', taken));
      return;
    }
  }
  const profile = createProfile(parsed.data);
  // A telescope created on a USB drive is paired with it straight away, not at its first import, so two telescopes
  // set up while both are plugged in cannot swap before either has been imported from.
  const usbPath = profile.connectionType === 'local' ? profile.localPath : '';
  const pairing = usbPath ? await bindProfileToDrive(profile, usbPath) : null;
  if (pairing?.status === 'conflict') {
    // Lost a race with another pairing between the check above and now. Take the new profile back out.
    deleteProfile(profile.id);
    res.apiError(409, conflictCode(pairing), conflictMessage(profile.name, pairing));
    return;
  }
  logEvent({
    category: 'telescope',
    event: 'added',
    message: `Added telescope "${profile.name}".`,
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
    metadata: { telescopeId: profile.id, name: profile.name, kind: profile.kind },
  });
  res.apiSuccess({ ...getProfileById(profile.id) ?? profile, password: profile.password ? MASKED_PASSWORD : '', pairing });
});

// Update a telescope profile
router.put('/:id', requireAdmin, async (req: Request, res: Response) => {
  const parsed = TelescopeProfileBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const updates = { ...parsed.data };
  if (updates.password === MASKED_PASSWORD) delete updates.password;
  const id = String(req.params.id);
  if (updates.pinnedTransportId) {
    const transports = getTransportsForProfile(id);
    if (!transports.some(t => t.id === updates.pinnedTransportId)) {
      res.apiError(422, 'VALIDATION_ERROR', 'pinnedTransportId must reference a transport on this telescope');
      return;
    }
  }
  if (updates.activeOpticalConfigId) {
    const configs = getOpticalConfigsForProfile(id);
    if (!configs.some(c => c.id === updates.activeOpticalConfigId)) {
      res.apiError(422, 'VALIDATION_ERROR', 'activeOpticalConfigId must reference an optical configuration on this telescope');
      return;
    }
  }
  // A changed USB path is paired with the drive it now points at, as when a USB connection is saved on its own.
  const before = getProfileById(id);
  const nextUsbPath = before && (updates.connectionType ?? before.connectionType) === 'local' ? (updates.localPath ?? before.localPath) : '';
  const pairing = before && nextUsbPath && nextUsbPath !== before.localPath
    ? await bindProfileToDrive({ ...before, kind: updates.kind ?? before.kind }, nextUsbPath, { replace: req.body?.replaceDrive === true })
    : null;
  if (before && pairing?.status === 'conflict') {
    res.apiError(409, conflictCode(pairing), conflictMessage(before.name, pairing));
    return;
  }
  const updated = updateProfile(id, updates);
  if (updated) {
    forgetTelescopeRuntime(id, [before?.hostname, updated.hostname]);
    clearImportError(id);
    res.apiSuccess({ ...updated, password: updated.password ? MASKED_PASSWORD : '', pairing });
  } else {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
  }
});

// Delete a telescope profile
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const profile = getProfileById(id);
  const deleted = deleteProfile(id);
  if (deleted) {
    forgetTelescopeRuntime(id, [profile?.hostname]);
    deleteTelescopePhoto(id);
    logEvent({
      category: 'telescope',
      event: 'removed',
      level: 'warning',
      message: `Removed telescope "${profile?.name ?? id}".`,
      userId: req.userId,
      username: req.username,
      ip: req.ip ?? req.socket.remoteAddress,
      metadata: { telescopeId: id, name: profile?.name ?? null },
    });
    res.apiSuccess({ deleted: true });
  } else {
    res.apiError(400, 'DELETE_FAILED', 'Cannot delete the only telescope profile');
  }
});

// Archive a telescope profile — keeps it for historical session attribution
// but excludes it from auto-import and active pickers. Idempotent on already-
// archived profiles, refused when this is the last unarchived profile.
router.post('/:id/archive', requireAdmin, (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const profile = getProfileById(id);
  const result = archiveProfile(id);
  if (result === 'not_found') {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  logEvent({
    category: 'telescope',
    event: 'archived',
    message: `Archived telescope "${profile?.name ?? id}".`,
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
    metadata: { telescopeId: id, name: profile?.name ?? null },
  });
  res.apiSuccess({ archived: true });
});

// Unarchive — restore an archived profile to active status. Idempotent.
router.post('/:id/unarchive', requireAdmin, (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const profile = getProfileById(id);
  const ok = unarchiveProfile(id);
  if (!ok) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return;
  }
  logEvent({
    category: 'telescope',
    event: 'unarchived',
    message: `Unarchived telescope "${profile?.name ?? id}".`,
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
    metadata: { telescopeId: id, name: profile?.name ?? null },
  });
  res.apiSuccess({ unarchived: true });
});

// Bulk reassign every session from this telescope to another. Used when
// replacing hardware so historical observations re-sync against the new
// scope. Same-id is a 400. Target must exist.
router.post('/:id/reassign-all', requireAdmin, (req: Request, res: Response) => {
  const parsed = ReassignBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const fromId = typeof req.params.id === 'string' ? req.params.id : '';
  const { toTelescopeId: toId } = parsed.data;
  if (fromId === toId) {
    res.apiError(400, 'SAME_TARGET', 'Source and destination telescopes must differ');
    return;
  }
  if (!getProfileById(fromId)) {
    res.apiError(404, 'SOURCE_NOT_FOUND', 'Source telescope not found');
    return;
  }
  if (!getProfileById(toId)) {
    res.apiError(404, 'TARGET_NOT_FOUND', 'Target telescope not found');
    return;
  }
  const result = reassignAllSessionsTelescope(fromId, toId);
  res.apiSuccess(result);
});

// ─── Online status ───────────────────────────────────────────────────

interface StatusCache {
  online: boolean;
  latencyMs: number | null;
  checkedAt: number;
  consecutiveFailures: number;
}

// Per-hostname cache so probes for different telescopes don't trample each
// other (the old single-slot cache reset whenever the active scope changed).
const statusCacheByHost = new Map<string, StatusCache>();
const STATUS_TTL        = 30_000; // re-probe interval when healthy
const FAILURE_RETRY_MS  =  5_000; // re-probe sooner after a failure
const OFFLINE_THRESHOLD =      3; // consecutive failures before flipping offline

function applyHysteresis(succeeded: boolean, latencyMs: number | null, cached: StatusCache | undefined): StatusCache {
  const prevFailures = cached?.consecutiveFailures ?? 0;
  const consecutiveFailures = succeeded ? 0 : prevFailures + 1;
  // Stay online until we've seen OFFLINE_THRESHOLD consecutive failures.
  // A scope that has never been seen online goes offline immediately on failure.
  const wasOnline = cached?.online ?? false;
  const online = succeeded || (wasOnline && consecutiveFailures < OFFLINE_THRESHOLD);
  return { online, latencyMs, checkedAt: Date.now(), consecutiveFailures };
}

// How long a recorded real-op failure keeps overriding a TCP-reachable host.
// Long enough that a host that answers on 445 but can't actually serve its
// share stays flagged, short enough that it recovers once a real op succeeds
// (which overwrites the health) or the failure ages out.
const OP_HEALTH_FRESH_MS = 5 * 60_000;

/** Fold the last real-SMB-op outcome into a TCP-derived status. TCP-445 only
 *  proves the host answers; if the most recent real op against it failed
 *  recently, the share isn't actually usable, so it should not read as online.
 *  Never upgrades an offline TCP result — only downgrades a would-be-online one. */
function foldSmbOpHealth(status: StatusCache, hostname: string): StatusCache {
  if (!status.online) return status;
  const health = getSmbOpHealth(hostname);
  if (!health || health.ok) return status;
  if (Date.now() - health.checkedAt > OP_HEALTH_FRESH_MS) return status;
  return { ...status, online: false };
}

// A probe in progress, keyed the same as statusCacheByHost. Overlapping status
// polls (the SPA polls on a 30s timer from every open tab, plus /status and
// /status/all hit the same hosts) would otherwise each start their own probe
// while the first is still running against a slow/dead host.
const inFlightProbes = new Map<string, Promise<StatusCache>>();

async function probeWithCache(hostname: string, port = SMB_PORT): Promise<StatusCache> {
  // Cache per (host, port): the same address can legitimately answer on one
  // port and not the other, and a Dwarf never answers on 445 at all.
  const cacheKey = port === SMB_PORT ? hostname : `${hostname}:${port}`;
  const cached = statusCacheByHost.get(cacheKey);
  const ttl = cached && cached.consecutiveFailures > 0 ? FAILURE_RETRY_MS : STATUS_TTL;
  if (cached && Date.now() - cached.checkedAt < ttl) return foldSmbOpHealth(cached, hostname);

  const existing = inFlightProbes.get(cacheKey);
  if (existing) return existing;

  const work = (async () => {
    const latencyMs = await tcpProbe(hostname, port);
    const fresh = applyHysteresis(latencyMs !== null, latencyMs, cached);
    statusCacheByHost.set(cacheKey, fresh);
    return foldSmbOpHealth(fresh, hostname);
  })().finally(() => inFlightProbes.delete(cacheKey));

  inFlightProbes.set(cacheKey, work);
  return work;
}

/**
 * "Is this USB drive currently mounted?" probe for connectionType=local
 * telescopes (Dwarf USB). A successful `fs.stat` on the configured `localPath`
 * means the volume is plugged in and readable. Latency is the stat duration —
 * not as meaningful as a TCP RTT, but useful as a signal that the disk is
 * responsive vs spinning up.
 */
async function probeLocalPath(localPath: string): Promise<StatusCache> {
  const cacheKey = `local:${localPath}`;
  const cached = statusCacheByHost.get(cacheKey);
  const ttl = cached && cached.consecutiveFailures > 0 ? FAILURE_RETRY_MS : STATUS_TTL;
  if (cached && Date.now() - cached.checkedAt < ttl) return cached;
  const start = Date.now();
  let succeeded = false;
  let latencyMs: number | null = null;
  try {
    const st = await fs.stat(localPath);
    succeeded = st.isDirectory();
    if (succeeded) latencyMs = Date.now() - start;
  } catch {
    succeeded = false;
  }
  const fresh = applyHysteresis(succeeded, latencyMs, cached);
  statusCacheByHost.set(cacheKey, fresh);
  return fresh;
}

/** Probe a profile using whichever transport it's configured for. */
async function probeProfile(profile: TelescopeProfile): Promise<StatusCache> {
  if (profile.connectionType === 'local') {
    const localPath = profile.localPath?.trim();
    if (!localPath) {
      return { online: false, latencyMs: null, checkedAt: Date.now(), consecutiveFailures: 0 };
    }
    return probeLocalPath(localPath);
  }
  const hostname = profile.hostname?.trim();
  if (!hostname) {
    return { online: false, latencyMs: null, checkedAt: Date.now(), consecutiveFailures: 0 };
  }
  // A Dwarf on FTP never answers on 445, so probing the SMB port would report
  // every one of them offline. The address may also carry a `:port` suffix.
  if (profile.connectionType === 'ftp') {
    const { host, port } = parseFtpHost(hostname);
    return probeWithCache(host, port);
  }
  return probeWithCache(hostname, SMB_PORT);
}

// GET /api/v1/telescopes/status — any-telescope summary used by legacy callers
// (StorageDashboard, ObservationDetail). Returns online:true if any ACTIVE
// (non-archived) scope is reachable. Archived profiles are skipped to match
// /status/all behavior.
router.get('/status', async (_req: Request, res: Response) => {
  const profiles = getAllProfiles().filter(p => p.archivedAt === null);
  if (profiles.length === 0) {
    res.apiSuccess({ configured: false, hostname: '', online: false, latencyMs: null, checkedAt: null });
    return;
  }
  // Probe every configured profile via its own transport (SMB hostname or
  // local-fs path). A USB-only Dwarf has no hostname but is still online
  // when its mount point is present — the old code returned offline for it.
  const configurable = profiles.filter(p =>
    p.connectionType === 'local' ? p.localPath?.trim() : p.hostname?.trim(),
  );
  const probes = await Promise.all(configurable.map(probeProfile));
  const anyOnline = probes.some(s => s.online);
  const best = probes.find(s => s.online) ?? probes[0];
  res.apiSuccess({
    configured: configurable.length > 0,
    hostname: profiles[0]?.hostname?.trim() || '',
    online: anyOnline,
    latencyMs: best?.latencyMs ?? null,
    checkedAt: best ? new Date(best.checkedAt).toISOString() : null,
  });
});

/** One row of GET /status/all. Declared once so the not-configured early
 *  return and the probed result are checked against the same shape. The
 *  annotation is what makes `checkedAt: null` legal in the first branch —
 *  it used to need a widening `as string | null` assertion, which would have
 *  gone on compiling if the two branches ever drifted apart. */
interface TelescopeStatusEntry {
  id: string;
  name: string;
  color: string;
  kind: TelescopeKind;
  hostname: string;
  configured: boolean;
  online: boolean;
  latencyMs: number | null;
  checkedAt: string | null;
  transportKind: TransportKind;
}

// GET /api/v1/telescopes/status/all — every ACTIVE telescope, probed in parallel.
// Archived profiles are excluded so the header status pill ("1/3 online") only
// counts scopes the user actually expects to see online. To list archived ones
// the settings page hits GET /telescopes which doesn't filter.
router.get('/status/all', async (_req: Request, res: Response) => {
  // Throttled, and a no-op when no telescope uses USB: keeps "which drive is whose" current for the pills below.
  await refreshDriveBindings();
  const profiles = getAllProfiles().filter(p => p.archivedAt === null);
  const probes = await Promise.all(profiles.map(async (p): Promise<TelescopeStatusEntry> => {
    // Under multi-transport, probe whichever transport the import pipeline
    // would actually use. selectActiveTransport returns the USB transport
    // when the mount is present, else the configured SMB one. When that
    // returns null, fall back to the legacy mirror columns so older clients
    // and untransported profiles still report sensibly.
    const active = selectActiveTransport(p.id);
    const transportKind: TransportKind = active?.kind ?? p.connectionType;
    const hostname = active?.hostname?.trim() ?? p.hostname?.trim() ?? '';
    const localPath = active?.localPath?.trim() ?? p.localPath?.trim() ?? '';
    const configured = transportKind === 'local' ? !!localPath : !!hostname;
    // Nothing usable, and the only drive in sight is another telescope's: an import would refuse it, so this one is not online.
    if (!active && configured && driveBlocksForProfile(p.id).length > 0) {
      return {
        id: p.id, name: p.name, color: p.color, kind: p.kind, hostname: hostname || localPath,
        configured: true, online: false, latencyMs: null, checkedAt: new Date().toISOString(), transportKind,
      };
    }
    if (!configured) {
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        kind: p.kind,
        hostname,
        configured: false,
        online: false,
        latencyMs: null,
        checkedAt: null,
        transportKind,
      };
    }
    const status = await probeProfile({
      ...p,
      connectionType: transportKind,
      hostname,
      localPath,
    });
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      kind: p.kind,
      hostname: hostname || localPath,
      configured: true,
      online: status.online,
      latencyMs: status.latencyMs,
      checkedAt: new Date(status.checkedAt).toISOString(),
      transportKind,
    };
  }));
  res.apiSuccess(probes);
});

// Test an arbitrary connection — used by the Add/Edit modal so the user can
// verify credentials *before* saving. Takes connection params directly rather
// than reading from the active/stored profile, so it works equally well for
// brand-new profiles and for unsaved edits to existing ones.
router.post('/test-connection', requireAdmin, async (req: Request, res: Response) => {
  const parsed = TestConnectionBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const hostname = parsed.data.hostname?.trim() ?? '';
  const shareName = parsed.data.shareName?.trim() ?? '';
  const username = parsed.data.username?.trim() ?? '';
  const kind: TelescopeKind = parsed.data.kind ?? 'other';
  const connectionType = parsed.data.connectionType ?? 'smb';

  // Resolve the password. The UI sends '••••••••' when the user is editing a
  // saved transport without retouching the field — testing with that literal
  // string would authenticate as the wrong password.
  //
  // The stored password is substituted ONLY when every connection parameter in
  // the request matches the named transport's own values. Without that check a
  // caller could pass a real transportId but swap in their own hostname and
  // have smbclient send that transport's password to a server they control
  // (an NTLM/credential capture). Anyone testing a genuinely different target
  // must supply the password themselves; the mask degrades to empty otherwise.
  let password = parsed.data.password ?? '';
  if (password === MASKED_PASSWORD) {
    const { profileId, transportId } = parsed.data;
    const stored = profileId && transportId ? getTransportById(transportId) : null;
    const matchesStoredTarget =
      stored != null
      && !stored.decryptFailed
      && stored.profileId === profileId
      && stored.kind === connectionType
      && stored.hostname.trim().toLowerCase() === hostname.toLowerCase()
      && (stored.shareName ?? '').trim() === shareName
      && (stored.username ?? '').trim() === username;
    password = matchesStoredTarget && stored ? stored.password : '';
  }

  if (!hostname) {
    res.apiSuccess({ connected: false, error: 'Hostname is required' });
    return;
  }

  // FTP (Dwarf): no share name, no credentials in the normal case. Report the
  // detected storage root back so the user can see which layout was found.
  if (connectionType === 'ftp') {
    log.info({ hostname, kind }, '[ftp] test-connection attempt');
    try {
      const { entries, remoteRoot } = await ftpTestConnection(
        { hostname, username, password },
        getWalkerConfig(kind).basePath,
      );
      const objectCount = entries.filter(e => e.type === 'dir').length;
      log.info({ hostname, remoteRoot, objectCount }, '[ftp] test-connection ok');
      res.apiSuccess({ connected: true, objectCount, remoteRoot: remoteRoot || '/' });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Connection failed';
      log.warn({ hostname, error: message }, '[ftp] test-connection failed: %s', message);
      res.apiSuccess({ connected: false, error: message });
    }
    return;
  }

  if (!shareName) {
    res.apiSuccess({ connected: false, error: 'Share name is required' });
    return;
  }

  // Validate the share field before probing. Otherwise a full smb:// URL (the
  // most common way this field gets filled in wrong) reaches the reachability
  // preflight first and comes back as "not reachable on the network", pointing
  // the user at their IP when the share is what needs fixing.
  try {
    parseShareName(shareName);
  } catch (err: unknown) {
    res.apiSuccess({ connected: false, error: err instanceof Error ? err.message : 'Invalid share name' });
    return;
  }

  const walker = getWalkerConfig(kind);
  log.info({ hostname, shareName, username: username || 'guest', kind }, '[smb] test-connection attempt');
  try {
    const entries = await smbListDir(walker.basePath, {
      // kind is passed so an unreachable host is reported as "the server" for a
      // custom SMB share and "the telescope" for a real one. Without it this
      // ad-hoc profile falls back to telescope wording, which is what made a
      // mistyped NAS address report a missing telescope.
      kind, hostname, shareName, username: username || 'guest', password,
    });
    const objectCount = entries.filter(e => e.type === 'dir' && isObjectFolder(e.name)).length;
    log.info({ hostname, shareName, objectCount }, '[smb] test-connection ok');
    res.apiSuccess({ connected: true, objectCount });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Connection failed';
    log.warn({ hostname, shareName, error: message }, '[smb] test-connection failed: %s', message);
    res.apiSuccess({ connected: false, error: message });
  }
});

export { router as telescopesRouter };
