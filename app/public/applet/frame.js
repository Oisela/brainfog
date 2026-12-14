// Loader of the applet frame. The host passes what to load in the URL fragment (it is never
// sent to a server): { meta, farbwelt, stile: [url], skripte: [url] }. The scripts are inserted
// synchronously during parsing with async=false, so they run in order and all of them delay
// the iframe's `load` event: the host sends `init` only after the applet is listening.
(function () {
  "use strict";
  // Fail closed: without a clean run of haertung.js the applet could reach the Tauri IPC, so
  // load nothing; the applet never sends `bereit` and the lesson runs on without it.
  var h = window.__LERN_HAERTUNG__;
  if (!h || !h.nicht_entfernbar) return;
  // Decision #1387 (way B): WebView2 injects these names into every frame and they cannot be
  // removed there, so on Windows alone the frame still loads when exactly these remain. Mirrors
  // `windows.erreichbar` in scripts/sandbox-bekannt.json. Only while applets come from the own
  // vault; before foreign sources the frame needs its own webview again (way A'). Any other
  // name, and every name on other platforms, still locks. The canary and the command guard
  // do not depend on this list.
  var WINDOWS_BEKANNT = [
    "__TAURI_EVENT_PLUGIN_INTERNALS__",
    "__TAURI_INTERNALS__",
    "__TAURI__",
    "chrome.webview",
    "ipc",
    "isTauri",
  ];
  var windows = /Windows/.test(String((window.navigator && window.navigator.userAgent) || ""));
  for (var i = 0; i < h.nicht_entfernbar.length; i++) {
    if (!windows || WINDOWS_BEKANNT.indexOf(h.nicht_entfernbar[i]) < 0) return;
  }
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
