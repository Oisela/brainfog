// Loader of the applet frame. The host passes what to load in the URL fragment (it is never
// sent to a server): { meta, farbwelt, stile: [url], skripte: [url] }. The scripts are inserted
// synchronously during parsing with async=false, so they run in order and all of them delay
// the iframe's `load` event: the host sends `init` only after the applet is listening.
(function () {
  "use strict";
  // Fail closed: without a clean run of haertung.js the applet could reach the Tauri IPC, so
  // load nothing; the applet never sends `bereit` and the lesson runs on without it.
  if (typeof window.__LERN_HAERTUNG_OK__ !== "function" || !window.__LERN_HAERTUNG_OK__()) return;
  var daten;
  try {
    daten = JSON.parse(decodeURIComponent(location.hash.slice(1)));
  } catch (e) {
    return;
  }
  if (!daten || typeof daten !== "object") return;
  // The host reserves one slot for this sandbox. Reserve it for the document's lifetime:
  // a context that was lost can still be restored by WebGL.
  var gpu = null;
  var owner = null;
  var webgl = daten.webgl === true;
  function limitCanvas(prototype) {
    var getContext = prototype.getContext;
    prototype.getContext = function (type) {
      if (type !== "webgl" && type !== "webgl2" && type !== "experimental-webgl") {
        return getContext.apply(this, arguments);
      }
      if (!webgl || (owner && owner !== this)) return null;
      var context = getContext.apply(this, arguments);
      if (context) {
        owner = this;
        gpu = context;
      }
      return context;
    };
  }
  limitCanvas(HTMLCanvasElement.prototype);
  if (typeof OffscreenCanvas !== "undefined") limitCanvas(OffscreenCanvas.prototype);
  window.addEventListener("pagehide", function () {
    gpu?.getExtension("WEBGL_lose_context")?.loseContext();
  });
  // A tile out of sight draws nothing (AP1): after `sichtbar {aktiv: false}` from the host, frame
  // callbacks wait and run in the first frame after `aktiv: true`. Installed before any applet
  // code, so every loop of the applet goes through it, the kit's and its own. Waiting ids are
  // negative so they never meet the browser's.
  var raf = window.requestAnimationFrame;
  var caf = window.cancelAnimationFrame;
  if (typeof raf === "function" && typeof caf === "function") {
    var verdeckt = false;
    var wartend = new Map();
    var echte = new Map();
    var naechste = -1;
    window.requestAnimationFrame = function (cb) {
      if (!verdeckt) return raf.call(window, cb);
      wartend.set(naechste, cb);
      return naechste--;
    };
    window.cancelAnimationFrame = function (id) {
      if (wartend.delete(id)) return;
      if (echte.has(id)) {
        caf.call(window, echte.get(id));
        echte.delete(id);
        return;
      }
      caf.call(window, id);
    };
    window.addEventListener("message", function (e) {
      var d = e.data;
      if (e.source !== window.parent || !d || d.protokoll !== 1 || d.typ !== "sichtbar") return;
      if (typeof d.aktiv !== "boolean") return;
      verdeckt = !d.aktiv;
      if (verdeckt) return;
      var alle = wartend;
      wartend = new Map();
      alle.forEach(function (cb, id) {
        echte.set(
          id,
          raf.call(window, function (t) {
            echte.delete(id);
            cb(t);
          }),
        );
      });
    });
  }
  window.__APPLET_META__ = daten.meta;
  // The app's color world, before the styles and the kit read their colors; only known names.
  if (daten.farbwelt === "lichtbank" || daten.farbwelt === "graphit") {
    document.documentElement.dataset.farbwelt = daten.farbwelt;
  }
  // Active app theme (ground preset + custom accent overrides) so the frame paints in the right palette at once.
  if (daten.thema && typeof daten.thema === "object") {
    var root = document.documentElement;
    var th = daten.thema;
    var hexRe = /^#[0-9a-f]{3,8}$/i;
    var softRe = /^(?:#[0-9a-f]{3,8}|color-mix\(in srgb,\s*#[0-9a-f]{3,8}\s+\d{1,3}%,\s*var\(--[a-z0-9-]+\)\))$/i;
    if (th.modus === "hell" || th.modus === "dunkel") root.dataset.theme = th.modus;
    if (th.grundHell === "weiss" || th.grundHell === "warm") root.dataset.grundHell = th.grundHell;
    if (th.grundDunkel === "schwarz" || th.grundDunkel === "nacht" || th.grundDunkel === "warm" || th.grundDunkel === "optik") {
      root.dataset.grundDunkel = th.grundDunkel;
    }
    if (typeof th.akzent === "string" && hexRe.test(th.akzent)) root.style.setProperty("--accent", th.akzent);
    if (typeof th.akzentSoft === "string" && softRe.test(th.akzentSoft)) root.style.setProperty("--accent-soft", th.akzentSoft);
    if (typeof th.aufAkzent === "string" && hexRe.test(th.aufAkzent)) root.style.setProperty("--on-accent", th.aufAkzent);
  }
  // A tile on the board cannot scroll: the tafel frame then fits the page to the tile (AR1).
  if (daten.einpassen === true) document.documentElement.dataset.einpassen = "1";
  // A tafel (docs/format/tafeln.md): its markup and data are in place before any script runs.
  if (typeof daten.html === "string") {
    window.__TAFEL_DATEN__ = daten.daten === undefined ? null : daten.daten;
    document.body.insertAdjacentHTML("afterbegin", daten.html);
  }
  (daten.stile || []).forEach(function (url) {
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    document.head.appendChild(link);
  });
  (daten.skripte || []).forEach(function (url) {
    var s = document.createElement("script");
    s.async = false;
    s.src = url;
    document.body.appendChild(s);
  });
})();
