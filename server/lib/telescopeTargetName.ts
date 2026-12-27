/**
 * A target's name as it is sent to a telescope. Seestar and DWARF both file a target in a folder of its name, so a comet's
 * slash ("C/2025 R3") and anything else a folder cannot hold becomes a dash.
 */
export const telescopeTargetName = (name: string): string => name.replace(/[\\/:*?"<>|]/g, '-');
