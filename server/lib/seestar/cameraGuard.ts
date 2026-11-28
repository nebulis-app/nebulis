import { ControlError } from './controlTypes.js';

/**
 * The camera does one thing at a time: autofocus, polar alignment and the telescope's own imaging all expose with it, and an exposure
 * started while another is running fails both. A job claims it for as long as it needs it; a second claim is refused with the owner's name.
 */
const owners = new Map<string, string>();

export type CameraOwner = 'autofocus' | 'polar alignment' | 'telescope imaging';

/** Who has the camera, or null. */
export function cameraOwner(id: string): CameraOwner | null {
  return (owners.get(id) as CameraOwner | undefined) ?? null;
}

/** Takes the camera, or throws a 409 naming who has it. Returns the function that gives it back (safe to call twice). */
export function claimCamera(id: string, owner: CameraOwner): () => void {
  const current = owners.get(id);
  if (current !== undefined) {
    throw new ControlError(409, 'CAMERA_BUSY', `The camera is in use by ${current}. Wait for it to finish, or stop it first.`);
  }
  owners.set(id, owner);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (owners.get(id) === owner) owners.delete(id);
  };
}

/** For tests. */
export function resetCameraClaims(): void {
  owners.clear();
}
