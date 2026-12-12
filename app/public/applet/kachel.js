// Host loader for sandboxed inline-HTML tiles (LiveKachelFrame / HansKachelBuehne).
// Receives { typ: "kachel-html", html, tokens, autoHoehe } from window.parent, executes inline
// tile scripts inside the opaque-origin sandbox, and reports content height back for auto-resize.
(function () {
  "use strict";

  var h = window.__LERN_HAERTUNG__;
  if (!h || !h.nicht_entfernbar) return;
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

  // Tile scripts injected after initial load may register DOMContentLoaded/load listeners.
  function rufeListener(fn) {
    if (typeof fn === "function") {
      Promise.resolve().then(function () {
        fn.call(document, new Event("DOMContentLoaded"));
      });
    } else if (fn && typeof fn.handleEvent === "function") {
      Promise.resolve().then(function () {
        fn.handleEvent(new Event("DOMContentLoaded"));
      });
    }
  }
  var origDocAdd = document.addEventListener.bind(document);
  document.addEventListener = function (typ, fn, opts) {
    if (typ === "DOMContentLoaded" && document.readyState !== "loading") {
      rufeListener(fn);
      return;
    }
    return origDocAdd(typ, fn, opts);
  };
  var origWinAdd = window.addEventListener.bind(window);
  window.addEventListener = function (typ, fn, opts) {
    if (typ === "load" && document.readyState === "complete") {
      rufeListener(fn);
      return;
    }
    return origWinAdd(typ, fn, opts);
  };

  var wurzel = document.getElementById("kachel-wurzel");
  if (!wurzel) {
    wurzel = document.createElement("div");
    wurzel.id = "kachel-wurzel";
    document.body.appendChild(wurzel);
  }

  var basisStil = document.createElement("style");
  basisStil.id = "kachel-basis";
  document.head.appendChild(basisStil);

  var letzterSchluessel = null;
  var letzteHoehe = 0;
  var autoHoeheAktiv = false;
  var beobachter = null;
  var mutBeobachter = null;

  function setzeBasisStil(tokens) {
    basisStil.textContent =
      ":root { " +
      (tokens || "") +
      " --line: var(--rule); --font-sans: var(--sans, system-ui, sans-serif); --font-mono: var(--mono, monospace); }\n" +
      "* { box-sizing: border-box; }\n" +
      "html, body { margin: 0; padding: 0; height: auto; background: var(--sheet, transparent); color: var(--ink, inherit); font-family: var(--font-sans); font-size: 13px; line-height: 1.4; overflow-x: hidden; }\n" +
      "#kachel-wurzel { padding: 8px; display: flow-root; }\n" +
      "svg { max-width: 100%; height: auto; display: block; }\n" +
      "button, input, select { font: inherit; color: inherit; }";
  }

  function meldeHoehe() {
    if (!autoHoeheAktiv || !wurzel) return;
    var rectH = wurzel.getBoundingClientRect ? wurzel.getBoundingClientRect().height : 0;
    var scrollH = wurzel.scrollHeight || 0;
    var hoehe = Math.ceil(Math.max(rectH, scrollH));
    if (hoehe > 0 && hoehe !== letzteHoehe) {
      letzteHoehe = hoehe;
      window.parent.postMessage({ typ: "kachel-hoehe", hoehe: hoehe }, "*");
    }
  }

  function beobachteHoehe() {
    if (beobachter) {
      beobachter.disconnect();
      beobachter = null;
    }
    if (mutBeobachter) {
      mutBeobachter.disconnect();
      mutBeobachter = null;
    }
    if (!autoHoeheAktiv || !wurzel) return;
    if (typeof ResizeObserver === "function") {
      beobachter = new ResizeObserver(meldeHoehe);
      beobachter.observe(wurzel);
    }
    if (typeof MutationObserver === "function") {
      mutBeobachter = new MutationObserver(meldeHoehe);
      mutBeobachter.observe(wurzel, { childList: true, subtree: true, attributes: true });
    }
    meldeHoehe();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(meldeHoehe);
    setTimeout(meldeHoehe, 80);
  }

  function istJsTyp(typ) {
    if (!typ) return true;
    var t = typ.trim().toLowerCase();
    return t === "text/javascript" || t === "application/javascript" || t === "module";
  }

  function fuehreSkripteAus(container) {
    var skripte = Array.prototype.slice.call(container.querySelectorAll("script"));
    for (var j = 0; j < skripte.length; j++) {
      var alt = skripte[j];
      if (alt.hasAttribute("src")) {
        // Never allow external script sources in live HTML tiles.
        alt.remove();
        continue;
      }
      if (!istJsTyp(alt.getAttribute("type"))) continue;
      var neu = document.createElement("script");
      if (alt.hasAttribute("type")) neu.setAttribute("type", alt.getAttribute("type"));
      neu.textContent = alt.textContent || "";
      alt.parentNode.replaceChild(neu, alt);
    }
  }

  function rendere(html, tokens, autoHoehe) {
    var schluessel = String(tokens || "") + "\0" + String(html || "");
    autoHoeheAktiv = autoHoehe !== false;
    if (schluessel === letzterSchluessel) {
      if (autoHoeheAktiv) meldeHoehe();
      return;
    }
    letzterSchluessel = schluessel;
    letzteHoehe = 0;

    setzeBasisStil(tokens);
    var alteStile = document.head.querySelectorAll(".kachel-benutzer-stil");
    for (var k = 0; k < alteStile.length; k++) alteStile[k].remove();
    wurzel.innerHTML = "";

    var roh = String(html || "");
    if (/<(?:!doctype|html|head|body)\b/i.test(roh) && typeof DOMParser === "function") {
      var doc = new DOMParser().parseFromString(roh, "text/html");
      var kopfStile = doc.head ? doc.head.querySelectorAll("style") : [];
      for (var s = 0; s < kopfStile.length; s++) {
        var st = document.createElement("style");
        st.className = "kachel-benutzer-stil";
        st.textContent = kopfStile[s].textContent || "";
        document.head.appendChild(st);
      }
      if (doc.body) {
        while (doc.body.firstChild) {
          wurzel.appendChild(document.adoptNode(doc.body.firstChild));
        }
      }
    } else {
      var tpl = document.createElement("template");
      tpl.innerHTML = roh;
      wurzel.appendChild(tpl.content);
    }

    fuehreSkripteAus(wurzel);
    beobachteHoehe();
  }

  origWinAdd("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || d.typ !== "kachel-html" || typeof d.html !== "string") return;
    rendere(d.html, typeof d.tokens === "string" ? d.tokens : "", d.autoHoehe);
  });

  window.parent.postMessage({ typ: "kachel-bereit" }, "*");
})();
