export type InstallState = 'idle' | 'installing' | 'unanswered';

/** What the Install button shows. `queuedHere` is this page's own successful request. */
export function installState(
  status: { applyRequested: boolean; applyUnanswered: boolean },
  queuedHere: boolean,
): InstallState {
  if (status.applyRequested && status.applyUnanswered) return 'unanswered';
  return status.applyRequested || queuedHere ? 'installing' : 'idle';
}

/** Windows downloads the installer ahead of time; the Mac app downloads only when asked. */
export function autoUpdateDescriptionKey(platform: string | null | undefined) {
  return platform?.startsWith('mac')
    ? 'softwareUpdate.autoUpdate.descriptionMac' as const
    : 'softwareUpdate.autoUpdate.description' as const;
}
