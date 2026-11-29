/**
 * Content-Security-Policy directives, kept in a module so a test can pin the parts that matter and so the long comment in
 * `server/index.ts` does not hide them.
 *
 * - `wasm-unsafe-eval` lets the locally served Stellarium build instantiate its WebAssembly star catalog. It is not JS `eval`.
 * - `frame-src 'self'` allows exactly one frame: the sky view at `/stellarium/index.html`. It was `'none'`, which blocked the
 *   feature in every production build while dev (Vite, no CSP) hid the bug.
 * - Inline scripts are not allowed. The sky page's geolocation stub and its state bridge are external files (`nebulis-geo.js`,
 *   `nebulis-state.js`), and its old Google Analytics and jsDelivr tags are removed.
 */
export const CSP_DIRECTIVES = {
  defaultSrc: ["'self'"],
  // blob: lets the SPA spawn Web Workers; 'wasm-unsafe-eval' is for Stellarium's WebAssembly only.
  scriptSrc: ["'self'", 'blob:', "'wasm-unsafe-eval'"],
  workerSrc: ["'self'", 'blob:'],
  styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  fontSrc: ["'self'", 'https://fonts.gstatic.com'],
  // blob: is the image editor's screen-sized preview (URL.createObjectURL) and the local upload previews.
  imgSrc: ["'self'", 'data:', 'blob:', 'https://services.arcgisonline.com'],
  connectSrc: ["'self'"],
  frameSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  upgradeInsecureRequests: null,
} as const;
