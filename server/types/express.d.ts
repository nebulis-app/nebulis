import type { UserRole } from '../lib/types/userRole.js';

declare global {
  namespace Express {
    interface Request {
      id: string;
      userId?: string;
      username?: string;
      userRole?: UserRole;
      /** True when the request authenticated with a personal API key (neb-…) rather than a sign-in token. */
      viaApiKey?: boolean;
      /** True when the request authenticated with a paired-device token (a JWT carrying a `jti`). */
      viaDeviceToken?: boolean;
      /** Set when the request authenticated with a plugin's key (nebp-…): no user, no role, only the scope that let it in. */
      plugin?: { id: string; name: string; scopes: string[]; scope: string };
      /** Upload-route diagnostics, set by the upload-temp handler and read by
       *  the global error handler for truncated-upload logging. Undefined on
       *  every other route — harmless. */
      __uploadStart?: number;
      /** Name of a photo the upload filter left out because of its type, for the route to refuse. */
      __refusedImage?: string;
      __bytesReceived?: number;
    }
  }
}
