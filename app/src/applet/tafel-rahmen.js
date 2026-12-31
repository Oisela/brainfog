// Frame side of a tafel (docs/format/tafeln.md). Runs after KaTeX and the kit and before the
// page's own tafel.js: sets the formulas of the markup, and answers `init` like an applet, so the
// host shows the page (it waits for `bereit`) in the app's theme.
(function () {
  "use strict";
  var meta = window.__APPLET_META__ || {};
  // A tafel animation may only hold itself up (idea "Tafel-Animationen dürfen die App nicht
  // ausbremsen"): the page shares the app's process, so a drawing loop that needs too long per frame
  // freezes the whole window. Its `requestAnimationFrame` callbacks run at most 30 times a second;
  // a frame that takes long, or three heavy ones in a row, pauses the tafel with "Tafel pausiert"
  // and a button "Weiter". Timers (`setInterval`) are not watched: only what draws per frame is.
  var echtRaf = typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame.bind(window) : null;
  var MIN_ABSTAND_MS = 33;
  // One frame this long pauses at once; shorter than that only when it repeats.
  var SEHR_LANG_MS = 800;
  var LANG_MS = 120;
  var LANG_IN_FOLGE = 3;
  if (echtRaf) {
    var wartend = [];
    var naechsteNr = 1;
    var getaktet = false;
    var pausiert = false;
    var letzterLauf = -Infinity;
    var langInFolge = 0;
    var pauseBox = null;
    var jetztMs = function () {
      return typeof performance === "object" && performance.now ? performance.now() : Date.now();
    };
    var planeTakt = function () {
      if (getaktet || pausiert || !wartend.length) return;
      getaktet = true;
      echtRaf(takt);
    };
    var pausiere = function () {
      pausiert = true;
      if (!document.body || pauseBox) return;
      pauseBox = document.createElement("div");
      pauseBox.className = "tafel-pause";
      pauseBox.setAttribute("role", "status");
      var text = document.createElement("span");
      text.textContent = "Tafel pausiert: Ein Bild braucht zu lange.";
      var weiter = document.createElement("button");
      weiter.type = "button";
      weiter.textContent = "Weiter";
      weiter.addEventListener("click", function () {
        pauseBox.remove();
        pauseBox = null;
        pausiert = false;
        langInFolge = 0;
        letzterLauf = -Infinity;
        planeTakt();
      });
      pauseBox.appendChild(text);
      pauseBox.appendChild(weiter);
      document.body.appendChild(pauseBox);
    };
    var takt = function (jetzt) {
      getaktet = false;
      if (pausiert) return;
      if (jetzt - letzterLauf < MIN_ABSTAND_MS) return planeTakt();
      letzterLauf = jetzt;
      var liste = wartend;
      wartend = [];
      var start = jetztMs();
      liste.forEach(function (e) {
        try {
          e.fn(jetzt);
        } catch (err) {
          // As the browser does: reported, the other callbacks still run.
          setTimeout(function () {
            throw err;
          });
        }
      });
      var dauer = jetztMs() - start;
      langInFolge = dauer > LANG_MS ? langInFolge + 1 : 0;
      if (dauer > SEHR_LANG_MS || langInFolge >= LANG_IN_FOLGE) pausiere();
      planeTakt();
    };
    window.requestAnimationFrame = function (fn) {
      var nr = naechsteNr++;
      wartend.push({ nr: nr, fn: fn });
      planeTakt();
      return nr;
    };
    window.cancelAnimationFrame = function (nr) {
      wartend = wartend.filter(function (e) {
        return e.nr !== nr;
      });
    };
  }
  // Show script/runtime errors visibly inside the tile instead of leaving a blank area (0.7, Z4-A, point 23).
  function zeigeFehler(text) {
    if (!document.body) return;
    var box = document.querySelector(".tafel-fehler");
    if (!box) {
      box = document.createElement("p");
      box.className = "tafel-fehler";
      box.setAttribute("role", "alert");
      document.body.prepend(box);
    }
    box.textContent = "Fehler in der Kachel: " + String(text || "Unbekannter Fehler");
  }
  window.addEventListener(
    "error",
    function (e) {
      if (!e) return;
      if (e.target && e.target.tagName) {
        if (e.target.tagName === "SCRIPT") zeigeFehler("Skript konnte nicht geladen werden.");
        return;
      }
      var msg = e.message || (e.error && e.error.message) || "";
      if (/^ResizeObserver loop/.test(msg)) return;
      zeigeFehler(msg || "Laufzeitfehler");
    },
    true,
  );
  window.addEventListener("unhandledrejection", function (e) {
    var grund = e && e.reason;
    zeigeFehler((grund && grund.message) || grund || "Unbehandelter Fehler");
  });
  // frame.js inserts tafel.js dynamically after parsing, so DOMContentLoaded has already fired.
  // Tutor-built animations often wrap their start in DOMContentLoaded: fire those anyway.
  var docAdd = document.addEventListener.bind(document);
  document.addEventListener = function (typ, fn, opts) {
    if (typ === "DOMContentLoaded" && document.readyState !== "loading" && typeof fn === "function") {
      setTimeout(function () {
        try {
          fn.call(document, new Event("DOMContentLoaded"));
        } catch (err) {
          zeigeFehler((err && err.message) || err);
        }
      }, 0);
      return;
    }
    return docAdd(typ, fn, opts);
  };
  // The listener first: should setting a formula throw, the page still answers and shows.
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d !== "object" || d.protokoll !== 1 || d.typ !== "init") return;
    document.documentElement.dataset.theme = d.farbschema === "hell" ? "hell" : "dunkel";
    var th = d.thema && typeof d.thema === "object" ? d.thema : null;
    var root = document.documentElement;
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
    // A tafel has no parameters, presets or measurements; its key is its ID.
    window.parent.postMessage(
      { protokoll: 1, typ: "bereit", key: meta.key, version: meta.version, parameter: [], presets: [], messgroessen: [] },
      "*",
    );
  });
  // The picture for the tutor (BUEHNE-8): the page as the learner sees it, at the frame's width and
  // scroll position, so text over a drawing and what the window cuts off show too (Lernstunde 1. 12.).
  // A copy of the page in a foreignObject, drawn as the kit draws an applet's.
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d !== "object" || d.protokoll !== 1 || d.typ !== "bild" || typeof d.nr !== "number") return;
    // A page on the kit (Kit.start) answers itself.
    if (!window.Kit || document.querySelector(".kit")) return;
    var kopie = document.body.cloneNode(true);
    // The picture loads no style sheet of the frame (other origin), so each element carries its
    // computed style. Formulas keep none: their MathML shows on its own, as in `Kit.png`.
    // Only what differs from its parent or from the same element bare, else a drawing of 2000
    // strokes carries hundreds of properties each and misses the tutor's 5 s (review #1051).
    // Bare: in a shadow root, which the page's style sheets do not reach.
    var wirt = document.createElement("div");
    wirt.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
    document.documentElement.appendChild(wirt);
    var leer = wirt.attachShadow({ mode: "open" });
    var svgLeer = leer.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
    var muster = {};
    function werte(cs) {
      var o = {};
      for (var i = 0; i < cs.length; i++) o[cs[i]] = cs.getPropertyValue(cs[i]);
      return o;
    }
    function bar(el) {
      var art = el.namespaceURI + " " + el.localName;
      if (!muster[art]) {
        var m = document.createElementNS(el.namespaceURI, el.localName);
        (el instanceof SVGElement ? svgLeer : leer).appendChild(m);
        muster[art] = werte(getComputedStyle(m));
      }
      return muster[art];
    }
    (function mitStil(echt, k, eltern) {
      if (echt.classList && echt.classList.contains("katex")) return;
      var eigen = werte(getComputedStyle(echt));
      var m = eltern && bar(echt);
      var t = "";
      for (var n in eigen) {
        if (!eltern || eigen[n] !== eltern[n] || eigen[n] !== m[n]) t += n + ":" + eigen[n] + ";";
      }
      k.setAttribute("style", t);
      for (var j = 0; j < echt.children.length; j++) mitStil(echt.children[j], k.children[j], eigen);
    })(document.body, kopie, null);
    wirt.remove();
    kopie.querySelectorAll("script").forEach(function (s) {
      s.remove();
    });
    // A copy keeps neither a canvas's pixels nor a slider's live value.
    var leinwaende = document.querySelectorAll("canvas");
    kopie.querySelectorAll("canvas").forEach(function (c, i) {
      var r = leinwaende[i].getBoundingClientRect();
      var img = document.createElement("img");
      for (var j = 0; j < c.attributes.length; j++) img.setAttribute(c.attributes[j].name, c.attributes[j].value);
      img.style.width = r.width + "px";
      img.style.height = r.height + "px";
      try {
        img.setAttribute("src", leinwaende[i].toDataURL());
      } catch (err) {
        // A tainted canvas stays an empty box of its size.
      }
      c.replaceWith(img);
    });
    // Nor what the learner typed, ticked or chose.
    var felder = document.querySelectorAll("input, textarea, select");
    kopie.querySelectorAll("input, textarea, select").forEach(function (f, i) {
      var e = felder[i];
      if (e.tagName === "TEXTAREA") f.textContent = e.value;
      else if (e.tagName === "SELECT")
        [].forEach.call(f.options, function (o, j) {
          o.toggleAttribute("selected", e.options[j].selected);
        });
      else {
        f.setAttribute("value", e.value);
        f.toggleAttribute("checked", e.checked);
      }
    });
    var b = window.innerWidth;
    var h = window.innerHeight;
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", window.scrollX + " " + window.scrollY + " " + b + " " + h);
    var fo = document.createElementNS("http://www.w3.org/2000/svg", "foreignObject");
    fo.setAttribute("width", String(Math.max(b, document.documentElement.scrollWidth)));
    fo.setAttribute("height", String(Math.max(h, document.documentElement.scrollHeight)));
    fo.appendChild(kopie);
    svg.appendChild(fo);
    var grund = getComputedStyle(document.documentElement).backgroundColor;
    window.Kit.png(svg, b, h, grund, function (png) {
      window.parent.postMessage({ protokoll: 1, typ: "bild", nr: d.nr, png: png }, "*");
    });
  });
  // Esc and Alt+T belong to the app (close the window, tutor bar): passed on, so a focused tafel
  // does not trap them. Esc only when the page did not use it itself (its listeners may run later).
  window.addEventListener("keydown", function (e) {
    if (document.querySelector(".kit")) return;
    var esc = e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    var altT = (e.key === "t" || e.key === "T") && e.altKey && !e.ctrlKey && !e.metaKey;
    if (!esc && !altT) return;
    if (altT) e.preventDefault();
    setTimeout(function () {
      if (esc && e.defaultPrevented) return;
      window.parent.postMessage({ protokoll: 1, typ: "taste", taste: esc ? "Escape" : "Alt+T" }, "*");
    });
  });
  // A page wider than its frame (test 29. 11.: the slider "Liniendichte" ran out of the tile on both
  // sides) is drawn smaller to the frame's width instead of cut; it keeps its own sizes and layout.
  // Height stays as it is: the page scrolls (tafeln.md). In a tile on the board (`data-einpassen`,
  // AR1) nothing scrolls, so the height is fitted too: the legend below and the buttons at the
  // side show whole, at any size of the tile. What lies wholly outside counts for nothing,
  // nor what a box of the page scrolls or cuts itself (a whiteboard under 480 px scrolls, tafeln.md).
  var geplant = false;
  function passeEin() {
    geplant = false;
    var body = document.body;
    if (!body) return;
    body.style.removeProperty("zoom");
    var breite = window.innerWidth;
    var links = 0;
    var rechts = breite;
    var hoehe = window.innerHeight;
    var oben = 0;
    var unten = hoehe;
    var innen = new Set();
    body.querySelectorAll("*").forEach(function (el) {
      var p = el.parentElement;
      if (p !== body && (innen.has(p) || getComputedStyle(p).overflowX !== "visible")) return innen.add(el);
      if (el.ownerSVGElement) return;
      var r = el.getBoundingClientRect();
      if (!(r.width > 0) || r.right <= 0 || r.left >= breite) return;
      links = Math.min(links, r.left);
      rechts = Math.max(rechts, r.right);
      if (r.height > 0 && r.bottom > 0) {
        oben = Math.min(oben, r.top);
        unten = Math.max(unten, r.bottom);
      }
    });
    var f = breite / (rechts - links);
    // The page's own bottom padding counts, or the last line would touch the tile's edge.
    if (document.documentElement.dataset.einpassen === "1" && hoehe > 0) {
      f = Math.min(f, hoehe / (unten - oben + (parseFloat(getComputedStyle(body).paddingBottom) || 0)));
    }
    // Not below half size: smaller is unreadable, the tile's page then scrolls.
    f = Math.max(0.5, f);
    if (f < 0.99) body.style.setProperty("zoom", String(f));
  }
  function plane() {
    if (geplant) return;
    geplant = true;
    (echtRaf || window.requestAnimationFrame)(passeEin);
  }
  window.addEventListener("resize", plane);
  // The page's own script builds its parts after this one runs. Only new or removed elements: a
  // simulation that writes a value as text in every frame must not measure the page in every frame,
  // nor one that builds its svg anew in every frame (nothing inside an svg is measured, `passeEin`).
  var element = function (n) {
    return n.nodeType === 1;
  };
  new MutationObserver(function (liste) {
    var neu = function (m) {
      return !(m.target instanceof SVGElement) && ([].some.call(m.addedNodes, element) || [].some.call(m.removedNodes, element));
    };
    if (liste.some(neu)) plane();
  }).observe(document.documentElement, { childList: true, subtree: true });
  plane();
  if (typeof window.renderMathInElement === "function") {
    window.renderMathInElement(document.body, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\[", right: "\\]", display: true },
        { left: "\\(", right: "\\)", display: false },
        { left: "$", right: "$", display: false },
      ],
      trust: function (ctx) {
        return ctx.command === "\\htmlClass" && /^(neu|t-[a-z0-9-]+)$/.test(ctx.class || "");
      },
      throwOnError: false,
    });
  }
})();
