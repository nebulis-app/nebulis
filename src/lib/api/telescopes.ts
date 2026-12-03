import type { TelescopeKind } from '../telescopePresets';
export type { TelescopeKind };
import { fetchJSON, BASE, authHeaders, errorMessage } from './client';

/** The string the API returns in place of a stored password. The UI shows it in
 *  the password field and sends it back unchanged when the user does not retype
 *  the password; the server reads it as "keep the stored value". */
export const MASKED_PASSWORD = '••••••••';

interface TelescopeStatus {
  configured: boolean;
  hostname: string;
  online: boolean;
  latencyMs: number | null;
  checkedAt: string | null;
}
export const getTelescopeStatus = () => fetchJSON<TelescopeStatus>('/telescopes/status');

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
  /** Which transport this probe is targeting right now. Local mount present
   *  beats FTP/SMB; mirrors the import pipeline's selectActiveTransport. */
  transportKind: ConnectionType;
}
export const getAllTelescopeStatus = () =>
  fetchJSON<TelescopeStatusEntry[]>('/telescopes/status/all');

// ─── Telescope profiles (multi-telescope support) ───────────────────────

/** SMB = LAN share (SeeStar). Local = filesystem path (USB mount).
 *  FTP = anonymous FTP over Wi-Fi, the only network interface a Dwarf has.
 *  Keep in sync with TRANSPORT_KINDS in server/lib/telescopeTransports.ts. */
export const CONNECTION_TYPES = ['smb', 'local', 'ftp'] as const;
export type ConnectionType = (typeof CONNECTION_TYPES)[number];

export interface TelescopeProfile {
  id: string;
  name: string;
  model: string;
  hostname: string;
  shareName: string;
  username: string;
  password: string;          // masked as "••••••••" on responses
  createdAt: string;
  kind: TelescopeKind;
  color: string;             // hex, e.g. '#3b82f6'
  autoImportEnabled: boolean;
  autoImportInterval: number;
  archivedAt: number | null;
  sessionCount?: number;
  /** SMB share (SeeStar), FTP over Wi-Fi (Dwarf), or a local filesystem path
   *  (USB). Mirrors the active transport at creation time; the import pipeline
   *  reads transports for live truth. */
  connectionType: ConnectionType;
  /** Absolute filesystem path when connectionType === 'local'. */
  localPath: string;
  /** UUID identifying the physical device, read from `.nebulis.dat` on first
   *  successful connection. Null until paired. */
  deviceId: string | null;
  /** All transports for this profile (one profile, N transports). Populated
   *  by GET /telescopes. */
  transports: TelescopeTransport[];
  /** ID of the transport the import pipeline would use right now (local
   *  mount wins over SMB). Null when no transport is reachable. */
  activeTransportId: string | null;
  /** Per-telescope file-type filters. The import pipeline reads these (not
   *  the legacy global appSettings.import* fields) to decide what to pull
   *  off a given device. */
  importJpg: boolean;
  importFits: boolean;
  importThumbnails: boolean;
  importSubFrames: boolean;
  importVideos: boolean;
  /** Also keep files Nebulis has no use for, so this telescope's folder can be
   *  a complete copy of the device. Does not override the per-type toggles. */
  archiveAllFiles: boolean;
  /** Copy the device's calibration frames (SeeStar darklibrary, Dwarf
   *  CALI_FRAME, ASIAIR Dark/Flat/Bias) into the calibration library on every
   *  sync. On by default. */
  syncCalibrationFrames: boolean;
  /** When true (default), the importer reads/writes `.nebulis.dat` on the
   *  device's storage root so the same physical telescope reached over SMB
   *  and USB resolves to one logical device. Power users can disable it. */
  trackDeviceIdentity: boolean;
  /** transports[].id to force, overriding the automatic local > ftp > smb
   *  selection. Null means "Auto". */
  pinnedTransportId: string | null;
  /** All optical configurations saved for this profile (Settings →
   *  Telescopes → Edit), for kinds with no known fixed field of view
   *  (`other`, `asiair`) — e.g. "Native" and "0.8x Reducer" on the same OTA.
   *  Populated by GET /telescopes. Ignored for kinds with a known
   *  FOV_PROFILES entry. See `src/lib/telescopeFov.ts`'s `resolveFov`. */
  opticalConfigs: TelescopeOpticalConfig[];
  /** opticalConfigs[].id currently "mounted" — a plain user choice, since
   *  nothing can auto-detect which optical train is physically attached.
   *  Null means "use the oldest config" (or a generic fallback with none). */
  activeOpticalConfigId: string | null;
  /** Changes whenever the owner's picture of this telescope does; null when it has none. */
  photoVersion?: number | null;
  /** What a custom rig (`other`, `asiair`) shoots with, for the suggested integration goals. A
   *  smart telescope has none: it is a color camera. */
  rig?: TelescopeRig;
  /** Filter names this telescope has really shot through, most used first, read from its own frames. */
  usedFilters?: string[];
}

export interface TelescopeRig {
  /** Null until the owner says; the suggestion then asks. */
  sensorType: 'color' | 'mono' | null;
  /** Filter names as the owner calls them, e.g. "Ha", "L-eXtreme". */
  filters: string[];
  /** What the rig rides on, for the planner's meridian flip. Null until the owner says. */
  mount?: 'equatorial' | 'altaz' | null;
  /** Minutes lost at the flip; null reads as 10. */
  flipPauseMinutes?: number | null;
}

/** One named optical setup on a telescope profile — e.g. "Native" vs. "0.8x
 *  Reducer" on the same OTA. Only meaningful for `other`/`asiair` kinds. */
export interface TelescopeOpticalConfig {
  id: string;
  profileId: string;
  name: string;
  focalLengthMm: number;
  sensorWidthMm: number;
  sensorHeightMm: number;
  /** Pixel pitch in microns. Optional — only drives the arcsec/pixel readout. */
  pixelSizeUm: number | null;
  createdAt: string;
  /** What the train is made of, as gear (src/lib/api/gear.ts). Each optional. */
  scopeGearId: string | null;
  reducerGearId: string | null;
  cameraGearId: string | null;
  /** The name the camera writes in its FITS (INSTRUME). */
  cameraMatch: string | null;
  /** Each filter, linked to the name the frames give it ("H", "OIII"). */
  filters: OpticalConfigFilter[];
}

export interface OpticalConfigFilter {
  gearId: string;
  match: string;
}

/** The cameras and filters a telescope's frames name (server/lib/library/seenGear.ts). */
export interface SeenGear {
  cameras: { name: string; focalMm: number | null; nights: number }[];
  filters: { name: string; frames: number }[];
}

export const getSeenGear = (profileId: string) =>
  fetchJSON<SeenGear>(`/telescopes/${encodeURIComponent(profileId)}/seen-gear`);

/** One way to reach a telescope. A profile can have several (e.g. one Seestar
 *  configured over both SMB and USB) — the import pipeline picks the active
 *  one at run time. */
export interface TelescopeTransport {
  id: string;
  profileId: string;
  kind: ConnectionType;
  priority: number;
  hostname: string;
  shareName: string;
  username: string;
  password: string;          // masked as "••••••••" on responses
  localPath: string;
  lastSeenAt: number | null;
  createdAt: string;
}

export interface DetectedDrive {
  mountPath: string;
  volumeName: string;
  looksLikeSeestar: boolean;
  looksLikeDwarf: boolean;
  looksLikeAsiair: boolean;
  /** Set when the ASIAIR tree sits under an `ASIAir/` folder rather than at the
   *  volume root, so a local transport can be pointed at the right directory. */
  asiairSubPath?: string;
  detectedDwarfModel?: 'dwarf-2' | 'dwarf-3' | 'dwarf-mini';
  alreadyKnownDeviceId: string | null;
  alreadyKnownProfileId: string | null;
  alreadyKnownProfileName: string | null;
  /** Volume size in bytes; both 0 when the server could not read it. */
  totalBytes: number;
  freeBytes: number;
  /** False when Nebulis cannot write to the drive, so it cannot be marked with a device ID. */
  writable: boolean;
  /** Seestar volumes: how many object folders `MyWorks/` holds and when the newest changed (ISO). */
  objectFolders?: number;
  newestActivity?: string | null;
}

interface DwarfMount {
  path: string;
  label: string;
  detectedModel?: DetectedDrive['detectedDwarfModel'];
}

/** Detected Dwarf USB volumes currently mounted on the server host. */
export const listDwarfMounts = () =>
  fetchJSON<{ mounts: DwarfMount[] }>('/telescopes/dwarf-mounts');

// connectionType and localPath are optional on create — server defaults them to
// 'smb' and '' respectively when omitted, which is what every SeeStar caller
// (OnboardingModal, legacy code) wants. deviceId and transports are
// server-controlled: deviceId is stamped from `.nebulis.dat` on first
// connect, transports is populated by the response. The per-telescope import
// toggles also fall back to server defaults (JPG + thumbnails on, others off)
// so callers can stay terse.
type TelescopeCreateInput =
  Omit<
    TelescopeProfile,
    | 'id' | 'createdAt' | 'archivedAt' | 'connectionType' | 'localPath'
    | 'deviceId' | 'transports' | 'activeTransportId' | 'pinnedTransportId'
    | 'importJpg' | 'importFits' | 'importThumbnails' | 'importSubFrames' | 'importVideos'
    | 'archiveAllFiles'
    | 'syncCalibrationFrames'
    | 'trackDeviceIdentity'
    | 'opticalConfigs' | 'activeOpticalConfigId' | 'rig' | 'usedFilters'
  >
  & {
    connectionType?: ConnectionType;
    localPath?: string;
    importJpg?: boolean;
    importFits?: boolean;
    importThumbnails?: boolean;
    importSubFrames?: boolean;
    importVideos?: boolean;
    archiveAllFiles?: boolean;
    syncCalibrationFrames?: boolean;
    trackDeviceIdentity?: boolean;
  };
interface TelescopeUpdateInput extends Partial<Omit<TelescopeProfile, 'id' | 'createdAt'>> {}

/** List all telescope profiles. Returned passwords are masked. */
export const listTelescopes = () =>
  fetchJSON<TelescopeProfile[]>('/telescopes');

/** Create a new telescope profile. `archivedAt` is server-controlled and
 *  always starts NULL — callers don't supply it. */
export const createTelescope = (
  data: TelescopeCreateInput,
) =>
  fetchJSON<TelescopeProfile>('/telescopes', {
    method: 'POST',
    body: JSON.stringify(data),
  });

/** Update an existing profile. Pass the masked password back unchanged to keep it. */
export const updateTelescope = (
  id: string,
  data: TelescopeUpdateInput,
) =>
  fetchJSON<TelescopeProfile>(`/telescopes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });

export const deleteTelescope = (id: string) =>
  fetchJSON<{ deleted: boolean }>(`/telescopes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });

/** Mark a profile as archived. Server refuses to archive the last active one. */
export const archiveTelescope = (id: string) =>
  fetchJSON<{ archived: boolean }>(`/telescopes/${encodeURIComponent(id)}/archive`, {
    method: 'POST',
  });

/** Restore an archived profile. */
export const unarchiveTelescope = (id: string) =>
  fetchJSON<{ unarchived: boolean }>(`/telescopes/${encodeURIComponent(id)}/unarchive`, {
    method: 'POST',
  });

/** Move every session from this telescope onto another. Used when replacing
 *  hardware so historical observations re-sync against the new scope. */
export const reassignTelescopeSessions = (fromId: string, toTelescopeId: string) =>
  fetchJSON<{ sessionsUpdated: number; objectsUpdated: number }>(
    `/telescopes/${encodeURIComponent(fromId)}/reassign-all`,
    { method: 'POST', body: JSON.stringify({ toTelescopeId }) },
  );

/** Probe a telescope's SMB share or FTP server with arbitrary credentials.
 *  Used by the Add/Edit modal to test before saving — does not read from the
 *  stored profile, so it works for both brand-new and unsaved-edit cases.
 *  `connectionType` defaults to 'smb' server-side when omitted. For FTP the
 *  response also carries the auto-detected storage root. */
export const testTelescopeConnection = (
  data: {
    kind: TelescopeKind;
    hostname: string;
    shareName: string;
    username: string;
    password: string;
    connectionType?: ConnectionType;
    /** When editing a saved transport, pass both ids so the server can fall
     *  back to the stored password if the field still holds the "••••••••"
     *  mask. Omit for the brand-new / pre-save case. */
    profileId?: string;
    transportId?: string;
  },
) =>
  fetchJSON<{ connected: boolean; objectCount?: number; error?: string; remoteRoot?: string }>(
    '/telescopes/test-connection',
    { method: 'POST', body: JSON.stringify(data) },
  );

/** Detected mounted drives (Seestar or Dwarf), each annotated with whether
 *  the volume is already paired to a known profile. */
export const listDetectedDrives = () =>
  fetchJSON<{ drives: DetectedDrive[] }>('/telescopes/drives');

interface ProbeIdentityInput {
  transport: {
    kind: ConnectionType;
    hostname?: string;
    shareName?: string;
    username?: string;
    password?: string;
    localPath?: string;
  };
  model?: string;
  /** When false the server only reads `.nebulis.dat`; it never writes one. */
  trackDeviceIdentity?: boolean;
}

interface ProbeIdentityResult {
  deviceId: string;
  alreadyKnownProfileId: string | null;
  alreadyKnownProfileName: string | null;
  wrote: boolean;
  readonly: boolean;
}

/** Probe a candidate transport for `.nebulis.dat`. Used by the AddTelescope
 *  flow to detect "this device is already paired" before profile creation. */
export const probeTransportIdentity = (data: ProbeIdentityInput) =>
  fetchJSON<ProbeIdentityResult>('/telescopes/probe-identity', {
    method: 'POST',
    body: JSON.stringify(data),
  });

export interface FoundDevice {
  host: string;
  kind: string;
  label: string;
  protocol: 'smb' | 'ftp';
  name: string | null;
}

/** Sweep the server's LAN for SeeStar / ASIAIR / Dwarf devices. Takes several seconds. */
export const scanForDevices = () =>
  fetchJSON<{ devices: FoundDevice[]; subnets: string[] }>('/telescopes/scan', { method: 'POST' });

/** What happened when a USB drive was paired with a telescope on save. `unmarked` means the drive could not be given a
 *  device ID, so it is recognized by its path alone, as before. */
export type DrivePairing =
  | { status: 'paired'; deviceId: string; wrote: boolean }
  | { status: 'unmarked'; reason: 'read-only' | 'tracking-off' | 'missing' }
  | { status: 'conflict'; reason: 'other-telescope' | 'different-drive' | 'telescope-paired-elsewhere' };

export type SavedTransport = TelescopeTransport & { pairing: DrivePairing | null };

/** `replaceDrive` is the person confirming they swapped the telescope's drive for this one. */
type TransportInput = Partial<Omit<TelescopeTransport, 'id' | 'profileId' | 'lastSeenAt' | 'createdAt'>> & { replaceDrive?: boolean };

export const addProfileTransport = (profileId: string, data: TransportInput) =>
  fetchJSON<SavedTransport>(
    `/telescopes/${encodeURIComponent(profileId)}/transports`,
    { method: 'POST', body: JSON.stringify(data) },
  );

/** Edit an existing transport row. Pass the masked password back unchanged to keep it. */
export const updateProfileTransport = (profileId: string, transportId: string, data: TransportInput) =>
  fetchJSON<SavedTransport>(
    `/telescopes/${encodeURIComponent(profileId)}/transports/${encodeURIComponent(transportId)}`,
    { method: 'PUT', body: JSON.stringify(data) },
  );

/** Pair the telescope with the drive now at this USB connection, after Nebulis refused it as a different one. */
export const claimTransportDrive = (profileId: string, transportId: string) =>
  fetchJSON<{ pairing: unknown }>(
    `/telescopes/${encodeURIComponent(profileId)}/transports/${encodeURIComponent(transportId)}/use-drive`,
    { method: 'POST' },
  );

/** Remove a transport. The server refuses to delete a profile's last transport. */
export const deleteProfileTransport = (profileId: string, transportId: string) =>
  fetchJSON<{ deleted: boolean }>(
    `/telescopes/${encodeURIComponent(profileId)}/transports/${encodeURIComponent(transportId)}`,
    { method: 'DELETE' },
  );

// ─── Optical configurations (Framing & Mosaic FOV preview) ─────────────────
// A telescope profile with no known fixed field of view (`other`/`asiair`)
// can carry several named optical setups — e.g. "Native" and "0.8x Reducer"
// on the same OTA. Manage them from AddTelescopeModal in edit mode; pick
// which is active via updateTelescope's `activeOpticalConfigId`.

/** What a telescope gathers in a night and keeps (server/lib/trainRate.ts). */
export interface TelescopeNightRate {
  telescopeId: string;
  nights: number;
  /** Median seconds of light subs per night; null below 2 nights. */
  medianNightSec: number | null;
  reviewedFrames: number;
  /** Share of reviewed subs kept; null below 20 reviewed. */
  keptRatio: number | null;
}

export const getTelescopeNightRate = (profileId: string) =>
  fetchJSON<TelescopeNightRate>(`/telescopes/${encodeURIComponent(profileId)}/night-rate`);

export const saveTelescopeRig = (profileId: string, rig: TelescopeRig) =>
  fetchJSON<TelescopeRig>(`/telescopes/${encodeURIComponent(profileId)}/rig`, {
    method: 'PUT',
    body: JSON.stringify(rig),
  });

export type OpticalConfigInput = Omit<TelescopeOpticalConfig, 'id' | 'profileId' | 'createdAt'>;

export const addTelescopeOpticalConfig = (profileId: string, data: OpticalConfigInput) =>
  fetchJSON<TelescopeOpticalConfig>(
    `/telescopes/${encodeURIComponent(profileId)}/optical-configs`,
    { method: 'POST', body: JSON.stringify(data) },
  );

export const updateTelescopeOpticalConfig = (profileId: string, configId: string, data: Partial<OpticalConfigInput>) =>
  fetchJSON<TelescopeOpticalConfig>(
    `/telescopes/${encodeURIComponent(profileId)}/optical-configs/${encodeURIComponent(configId)}`,
    { method: 'PUT', body: JSON.stringify(data) },
  );

export const deleteTelescopeOpticalConfig = (profileId: string, configId: string) =>
  fetchJSON<{ deleted: boolean }>(
    `/telescopes/${encodeURIComponent(profileId)}/optical-configs/${encodeURIComponent(configId)}`,
    { method: 'DELETE' },
  );

/** Set which optical configuration of its telescope shot a session, or null
 *  to let the FITS focal length decide. */
export const setSessionOptics = (objectId: string, date: string, opticalConfigId: string | null) =>
  fetchJSON<{ updated: boolean; opticalConfigId: string | null }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/optics`,
    { method: 'PUT', body: JSON.stringify({ opticalConfigId }) },
  );

/** Reassign a session (objectId + date) to a different telescope. */
export const reassignSessionTelescope = (
  objectId: string,
  date: string,
  telescopeId: string,
) =>
  fetchJSON<{ updated: boolean; telescopeId: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/telescope`,
    { method: 'PUT', body: JSON.stringify({ telescopeId }) },
  );


// ─── The owner's picture of a telescope ─────────────────────────────────

/** Readable without a token, so it works as an <img> src. `version` is the profile's photoVersion, so a new picture is a new URL. */
export const telescopePhotoUrl = (id: string, version?: number | null) =>
  `${BASE}/telescopes/${encodeURIComponent(id)}/photo${version ? `?v=${version}` : ''}`;

export async function uploadTelescopePhoto(id: string, file: File): Promise<{ photoVersion: number }> {
  const form = new FormData();
  form.append('file', file, file.name);
  // fetchJSON forces a JSON content type, which would break the multipart boundary.
  const res = await fetch(`${BASE}/telescopes/${encodeURIComponent(id)}/photo`, { method: 'PUT', headers: authHeaders(), body: form });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(body, res.statusText));
  const data = (body as { data?: { photoVersion: number } }).data;
  if (!data) throw new Error('Upload response had no picture');
  return data;
}

export const deleteTelescopePhoto = (id: string) =>
  fetchJSON<{ deleted: boolean }>(`/telescopes/${encodeURIComponent(id)}/photo`, { method: 'DELETE' });
