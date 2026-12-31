// Host loader for sandboxed inline-HTML tiles (LiveKachelFrame / HansKachelBuehne).
// Receives { typ: "kachel-html", html, tokens, autoHoehe } from window.parent, executes inline
// tile scripts inside the opaque-origin sandbox, and reports content height back for auto-resize.
(function () {
  "use strict";

  // Fail closed: without a clean run of haertung.js the tile could reach the Tauri IPC.
  if (typeof window.__LERN_HAERTUNG_OK__ !== "function" || !window.__LERN_HAERTUNG_OK__()) return;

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

  var letztesHtml = null;
  var assetsLaden = false;
  var neuesteKachel = null;
  var letzteHoehe = 0;
  var autoHoeheAktiv = false;
  var beobachter = null;
  var mutBeobachter = null;
  var canvasBeobachter = null;

  function setzeBasisStil(tokens) {
    basisStil.textContent =
      ":root { " +
      (tokens || "") +
      " --line: var(--rule); --font-sans: var(--sans, system-ui, sans-serif); --font-mono: var(--mono, monospace); }\n" +
      "* { box-sizing: border-box; }\n" +
      "html, body { margin: 0; padding: 0; height: auto; background: var(--sheet, transparent); color: var(--ink, inherit); font-family: var(--font-sans); font-size: var(--fs-text, 15px); line-height: 1.4; overflow-x: hidden; }\n" +
      "#kachel-wurzel { padding: 8px; display: flow-root; }\n" +
      "canvas { display: block; max-width: 100%; }\n" +
      "svg { max-width: 100%; height: auto; display: block; }\n" +
      ".katex { font-size: max(1rem, 1.05em); }\n" +
      ".katex-display { box-sizing: border-box; display: block; width: 100%; max-width: 100%; min-width: 0; margin: 8px auto; padding-block: 4px; font-size: max(1.05rem, 1.1em); text-align: center; overflow-x: auto; overflow-y: hidden; }\n" +
      ".katex-display > .katex { display: block; box-sizing: border-box; width: max-content; min-width: 100%; text-align: center; }\n" +
      "button, input, select { font: inherit; color: inherit; }";
  }

  function sichereCanvasElement(c) {
    var r = c.getBoundingClientRect ? c.getBoundingClientRect() : { width: 0, height: 0 };
    if (r.width < 16 && !c.getAttribute("width")) {
      c.style.minWidth = "200px";
      c.width = 240;
    }
    if (r.height < 16 && !c.getAttribute("height")) {
      c.style.minHeight = "200px";
      c.height = 220;
    }
    if (!c.width) c.width = Math.max(200, Math.round(c.clientWidth || r.width || 240));
    if (!c.height) c.height = Math.max(180, Math.round(c.clientHeight || r.height || 220));
  }

  // Ensures canvases never stay 0x0 on mount without touching or wrapping tile script source (#1911).
  function sichereCanvas(container) {
    if (canvasBeobachter) {
      canvasBeobachter.disconnect();
      canvasBeobachter = null;
    }
    var canvases = container.querySelectorAll("canvas");
    if (!canvases.length) return;
    var gemerkt = typeof WeakMap === "function" ? new WeakMap() : null;
    if (typeof ResizeObserver === "function") {
      canvasBeobachter = new ResizeObserver(function (eintraege) {
        var geaendert = false;
        for (var i = 0; i < eintraege.length; i++) {
          var c = eintraege[i].target;
          var cr = eintraege[i].contentRect || {};
          var w = Math.round(cr.width || c.clientWidth || 0);
          var h = Math.round(cr.height || c.clientHeight || 0);
          if (w < 16 || h < 16) continue;
          var prev = gemerkt ? gemerkt.get(c) : null;
          if (!prev || prev[0] !== w || prev[1] !== h) {
            if (gemerkt) gemerkt.set(c, [w, h]);
            if (!c.width || !c.height) {
              c.width = w;
              c.height = h;
            }
            geaendert = true;
          }
        }
        if (geaendert) window.dispatchEvent(new Event("resize"));
      });
    }
    for (var i = 0; i < canvases.length; i++) {
      sichereCanvasElement(canvases[i]);
      if (canvasBeobachter) canvasBeobachter.observe(canvases[i]);
    }
  }

  function pruefeCanvasNachSkript(container) {
    if (!container.querySelector("canvas")) return;
    var raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : function (fn) {
            setTimeout(fn, 0);
          };
    raf(function () {
      var hatteNull = false;
      var canvases = container.querySelectorAll("canvas");
      for (var i = 0; i < canvases.length; i++) {
        var c = canvases[i];
        if (c.width === 0 || c.height === 0) {
          hatteNull = true;
          var r = c.getBoundingClientRect ? c.getBoundingClientRect() : { width: 0, height: 0 };
          c.width = Math.max(200, Math.round(c.clientWidth || r.width || 240));
          c.height = Math.max(180, Math.round(c.clientHeight || r.height || 220));
        }
      }
      if (hatteNull) window.dispatchEvent(new Event("resize"));
    });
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

  function rendere(roh, geruest) {
    letzteHoehe = 0;
    var alteStile = document.head.querySelectorAll(".kachel-benutzer-stil");
    for (var k = 0; k < alteStile.length; k++) alteStile[k].remove();
    wurzel.innerHTML = "";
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

    if (typeof window.renderMathInElement === "function") {
      window.renderMathInElement(wurzel, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "\\(", right: "\\)", display: false },
          { left: "$", right: "$", display: false },
        ],
        throwOnError: false,
      });
    }
    sichereCanvas(wurzel);
    fuehreSkripteAus(wurzel);
    pruefeCanvasNachSkript(wurzel);
    if (geruest && !window.Erklaer) {
      wurzel.querySelectorAll("[data-schritt]").forEach(function (el) { el.classList.add("erklaer-an"); });
    }
    beobachteHoehe();
    if (geruest) window.parent.postMessage({ typ: "kachel-geladen", geruest: true }, "*");
  }

  function ladeSkripte(urls, fertig) {
    var i = 0;
    function weiter() {
      if (i === urls.length) {
        fertig();
        return;
      }
      var script = document.createElement("script");
      script.src = urls[i++];
      script.onload = script.onerror = weiter;
      document.head.appendChild(script);
    }
    weiter();
  }

  origWinAdd("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || d.typ !== "kachel-html" || typeof d.html !== "string") return;
    autoHoeheAktiv = d.autoHoehe !== false;
    document.documentElement.dataset.theme = d.theme === "dunkel" ? "dunkel" : "hell";
    if (typeof d.farbwelt === "string") document.documentElement.dataset.farbwelt = d.farbwelt;
    var root = document.documentElement;
    var th = d.thema && typeof d.thema === "object" ? d.thema : null;
    var hexRe = /^#[0-9a-f]{3,8}$/i;
    var softRe = /^(?:#[0-9a-f]{3,8}|color-mix\(in srgb,\s*#[0-9a-f]{3,8}\s+\d{1,3}%,\s*var\(--[a-z0-9-]+\)\))$/i;
    if (th && (th.grundHell === "weiss" || th.grundHell === "warm")) root.dataset.grundHell = th.grundHell;
    else delete root.dataset.grundHell;
    if (th && (th.grundDunkel === "schwarz" || th.grundDunkel === "nacht" || th.grundDunkel === "warm" || th.grundDunkel === "optik")) {
      root.dataset.grundDunkel = th.grundDunkel;
    } else {
      delete root.dataset.grundDunkel;
    }
    if (th && typeof th.akzent === "string" && hexRe.test(th.akzent)) root.style.setProperty("--accent", th.akzent);
    else root.style.removeProperty("--accent");
    if (th && typeof th.akzentSoft === "string" && softRe.test(th.akzentSoft)) root.style.setProperty("--accent-soft", th.akzentSoft);
    else root.style.removeProperty("--accent-soft");
    if (th && typeof th.aufAkzent === "string" && hexRe.test(th.aufAkzent)) root.style.setProperty("--on-accent", th.aufAkzent);
    else root.style.removeProperty("--on-accent");
    setzeBasisStil(typeof d.tokens === "string" ? d.tokens : "");
    if (assetsLaden) {
      neuesteKachel = d;
      return;
    }
    if (letztesHtml === d.html) {
      if (autoHoeheAktiv) meldeHoehe();
      return;
    }

    // The host gives new tiles a fresh frame, so the libraries are loaded once per frame.
    if (letztesHtml === null) {
      (d.stile || []).forEach(function (url) {
        var link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = url;
        document.head.appendChild(link);
      });
      assetsLaden = true;
      neuesteKachel = d;
      ladeSkripte(d.skripte || [], function () {
        assetsLaden = false;
        letztesHtml = neuesteKachel.html;
        rendere(letztesHtml, neuesteKachel.geruest === true);
      });
    } else {
      letztesHtml = d.html;
      rendere(letztesHtml, d.geruest === true);
    }
  });

  window.parent.postMessage({ typ: "kachel-bereit" }, "*");
})();
