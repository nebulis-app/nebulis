/*
 * Drawn inside the locally served Stellarium page: the telescope's field, in the sky, at the page's time. The parent
 * passes scopeRa/scopeDec/scopeFovW/scopeFovH plus the site in the URL. The orange grip at the field's centre can be
 * dragged to aim it, and the parent can ask for the field to be put back in the middle of the view; either way the
 * parent receives the new J2000 position and offers Go to.
 */
(function () {
  'use strict';

  // Search. The engine asks api.stellarium.com, which this copy cannot reach, so it is pointed at our server. It also
  // cannot build an object from a result row, so a pick (a nebulis:ra,de uri, J2000 degrees) moves the view there instead
  // of selecting. The field below, when there is one, follows through onPick.
  var onPick = null;
  var marker = null;
  var markerLayer = null;

  function showPosition(s, raDeg, decDeg) {
    var ra = raDeg * Math.PI / 180;
    var dec = decDeg * Math.PI / 180;
    if (!markerLayer) markerLayer = s.createLayer({ id: 'nebulis-search', z: 1, visible: true });
    if (marker) markerLayer.removeChild(marker);
    marker = markerLayer.createChild('circle', {
      pos: [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec), 0],
      frame: s.FRAME_ICRF, size: [0.0001, 0.0001], color: [0, 0, 0, 0], border_color: [0, 0, 0, 0], selectable: false
    });
    s.pointAndLock(marker, 1.0);
  }

  // Our copy has only a few of the object type icons (the CDN refuses the rest): show the star one, not a broken image.
  document.addEventListener('error', function (event) {
    var img = event.target;
    if (!img || img.tagName !== 'IMG' || !/\/icons\/target_types\/(?!star\.svg)/.test(img.src)) return;
    img.src = img.src.replace(/[^\/]+$/, 'star.svg');
  }, true);

  function hookSearch() {
    var app = document.querySelector('#app');
    var s = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$stel;
    if (!s || !s.setSearchOnlineUrl) { setTimeout(hookSearch, 200); return; }
    // The Moon and planets move, so the search is told the moment and place this view was opened at.
    var page = new URLSearchParams(location.search);
    var when = Date.parse(page.get('date')) || Date.now();
    var lat = parseFloat(page.get('lat'));
    var lng = parseFloat(page.get('lng'));
    var at = isFinite(lat) && isFinite(lng) ? 'at/' + when + '/' + lat + '/' + lng + '/' : '';
    s.setSearchOnlineUrl('/stellarium/api/v2/' + at + 'skysources/');
    var resolve = s.resolveObjByUri;
    s.resolveObjByUri = function (uri) {
      var at = /^nebulis:(-?[\d.]+),(-?[\d.]+)(?:,([a-z]+))?$/.exec(uri);
      if (!at) return resolve.call(s, uri);
      showPosition(s, Number(at[1]), Number(at[2]));
      // The Nebulis page is told which body this is: the telescope has its own view for the Moon and planets.
      if (at[3]) window.parent.postMessage({ type: 'nebulis-sky-pick', body: at[3], ra: Number(at[1]) / 15, dec: Number(at[2]) }, '*');
      if (onPick) onPick(Number(at[1]), Number(at[2]));
      return null;
    };
  }
  hookSearch();

  var params = new URLSearchParams(location.search);
  var scope = {
    ra: parseFloat(params.get('scopeRa')),
    dec: parseFloat(params.get('scopeDec')),
    fovW: parseFloat(params.get('scopeFovW')),
    fovH: parseFloat(params.get('scopeFovH'))
  };
  var site = { lat: parseFloat(params.get('lat')), lon: parseFloat(params.get('lng')) };
  var portrait = params.get('scopePortrait') === '1';
  var enabled = params.get('showScopeFov') === '1'
    && isFinite(scope.ra) && isFinite(scope.dec) && isFinite(scope.fovW) && isFinite(scope.fovH)
    && isFinite(site.lat) && isFinite(site.lon);
  if (!enabled) return;

  var DEG = Math.PI / 180;
  var RAD = 180 / Math.PI;
  var field = { ra: scope.ra, dec: scope.dec };
  var lastCore = null;
  var postedInitial = false;

  var canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:60';
  document.body.appendChild(canvas);
  var ctx = canvas.getContext('2d');

  var grip = document.createElement('div');
  grip.textContent = '✥';
  grip.title = 'Drag the frame';
  grip.setAttribute('aria-label', 'Drag the frame');
  grip.style.cssText = [
    'position:fixed', 'width:26px', 'height:26px', 'margin-left:-13px', 'margin-top:-13px',
    'border-radius:50%', 'background:rgba(255,180,60,0.95)', 'color:#1f1300',
    'display:flex', 'align-items:center', 'justify-content:center',
    'font:700 15px/1 system-ui,-apple-system,sans-serif', 'cursor:grab', 'z-index:61',
    'pointer-events:auto', 'touch-action:none', 'user-select:none',
    'box-shadow:0 1px 4px rgba(0,0,0,0.55)'
  ].join(';');
  document.body.appendChild(grip);

  function stel() {
    var app = document.querySelector('#app');
    var vue = app && app.__vue_app__;
    var props = vue && vue.config && vue.config.globalProperties;
    return props && props.$stel;
  }

  function precessFromJ2000(coords, date) {
    var ARCSEC = DEG / 3600;
    var jd = date.getTime() / 86400000 + 2440587.5;
    var t = (jd - 2451545.0) / 36525;
    var zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t * t * t) * ARCSEC;
    var z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t * t * t) * ARCSEC;
    var theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t * t * t) * ARCSEC;
    var alpha0 = coords.ra * 15 * DEG;
    var delta0 = coords.dec * DEG;
    var a = Math.cos(delta0) * Math.sin(alpha0 + zeta);
    var b = Math.cos(theta) * Math.cos(delta0) * Math.cos(alpha0 + zeta) - Math.sin(theta) * Math.sin(delta0);
    var c = Math.sin(theta) * Math.cos(delta0) * Math.cos(alpha0 + zeta) + Math.cos(theta) * Math.sin(delta0);
    return {
      ra: (((Math.atan2(a, b) + z) / DEG / 15) % 24 + 24) % 24,
      dec: Math.asin(Math.max(-1, Math.min(1, c))) / DEG
    };
  }

  function precessToJ2000(coords, date) {
    var guess = { ra: coords.ra, dec: coords.dec };
    for (var i = 0; i < 50; i++) {
      var forward = precessFromJ2000(guess, date);
      var dRa = coords.ra - forward.ra;
      if (dRa > 12) dRa -= 24;
      if (dRa < -12) dRa += 24;
      var dDec = coords.dec - forward.dec;
      guess.ra = (((guess.ra + dRa) % 24) + 24) % 24;
      guess.dec = Math.max(-90, Math.min(90, guess.dec + dDec));
      if (Math.abs(dRa) < 1e-12 && Math.abs(dDec) < 1e-11) break;
    }
    return guess;
  }

  function gmstHours(date) {
    var jd = date.getTime() / 86400000 + 2440587.5;
    var t = (jd - 2451545) / 36525;
    var gmst = 280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * t * t - (t * t * t) / 38710000;
    return (((gmst % 360) + 360) % 360) / 15;
  }

  function lstHours(date) {
    return ((gmstHours(date) + site.lon / 15) % 24 + 24) % 24;
  }

  /** J2000 RA/Dec to alt/az in the page's epoch of date (the Stellarium renderer works in that frame). */
  function altAz(raJ2000, decJ2000, date) {
    var scope = precessFromJ2000({ ra: raJ2000, dec: decJ2000 }, date);
    var ra = scope.ra, dec = scope.dec;
    var ha = (((lstHours(date) - ra) % 24) + 24) % 24;
    var haRad = ha * 15 * DEG;
    var decRad = dec * DEG;
    var latRad = site.lat * DEG;
    var sinAlt = Math.sin(decRad) * Math.sin(latRad) + Math.cos(decRad) * Math.cos(latRad) * Math.cos(haRad);
    var alt = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD;
    var cosAlt = Math.cos(alt * DEG);
    var az = 0;
    if (cosAlt > 1e-10) {
      var cosAz = (Math.sin(decRad) - Math.sin(latRad) * sinAlt) / (Math.cos(latRad) * cosAlt);
      az = Math.acos(Math.max(-1, Math.min(1, cosAz))) * RAD;
      if (Math.sin(haRad) > 0) az = 360 - az;
    }
    var q = Math.atan2(Math.sin(haRad), Math.tan(latRad) * Math.cos(decRad) - Math.sin(decRad) * Math.cos(haRad)) * RAD;
    return { alt: alt, az: az, q: q };
  }

  /** Inverse of altAz: the J2000 position of an altitude/azimuth at this site and time. */
  function raDec(alt, az, date) {
    var altRad = alt * DEG;
    var azRad = az * DEG;
    var latRad = site.lat * DEG;
    var sinDec = Math.sin(altRad) * Math.sin(latRad) + Math.cos(altRad) * Math.cos(latRad) * Math.cos(azRad);
    var dec = Math.asin(Math.max(-1, Math.min(1, sinDec))) * RAD;
    var y = -Math.cos(altRad) * Math.sin(azRad);
    var x = Math.sin(altRad) * Math.cos(latRad) - Math.cos(altRad) * Math.sin(latRad) * Math.cos(azRad);
    var ha = (Math.atan2(y, x) * RAD) / 15;
    var ra = ((lstHours(date) - ha) % 24 + 24) % 24;
    return precessToJ2000({ ra: ra, dec: dec }, date);
  }

  function post(moved) {
    var where = lastCore ? altAz(field.ra, field.dec, new Date((lastCore.utc - 40587) * 86400 * 1000)) : null;
    if (!where) return;
    try {
      window.parent.postMessage({
        type: 'nebulis-sky-field',
        ra: field.ra,
        dec: field.dec,
        alt: where.alt,
        az: where.az,
        moved: moved === true
      }, location.origin);
    } catch (e) { /* the page can also be opened on its own */ }
  }

  /** Puts the drawn field in the middle of the view, where the person is already looking, instead of waiting for a drag. */
  function centreField() {
    if (!lastCore || !isFinite(lastCore.utc)) return;
    var date = new Date((lastCore.utc - 40587) * 86400 * 1000);
    var here = raDec(lastCore.pitch * RAD, ((lastCore.yaw * RAD) % 360 + 360) % 360, date);
    field.ra = here.ra;
    field.dec = here.dec;
    post(true);
  }

  // A search pick puts the frame on the object, as if it had been dragged there. The telescope is not moved.
  onPick = function (raDeg, decDeg) {
    field.ra = raDeg / 15;
    field.dec = decDeg;
    post(true);
  };

  // The parent's Center frame button, and nothing else, asks for this; the telescope itself is never moved.
  window.addEventListener('message', function (event) {
    // The frame is sandboxed into an opaque origin, so it cannot compare against the parent's origin. The source is the check.
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.type !== 'nebulis-sky-center-field') return;
    centreField();
  });

  var drag = null;
  grip.addEventListener('pointerdown', function (event) {
    if (!lastCore) return;
    event.preventDefault();
    event.stopPropagation();
    var viewFov = Math.abs(lastCore.fov) * RAD;
    if (!(viewFov > 0.01)) return;
    var where = altAz(field.ra, field.dec, new Date((lastCore.utc - 40587) * 86400 * 1000));
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      alt: where.alt,
      az: where.az,
      viewAlt: lastCore.pitch * RAD,
      scale: innerHeight / viewFov
    };
    grip.setPointerCapture(event.pointerId);
    grip.style.cursor = 'grabbing';
  });
  grip.addEventListener('pointermove', function (event) {
    if (!drag || drag.id !== event.pointerId || !lastCore) return;
    event.preventDefault();
    var dx = event.clientX - drag.x;
    var dy = event.clientY - drag.y;
    var alt = Math.max(-89.9, Math.min(89.9, drag.alt - dy / drag.scale));
    var az = ((drag.az + (dx / drag.scale) / Math.max(0.2, Math.cos(drag.viewAlt * DEG))) % 360 + 360) % 360;
    var eq = raDec(alt, az, new Date((lastCore.utc - 40587) * 86400 * 1000));
    field.ra = eq.ra;
    field.dec = eq.dec;
    post(true);
  });
  function endDrag(event) {
    if (!drag || drag.id !== event.pointerId) return;
    drag = null;
    grip.style.cursor = 'grab';
    post(true);
  }
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);

  function draw() {
    var s = stel();
    var core = s && s.core;
    if (core && isFinite(core.utc)) {
      lastCore = core;
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(innerWidth * dpr) || canvas.height !== Math.round(innerHeight * dpr)) {
        canvas.width = Math.round(innerWidth * dpr);
        canvas.height = Math.round(innerHeight * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      var viewAz = ((core.yaw * RAD) % 360 + 360) % 360;
      var viewAlt = core.pitch * RAD;
      var viewFov = Math.abs(core.fov) * RAD;
      if (viewFov > 0.01) {
        var where = altAz(field.ra, field.dec, new Date((core.utc - 40587) * 86400 * 1000));
        var scale = innerHeight / viewFov;
        var dAz = ((where.az - viewAz + 540) % 360) - 180;
        var x = innerWidth / 2 + dAz * Math.cos(viewAlt * DEG) * scale;
        var y = innerHeight / 2 - (where.alt - viewAlt) * scale;
        // The Seestar camera's sensor is portrait: its long side is the vertical (altitude) axis. The optical profile
        // keeps width/height as long/short, so swap them here to draw the sensor the way its app does.
        var w = (portrait ? scope.fovH : scope.fovW) * scale;
        var h = (portrait ? scope.fovW : scope.fovH) * scale;
        var off = x < -w || x > innerWidth + w || y < -h || y > innerHeight + h;
        grip.style.display = off ? 'none' : 'flex';
        grip.style.left = x + 'px';
        grip.style.top = y + 'px';
        if (!off) {
          ctx.save();
          ctx.translate(x, y);
          // The box's top follows celestial north; positive q turns it left of the zenith, as the Seestar app shows.
          ctx.rotate(where.q * DEG);
          ctx.strokeStyle = 'rgba(255, 180, 60, 0.95)';
          ctx.fillStyle = 'rgba(255, 180, 60, 0.10)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.rect(-w / 2, -h / 2, w, h);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
          var label = 'Telescope field';
          ctx.font = '600 11px system-ui, -apple-system, sans-serif';
          var tw = ctx.measureText(label).width;
          var lx = x - w / 2;
          var ly = y - h / 2 - 22;
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(lx, ly, tw + 10, 16);
          ctx.fillStyle = '#ffd48a';
          ctx.fillText(label, lx + 5, ly + 12);
        }
        if (!postedInitial) { postedInitial = true; post(false); }
      }
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
