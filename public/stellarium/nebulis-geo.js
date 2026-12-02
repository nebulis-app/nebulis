/*
 * The sky view carries the site in its URL. Answer geolocation from those parameters instead of asking the browser, so the local
 * copy never raises a permission prompt (or reloads because one was dismissed). Loaded before Stellarium's own bundle, and kept
 * external so the app's Content-Security-Policy can stay at `script-src 'self'`.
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
