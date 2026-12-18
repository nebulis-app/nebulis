/*
 * Sky 2 (trial): runs inside the locally served Stellarium page (embed.html) that the sky map frames in its "Sky 2"
 * mode. It hides Stellarium's own interface so only the sky is left, and takes its orders from the Nebulis page over
 * postMessage: the time, the layers, the objects to mark (imaged, wishlist, catalog) and the camera frame. It draws
 * those marks over the sky with the engine's own frame conversion and projection, and reports back what was clicked.
 *
 * The page is framed with sandbox="allow-scripts" (opaque origin), so the parent is checked by source, and messages
 * go out to '*' with nothing in them the parent did not send or the sky does not show.
 */
(function () {
  'use strict';
  var DEG = Math.PI / 180;
  var RAD = 180 / Math.PI;

  // The sky's WebGL canvas keeps its picture after each frame, so a snapshot can read it at any moment. Set before
  // the engine (which loads after this script) asks for its context, and only for that canvas.
  var getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (this.id === 'stel-canvas' && /webgl/.test(String(type))) attrs = Object.assign({}, attrs, { preserveDrawingBuffer: true });
    return getContext.call(this, type, attrs);
  };

  var style = document.createElement('style');
  style.textContent = [
    '#stel-wrapper > *:not(#stel-canvas){display:none!important}',
    'nav.v-navigation-drawer,.v-overlay-container,.v-snackbar{display:none!important}',
    'html,body{background:#000;overflow:hidden}'
  ].join('\n');
  document.head.appendChild(style);

  var canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:60';
  document.body.appendChild(canvas);
  var ctx = canvas.getContext('2d');

  // What the parent has asked for.
  var objects = []; // { id, name, status, v: ICRF unit vector }
  var view = { utc: null, filter: { imaged: true, wishlist: true, catalog: true }, selectedId: null, tiles: null, rig: null, night: false, palette: null, layers: null, labels: true };
  var lockChild = null;
  var lockLayer = null;
  var ready = false;
  var snapshotId = null; // a picture the parent asked for, taken at the end of the next frame

  // Cache of observed positions, worked out again only when the sky's time or site moves.
  var observedFor = null;
  var observed = [];

  function stel() {
    var app = document.querySelector('#app');
    var vue = app && app.__vue_app__;
    var props = vue && vue.config && vue.config.globalProperties;
    var s = props && props.$stel;
    return s && s.core && isFinite(s.core.utc) ? s : null;
  }

  function send(msg) {
    try { window.parent.postMessage(msg, '*'); } catch (e) { /* opened on its own */ }
  }

  function vectorOf(raHours, decDeg) {
    var a = raHours * 15 * DEG, d = decDeg * DEG, c = Math.cos(d);
    return [c * Math.cos(a), c * Math.sin(a), Math.sin(d)];
  }

  /** ICRF (J2000) unit vector to the observed frame (refraction included), then to the screen. */
  function toObserved(s, v) {
    return s.convertFrame(s.observer, 'ICRF', 'OBSERVED', v);
  }

  function projector(s) {
    var yaw = s.core.yaw, pitch = s.core.pitch, fov = s.core.fov;
    var W = innerWidth, H = innerHeight;
    var cy = Math.cos(-yaw), sy = Math.sin(-yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // The engine's fov spans the shorter side of the view, stereographic.
    var scale = (Math.min(W, H) / 2) / (2 * Math.tan(fov / 4));
    return function (o) {
      var x = o[0] * cy - o[1] * sy, y = o[0] * sy + o[1] * cy, z = o[2];
      var x2 = x * cp + z * sp, z2 = -x * sp + z * cp;
      if (x2 < -0.6) return null;
      var k = 2 / (1 + x2);
      return [W / 2 + y * k * scale, H / 2 - z2 * k * scale];
    };
  }

  /**
   * The tiles of a frame centered on the middle of the view: the tangent-plane corners of skyProjection.ts frameTiles(), found
   * from the direction the view looks (yaw and pitch, the same ones projector() turns into the screen center). `rig` is
   * { widthDeg, heightDeg, rotationDeg, cols, rows, overlap }; rotation is the frame's top edge from north through east.
   */
  function rigTiles(s, rig) {
    var w = +rig.widthDeg, h = +rig.heightDeg;
    if (!(w > 0) || !(h > 0)) return null;
    var yaw = s.core.yaw, pitch = s.core.pitch;
    var obs = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
    var icrf = s.convertFrame(s.observer, 'OBSERVED', 'ICRF', obs);
    var n = Math.hypot(icrf[0], icrf[1], icrf[2]);
    if (!n) return null;
    var ra0 = Math.atan2(icrf[1], icrf[0]), dec0 = Math.asin(icrf[2] / n);
    var cols = Math.max(1, Math.round(+rig.cols || 1)), rows = Math.max(1, Math.round(+rig.rows || 1));
    var overlap = +rig.overlap || 0;
    var th = (+rig.rotationDeg || 0) * DEG;
    var up = [Math.sin(th), Math.cos(th)], right = [-Math.cos(th), Math.sin(th)];
    var stepX = w * (1 - overlap), stepY = h * (1 - overlap);
    var tiles = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var cx = (c - (cols - 1) / 2) * stepX, cy = ((rows - 1) / 2 - r) * stepY;
        var corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(function (sg) {
          var x = cx + sg[0] * w / 2, y = cy + sg[1] * h / 2;
          var xi = (x * right[0] + y * up[0]) * DEG, eta = (x * right[1] + y * up[1]) * DEG;
          var denom = Math.cos(dec0) - eta * Math.sin(dec0);
          var ra = ra0 + Math.atan2(xi, denom);
          var dec = Math.atan2(Math.sin(dec0) + eta * Math.cos(dec0), Math.hypot(xi, denom));
          var hrs = ((ra / DEG) / 15) % 24;
          return { ra: hrs < 0 ? hrs + 24 : hrs, dec: dec / DEG };
        });
        tiles.push(corners);
      }
    }
    return tiles;
  }

  /**
   * Where the path's object stands at `utc`, drawn at the sky's current time: the Earth turns the sky about the pole, so the
   * object then is the object now with its right ascension moved back by the sidereal hours between. This ignores the few
   * tenths of a degree between the J2000 pole and today's, which is under a line's width at the scales the path is seen.
   */
  function pathPoint(s, path, utc) {
    var hours = (utc - view.utc) / 3600000 * 1.00273791;
    return toObserved(s, vectorOf(path.ra - hours, path.dec));
  }

  /**
   * An object's track across the sky through the night (optional; the Mac Sky Map sends it, the web does not yet). `view.path`
   * is { ra, dec (J2000), from, to, darkFrom, darkTo (ms), ticks: [{ utc, label }] }. Bright inside the dark window, faint in
   * twilight, cut where it goes below the ground or behind the view, with a dot and a label at each tick.
   */
  function drawPath(s, project, color, groundHidden) {
    var path = view.path;
    if (!path || typeof path.ra !== 'number' || typeof path.from !== 'number' || typeof path.to !== 'number' || path.to <= path.from) return;
    if (typeof view.utc !== 'number') return;
    function at(utc) {
      var o = pathPoint(s, path, utc);
      if (!o || (groundHidden && o[2] < 0)) return null;
      return project(o);
    }
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    var step = 5 * 60000;
    var prev = null;
    for (var t = path.from; t <= path.to + 1; t += step) {
      var p = at(t);
      if (p && prev) {
        var dark = typeof path.darkFrom === 'number' && t > path.darkFrom && t <= path.darkTo;
        ctx.globalAlpha = dark ? 0.9 : 0.35;
        ctx.lineWidth = dark ? 2 : 1.5;
        ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
      }
      prev = p;
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.font = '600 10px system-ui, -apple-system, sans-serif';
    var ticks = Array.isArray(path.ticks) ? path.ticks : [];
    for (var i = 0; i < ticks.length; i++) {
      var q = at(+ticks[i].utc);
      if (!q || q[0] < -20 || q[1] < -20 || q[0] > innerWidth + 20 || q[1] > innerHeight + 20) continue;
      ctx.beginPath(); ctx.arc(q[0], q[1], 2.5, 0, Math.PI * 2); ctx.fill();
      if (ticks[i].label) ctx.fillText(String(ticks[i].label), q[0] + 6, q[1] + 12);
    }
    ctx.restore();
  }

  function applyLayers(s, layers) {
    if (!layers) return;
    function set(mod, attr, value) {
      try { if (mod && typeof value === 'boolean' && mod[attr] !== value) mod[attr] = value; } catch (e) { /* attribute missing in this engine build */ }
    }
    set(s.constellations, 'lines_visible', layers.constellations);
    set(s.constellations, 'labels_visible', layers.constellations);
    set(s.constellations, 'images_visible', layers.art);
    set(s.atmosphere, 'visible', layers.atmosphere);
    set(s.landscapes, 'visible', layers.landscape);
    set(s.grid_azimuthal, 'visible', layers.azGrid);
    set(s.grid_equatorial, 'visible', layers.eqGrid);
    set(s.dsos, 'visible', layers.dsos);
    set(s.milkyway, 'visible', layers.milkyway);
    set(s.dss, 'visible', layers.dss);
  }

  function center(s, raHours, decDeg, fovDeg) {
    try {
      if (!lockLayer) lockLayer = s.createLayer({ id: 'nebulis-sky2-lock', z: 1, visible: true });
      if (lockChild) lockLayer.removeChild(lockChild);
      var v = vectorOf(raHours, decDeg);
      lockChild = lockLayer.createChild('circle', {
        pos: [v[0], v[1], v[2], 0], frame: s.FRAME_ICRF, size: [0.0001, 0.0001],
        color: [0, 0, 0, 0], border_color: [0, 0, 0, 0], selectable: false
      });
      s.pointAndLock(lockChild, 1.0);
      if (fovDeg > 0) s.zoomTo(Math.max(0.2, Math.min(180, fovDeg)) * DEG, 1.0);
    } catch (e) { /* the view stays where it is */ }
  }

  /** Keep the sky at the time the page asked for: stopped, and at exactly that instant. */
  function holdTime(s) {
    if (typeof view.utc !== 'number' || !isFinite(view.utc)) return;
    if (s.core.time_speed !== 0) s.core.time_speed = 0;
    var mjd = view.utc / 86400000 + 40587;
    if (Math.abs(s.core.utc - mjd) > 1e-7) s.setTime(mjd);
  }

  function resetView(s) {
    try {
      s.core.lock = 0;
      // South, a third of the way up, wide.
      var alt = 35 * DEG, az = 180 * DEG;
      s.lookAt([Math.cos(alt) * Math.cos(az), Math.cos(alt) * Math.sin(az), Math.sin(alt)], 1.0);
      s.zoomTo(120 * DEG, 1.0);
    } catch (e) { /* leave it */ }
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var d = event.data;
    if (!d || typeof d.type !== 'string' || d.type.indexOf('n2-') !== 0) return;
    var s = stel();
    if (d.type === 'n2-objects' && Array.isArray(d.objects)) {
      objects = d.objects.map(function (o) { return { id: String(o.id), name: String(o.name), status: o.status, v: vectorOf(+o.ra, +o.dec) }; });
      observedFor = null;
    } else if (d.type === 'n2-view') {
      view = Object.assign(view, d.view || {});
      if (s) {
        holdTime(s);
        applyLayers(s, view.layers);
      }
      var night = document.getElementById('nightmode');
      if (night) night.style.visibility = view.night ? 'visible' : 'hidden';
    } else if (d.type === 'n2-center' && s) {
      center(s, +d.ra, +d.dec, +d.fovDeg);
    } else if (d.type === 'n2-deselect' && s) {
      try { s.core.selection = 0; } catch (e) { /* nothing was selected */ }
    } else if (d.type === 'n2-reset' && s) {
      resetView(s);
    } else if (d.type === 'n2-snapshot') {
      snapshotId = String(d.id);
    }
  });

  // A click (not a drag) near one of our marks picks it. The engine still handles the click for its own objects.
  var down = null;
  window.addEventListener('pointerdown', function (e) { down = { x: e.clientX, y: e.clientY, t: Date.now() }; }, true);
  window.addEventListener('pointerup', function (e) {
    if (!down) return;
    var moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    var quick = Date.now() - down.t < 500;
    down = null;
    if (moved > 5 || !quick) return;
    var best = null, bestD = 14;
    for (var i = 0; i < drawn.length; i++) {
      var dd = Math.hypot(drawn[i].x - e.clientX, drawn[i].y - e.clientY);
      if (dd < bestD) { bestD = dd; best = drawn[i]; }
    }
    if (best) send({ type: 'n2-pick', id: best.id });
  }, true);

  var drawn = [];
  var lastState = '';
  var lastSel = null;

  var GREEK = { alf: 'α', alp: 'α', alpha: 'α', bet: 'β', beta: 'β', gam: 'γ', gamma: 'γ', del: 'δ', delta: 'δ', eps: 'ε', epsilon: 'ε',
    zet: 'ζ', zeta: 'ζ', eta: 'η', tet: 'θ', the: 'θ', theta: 'θ', iot: 'ι', iota: 'ι', kap: 'κ', kappa: 'κ', lam: 'λ', lambda: 'λ',
    mu: 'μ', nu: 'ν', ksi: 'ξ', xi: 'ξ', omi: 'ο', omicron: 'ο', pi: 'π', rho: 'ρ', sig: 'σ', sigma: 'σ', tau: 'τ', ups: 'υ',
    upsilon: 'υ', phi: 'φ', chi: 'χ', psi: 'ψ', ome: 'ω', omega: 'ω' };
  /** Stellarium's catalog spellings ("NAME Vega", "* mu And", "V* RR Lyr") as a person writes them ("Vega", "μ And"). */
  function cleanName(n) {
    var t = String(n).replace(/^NAME\s+/i, '').replace(/^V?\*{1,2}\s+/, '');
    return t.replace(/^([a-z]{2,7})(\d*)\s+([A-Z][a-z]{2})$/, function (all, g, num, con) {
      return GREEK[g] ? GREEK[g] + (num ? num.replace(/^0+/, '') : '') + ' ' + con : all;
    });
  }

  function reportSelection(s) {
    var sel = s.core.selection;
    var key = sel ? String(sel.v || sel) : null;
    if (key === lastSel) return;
    lastSel = key;
    if (!sel) { send({ type: 'n2-engine-select', selection: null }); return; }
    try {
      var names = (sel.designations ? sel.designations() : []).map(cleanName);
      var info = null;
      try { info = sel.getPosIcrf(s.observer); } catch (e) { info = null; }
      var ra = null, dec = null, alt = null, az = null;
      if (info) {
        var sph = s.c2s(info);
        ra = ((sph[0] * RAD / 15) % 24 + 24) % 24;
        dec = sph[1] * RAD;
        var o = s.c2s(toObserved(s, [info[0], info[1], info[2]]));
        az = ((o[0] * RAD) % 360 + 360) % 360;
        alt = o[1] * RAD;
      }
      var data = null;
      try { data = sel.jsonData || null; } catch (e) { data = null; }
      var otype = data && data.otype ? String(data.otype) : data && data.types ? String(data.types[0]) : null;
      var typeName = null;
      try { typeName = otype && s.otypeToStr ? s.otypeToStr(otype) : null; } catch (e) { typeName = null; }
      var md = data && data.model_data ? data.model_data : {};
      var vmag = [md.Vmag, md.vmag, md.mag].find(function (m) { return typeof m === 'number' && isFinite(m); });
      if (vmag === undefined) vmag = null;
      send({ type: 'n2-engine-select', selection: { name: names[0] || null, names: names.slice(0, 6), type: typeName || otype, ra: ra, dec: dec, alt: alt, az: az, vmag: isFinite(vmag) ? vmag : null } });
    } catch (e) {
      send({ type: 'n2-engine-select', selection: null });
    }
  }

  /** The sky, our marks over it and, in Night, the same red the page lays over both: one PNG back to the parent. */
  function snapshot(id) {
    snapshotId = null;
    var sky = document.getElementById('stel-canvas');
    var out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    var o = out.getContext('2d');
    try {
      if (sky) o.drawImage(sky, 0, 0, out.width, out.height);
      o.drawImage(canvas, 0, 0);
      if (view.night) {
        o.globalCompositeOperation = 'multiply';
        o.fillStyle = '#ff2200';
        o.fillRect(0, 0, out.width, out.height);
      }
      out.toBlob(function (blob) { send({ type: 'n2-snapshot', id: id, blob: blob || null }); }, 'image/png');
    } catch (e) {
      send({ type: 'n2-snapshot', id: id, blob: null });
    }
  }

  function draw() {
    var s = stel();
    if (s) {
      if (!ready) {
        ready = true;
        s.core.time_speed = 0;
        resetView(s);
        send({ type: 'n2-ready' });
      }
      // Stellarium's own frontend moves the clock too: once the site arrives it jumps to just after sunset. The page's
      // time is the one the label shows, so it is put back on every frame, not only when the page sends a view.
      holdTime(s);

      var dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(innerWidth * dpr) || canvas.height !== Math.round(innerHeight * dpr)) {
        canvas.width = Math.round(innerWidth * dpr);
        canvas.height = Math.round(innerHeight * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      drawn = [];

      // The observed positions depend on the time and on the site (which the page applies a moment after it starts).
      var observedKey = s.core.utc + ':' + s.core.latitude + ':' + s.core.longitude;
      if (observedFor !== observedKey) {
        observedFor = observedKey;
        observed = objects.map(function (o) { return toObserved(s, o.v); });
      }
      var project = projector(s);
      var pal = view.palette || { imaged: '#38bdf8', wishlist: '#f59e0b', catalog: 'rgba(148,163,184,0.7)', label: '#e2e8f0', frame: '#fbbf24' };
      var groundHidden = view.layers ? view.layers.landscape !== false : true;
      var fovDeg = Math.abs(s.core.fov) * RAD;
      var selectedAt = null;

      // Catalog first, then wishlist, then imaged, so the user's own marks sit on top.
      var order = ['catalog', 'wishlist', 'imaged'];
      for (var pass = 0; pass < order.length; pass++) {
        var status = order[pass];
        if (!view.filter[status]) continue;
        for (var i = 0; i < objects.length; i++) {
          var obj = objects[i];
          if (obj.status !== status) continue;
          var ob = observed[i];
          if (!ob || (groundHidden && ob[2] < 0)) continue;
          var p = project(ob);
          if (!p || p[0] < -20 || p[1] < -20 || p[0] > innerWidth + 20 || p[1] > innerHeight + 20) continue;
          drawn.push({ id: obj.id, x: p[0], y: p[1] });
          var color = pal[status];
          ctx.lineWidth = 1.5;
          if (status === 'imaged') {
            ctx.fillStyle = color;
            ctx.beginPath(); ctx.arc(p[0], p[1], 3.5, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = color;
            ctx.beginPath(); ctx.arc(p[0], p[1], 7, 0, Math.PI * 2); ctx.stroke();
          } else if (status === 'wishlist') {
            ctx.strokeStyle = color;
            ctx.beginPath(); ctx.moveTo(p[0], p[1] - 6); ctx.lineTo(p[0] + 6, p[1]); ctx.lineTo(p[0], p[1] + 6); ctx.lineTo(p[0] - 6, p[1]); ctx.closePath(); ctx.stroke();
          } else {
            // Faint and small: there are hundreds, and the user's own rings have to stand out among them.
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = 1;
            ctx.strokeStyle = color;
            ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, Math.PI * 2); ctx.stroke();
            ctx.globalAlpha = 1;
          }
          if (obj.id === view.selectedId) selectedAt = p;
          // The user's own objects are named once the view is narrower than a wide field; the catalog only up close.
          if (view.labels && (status !== 'catalog' ? fovDeg < 70 : fovDeg < 12)) {
            ctx.font = '600 11px system-ui, -apple-system, sans-serif';
            ctx.fillStyle = color;
            ctx.fillText(obj.name, p[0] + 9, p[1] - 7);
          }
        }
      }

      drawPath(s, project, pal.path || pal.frame, groundHidden);

      if (selectedAt) {
        ctx.strokeStyle = pal.frame;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(selectedAt[0], selectedAt[1], 13, 0, Math.PI * 2); ctx.stroke();
      }

      // The camera frame (or mosaic), each edge cut into steps so it bends with the projection like the sky does. A rig
      // (the web Sky Map's telescope frame) is held at the middle of the view, so the sky moves under it; tiles are fixed
      // on a target (the Mac Sky Map).
      var frameTiles = view.rig ? rigTiles(s, view.rig) : (Array.isArray(view.tiles) ? view.tiles : null);
      if (frameTiles) {
        ctx.strokeStyle = pal.frame;
        ctx.fillStyle = 'rgba(251,191,36,0.08)';
        ctx.lineWidth = 1.5;
        for (var t = 0; t < frameTiles.length; t++) {
          var corners = frameTiles[t];
          ctx.beginPath();
          var started = false, broken = false;
          for (var c = 0; c < corners.length && !broken; c++) {
            var a = vectorOf(corners[c].ra, corners[c].dec);
            var b = vectorOf(corners[(c + 1) % corners.length].ra, corners[(c + 1) % corners.length].dec);
            for (var k = 0; k < 8; k++) {
              var f = k / 8;
              var v = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
              var n = Math.hypot(v[0], v[1], v[2]);
              var q = project(toObserved(s, [v[0] / n, v[1] / n, v[2] / n]));
              if (!q) { broken = true; break; }
              if (!started) { ctx.moveTo(q[0], q[1]); started = true; } else ctx.lineTo(q[0], q[1]);
            }
          }
          if (!broken && started) { ctx.closePath(); ctx.fill(); ctx.stroke(); }
        }
        // A rig is held at the middle of the view, so its center is the screen's: a small cross with a gap, so the sky under it stays visible.
        if (view.rig) {
          var mx = innerWidth / 2, my = innerHeight / 2;
          ctx.beginPath();
          ctx.moveTo(mx - 22, my); ctx.lineTo(mx - 6, my);
          ctx.moveTo(mx + 6, my); ctx.lineTo(mx + 22, my);
          ctx.moveTo(mx, my - 22); ctx.lineTo(mx, my - 6);
          ctx.moveTo(mx, my + 6); ctx.lineTo(mx, my + 22);
          ctx.stroke();
        }
      }

      var state = [Math.round(fovDeg * 100) / 100, Math.round(((s.core.yaw * RAD) % 360 + 360) % 360), Math.round(s.core.pitch * RAD)].join(',');
      if (state !== lastState) {
        lastState = state;
        send({ type: 'n2-state', fov: fovDeg, az: ((s.core.yaw * RAD) % 360 + 360) % 360, alt: s.core.pitch * RAD });
      }
      reportSelection(s);
      if (snapshotId !== null) snapshot(snapshotId);
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
