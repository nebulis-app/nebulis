import { connectionKeyStatus } from '../connectionKey.js';

/** True once the Seestar app's connection key has been imported. The telescope's own channel needs it on modern firmware. */
export const hasConnectionKey = (): boolean => connectionKeyStatus().present;
