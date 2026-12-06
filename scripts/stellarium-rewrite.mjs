// The one place that turns a file taken from Stellarium into the file we serve. Used by the mirror (after a capture)
// and by stellarium-files.mjs (after a plain download), so both produce the same bytes and the same SHA-256.
// Idempotent: running it on its own output changes nothing.

/** Stellarium's CDN hosts. The copy is served from our origin under /stellarium/cdn/<host>/..., so these are rewritten. */
export const CDN_HOSTS = ['stellarium.sfo2.cdn.digitaloceanspaces.com', 'stellarium.sfo2.digitaloceanspaces.com'];

/** True for the file types that carry URLs and so are rewritten. */
export const isRewritten = name => /\.(html|js|css)$/.test(name);

/** `text` as served from here. `name` is the file's base name (index.html gets the extra page edits). */
export function rewriteText(name, text) {
  let out = text;
  for (const host of CDN_HOSTS) out = out.split(`https://${host}`).join(`/stellarium/cdn/${host}`);
  if (name === 'index.html') {
    out = out.split(' crossorigin').join('');
    // No third-party runtime and no inline script: the app CSP allows 'self' only (plus wasm for the star catalogue).
    out = out.replace(/<meta name="google-site-verification"[^>]*><script async src="https:\/\/www.googletagmanager.com[^>]*><\/script><script>[\s\S]*?<\/script>/g, '');
    out = out.replace(/\s*<link href="https:\/\/cdn\.jsdelivr\.net\/npm\/@mdi\/font[^>]*>/g, '');
    // The geolocation stub is an external file, loaded before the bundle.
    if (!out.includes('nebulis-geo.js')) out = out.replace('<script type="module"', '<script src="nebulis-geo.js"></script>\n<script type="module"');
    // The field overlay and the state bridge.
    if (!out.includes('nebulis-sky.js')) out = out.replace('</body>', '<script src="nebulis-sky.js"></script>\n  <script src="nebulis-state.js"></script></body>');
  }
  return out;
}
