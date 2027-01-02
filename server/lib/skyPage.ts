/**
 * Headers for the locally served Stellarium page. The page is framed with `sandbox="allow-scripts"` and no `allow-same-origin`, so
 * its document has an opaque origin: its own assets are cross-origin and the app's normal `'self'` CSP no longer matches them. These
 * headers allow the assets explicitly and leave the page unable to read the app's storage or token.
 *
 * The policy repeats the frame's sandbox, so the page is just as isolated when someone opens its address straight in a tab.
 */
import type { Request } from 'express';

export function skyPageHeaders(req: Request): Record<string, string> {
  const origin = `${req.protocol}://${req.get('host')}`;
  return {
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Content-Security-Policy': [
      'sandbox allow-scripts',
      "default-src 'none'",
      `script-src ${origin} 'wasm-unsafe-eval'`,
      `style-src ${origin} 'unsafe-inline' https://fonts.googleapis.com`,
      `font-src ${origin} https://fonts.gstatic.com`,
      `img-src ${origin} data:`,
      `connect-src ${origin}`,
      `worker-src ${origin} blob:`,
      "base-uri 'none'",
    ].join('; '),
  };
}
