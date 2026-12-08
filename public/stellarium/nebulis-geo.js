/*
 * Loaded before Stellarium's own bundle on both sky pages, and kept external so the app's Content-Security-Policy can stay at
 * `script-src 'self'`. Two things the copy needs before the bundle runs:
 *
 * 1. The sky view carries the site in its URL. Answer geolocation from those parameters instead of asking the browser, so the
 *    local copy never raises a permission prompt (or reloads because one was dismissed).
 * 2. Keep the engine's downloads on our origin. stellarium-rewrite.mjs points the URLs written in the HTML, JS and CSS at
 *    /stellarium/cdn/<host>/..., but the engine (swe-*.wasm) carries some of its own, such as the satellites' TLE file at
 *    https://stellarium.sfo2.digitaloceanspaces.com/skysources/v4/tle_satellite.jsonl.gz, and fetches them through
 *    XMLHttpRequest. The page's CSP blocks those (nebulis-app/nebulis#137), so a request to one of Stellarium's CDN hosts
 *    goes to the same path under /stellarium/cdn/ instead, where the copy has the file.
 */
(function () {
  'use strict';
  try {
    var params = new URLSearchParams(location.search);
    var latitude = parseFloat(params.get('lat'));
    var longitude = parseFloat(params.get('lng') || params.get('lon'));
    if (!isFinite(latitude) || !isFinite(longitude) || !navigator.geolocation) return;
    var position = {
      coords: { latitude: latitude, longitude: longitude, accuracy: 1, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
      timestamp: Date.now()
    };
    navigator.geolocation.getCurrentPosition = function (success) { setTimeout(function () { success(position); }, 0); };
    navigator.geolocation.watchPosition = function (success) { setTimeout(function () { success(position); }, 0); return 1; };
    navigator.geolocation.clearWatch = function () {};
  } catch (e) { /* leave the browser behaviour alone if the stub cannot be installed */ }
})();

(function () {
  'use strict';
  /** Stellarium's CDN hosts, as CDN_HOSTS in scripts/stellarium-rewrite.mjs (a test keeps the two lists the same). */
  var CDN_HOSTS = ['stellarium.sfo2.cdn.digitaloceanspaces.com', 'stellarium.sfo2.digitaloceanspaces.com'];

  /** `url` on our copy when it points at one of Stellarium's CDN hosts, else unchanged. */
  function local(url) {
    if (typeof url !== 'string') return url;
    for (var i = 0; i < CDN_HOSTS.length; i++) {
      var prefix = 'https://' + CDN_HOSTS[i] + '/';
      if (url.indexOf(prefix) === 0) return '/stellarium/cdn/' + CDN_HOSTS[i] + '/' + url.substring(prefix.length);
    }
    return url;
  }

  try {
    if (typeof XMLHttpRequest !== 'undefined') {
      var open = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url) {
        var args = Array.prototype.slice.call(arguments);
        args[1] = local(url instanceof URL ? url.href : url);
        return open.apply(this, args);
      };
    }
    if (typeof fetch === 'function') {
      var nativeFetch = fetch;
      window.fetch = function (input, init) {
        if (typeof input === 'string' || input instanceof URL) return nativeFetch.call(window, local(String(input)), init);
        if (typeof Request !== 'undefined' && input instanceof Request && local(input.url) !== input.url) {
          return nativeFetch.call(window, new Request(local(input.url), input), init);
        }
        return nativeFetch.call(window, input, init);
      };
    }
  } catch (e) { /* the requests then go where the engine sends them, as before */ }
})();
