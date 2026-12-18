/**
 * Asks the public address what the internet would get: do share pages answer,
 * and does the app answer too. It catches a proxy that rewrites the name, which
 * would quietly undo the limit.
 */
import { SHARE_CSS } from './assets.js';

const TIMEOUT_MS = 6000;

export interface PublicAddressCheck {
  sharePages: boolean;
  appReachable: boolean;
}

export async function checkPublicAddress(publicUrl: string): Promise<PublicAddressCheck> {
  const get = (path: string) => fetch(`${publicUrl}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
    .then(async res => ({ status: res.status, body: await res.text() }))
    .catch(() => null);
  const [css, health] = await Promise.all([get('/s/_app/app.css'), get('/api/v1/health')]);
  return {
    sharePages: css?.status === 200 && css.body === SHARE_CSS,
    appReachable: health?.status === 200 && health.body.trimStart().startsWith('{'),
  };
}
