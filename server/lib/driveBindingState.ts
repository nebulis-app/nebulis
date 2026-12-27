/**
 * Which mounted drive belongs to which USB transport right now.
 *
 * A telescope's USB connection is saved as a folder path, but a path is not an identity: with two telescopes plugged
 * in, the OS hands out `/Volumes/SEESTAR` and `/Volumes/SEESTAR 1` (or drive letters) in plug-in order. The scan in
 * `driveBindings.ts` reads each drive's `.nebulis.dat` and records the answer here, so the synchronous
 * `selectActiveTransport` can use it without doing any I/O. Kept apart from the scan so `telescopeTransports.ts` can
 * read it without an import cycle (the scan needs the profiles, which need the transports).
 */

/** A drive at a transport's saved path that is not this telescope's: a different telescope's, or no telescope's at all. */
export interface DriveBlock {
  transportId: string;
  profileId: string;
  /** The saved path the wrong drive is sitting at. */
  path: string;
  /** The ID found on that drive. Null on an unmarked drive of another kind of telescope. */
  foundDeviceId: string | null;
  /** Set when the drive's folders are another family's, such as a DWARF drive where a Seestar's is expected. */
  looksLike: string | null;
  /** The drive has no telescope's folders, such as a blank memory card. It counts as nothing being plugged in. */
  empty: boolean;
  /** The telescope that owns it, when Nebulis knows one. */
  ownerName: string | null;
}

let remapped = new Map<string, string>();
let blocked = new Map<string, DriveBlock>();

/** A refused drive that no telescope owns, so the person can say it is this one's. */
export interface DriveMismatch {
  profileId: string;
  transportId: string;
  /** The saved USB path the drive is sitting at. */
  path: string;
}

export function setDriveBindings(next: { remapped: Map<string, string>; blocked: Map<string, DriveBlock> }): void {
  remapped = next.remapped;
  blocked = next.blocked;
}

/** Where this telescope's own drive currently is, when that differs from the saved path. */
export function remappedPathFor(transportId: string): string | null {
  return remapped.get(transportId) ?? null;
}

/** Whether a person may say this drive is the telescope's: it carries an ID nobody owns, and its folders fit. */
export function isClaimable(b: Pick<DriveBlock, 'ownerName' | 'looksLike' | 'empty'>): boolean {
  return !b.ownerName && !b.looksLike && !b.empty;
}

/** Set when the drive at the saved path is not this telescope's. */
export function driveBlockFor(transportId: string): DriveBlock | null {
  return blocked.get(transportId) ?? null;
}

export function driveBlocksForProfile(profileId: string): DriveBlock[] {
  return [...blocked.values()].filter(b => b.profileId === profileId);
}

/** For tests. */
export function resetDriveBindings(): void {
  remapped = new Map();
  blocked = new Map();
}
