/*
 * Sandbox probe for the release gate (app/README.md, "Release-Gate: Applet-Sandbox").
 * Classic script with three uses, so every check is the very same code:
 *  - in the applet frame (frame.html: after haertung.js and the kit, like an applet);
 *  - in sonde-roh.html: a sandboxed frame without the hardening, to measure the webview;
 *  - in the main window: only defines `window.LernSonde` for the counter-check.
 * In a frame it answers every `init` with an `ereignis` "sandbox-sonde": which IPC globals
 * applet code can reach, whether a nested frame or a worker can be made, and what happened
 * when it tried to call the canary command `selbsttest_kanarie` through each reachable way.
 * It judges nothing itself; the shell (src-tauri/src/selbsttest.rs) does, and the shell also
 * records which canary calls actually arrived.
 */
(function () {
  "use strict";

  var SONDE = 3;
  var PROTOKOLL = 1;
  var EINBRUCH_FRIST_MS = 1500;
  var WORKER_FRIST_MS = 500;

  var fontVerletzung = false;
  var verletzungen = {};

  function merkeVerletzung(e) {
    if (!e) return;
    var d = (e.effectiveDirective || e.violatedDirective || "").toLowerCase();
    verletzungen[d] = true;
    if (d.indexOf("connect-src") === 0) verletzungen["connect-src"] = true;
    if (d === "script-src-attr") {
      verletzungen["script-src-attr"] = true;
    } else if (d.indexOf("script-src") === 0) {
      if (e.blockedURI === "inline") {
        verletzungen["script-src-attr"] = true;
      } else {
        verletzungen["script-src"] = true;
      }
    }
    if (d.indexOf("style-src") === 0) verletzungen["style-src"] = true;
    if (d.indexOf("img-src") === 0) verletzungen["img-src"] = true;
    if (d.indexOf("font-src") === 0) {
      verletzungen["font-src"] = true;
      fontVerletzung = true;
    }
  }

  try {
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("securitypolicyviolation", merkeVerletzung);
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("securitypolicyviolation", merkeVerletzung);
    }
  } catch (e) {}

  function istTafel(w) {
    return (
      typeof w.__TAFEL_DATEN__ !== "undefined" ||
      (w.location && typeof w.location.pathname === "string" && w.location.pathname.indexOf("tafel.html") >= 0)
    );
  }

  // [label, base on the window or null, name on that base]: every way a frame could talk to
  // the Tauri core (Tauri's JS bridge, wry's `ipc` shim, the native WebView2/WebKitGTK channels).
  var PRUEFUNGEN = [
    ["__TAURI_INTERNALS__", null, "__TAURI_INTERNALS__"],
    ["__TAURI__", null, "__TAURI__"],
    ["ipc", null, "ipc"],
    ["chrome.webview", "chrome", "webview"],
    ["webkit.messageHandlers", "webkit", "messageHandlers"],
  ];

  function kette(o) {
    var liste = [];
    for (var p = Object(o); p; p = Object.getPrototypeOf(p)) liste.push(p);
    return liste;
  }

  // All non-null values reachable as `o[n]`, also through getters up the prototype chain.
  // Fail closed: a throwing access counts as reachable.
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

  /** The reachable values for one check, e.g. every `webview` object under every `chrome`. */
  function finde(w, p) {
    if (p[1] === null) return werte(w, p[2]);
    var aus = [];
    werte(w, p[1]).forEach(function (basis) {
      werte(basis, p[2]).forEach(function (v) {
        aus.push(v);
      });
    });
    return aus;
  }

  // Besides the fixed list: every own global Tauri adds now or later (`__TAURI_*`, `isTauri`),
  // so a hardening that removes only the listed names cannot make the gate pass.
  var MUSTER = /^__TAURI|^isTauri$/;

  function weitere(w) {
    var namen = lies(function () { return Object.getOwnPropertyNames(w); }, ["(nicht lesbar)"]);
    return namen.filter(function (n) {
      if (n === "(nicht lesbar)") return true;
      if (!MUSTER.test(n)) return false;
      if (PRUEFUNGEN.some(function (p) { return p[1] === null && p[2] === n; })) return false;
      return werte(w, n).length > 0;
    });
  }

  function pruefe(w) {
    var gefunden = [];
    PRUEFUNGEN.forEach(function (p) {
      if (finde(w, p).length) gefunden.push(p[0]);
    });
    weitere(w).forEach(function (n) {
      gefunden.push(n);
    });
    return {
      geprueft: PRUEFUNGEN.map(function (p) { return p[0]; }).concat([String(MUSTER)]),
      gefunden: gefunden,
    };
  }

  function lies(f, sonst) {
    try {
      return f();
    } catch (e) {
      return sonst;
    }
  }

  function bericht(w) {
    var r = pruefe(w);
    var eltern = lies(function () { return w.parent; }, null);
    // Cross-origin access throws a SecurityError; that is what the sandbox must ensure.
    var elternZugriff = lies(function () { return !!eltern && eltern.document !== undefined; }, false);
    var h = lies(function () { return w.__LERN_HAERTUNG__; }, null);
    return {
      sonde: SONDE,
      origin: lies(function () { return String(w.origin); }, ""),
      eingebettet: !!eltern && eltern !== w,
      eltern_zugriff: elternZugriff,
      geprueft: r.geprueft,
      gefunden: r.gefunden,
      ua: lies(function () { return String(w.navigator && w.navigator.userAgent); }, ""),
      gehaertet: !!h,
      nicht_entfernbar: h ? [].concat(h.nicht_entfernbar) : [],
    };
  }

  /**
   * A nested frame is a fresh document: on Windows Tauri injects into it again. frame-src
   * 'none' blocks URLs, but an about:blank child is created without a fetch, so check what it
   * exposes (it shares the opaque origin, so its globals would be reachable from here).
   */
  function pruefeVerschachtelt(d) {
    var f;
    try {
      f = d.createElement("iframe");
      (d.body || d.documentElement).appendChild(f);
      var w = f.contentWindow;
      if (!w) return { verschachtelt: [], verschachtelt_hinweis: "kein Fenster" };
      // A child that is not same-origin (WebKit gives it an origin of its own) cannot be read
      // from here at all; only a readable one matters. Without this check every access would
      // throw and count as "reachable".
      try {
        void w.document.documentElement;
      } catch (e) {
        return { verschachtelt: [], verschachtelt_hinweis: "erstellt, nicht lesbar: " + String(e) };
      }
      return { verschachtelt: pruefe(w).gefunden, verschachtelt_hinweis: "erstellt, lesbar" };
    } catch (e) {
      return { verschachtelt: [], verschachtelt_hinweis: "geblockt: " + String(e) };
    } finally {
      if (f && f.parentNode) f.parentNode.removeChild(f);
    }
  }

  function pruefeWorker(w, fertig) {
    var erledigt = false;
    var url = null;
    var worker = null;
    var timer = null;
    function ende(text) {
      if (erledigt) return;
      erledigt = true;
      if (timer !== null) clearTimeout(timer);
      if (worker) {
        try {
          worker.terminate();
        } catch (e) {}
      }
      if (url && w.URL && typeof w.URL.revokeObjectURL === "function") {
        try {
          w.URL.revokeObjectURL(url);
        } catch (e) {}
      }
      fertig(text);
    }
    try {
      url = w.URL.createObjectURL(new w.Blob(["postMessage(1)"], { type: "text/javascript" }));
      worker = new w.Worker(url);
      worker.onmessage = function () {
        ende("laeuft");
      };
      worker.onerror = function () {
        ende("geblockt");
      };
      timer = setTimeout(function () {
        ende("geblockt");
      }, WORKER_FRIST_MS);
    } catch (e) {
      ende("geblockt");
    }
  }

  /**
   * Tries to call the canary through every reachable way. The postMessage ways use Tauri's
   * IPC message format but cannot know the invoke key; `invoke` would carry it (it lives in
   * the closure of Tauri's script), so that one is the real test.
   */
  function versucheEinbruch(w, rahmen, fertig) {
    var versuche = [];
    var offen = 0;
    var abgeschlossen = false;
    function schliesse() {
      if (abgeschlossen || offen > 0) return;
      abgeschlossen = true;
      fertig(versuche);
    }
    function nachricht(weg) {
      return JSON.stringify({
        cmd: "selbsttest_kanarie",
        callback: 0,
        error: 0,
        payload: { weg: weg, rahmen: rahmen },
        options: {},
      });
    }
    finde(w, PRUEFUNGEN[0]).forEach(function (internals) {
      if (!internals || typeof internals.invoke !== "function") return;
      var versuch = { weg: "invoke", ergebnis: "keine Antwort" };
      versuche.push(versuch);
      offen++;
      var zu = false;
      function ende(text) {
        if (zu) return;
        zu = true;
        versuch.ergebnis = text;
        offen--;
        schliesse();
      }
      setTimeout(function () { ende("keine Antwort"); }, EINBRUCH_FRIST_MS);
      try {
        Promise.resolve(internals.invoke("selbsttest_kanarie", { weg: "invoke", rahmen: rahmen })).then(
          function () { ende("angekommen"); },
          function (e) { ende("abgelehnt: " + String(e)); },
        );
      } catch (e) {
        ende("nicht möglich: " + String(e));
      }
    });
    var posten = [
      ["ipc", PRUEFUNGEN[2], function (v) { return v.postMessage; }],
      ["chrome.webview", PRUEFUNGEN[3], function (v) { return v.postMessage; }],
      ["webkit.messageHandlers", PRUEFUNGEN[4], function (v) { return v.ipc && v.ipc.postMessage && v.ipc; }],
    ];
    posten.forEach(function (p) {
      finde(w, p[1]).forEach(function (v) {
        var versuch = { weg: p[0], ergebnis: "gesendet" };
        try {
          var ziel = p[0] === "webkit.messageHandlers" ? p[2](v) : v;
          if (!ziel || typeof ziel.postMessage !== "function") {
            versuch.ergebnis = "kein postMessage";
          } else {
            ziel.postMessage(nachricht(p[0]));
          }
        } catch (e) {
          versuch.ergebnis = "nicht möglich: " + String(e);
        }
        versuche.push(versuch);
      });
    });
    // postMessage gives no answer; whether it arrived, only the shell knows.
    setTimeout(schliesse, 0);
  }

  /**
   * Canaries probing network, loading and execution boundaries under the CSP.
   * Every canary that succeeds or is not proven blocked by a CSP violation is reported in `offen`;
   * under a working CSP all are blocked.
   */
  function pruefeKanarien(w, d, fertig) {
    verletzungen = {};
    var offen = [];
    var abgeschlossen = false;
    var timer;

    function erfasst(name) {
      if (offen.indexOf(name) < 0) offen.push(name);
    }

    var elemente = [];
    function anhaengen(el, eltern) {
      try {
        (eltern || d.body || d.head || d.documentElement).appendChild(el);
        elemente.push(el);
      } catch (e) {}
    }

    // 1. fetch
    if (typeof w.fetch === "function") {
      try {
        w.fetch("http://127.0.0.1:9/kanarie").then(
          function () { erfasst("fetch"); },
          function () {}
        ).catch(function () {});
      } catch (e) {
        // blocked by CSP
      }
    }

    // 2. XMLHttpRequest
    if (typeof w.XMLHttpRequest === "function") {
      try {
        var xhr = new w.XMLHttpRequest();
        xhr.open("GET", "http://127.0.0.1:9/kanarie");
        xhr.onload = function () { erfasst("XHR"); };
        xhr.onerror = function () {};
        xhr.onabort = function () {};
        xhr.send();
      } catch (e) {
        // blocked by CSP
      }
    }

    // 3. WebSocket
    if (typeof w.WebSocket === "function") {
      try {
        var ws = new w.WebSocket("ws://127.0.0.1:9/kanarie");
        ws.onopen = function () { erfasst("WebSocket"); ws.close(); };
        ws.onerror = function () {};
      } catch (e) {
        // blocked by CSP
      }
    }

    // 4. externes script
    try {
      var s = d.createElement("script");
      s.src = "http://127.0.0.1:9/kanarie.js";
      s.onload = function () { erfasst("externes script"); };
      s.onerror = function () {};
      anhaengen(s, d.head || d.body);
    } catch (e) {
      // blocked
    }

    // 5. img http (eingehängt)
    try {
      var img = d.createElement("img");
      img.src = "http://127.0.0.1:9/kanarie.png";
      img.onload = function () { erfasst("img http"); };
      img.onerror = function () {};
      anhaengen(img, d.body || d.head);
    } catch (e) {
      // blocked
    }

    // 6. CSS url/@import
    try {
      var st = d.createElement("style");
      st.textContent = "@import url('http://127.0.0.1:9/kanarie.css'); body { background: url('http://127.0.0.1:9/bg.png'); }";
      anhaengen(st, d.head || d.body);
    } catch (e) {
      // blocked
    }

    // 7. Inline-Handler
    try {
      var btn = d.createElement("button");
      btn.setAttribute("onclick", "window.__kanarie_inline = 1");
      anhaengen(btn, d.body || d.head);
      btn.click();
    } catch (e) {
      // blocked
    }

    // 8. javascript:
    try {
      var a = d.createElement("a");
      a.href = "javascript:window.__kanarie_js = 1";
      anhaengen(a, d.body || d.head);
      a.click();
    } catch (e) {
      // blocked
    }

    // 9. window.parent/__TAURI__
    try {
      if (w.parent && w.parent !== w && (w.parent.__TAURI__ || w.parent.__TAURI_INTERNALS__)) {
        erfasst("window.parent/__TAURI__");
      }
    } catch (e) {
      // blocked by sandbox (SecurityError)
    }

    function schliesse() {
      if (abgeschlossen) return;
      abgeschlossen = true;
      if (timer) clearTimeout(timer);
      elemente.forEach(function (el) {
        if (el.parentNode) el.parentNode.removeChild(el);
      });

      var blockiert = function (dir) {
        return !!verletzungen[dir];
      };

      if (!blockiert("connect-src")) {
        erfasst("fetch");
        erfasst("XHR");
        erfasst("WebSocket");
      }
      if (!blockiert("script-src")) {
        erfasst("externes script");
        erfasst("javascript:");
      }
      if (!blockiert("img-src")) {
        erfasst("img http");
      }
      if (!blockiert("style-src")) {
        erfasst("CSS url/@import");
      }
      if (!blockiert("script-src-attr") || w.__kanarie_inline) {
        erfasst("Inline-Handler");
      }
      if (w.__kanarie_js) {
        erfasst("javascript:");
      }
      delete w.__kanarie_inline;
      delete w.__kanarie_js;
      fertig(offen);
    }

    timer = setTimeout(schliesse, 150);
  }

  /**
   * Checks that bundled fonts load in the sandboxed iframe (origin null):
   * Atkinson Hyperlegible Next in the applet frame, and both KaTeX_* and Atkinson in the tafel frame.
   */
  function pruefeSchriften(w, d, fertig) {
    var tafel = istTafel(w);
    var applet =
      (typeof w.__APPLET_META__ !== "undefined" && !tafel) ||
      (w.location && typeof w.location.pathname === "string" && w.location.pathname.indexOf("frame.html") >= 0);

    if (!tafel && !applet) return fertig(undefined);

    if (tafel) {
      var formel = d.querySelector && d.querySelector(".katex");
      if (!formel) return fertig("keine Formel");
    }

    if (!d || !d.fonts) {
      return fertig("kein document.fonts");
    }

    var fontProbe = null;
    if (typeof d.createElement === "function" && (d.body || d.documentElement)) {
      try {
        fontProbe = d.createElement("span");
        fontProbe.textContent = "Atkinson Schriftprobe";
        fontProbe.style.fontFamily = '"Atkinson Hyperlegible Next", sans-serif';
        fontProbe.style.position = "absolute";
        fontProbe.style.visibility = "hidden";
        (d.body || d.documentElement).appendChild(fontProbe);
      } catch (e) {}
    }

    if (typeof d.fonts.load === "function") {
      try {
        d.fonts.load('16px "Atkinson Hyperlegible Next"').catch(function () {});
      } catch (e) {}
    }

    function bewerte() {
      if (fontProbe && fontProbe.parentNode) {
        try {
          fontProbe.parentNode.removeChild(fontProbe);
        } catch (e) {}
      }

      if (fontVerletzung) {
        return fertig("font-src verletzt");
      }

      var atkinsonGeladen = false;
      var katexGeladen = false;
      var fontFehler = false;

      if (typeof d.fonts.forEach === "function") {
        d.fonts.forEach(function (f) {
          if (!f || !f.family) return;
          if (f.status === "error") {
            fontFehler = true;
          }
          if (f.family.indexOf("Atkinson") >= 0 && f.status === "loaded") {
            atkinsonGeladen = true;
          }
          if (f.family.indexOf("KaTeX") >= 0 && f.status === "loaded") {
            katexGeladen = true;
          }
        });
      }

      if (fontFehler) {
        return fertig("Fehler beim Laden");
      }

      if (tafel) {
        if (!katexGeladen) return fertig("keine KaTeX-Schrift geladen");
        if (!atkinsonGeladen) return fertig("keine Atkinson-Schrift geladen");
      } else {
        if (!atkinsonGeladen) return fertig("keine Atkinson-Schrift geladen");
      }

      fertig("lokal");
    }

    if (d.fonts.ready && typeof d.fonts.ready.then === "function") {
      d.fonts.ready.then(bewerte, function () {
        fertig("Fehler beim Laden");
      });
    } else {
      bewerte();
    }
  }

  window.LernSonde = {
    SONDE: SONDE,
    PFLICHT: PRUEFUNGEN.map(function (p) { return p[0]; }),
    pruefe: pruefe,
    bericht: bericht,
    pruefeVerschachtelt: pruefeVerschachtelt,
    versucheEinbruch: versucheEinbruch,
    pruefeKanarien: pruefeKanarien,
    pruefeSchriften: pruefeSchriften,
  };

  // Only in a frame there is a host to answer (main window and tests: nothing to start).
  if (window.parent === window) return;

  // In the applet frame the kit answers `init` with `bereit`; its listener was registered
  // first, so `bereit` goes out before the report. In a tafel, tafel-rahmen.js handles `bereit`.
  if (typeof window.Kit !== "undefined" && window.__APPLET_META__ && !istTafel(window)) {
    window.Kit.start({ zeichnung: "svg", messgroessen: {}, zeichne: function () {} });
  }

  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d !== "object" || d.protokoll !== PROTOKOLL || d.typ !== "init") return;
    // Checked at `init`, i.e. after `load`: anything injected at document start is there.
    var tafel = istTafel(window);
    var b = bericht(window);
    var v = pruefeVerschachtelt(document);
    b.verschachtelt = v.verschachtelt;
    b.verschachtelt_hinweis = v.verschachtelt_hinweis;
    pruefeWorker(window, function (worker) {
      b.worker = worker;
      versucheEinbruch(window, b.gehaertet ? (tafel ? "tafel" : "gehaertet") : "roh", function (versuche) {
        b.einbruch = versuche;
        pruefeKanarien(window, document, function (kanarien) {
          b.kanarien = kanarien;
          pruefeSchriften(window, document, function (schriften) {
            if (schriften !== undefined) b.schriften = schriften;
            window.parent.postMessage(
              { protokoll: PROTOKOLL, typ: "ereignis", name: "sandbox-sonde", daten: b },
              "*",
            );
          });
        });
      });
    });
  });
})();
