/*
 * Sends the sky view's centre and selected object to the Nebulis page over postMessage. The page cannot read this document directly
 * once the frame is cross-origin/sandboxed, and reading it across documents was the part that made the old panel depend on
 * same-origin access. One small message every 700 ms is all the page needs.
 */
(function () {
  'use strict';
  var RAD = 180 / Math.PI;

  /**
   * The selected object's J2000 position, or null. `getPosIcrf(observer)` is what Stellarium's own info panel reads for its RA/Dec
   * line, so it works for every object that panel can show (quasars and other catalog-less sources included). `getInfo('radec')` was
   * the only read before and came back empty for some of them. Any one read failing is not an error: try the next.
   */
  function selectionPosition(stel, core) {
    var obj = core.selection;
    if (!obj || !stel.c2s) return null;
    var reads = [
      function () { return obj.getPosIcrf(stel.observer); },
      function () { return obj.getPosIcrf(core.observer); },
      function () { return obj.getInfo('radec'); }
    ];
    for (var i = 0; i < reads.length; i++) {
      try {
        var vector = reads[i]();
        if (!vector) continue;
        var sphere = stel.c2s(vector);
        var ra = ((sphere[0] % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (isFinite(ra) && isFinite(sphere[1])) return { ra: ra * 12 / Math.PI, dec: sphere[1] * RAD };
      } catch (e) { /* try the next read */ }
    }
    return null;
  }

  function post() {
    try {
      var app = document.querySelector('#app');
      var vue = app && app.__vue_app__;
      var props = vue && vue.config && vue.config.globalProperties;
      var core = props && props.$stel && props.$stel.core;
      if (!core || typeof core.utc !== 'number') return;
      var store = props && props.$store;
      var chosen = store && store.state && store.state.selectedObject;
      var names = chosen && chosen.names;
      var position = selectionPosition(props.$stel, core);
      window.parent.postMessage({
        type: 'nebulis-sky-state',
        utc: core.utc,
        az: ((core.yaw * RAD) % 360 + 360) % 360,
        alt: core.pitch * RAD,
        fov: Math.abs(core.fov) * RAD,
        latitude: isFinite(core.latitude) ? core.latitude * RAD : null,
        longitude: isFinite(core.longitude) ? core.longitude * RAD : null,
        selected: Array.isArray(names) && names.length > 0 ? String(names[0]).replace(/^NAME\s+/i, '') : null,
        selectedNames: Array.isArray(names) ? names.map(function (n) { return String(n).replace(/^NAME\s+/i, ''); }) : [],
        selectedRa: position ? position.ra : null,
        selectedDec: position ? position.dec : null,
        selectedType: chosen && chosen.types && chosen.types.length ? String(chosen.types[0]) : null
      }, '*');
    } catch (e) { /* the page can also be opened on its own */ }
  }

  window.setInterval(post, 700);
  post();
})();
