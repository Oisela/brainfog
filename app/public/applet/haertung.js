// Hardening of the applet frame, loaded by frame.html BEFORE frame.js and thus before any
// applet code. Background (app/README.md, "Release-Gate"): on Windows, wry injects every Tauri
// initialization script into all frames, so even the sandboxed applet frame gets
// `__TAURI_INTERNALS__` (with the invoke key in a closure), `ipc` and `chrome.webview`; on
// Linux WebKitGTK exposes `webkit.messageHandlers` to every frame. This script removes what it
// can, from the window and from every prototype that hands it out. What cannot be removed
// (Tauri defines its globals non-configurable) is reported in `__LERN_HAERTUNG__`; the release
// gate then fails. This is damage limitation, not isolation: the real fix is a webview
// without IPC for applets.
(function () {
  "use strict";

  // [label, base on window or null, name on that base]
  var ZIELE = [
    ["__TAURI_INTERNALS__", null, "__TAURI_INTERNALS__"],
    ["__TAURI__", null, "__TAURI__"],
    ["__TAURI_EVENT_PLUGIN_INTERNALS__", null, "__TAURI_EVENT_PLUGIN_INTERNALS__"],
    ["ipc", null, "ipc"],
    ["chrome.webview", "chrome", "webview"],
    ["webkit.messageHandlers", "webkit", "messageHandlers"],
  ];

  function kette(o) {
    var liste = [];
    for (var p = Object(o); p; p = Object.getPrototypeOf(p)) liste.push(p);
    return liste;
  }

  // Every non-null value `o[n]` can be reached through: the property itself and any getter
  // or value further up the prototype chain (an applet could call such a getter directly).
  // A throwing access counts as reachable: fail closed.
  function werte(o, n) {
    if (o === undefined || o === null) return [];
    var aus = [];
    try {
      if (o[n] !== undefined && o[n] !== null) aus.push(o[n]);
      kette(o).forEach(function (p) {
        var d = Object.getOwnPropertyDescriptor(p, n);
        if (!d) return;
        var v = d.get ? d.get.call(o) : d.value;
        if (v !== undefined && v !== null && aus.indexOf(v) < 0) aus.push(v);
      });
    } catch (e) {
      aus.push(e);
    }
    return aus;
  }

  function erreichbar(ziel) {
    if (ziel[1] === null) return werte(window, ziel[2]).length > 0;
    return werte(window, ziel[1]).some(function (basis) {
      return werte(basis, ziel[2]).length > 0;
    });
  }

  function entferneAus(o, n) {
    kette(o).forEach(function (p) {
      var d = null;
      try {
        d = Object.getOwnPropertyDescriptor(p, n);
      } catch (e) {}
      if (!d) return;
      try {
        delete p[n];
      } catch (e) {
        /* non-configurable, try neutering in place */
      }
      if (Object.prototype.hasOwnProperty.call(p, n)) {
        try {
          Object.defineProperty(p, n, { value: undefined, writable: false });
        } catch (e) {
          /* stays reachable, reported */
        }
      }
    });
    if (werte(o, n).length === 0) return;
    try {
      Object.defineProperty(o, n, { value: undefined, writable: false, configurable: false });
    } catch (e) {
      /* stays reachable, reported */
    }
  }

  // Every other global Tauri adds on window or its prototype chain (`__TAURI_*`, `isTauri`), as the probe checks them too.
  var MUSTER = /^__TAURI|^isTauri$/;
  kette(window).forEach(function (p) {
    var namen = [];
    try {
      namen = Object.getOwnPropertyNames(p);
    } catch (e) {}
    namen.forEach(function (n) {
      if (!MUSTER.test(n)) return;
      var bekannt = ZIELE.some(function (z) {
        return z[1] === null && z[2] === n;
      });
      if (!bekannt) ZIELE.push([n, null, n]);
    });
  });

  var vorher = [];
  var entfernt = [];
  var nichtEntfernbar = [];
  ZIELE.forEach(function (ziel) {
    if (!erreichbar(ziel)) return;
    vorher.push(ziel[0]);
    if (ziel[1] === null) {
      entferneAus(window, ziel[2]);
    } else {
      werte(window, ziel[1]).forEach(function (basis) {
        if (typeof basis === "object" || typeof basis === "function") entferneAus(basis, ziel[2]);
      });
      // If the inner object cannot go, take away the outer one as well.
      if (erreichbar(ziel)) entferneAus(window, ziel[1]);
    }
    (erreichbar(ziel) ? nichtEntfernbar : entfernt).push(ziel[0]);
  });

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

  function istErlaubt() {
    var windows = /Windows/.test(String((window.navigator && window.navigator.userAgent) || ""));
    for (var i = 0; i < nichtEntfernbar.length; i++) {
      if (!windows || WINDOWS_BEKANNT.indexOf(nichtEntfernbar[i]) < 0) return false;
    }
    return true;
  }

  Object.defineProperty(window, "__LERN_HAERTUNG__", {
    value: Object.freeze({
      vorher: Object.freeze(vorher),
      entfernt: Object.freeze(entfernt),
      nicht_entfernbar: Object.freeze(nichtEntfernbar),
    }),
  });
  Object.defineProperty(window, "__LERN_HAERTUNG_OK__", { value: istErlaubt });
})();
