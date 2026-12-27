// Grundgerüst of an explanation tile (docs/versionen/v0.8.9.md, "Vertrag des Grundgerüsts").
// Loaded by the frame (rahmen.ts) only for a tafel with `geruest: 1`, after KaTeX and
// tafel-rahmen.js and before the page's tafel.js. The page only declares (steps, parts,
// sliders, motion); this script draws the pointer layer, answers the app's commands, keeps the
// time limit and runs the probe. It never talks to anything but the parent window.
(function () {
  "use strict";
  var NAME = /^[a-z0-9-]{1,40}$/;
  var ARTEN = ["zeiger", "kreis", "pfeil", "farbe", "streichen"];
  var NS = "http://www.w3.org/2000/svg";
  var TAKT_MS = 200;
  var BILD_LANGSAM_MS = 50;
  var BILD_ZU_LANG_MS = 200;
  var PULS_MS = 500;
  var MELDUNG = "Diese Kachel rechnet zu lange und ist angehalten.";
  // Bounds of what goes to the host, below its parser's limits (protokoll.ts).
  var MAX_BEFUNDE = 50;
  // As in protokoll.ts: a longer list would make the app drop probe_ende.
  var MAX_LISTE = 200;

  var stand = 0;
  var bei = {};
  var teilFn = {};
  var regler = {};
  var bilder = [];
  var marken = [];
  var fehler = [];
  var tempo = 1;
  var angehalten = false;
  // The step whose bei function runs now; motion laid there belongs to it (0 = the page itself).
  var imSchritt = 0;

  function sende(n) {
    n.protokoll = 1;
    window.parent.postMessage(n, "*");
  }
  function kurz(t) {
    t = String(t).replace(/\s+/g, " ").trim();
    return t.length > 40 ? t.slice(0, 39) + "…" : t;
  }
  function liste(namen) {
    return namen.length ? namen.join(", ") : "keine";
  }
  function melde(e) {
    // Visible in the tile (tafel-rahmen.js shows error events) and kept for the probe.
    if (typeof window.reportError === "function") window.reportError(e);
    else fehler.push(String((e && e.message) || e));
  }
  window.addEventListener("error", function (e) {
    if (!e || (e.target && e.target.tagName)) return;
    var msg = e.message || (e.error && e.error.message) || "";
    if (msg && !/^ResizeObserver loop/.test(msg) && fehler.length < MAX_BEFUNDE) fehler.push(msg);
  });
  window.addEventListener("unhandledrejection", function (e) {
    var g = e && e.reason;
    if (fehler.length < MAX_BEFUNDE) fehler.push(String((g && g.message) || g || "Unbehandelter Fehler"));
  });

  // ---- steps ----
  function schrittVon(el) {
    var n = parseInt(el.getAttribute("data-schritt"), 10);
    return isNaN(n) ? 0 : n;
  }
  function gueltigerName(name) {
    return typeof name === "string" && NAME.test(name);
  }
  function schritte() {
    var max = 0;
    document.querySelectorAll("[data-schritt]").forEach(function (e) {
      max = Math.max(max, schrittVon(e));
    });
    Object.keys(bei).forEach(function (k) {
      var n = Number(k);
      if (isFinite(n) && n > max) max = n;
    });
    return max;
  }
  // The step from which an element shows: the latest of its own and its ancestors'.
  function abSchritt(el) {
    var ab = 0;
    for (var s = el.closest("[data-schritt]"); s; s = s.parentElement && s.parentElement.closest("[data-schritt]")) {
      ab = Math.max(ab, schrittVon(s));
    }
    return ab;
  }
  function setzeSchritt(n) {
    if (angehalten) return [];
    var fehlerHier = [];
    var von = n > stand ? stand + 1 : 1;
    var einer = n === stand + 1;
    neuerZug();
    if (n < stand) marken.slice().forEach(nimmWeg);
    else wischen(false);
    stand = n;
    // Steps from `von` on run anew or no longer: their motion and their sliders go.
    bilder = bilder.filter(function (b) {
      return b.k < von;
    });
    Object.keys(regler).forEach(function (name) {
      if (regler[name].k < von) return;
      regler[name].zeile.remove();
      delete regler[name];
    });
    if (leiste && !leiste.children.length) leiste.remove();
    document.querySelectorAll("[data-schritt]").forEach(function (e) {
      e.classList.toggle("erklaer-an", schrittVon(e) <= n);
    });
    for (var k = von; k <= n; k++) {
      (bei[k] || []).slice().forEach(function (fn) {
        if (angehalten) return;
        // Each step function counts on its own: a jump and the probe run many in one task.
        aufgabe = -1;
        imSchritt = k;
        try {
          fn();
        } catch (e) {
          fehlerHier.push("Schritt " + k + ": " + ((e && e.message) || e));
          // Into the error list (via the error event), so the probe reports it too.
          melde(e);
        }
        imSchritt = 0;
      });
    }
    if (einer && dauer(1)) tippe(Array.prototype.slice.call(document.querySelectorAll('.zeile[data-schritt="' + n + '"]')));
    if (!n) mausWeg();
    else pruefeMausOhneZeiger();
    if (!PROBE) planeHoehe();
    return fehlerHier;
  }
  // Hide the mouse after the step's commands settle if no active mark is pointing at anything (#2021).
  function pruefeMausOhneZeiger() {
    if (PROBE) return;
    var meinZug = zug;
    setTimeout(function () {
      if (meinZug !== zug || wartend) return;
      if (!marken.some(function (m) { return m.art !== "streichen"; })) mausWeg();
    }, 50);
  }

  // ---- parts ----
  function domTeile() {
    var namen = [];
    document.querySelectorAll("[data-teil]").forEach(function (e) {
      var n = e.getAttribute("data-teil");
      if (gueltigerName(n) && namen.indexOf(n) < 0) namen.push(n);
    });
    return namen;
  }
  function alleTeile() {
    var namen = domTeile();
    Object.keys(teilFn).forEach(function (n) {
      if (namen.indexOf(n) < 0) namen.push(n);
    });
    return namen.sort();
  }
  function teilEl(name) {
    return gueltigerName(name) ? document.querySelector('[data-teil="' + name + '"]') : null;
  }
  // A part as {x, y, b, h} in page pixels, or the reason the tutor gets when there is none.
  function rechteck(name) {
    if (teilFn[name]) {
      var r = teilFn[name]();
      if (!r || ![r.x, r.y, r.b, r.h].every(isFinite)) return "Teil „" + name + "“ hat gerade keine Stelle.";
      return r;
    }
    var el = teilEl(name);
    if (!el) return "Teil „" + name + "“ gibt es nicht; es gibt: " + liste(alleTeile()) + ".";
    var ab = abSchritt(el);
    if (ab > stand) return "Teil „" + name + "“ ist erst ab Schritt " + ab + " zu sehen (jetzt Schritt " + stand + ").";
    var b = umriss(el);
    if (document.body && document.body.getBoundingClientRect().width > 0 && !(b.width > 0 || b.height > 0)) {
      return "Teil „" + name + "“ hat gerade keine sichtbare Fläche.";
    }
    return { x: b.left + window.scrollX, y: b.top + window.scrollY, b: b.width, h: b.height };
  }

  // ---- pointer layer ----
  // Hans's mouse and his marks (the user's rules of 30. 11.): one mouse in the tile, which travels
  // straight to the place, draws the mark while it runs along it and then rests where it covers
  // nothing. Only transform and stroke-dashoffset move, through WAAPI and whatever the system says
  // about motion: here motion is the lesson. Only the app's own setting "aus" stills it.
  var schicht = null;
  var maus = null;
  // The tip of the mouse in page pixels; null while the tile has none.
  var mausBei = null;
  var kette = Promise.resolve();
  var zug = 0;
  var wartend = 0;
  var laufend = [];
  // The probe does not animate: marks stand, and the mouse is where it would come to rest.
  var PROBE = false;
  function zeigeSchicht() {
    if (!schicht || !schicht.isConnected) {
      schicht = document.createElementNS(NS, "svg");
      schicht.setAttribute("class", "erklaer-zeige");
      schicht.setAttribute("aria-hidden", "true");
      document.body.appendChild(schicht);
    }
    return schicht;
  }
  function form(tag, attr, klasse) {
    var e = document.createElementNS(NS, tag);
    Object.keys(attr).forEach(function (k) {
      e.setAttribute(k, String(attr[k]));
    });
    if (klasse) e.setAttribute("class", klasse);
    return e;
  }
  function dauer(ms) {
    return PROBE || document.documentElement.dataset.bewegung === "aus" ? 0 : ms / tempo;
  }
  function ort(p) {
    return "translate(" + p.x + "px," + p.y + "px)";
  }
  function mausSetze(p) {
    if (!maus || !maus.isConnected) {
      maus = form("g", {}, "erklaer-maus");
      maus.appendChild(form("polygon", { points: "0,0 0,21.7 6.1,17 10.2,25.8 13.6,24.4 9.5,15.6 17,15.6" }));
      zeigeSchicht().appendChild(maus);
    }
    mausBei = p;
    maus.style.transform = ort(p);
  }
  function mausWeg() {
    if (maus) maus.remove();
    maus = mausBei = null;
  }
  var tippeAktiv = null;
  function tippeFertig() {
    if (!tippeAktiv) return;
    tippeAktiv.seiten.forEach(function (e) {
      e.style.clipPath = "";
    });
    tippeAktiv.luecken.forEach(function (l) {
      l.style.visibility = "";
    });
    tippeAktiv = null;
    if (cursor) cursor.classList.remove("an");
  }
  // A new step: what still runs jumps to its end, what waits appears at once.
  function neuerZug() {
    zug++;
    laufend.splice(0).forEach(function (a) {
      a.finish();
    });
    tippeFertig();
  }
  // Plays the keyframes; the end state is set inline first, so nothing has to stay "filled".
  function spiele(el, frames, ms, ende) {
    Object.keys(ende).forEach(function (k) {
      el.style[k] = ende[k];
    });
    if (!ms || typeof el.animate !== "function") return Promise.resolve();
    var a = el.animate(frames, { duration: ms, easing: "linear" });
    laufend.push(a);
    return a.finished.catch(function () {});
  }
  // Straight from where the mouse stands to the place, bowed a little so it does not run along a
  // line of text. A tile without a mouse gets it at the place.
  function fahre(ziel, ruhig) {
    var a = mausBei;
    var d = a ? Math.hypot(ziel.x - a.x, ziel.y - a.y) : 0;
    if (d < 1 || !maus || !maus.isConnected || !dauer(1)) {
      mausSetze(ziel);
      return Promise.resolve();
    }
    var bug = Math.min(36, d * 0.15);
    var cx = (a.x + ziel.x) / 2 - ((ziel.y - a.y) / d) * bug;
    var cy = (a.y + ziel.y) / 2 + ((ziel.x - a.x) / d) * bug;
    var frames = [];
    for (var i = 0; i <= 16; i++) {
      var t = i / 16, u = 1 - t;
      frames.push({ transform: ort({ x: u * u * a.x + 2 * u * t * cx + t * t * ziel.x, y: u * u * a.y + 2 * u * t * cy + t * t * ziel.y }) });
    }
    mausBei = ziel;
    return spiele(maus, frames, dauer(Math.min(1100, Math.max(250, d / (ruhig ? 0.5 : 1.1)))), { transform: ort(ziel) });
  }

  // Horizontal clip box when a formula sits inside a scrolling/clipping display box (#3055).
  function formelClip(e) {
    if (!e || typeof e.closest !== "function" || typeof window.getComputedStyle !== "function") return null;
    var box = e.closest(".katex-display, .formel-zeile");
    if (!box || !/^(auto|scroll|hidden|clip)$/.test(window.getComputedStyle(box).overflowX)) return null;
    var br = box.getBoundingClientRect();
    return br.width > 0 ? br : null;
  }
  function clipH(q, clip) {
    if (!clip) return q;
    var cl = Math.max(q.left, clip.left), cr = Math.min(q.right, clip.right);
    return cr > cl ? { left: cl, top: q.top, right: cr, bottom: q.bottom, width: cr - cl, height: q.bottom - q.top } : null;
  }
  // Scales wide display formulas down to the 1rem readability floor (#2025, #3055);
  // formulas still wider at 1rem fall back to horizontal scrolling inside `.katex-display`.
  function passeFormelnEin() {
    var minPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
    var liste = document.querySelectorAll(".katex-display");
    for (var i = 0; i < liste.length; i++) {
      var kd = liste[i];
      var k = kd.querySelector(".katex");
      if (!k) continue;
      if (k.hasAttribute("data-erklaer-fs")) {
        var orig = k.getAttribute("data-erklaer-fs");
        if (orig) k.style.fontSize = orig;
        else k.style.removeProperty("font-size");
        k.removeAttribute("data-erklaer-fs");
      }
      var verfuegbar = kd.clientWidth;
      var innen = Math.max(k.scrollWidth || 0, k.getBoundingClientRect().width || 0);
      if (!(verfuegbar > 0) || !(innen > verfuegbar + 1)) continue;
      var basis = parseFloat(window.getComputedStyle(k).fontSize);
      if (!(basis > minPx)) continue;
      var ziel = Math.max(minPx, (basis * (verfuegbar - 2)) / innen);
      k.setAttribute("data-erklaer-fs", k.style.fontSize || "");
      k.style.fontSize = ziel.toFixed(2) + "px";
    }
  }
  // The real outline of what is set there. KaTeX's own boxes are only as high as a line of text, so
  // fractions, roots and exponents stick out of them: take the glyphs, fraction lines and root
  // signs, and what else is drawn in the part.
  function umriss(e) {
    if (e.matches && e.matches(".katex-display, .formel-zeile") && formelClip(e)) return e.getBoundingClientRect();
    if (e.namespaceURI === NS || !(e.closest(".katex") || e.querySelector(".katex"))) return e.getBoundingClientRect();
    var l = Infinity, t = Infinity, r = -Infinity, u = -Infinity;
    function nimm(q) {
      if (!q || !(q.width > 0 && q.height > 0)) return;
      l = Math.min(l, q.left);
      t = Math.min(t, q.top);
      r = Math.max(r, q.right);
      u = Math.max(u, q.bottom);
    }
    var gang = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    var bereich = document.createRange();
    for (var n = gang.nextNode(); n; n = gang.nextNode()) {
      if (!n.nodeValue.trim() || n.parentElement.closest(".katex-mathml")) continue;
      bereich.selectNodeContents(n);
      nimm(clipH(bereich.getBoundingClientRect(), formelClip(n.parentElement)));
    }
    // The root sign is an SVG far wider than what shows: its clipping box is the visible part.
    e.querySelectorAll(".hide-tail, .frac-line, svg, canvas, img").forEach(function (x) {
      if (x.matches(".hide-tail, .frac-line") || !x.closest(".katex")) nimm(clipH(x.getBoundingClientRect(), formelClip(x)));
    });
    return l < r ? { left: l, top: t, right: r, bottom: u, width: r - l, height: u - t } : e.getBoundingClientRect();
  }
  // What Hans must not cover (rules 2, 4 and 11), in page pixels: each label and formula with its
  // outline, each line of an SVG drawing as points along it (an area counts with its edge only),
  // each slider. `kommt` marks what only a later step shows.
  // shortcut: what a canvas or an image shows is not known, so they count as free; upgrade when a
  // canvas template needs its drawing kept clear.
  function boxen() {
    var aus = [];
    var sx = window.scrollX, sy = window.scrollY;
    function nimm(r, o) {
      if (r.right - r.left > 0 && r.bottom - r.top > 0) aus.push({ l: r.left + sx, t: r.top + sy, r: r.right + sx, u: r.bottom + sy, art: o.art, text: o.text, el: o.el, kommt: o.ab > stand });
    }
    beschriftungen(true).forEach(function (a) {
      (a.formel ? [umriss(a.el)] : a.rects).forEach(function (r) {
        nimm(r, { art: "text", text: a.text, el: a.el, ab: a.ab });
      });
    });
    document.querySelectorAll("svg *").forEach(function (e) {
      if (typeof e.getTotalLength !== "function" || e.closest(".erklaer-zeige, .katex, defs, marker, clipPath, mask, pattern, symbol")) return;
      var L = e.getTotalLength();
      var b = e.getBoundingClientRect();
      // Not drawn (display: none) has neither a box nor a place.
      var m = L && (b.width || b.height) ? e.getScreenCTM() : null;
      if (!m) return;
      var svg = e.ownerSVGElement;
      var clip = svg && typeof window.getComputedStyle === "function" && /^(hidden|clip)$/.test(window.getComputedStyle(svg).overflow) ? svg.getBoundingClientRect() : null;
      var teil = e.closest("[data-teil]");
      var o = { art: "zeichnung", text: teil ? teil.getAttribute("data-teil") : "", el: e, ab: abSchritt(e) };
      // Never more than 2000 points a shape, however long its line is.
      for (var t = 0, d = Math.max(3, L / 2000); t <= L; t += d) {
        var p = e.getPointAtLength(t);
        var x = m.a * p.x + m.c * p.y + m.e, y = m.b * p.x + m.d * p.y + m.f;
        var l = x - 1.5, tp = y - 1.5, r = x + 1.5, u = y + 1.5;
        if (clip) {
          l = Math.max(l, clip.left);
          tp = Math.max(tp, clip.top);
          r = Math.min(r, clip.right);
          u = Math.min(u, clip.bottom);
        }
        nimm({ left: l, top: tp, right: r, bottom: u }, o);
      }
    });
    Object.keys(regler).forEach(function (n) {
      nimm(regler[n].zeile.getBoundingClientRect(), { art: "regler", text: n, el: regler[n].zeile, ab: 0 });
    });
    return aus;
  }
  // The first box that lies on the rectangle, if any.
  function liegtAuf(B, x0, y0, x1, y1) {
    for (var i = 0; i < B.length; i++) {
      if (x0 < B[i].r && x1 > B[i].l && y0 < B[i].u && y1 > B[i].t) return B[i];
    }
    return null;
  }
  // Where the mouse comes to rest it covers no formula, text or drawing (rule 2). It stays where it
  // is while that is free and moves only when it is not: to the nearest free place right of or
  // below it, left only when nothing is free on the right (rule 10), and first to a place the steps
  // still to come leave free as well.
  function ruheOrt() {
    var alle = boxen();
    var jetzt = alle.filter(function (b) {
      return !b.kommt;
    });
    // The mouse hangs 17 × 26 px down and right of its tip; 5 px of air around it.
    function frei(B) {
      return function (p) {
        return !liegtAuf(B, p.x - 5, p.y - 5, p.x + 22, p.y + 31);
      };
    }
    var von = mausBei;
    if (von && frei(jetzt)(von)) return null;
    if (!von) {
      // Hans turns to this tile: the mouse comes beside what the step just showed.
      var neu = null;
      document.querySelectorAll('[data-schritt="' + stand + '"]').forEach(function (e) {
        var r = e.getBoundingClientRect();
        if (!neu && (r.width > 0 || r.height > 0)) neu = r;
      });
      if (!neu) return null;
      von = { x: neu.right + window.scrollX + 10, y: neu.top + window.scrollY + neu.height / 2 - 8 };
    }
    var B = Math.max(document.documentElement.scrollWidth, document.documentElement.clientWidth);
    var H = Math.max(document.documentElement.scrollHeight, document.documentElement.clientHeight);
    var orte = [];
    [0, 14, 28, 44, 62, 84, 110, 140, 180].forEach(function (dy) {
      [0, 24, -24, 52, -52, 90, -90, 140, -140, 200, -200, 270, -270, 350, -350].forEach(function (dx) {
        var p = { x: von.x + dx, y: von.y + dy, d: Math.hypot(dx, dy) };
        if (p.x >= 2 && p.x + 19 <= B && p.y >= 2 && p.y + 28 <= H) orte.push(p);
      });
    });
    orte.sort(function (u, v) {
      return u.d - v.d;
    });
    function erster(seite) {
      return seite.filter(frei(alle))[0] || seite.filter(frei(jetzt))[0];
    }
    var rechts = orte.filter(function (p) {
      return p.x >= von.x;
    });
    var links = orte.filter(function (p) {
      return p.x < von.x;
    });
    // Without a free place the mouse stays (the probe reports it); a new one still has to show.
    return erster(rechts) || erster(links) || (mausBei ? null : orte[0] || null);
  }
  function ruhe() {
    var z = ruheOrt();
    if (z) return fahre(z, true);
  }

  // Shapes after the muster the user approved (30. 11.). `.erklaer-zieht` is drawn along its length
  // while the mouse runs along it.
  function zeichne(m) {
    var r = m.r;
    var g = form("g", { "data-art": m.art });
    m.ab = 0;
    var breite = Math.max(document.documentElement.clientWidth, document.documentElement.scrollWidth);
    var hoehe = Math.max(document.documentElement.clientHeight, document.documentElement.scrollHeight);
    // "zeiger" is the mouse alone: its tip just below the place, clamped inside the tile so it
    // covers nothing it points at and never points off-screen (#2021).
    var spx = r.x + Math.min(r.b * 0.4, 60);
    var spy = r.y + r.h + 6;
    m.spitze = {
      x: breite > 24 ? Math.max(4, Math.min(breite - 20, spx)) : spx,
      y: hoehe > 32 ? Math.max(4, Math.min(hoehe - 28, spy)) : spy,
    };
    if (m.art === "kreis") {
      // A rounded frame around the outline with air all round, clamped inside the tile inset (#1928)
      // so the 2.6 px stroke is never clipped at the iframe edges.
      var pad = 3;
      var x0 = Math.max(pad, r.x - 6), y0 = Math.max(pad, r.y - 6);
      var x1 = breite > x0 + pad + 4 ? Math.min(breite - pad, r.x + r.b + 6) : r.x + r.b + 6;
      var y1 = hoehe > y0 + pad + 4 ? Math.min(hoehe - pad, r.y + r.h + 6) : r.y + r.h + 6;
      var q = Math.min(10, (x1 - x0) / 2, (y1 - y0) / 2), cx = (x0 + x1) / 2;
      var bogen = " A" + q + "," + q + " 0 0 1 ";
      var d = "M" + cx + "," + y1 + " H" + (x0 + q) + bogen + x0 + "," + (y1 - q) + " V" + (y0 + q) + bogen + (x0 + q) + "," + y0;
      d += " H" + (x1 - q) + bogen + x1 + "," + (y0 + q) + " V" + (y1 - q) + bogen + (x1 - q) + "," + y1 + " H" + cx;
      g.appendChild(form("path", { d: d }, "erklaer-linie erklaer-zieht"));
    } else if (m.art === "farbe") {
      // For a part inside a formula, where a frame would cut its neighbours: a marker stroke as high
      // as the part, swept from left to right while the mouse runs just below it.
      var cy = r.y + r.h / 2;
      g.appendChild(form("line", { x1: r.x - 3, y1: cy, x2: r.x + r.b + 3, y2: cy, "stroke-width": r.h + 4 }, "erklaer-farbe erklaer-zieht"));
      m.ab = r.h / 2 + 8;
    } else if (m.art === "streichen") {
      g.appendChild(form("line", { x1: r.x + r.b + 2, y1: r.y + 3, x2: r.x - 2, y2: r.y + r.h - 3 }, "erklaer-strich erklaer-zieht"));
    } else if (m.art === "pfeil") {
      // Around the content on the right, never through text; kept inside the tile.
      var n = m.nach;
      var px = r.x + r.b + 5, py = r.y + r.h / 2, nx = n.x + n.b + 5, ny = n.y + n.h / 2;
      var aussen = Math.min(Math.max(px, nx) + 46, document.documentElement.scrollWidth - 4);
      g.appendChild(form("path", { d: "M" + px + "," + py + " C" + aussen + "," + py + " " + aussen + "," + ny + " " + (nx + 2) + "," + ny }, "erklaer-linie erklaer-zieht"));
      g.appendChild(form("path", { d: "M" + (nx + 11) + "," + (ny - 6) + " L" + (nx + 2) + "," + ny + " L" + (nx + 11) + "," + (ny + 6) }, "erklaer-linie"));
    }
    if (m.g) m.g.replaceWith(g);
    else {
      // Below the mouse, which lies on top of all marks.
      var s = zeigeSchicht();
      s.insertBefore(g, maus && maus.parentNode === s ? maus : null);
    }
    m.g = g;
  }
  // Queues a mark: first the mouse travels there, then the mark grows along the mouse's path, then
  // the mouse rests. A newer step (zug) makes every pending mark stand at once.
  function auftrag(m) {
    var g = m.g;
    var meinZug = zug;
    var striche = Array.prototype.slice.call(g.querySelectorAll(".erklaer-zieht"));
    var rest = Array.prototype.slice.call(g.children).filter(function (e) {
      return striche.indexOf(e) < 0;
    });
    var L = striche.map(function (e) {
      return typeof e.getTotalLength === "function" ? e.getTotalLength() : 0;
    });
    // Without a length (no layout) there is no path to run along: the mouse points at the place.
    var bahn = striche.length > 0 && L.every(Boolean);
    function punkt(i, t) {
      var q = striche[i].getPointAtLength(t);
      return { x: q.x, y: q.y + m.ab };
    }
    if (PROBE || (striche.length && !bahn)) return mausSetze(bahn ? punkt(L.length - 1, L[L.length - 1]) : m.spitze);
    striche.forEach(function (e, i) {
      e.style.strokeDasharray = String(L[i]);
      e.style.strokeDashoffset = String(L[i]);
    });
    rest.forEach(function (e) {
      e.style.opacity = "0";
    });
    wartend++;
    kette = kette
      .then(function () {
        if (meinZug !== zug || !g.isConnected) return;
        return striche.reduce(function (vor, e, i) {
          return vor.then(function () {
            if (meinZug !== zug) return;
            var n = Math.max(8, Math.round(L[i] / 8));
            var frames = [];
            var q;
            for (var j = 0; j <= n; j++) {
              q = punkt(i, (L[i] * j) / n);
              frames.push({ transform: ort(q) });
            }
            var ms = dauer(Math.min(1300, Math.max(320, L[i] * 3.2)));
            mausBei = q;
            return Promise.all([spiele(maus, frames, ms, { transform: ort(q) }), spiele(e, [{ strokeDashoffset: L[i] }, { strokeDashoffset: 0 }], ms, { strokeDashoffset: "0" })]);
          });
        }, fahre(bahn ? punkt(0, 0) : m.spitze));
      })
      // A mark that could not be drawn along still stands, and the next one still gets its turn.
      .catch(function () {})
      .then(function () {
        striche.forEach(function (e) {
          e.style.strokeDashoffset = "0";
        });
        rest.forEach(function (e) {
          e.style.opacity = "";
        });
        wartend--;
        if (!wartend && meinZug === zug && m.art !== "zeiger") return ruhe();
      })
      .catch(function () {});
  }
  function nimmWeg(m) {
    var i = marken.indexOf(m);
    if (i >= 0) marken.splice(i, 1);
    if (!m.g) return;
    var g = m.g;
    g.classList.add("erklaer-geht");
    setTimeout(function () {
      g.remove();
    }, 600 / tempo);
  }
  // Marks stand while Hans speaks about the place: fleeting ones go with the next step,
  // strike-throughs stay while the tile lies.
  function wischen(alles) {
    marken.slice().forEach(function (m) {
      if (alles || m.art !== "streichen") nimmWeg(m);
    });
  }
  function zeige(z) {
    if (!z || typeof z !== "object" || ARTEN.indexOf(z.art) < 0) throw new Error("Zeichen gibt es als: " + ARTEN.join(", ") + ".");
    if (typeof z.teil !== "string") throw new Error("Ein Zeichen braucht `teil`.");
    if (z.art === "pfeil" && typeof z.nach !== "string") throw new Error("Ein Pfeil braucht `nach`, den Teil, auf den er zeigt.");
    var r = rechteck(z.teil);
    if (typeof r === "string") throw new Error(r);
    var nach = typeof z.nach === "string" ? rechteck(z.nach) : null;
    if (typeof nach === "string") throw new Error(nach);
    var m = { art: z.art, teil: z.teil, nachTeil: z.nach, r: r, nach: nach };
    marken.push(m);
    zeichne(m);
    auftrag(m);
  }
  // The tile grew or shrank: every mark again at its part and the mouse off what now lies under it,
  // without drawing anything anew.
  window.addEventListener("resize", function () {
    neuerZug();
    marken.slice().forEach(function (m) {
      var r = rechteck(m.teil);
      var nach = m.nachTeil ? rechteck(m.nachTeil) : null;
      if (typeof r === "string" || typeof nach === "string") return nimmWeg(m);
      m.r = r;
      m.nach = nach;
      zeichne(m);
    });
    var z = mausBei && ruheOrt();
    if (z) mausSetze(z);
  });

  // ---- typed lines (the user's rules 5 and 12) ----
  // A line of a derivation (`.zeile` with its sides `.tx`, as the app's Rechenzeile) is typed when
  // its step comes next: each side is uncovered from the left while a cursor runs along. A part in
  // it with `data-von="<teil>"` is a gap: the cursor stops in front of it, the mouse carries a copy
  // of that part in, then the cursor writes on. The gap shows only once the copy has landed.
  var cursor = null;
  function deckung(f) {
    return "inset(-12px " + (1 - f) * 100 + "% -12px 0)";
  }
  function trage(ziel, meinZug) {
    var q = teilEl(ziel.getAttribute("data-von"));
    if (!q || meinZug !== zug) return Promise.resolve();
    var sx = window.scrollX, sy = window.scrollY;
    var a = q.getBoundingClientRect();
    var greif = { x: a.left + sx + Math.min(a.width * 0.4, 60), y: a.top + sy + a.height - 6 };
    return fahre(greif).then(function () {
      if (meinZug !== zug || !ziel.isConnected) return;
      // KaTeX around the copy, or a fraction or root falls apart on the way.
      var k = q.closest(".katex");
      var geist = document.createElement("span");
      var huelle = geist;
      geist.className = "erklaer-geist";
      geist.style.fontSize = getComputedStyle(k ? k.parentElement : q).fontSize;
      if (k) {
        huelle = document.createElement("span");
        huelle.className = "katex";
        geist.appendChild(huelle);
      }
      var klon = q.cloneNode(true);
      // A copy is no part: the names stay the original's.
      [klon].concat(Array.prototype.slice.call(klon.querySelectorAll("[data-teil]"))).forEach(function (e) {
        if (e.removeAttribute) e.removeAttribute("data-teil");
      });
      huelle.appendChild(klon);
      document.body.appendChild(geist);
      // Exactly over the original when it is picked up (rule 12).
      var g = klon.getBoundingClientRect(), g0 = geist.getBoundingClientRect();
      geist.style.left = a.left + sx + g0.left - g.left + "px";
      geist.style.top = a.top + sy + g0.top - g.top + "px";
      var z = ziel.getBoundingClientRect();
      var dx = z.left - a.left, dy = z.top - a.top;
      var sk = "scale(" + (a.width ? z.width / a.width : 1) + "," + (a.height ? z.height / a.height : 1) + ")";
      var d = dauer(Math.min(1200, Math.max(600, Math.hypot(dx, dy) * 1.2)));
      var bis = { x: greif.x + dx, y: greif.y + dy };
      mausBei = bis;
      return Promise.all([
        spiele(geist, [{ transform: "none" }, { transform: "translate(" + dx + "px," + dy + "px) " + sk }], d, { transform: "translate(" + dx + "px," + dy + "px) " + sk }),
        maus ? spiele(maus, [{ transform: ort(greif) }, { transform: ort(bis) }], d, { transform: ort(bis) }) : null,
      ]).then(function () {
        geist.remove();
      });
    });
  }
  // The lines of one step, one after the other; all covered at once, so none shows before its turn.
  function tippe(zeilen) {
    if (!zeilen.length) return;
    var meinZug = zug;
    var seiten = [];
    zeilen.forEach(function (z) {
      var tx = Array.prototype.slice.call(z.querySelectorAll(".tx"));
      seiten = seiten.concat(tx.length ? tx : [z]);
    });
    var luecken = [];
    zeilen.forEach(function (z) {
      luecken = luecken.concat(Array.prototype.slice.call(z.querySelectorAll("[data-von]")));
    });
    luecken.forEach(function (l) {
      l.style.visibility = "hidden";
    });
    seiten.forEach(function (e) {
      e.style.clipPath = deckung(0);
    });
    tippeAktiv = { seiten: seiten, luecken: luecken };
    if (!cursor || !cursor.isConnected) {
      cursor = document.createElement("span");
      cursor.className = "erklaer-cursor";
      cursor.setAttribute("aria-hidden", "true");
      document.body.appendChild(cursor);
    }
    cursor.classList.add("an");
    function schreibe(e, R, von, bis) {
      var d = dauer(700 * Math.max(0, bis - von));
      var x = function (f) {
        return "translate(" + (R.left + window.scrollX + R.width * f) + "px," + (R.top + window.scrollY) + "px)";
      };
      cursor.style.height = R.height + "px";
      return Promise.all([spiele(e, [{ clipPath: deckung(von) }, { clipPath: deckung(bis) }], d, { clipPath: deckung(bis) }), spiele(cursor, [{ transform: x(von) }, { transform: x(bis) }], d, { transform: x(bis) })]);
    }
    return seiten
      .reduce(function (vor, e) {
        return vor.then(function () {
          var R = e.getBoundingClientRect();
          if (meinZug !== zug || !R.width) return;
          var f = 0;
          return luecken
            .filter(function (l) {
              return e.contains(l);
            })
            .sort(function (u, v) {
              return u.getBoundingClientRect().left - v.getBoundingClientRect().left;
            })
            .reduce(function (v, l) {
              return v.then(function () {
                if (meinZug !== zug) return;
                var z = l.getBoundingClientRect();
                return schreibe(e, R, f, (z.left - R.left) / R.width).then(function () {
                  if (meinZug !== zug) return;
                  f = (z.right - R.left) / R.width;
                  e.style.clipPath = deckung(f);
                  return trage(l, meinZug).then(function () {
                    if (meinZug !== zug) return;
                    l.style.visibility = "";
                  });
                });
              });
            }, Promise.resolve())
            .then(function () {
              if (meinZug === zug) return schreibe(e, R, f, 1);
            });
        });
      }, Promise.resolve())
      .catch(function () {})
      .then(function () {
        if (meinZug === zug) tippeFertig();
      });
  }

  // ---- sliders ----
  var leiste = null;
  function zahl(w, schritt) {
    var stellen = Math.max(0, Math.min(6, -Math.floor(Math.log10(schritt) + 1e-9)));
    return Number(w.toFixed(stellen)).toString().replace(".", ",");
  }
  function setzeRegler(name, wert) {
    var r = regler[name];
    // Only kept in range: "Regler auf 2" means 2, wherever the slider's raster lies.
    var w = Math.max(r.von, Math.min(r.bis, Number(wert)));
    r.input.value = String(w);
    r.ausgabe.textContent = zahl(w, r.schritt) + (r.einheit ? " " + r.einheit : "");
    r.fn(w);
    meldeStand();
  }
  // The slider values to the app, so the tutor reads what the learner sees before he says anything
  // about the picture (AP1); the app keeps them only while the frame lives.
  function meldeStand() {
    var werte = {};
    Object.keys(regler).forEach(function (n) {
      var v = Number(regler[n].input.value);
      if (isFinite(v)) werte[n] = v;
    });
    if (Object.keys(werte).length) sende({ typ: "stand", werte: werte });
  }
  function neuerRegler(name, o, fn) {
    if (!NAME.test(String(name))) throw new Error("Regler „" + name + "“: Namen aus a-z, 0-9 und -, höchstens 40 Zeichen.");
    if (typeof fn !== "function") throw new Error("Regler „" + name + "“ braucht eine Funktion.");
    o = o || {};
    var von = Number(o.von), bis = Number(o.bis);
    if (!isFinite(von) || !isFinite(bis) || von >= bis) throw new Error("Regler „" + name + "“ braucht von < bis.");
    var schritt = Number(o.schritt) > 0 ? Number(o.schritt) : (bis - von) / 100;
    if (!leiste || !leiste.isConnected) {
      leiste = document.createElement("div");
      leiste.className = "erklaer-leiste";
      document.body.appendChild(leiste);
    }
    // Laid twice under one name: the later one takes the place.
    if (regler[name]) regler[name].zeile.remove();
    var zeile = document.createElement("label");
    zeile.className = "erklaer-regler";
    if (("regler-" + name).length <= 40) zeile.setAttribute("data-teil", "regler-" + name);
    var titel = document.createElement("span");
    titel.className = "erklaer-regler-titel";
    titel.textContent = o.titel == null ? name : String(o.titel);
    var input = document.createElement("input");
    input.type = "range";
    input.min = String(von);
    input.max = String(bis);
    input.step = String(schritt);
    var ausgabe = document.createElement("output");
    zeile.append(titel, input, ausgabe);
    leiste.appendChild(zeile);
    if (typeof window.renderMathInElement === "function") {
      window.renderMathInElement(titel, {
        delimiters: [{ left: "$", right: "$", display: false }],
        trust: function (ctx) {
          return ctx.command === "\\htmlClass" && /^(neu|t-[a-z0-9-]+)$/.test(ctx.class || "");
        },
        throwOnError: false,
      });
    }
    regler[name] = { von: von, bis: bis, schritt: schritt, einheit: o.einheit ? String(o.einheit) : "", fn: fn, input: input, ausgabe: ausgabe, zeile: zeile, k: imSchritt };
    input.addEventListener("input", function () {
      setzeRegler(name, input.value);
    });
    setzeRegler(name, o.wert == null ? von : o.wert);
    if (!PROBE) planeHoehe();
  }

  // ---- time limit ----
  var hinweis = null;
  var pulsTimer = null;
  function anhalten() {
    if (angehalten) return;
    angehalten = true;
    if (pulsTimer !== null) {
      clearInterval(pulsTimer);
      pulsTimer = null;
    }
    bilder = [];
    neuerZug();
    hinweis = document.createElement("div");
    hinweis.className = "erklaer-angehalten";
    hinweis.setAttribute("role", "alert");
    var p = document.createElement("p");
    p.textContent = MELDUNG;
    var knopf = document.createElement("button");
    knopf.type = "button";
    knopf.textContent = "Neu starten";
    knopf.addEventListener("click", function () {
      location.reload();
    });
    hinweis.append(p, knopf);
    document.body.appendChild(hinweis);
  }
  // Set by the core into every loop of tafel.js. One run of the page's code counts until the
  // microtasks after it, so work split over tasks is fine and a loop that never ends is not.
  var aufgabe = -1;
  function takt() {
    if (angehalten) throw new Error(MELDUNG);
    var jetzt = performance.now();
    if (aufgabe < 0) {
      aufgabe = jetzt;
      queueMicrotask(function () {
        aufgabe = -1;
      });
    } else if (jetzt - aufgabe > TAKT_MS) {
      anhalten();
      throw new Error(MELDUNG);
    }
  }
  // Motion through one loop of the frame that measures each picture: slow ones are thinned out,
  // three over 200 ms stop the tile.
  var zuLang = 0;
  var aussetzen = 0;
  var bildLaeuft = false;
  function bild(t) {
    if (angehalten || !bilder.length) {
      bildLaeuft = false;
      return;
    }
    requestAnimationFrame(bild);
    if (aussetzen > 0) {
      aussetzen--;
      return;
    }
    var t0 = performance.now();
    bilder.slice().forEach(function (b) {
      try {
        b.fn(t);
      } catch (e) {
        var idx = bilder.indexOf(b);
        if (idx >= 0) bilder.splice(idx, 1);
        if (!angehalten) melde(e);
      }
    });
    var d = performance.now() - t0;
    if (d > BILD_ZU_LANG_MS && ++zuLang >= 3) anhalten();
    else if (d > BILD_LANGSAM_MS) aussetzen = Math.min(10, Math.ceil(d / 16));
  }

  // ---- probe ----
  function sichtbarImSchritt(el) {
    return abSchritt(el) <= stand && !el.closest(".erklaer-zeige, .erklaer-angehalten, script, style");
  }
  // Labels: each text outside KaTeX (by line fragment) and each formula, as shown now; with
  // `alle` also those of the steps still to come (`ab` is the step a label shows from).
  function beschriftungen(alle) {
    var aus = [];
    var svgTexte = [];
    function zaehlt(el) {
      return (alle || abSchritt(el) <= stand) && !el.closest(".erklaer-zeige, .erklaer-angehalten, script, style");
    }
    var gang = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (var t = gang.nextNode(); t; t = gang.nextNode()) {
      var el = t.parentElement;
      if (!el || !t.textContent.trim() || el.closest(".katex") || !zaehlt(el)) continue;
      var svgText = el.closest("text");
      if (svgText) {
        // One <text> is one label, whatever <tspan> it has: its pieces share its box.
        if (svgTexte.indexOf(svgText) >= 0) continue;
        svgTexte.push(svgText);
        aus.push({ text: kurz(svgText.textContent), rects: [svgText.getBoundingClientRect()], el: svgText, ab: abSchritt(svgText) });
        continue;
      }
      var r = document.createRange();
      r.selectNodeContents(t);
      aus.push({ text: kurz(t.textContent), rects: Array.from(r.getClientRects()), el: t, ab: abSchritt(el) });
    }
    document.querySelectorAll(".katex").forEach(function (k) {
      if (!zaehlt(k)) return;
      var tex = k.querySelector("annotation");
      aus.push({ text: kurz(tex ? tex.textContent : k.textContent), rects: Array.from(k.getClientRects()), el: k, ab: abSchritt(k), formel: true });
    });
    aus.forEach(function (a) {
      a.rects = a.rects.filter(function (r) {
        return r.width >= 1 && r.height >= 1;
      });
    });
    return aus.filter(function (a) {
      return a.rects.length;
    });
  }
  function ragt(r, B, H) {
    return r.left < -1 || r.top < -1 || r.right > B + 1 || r.bottom > H + 1;
  }
  function deckt(a, b) {
    var x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    var y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return x > 2 && y > 2;
  }
  function pruefeSchritt(s, befunde) {
    var vor = "Schritt " + s + ": ";
    var B = document.documentElement.clientWidth;
    var H = document.documentElement.clientHeight;
    document.querySelectorAll(".katex-error").forEach(function (e) {
      if (sichtbarImSchritt(e)) befunde.push(vor + "KaTeX-Fehler in „" + kurz(e.textContent) + "“: " + (e.getAttribute("title") || "nicht setzbar") + ".");
    });
    var texte = beschriftungen();
    texte.forEach(function (m) {
      var clip = m.formel ? formelClip(m.el) : null;
      if (clip) m.rects = m.rects.map(function (r) { return clipH(r, clip); }).filter(Boolean);
      if (m.rects.some(function (r) { return ragt(r, B, H); })) befunde.push(vor + "Text „" + m.text + "“ ragt über den Rand der Kachel.");
    });
    alleTeile().forEach(function (n) {
      if (n.indexOf("regler-") === 0 && regler[n.slice(7)]) return;
      var r = rechteck(n);
      if (typeof r === "string" || (r.b < 1 && r.h < 1)) return;
      var v = { left: r.x - window.scrollX, top: r.y - window.scrollY, right: r.x - window.scrollX + r.b, bottom: r.y - window.scrollY + r.h };
      if (ragt(v, B, H)) befunde.push(vor + "Teil „" + n + "“ ragt über den Rand der Kachel.");
    });
    for (var i = 0; i < texte.length; i++) {
      for (var j = i + 1; j < texte.length; j++) {
        var a = texte[i], b = texte[j];
        var trifft = a.rects.some(function (ra) {
          return b.rects.some(function (rb) { return deckt(ra, rb); });
        });
        if (trifft) befunde.push(vor + "„" + a.text + "“ überdeckt „" + b.text + "“.");
      }
    }
    Object.keys(regler).sort().forEach(function (n) {
      var z = regler[n].zeile.getBoundingClientRect();
      if (ragt(z, B, H) || regler[n].input.getBoundingClientRect().width < 100) befunde.push(vor + "Regler „" + n + "“ hat keinen Platz.");
    });
    // Hard SVG bounds check (#2021): labels inside an SVG must never extend past its box, and
    // shapes in an unclipped SVG must never spill out into titles or formula boxes.
    document.querySelectorAll("svg").forEach(function (svg) {
      if (!sichtbarImSchritt(svg) || svg.classList.contains("erklaer-zeige") || svg.closest(".katex")) return;
      var sr = svg.getBoundingClientRect();
      if (!(sr.width > 0 && sr.height > 0)) return;
      var ragtAusSvg = function (r) {
        return r.left < sr.left - 2 || r.top < sr.top - 2 || r.right > sr.right + 2 || r.bottom > sr.bottom + 2;
      };
      svg.querySelectorAll("text").forEach(function (t) {
        if (!sichtbarImSchritt(t) || !t.textContent || !t.textContent.trim()) return;
        var tr = t.getBoundingClientRect();
        if ((tr.width > 0 || tr.height > 0) && ragtAusSvg(tr)) {
          befunde.push(vor + "Text „" + kurz(t.textContent) + "“ ragt über die SVG-Zeichenfläche hinaus.");
        }
      });
      var stil = typeof window.getComputedStyle === "function" ? window.getComputedStyle(svg) : null;
      if (!stil || stil.overflow !== "hidden") {
        svg.querySelectorAll(GEFORMT).forEach(function (el) {
          if (!sichtbarImSchritt(el) || el.closest("defs, marker, clipPath, mask, pattern, symbol")) return;
          var er = el.getBoundingClientRect();
          if ((er.width > 0 || er.height > 0) && ragtAusSvg(er)) {
            var teil = el.closest("[data-teil]");
            var name = teil ? " „" + teil.getAttribute("data-teil") + "“" : "";
            befunde.push(vor + "SVG-Element" + name + " ragt über seine Zeichenfläche hinaus.");
          }
        });
      }
    });
    // Rules 4 and 11: at the end of a step no frame, arrow or strike runs through a formula, a text
    // or a line of a drawing, no marker lies over a foreign one, and the mouse rests on none.
    var boxe = boxen().filter(function (b) {
      return !b.kommt;
    });
    function nenne(b, dativ) {
      if (b.art === "text") return "„" + b.text + "“";
      return (b.art === "regler" ? (dativ ? "dem Regler" : "den Regler") : dativ ? "der Zeichnung" : "die Zeichnung") + (b.text ? " „" + b.text + "“" : "");
    }
    marken.forEach(function (m) {
      var el = teilEl(m.teil);
      var eigen = m.art === "streichen" || m.art === "farbe";
      // A strike and a marker lie on their own part and its formula on purpose, on nothing else.
      var fremd = !eigen || !el ? boxe : boxe.filter(function (b) {
        return !el.contains(b.el) && !b.el.contains(el);
      });
      // The marker covers its part, not a pixel more that counts: its rim over a neighbour is no finding.
      var b = m.art === "farbe" ? liegtAuf(fremd, m.r.x + 1, m.r.y + 1, m.r.x + m.r.b - 1, m.r.y + m.r.h - 1) : null;
      m.g.querySelectorAll(".erklaer-linie, .erklaer-strich").forEach(function (linie) {
        if (b || typeof linie.getTotalLength !== "function") return;
        for (var t = 0, L = linie.getTotalLength(); t <= L && !b; t += 2) {
          var q = linie.getPointAtLength(t);
          b = liegtAuf(fremd, q.x - 1.3, q.y - 1.3, q.x + 1.3, q.y + 1.3);
        }
      });
      if (!b) return;
      var was = { kreis: "Der Kreis um", pfeil: "Der Pfeil von", streichen: "Der Strich durch", farbe: "Der Marker auf" }[m.art] + " „" + m.teil + "“";
      var rat = m.art === "kreis" && el && b.el.contains(el) ? " Für einen Teil mitten in einer Formel nimm `farbe` (Markerstrich)." : "";
      befunde.push(vor + was + (m.art === "farbe" ? " liegt über " : " läuft durch ") + nenne(b, m.art === "farbe") + "." + rat);
    });
    // #2206: a box (legend, „Symbole:“) never lies on a line or a label of the drawing or on another
    // text, with its padding and border, not just its glyphs; a label outside the SVG on no line.
    var kaesten = [];
    var stilVon = typeof window.getComputedStyle === "function" ? window.getComputedStyle : null;
    document.querySelectorAll("body *").forEach(function (e) {
      if (!stilVon || e.namespaceURI === NS || !sichtbarImSchritt(e) || e.closest("svg, .katex, .erklaer-zeige, .erklaer-leiste, .erklaer-regler, .erklaer-angehalten, .erklaer-cursor, .erklaer-geist") || !e.textContent.trim()) return;
      // A frame around a drawing or a slider is the page, not a box on it.
      if (Array.prototype.some.call(e.querySelectorAll("svg, canvas, img, input"), function (x) { return !x.closest(".katex"); })) return;
      var st = stilVon(e);
      var grund = !/^(transparent|rgba\(.*,\s*0\))$/.test(st.backgroundColor || "transparent");
      var rand = ["Top", "Right", "Bottom", "Left"].some(function (k) {
        return parseFloat(st["border" + k + "Width"]) > 0 && st["border" + k + "Style"] !== "none";
      });
      var r = e.getBoundingClientRect();
      if ((grund || rand) && r.width >= 1 && r.height >= 1) kaesten.push({ text: kurz(e.textContent), rects: [r], el: e });
    });
    var sx = window.scrollX, sy = window.scrollY;
    function elVon(m) {
      return m.el.nodeType === 1 ? m.el : m.el.parentElement;
    }
    // The first of `B` that lies on `m`, its own content aside; a touch of 2 px is no finding.
    function liegtAufFremdem(m, B) {
      var el = elVon(m);
      var fremd = B.filter(function (b) {
        return !el.contains(b.el) && !b.el.contains(el);
      });
      var rects = m.formel ? [umriss(m.el)] : m.rects;
      for (var i = 0; i < rects.length; i++) {
        var r = rects[i];
        var b = liegtAuf(fremd, r.left + sx + 2, r.top + sy + 2, r.right + sx - 2, r.bottom + sy - 2);
        if (b) return b;
      }
      return null;
    }
    var istGitter = function (b) {
      return b.art === "zeichnung" && b.el && typeof b.el.closest === "function" && !!b.el.closest(".gitter, #gitter");
    };
    var nichtRegler = boxe.filter(function (b) {
      return b.art !== "regler" && !istGitter(b);
    });
    var texteBoxen = nichtRegler.filter(function (b) {
      return b.art === "text";
    });
    var linien = nichtRegler.filter(function (b) {
      return b.art === "zeichnung";
    });
    kaesten.forEach(function (k) {
      // A paper-backed point label (.marke.hinterlegt, e.g. feldlinien.html) sits on purpose over dense lines.
      var ziel = k.el.matches(".marke.hinterlegt") ? texteBoxen : nichtRegler;
      var b = liegtAufFremdem(k, ziel);
      if (b) befunde.push(vor + "„" + k.text + "“ liegt auf " + nenne(b, true) + ".");
    });
    texte.forEach(function (m) {
      var el = elVon(m);
      // A label in the SVG is placed on purpose; a text in a box is the box's finding.
      if (el.closest("svg") || kaesten.some(function (k) { return k.el.contains(el); })) return;
      var b = liegtAufFremdem(m, linien);
      if (b) befunde.push(vor + "„" + m.text + "“ liegt auf " + nenne(b, true) + ".");
    });
    var unter = mausBei && liegtAuf(boxe, mausBei.x - 1, mausBei.y - 1, mausBei.x + 18, mausBei.y + 27);
    if (unter) befunde.push(vor + "Die Maus findet keinen freien Platz und steht auf " + nenne(unter, true) + "; lass rechts neben oder unter der Stelle Platz.");
  }
  // Whether the tile shows anything besides its title and sliders: text, a shape of an SVG, a
  // picture, or a canvas with a painted pixel. Only what is laid out and in a shown step counts.
  var GEFORMT = "path, line, polyline, polygon, rect, circle, ellipse, image, use";
  function zeigtEtwas() {
    function da(e) {
      if (!sichtbarImSchritt(e) || e.closest(".erklaer-leiste, h1, h2, h3, defs, marker, clipPath, mask, pattern")) return false;
      var r = e.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    }
    function gemalt(c) {
      var r = c.getBoundingClientRect();
      if (!c.width || !c.height || r.width < 1 || r.height < 1) return false;
      var g = null;
      try {
        g = c.getContext("2d", { willReadFrequently: true });
      } catch (e) {}
      // A WebGL canvas gives no 2d context and cannot be read back here: laid out counts as drawn.
      if (!g) return true;
      var d = g.getImageData(0, 0, c.width, c.height).data;
      for (var i = 3; i < d.length; i += 4) {
        if (d[i]) return true;
      }
      return false;
    }
    var alle = document.body.querySelectorAll("*");
    for (var i = 0; i < alle.length; i++) {
      var e = alle[i];
      if (e.tagName === "SCRIPT" || e.tagName === "STYLE" || !da(e)) continue;
      if (e.tagName === "CANVAS") {
        if (gemalt(e)) return true;
        continue;
      }
      if (e.matches(GEFORMT) || e.tagName === "IMG" || e.tagName === "VIDEO") return true;
      for (var k = e.firstChild; k; k = k.nextSibling) {
        if (k.nodeType === 3 && k.nodeValue.trim()) return true;
      }
    }
    return false;
  }
  // `zeichen` are the marks of the Drehbuch, each at its step of the tile: {schritt, zeige}.
  function probe(nr, zeichen) {
    var vorher = stand;
    var mausVorher = mausBei;
    // What the tile has over all its steps: a slider laid in a step is gone again after the walk.
    var teile = {};
    var namen = {};
    PROBE = true;
    var n = schritte();
    var liste = [];
    for (var s = n ? 1 : 0; s <= n; s++) liste.push(s);
    window.scrollTo(0, 0);
    passeFormelnEin();
    var befundeErst = [];
    document.querySelectorAll("[data-teil]").forEach(function (e) {
      var name = e.getAttribute("data-teil");
      if (!gueltigerName(name)) befundeErst.push("Schritt " + liste[0] + ": Teil-Name „" + kurz(name) + "“ geht nicht (a-z, 0-9 und -, höchstens 40 Zeichen).");
    });
    liste.forEach(function (s, i) {
      // The first step also reports what went wrong while the page loaded.
      var schonDa = i === 0 ? 0 : fehler.length;
      setzeSchritt(s);
      alleTeile().forEach(function (t) {
        teile[t] = 1;
      });
      Object.keys(regler).forEach(function (r) {
        namen[r] = { name: r, von: regler[r].von, bis: regler[r].bis };
      });
      // What can be pointed at in this step: the app takes the first step of each as its `ab`.
      var sichtbar = alleTeile().filter(function (t) {
        try {
          return typeof rechteck(t) !== "string";
        } catch (e) {
          return false;
        }
      });
      var befunde = i === 0 ? befundeErst : [];
      fehler.slice(schonDa).forEach(function (f) {
        befunde.push("Schritt " + s + ": Skriptfehler: " + f);
      });
      zeichen.forEach(function (z) {
        if (!z || z.schritt !== s) return;
        try {
          zeige(z.zeige);
        } catch (e) {
          befunde.push("Schritt " + s + ": Zeichen geht nicht: " + ((e && e.message) || e));
        }
      });
      // A probe that breaks must still answer, or the preparation waits for nothing.
      try {
        ruhe();
        pruefeSchritt(s, befunde);
        // The last step is the whole picture, the one a tile shows when nobody plays it (LK1).
        // Without layout (a page never laid out) nothing has a size, so nothing can be judged.
        if (i === liste.length - 1 && document.body.getBoundingClientRect().width > 0 && !zeigtEtwas()) {
          befunde.push("Schritt " + s + ": Die Kachel zeigt außer Titel und Reglern nichts, auch nicht im letzten Schritt. Zeichne beim Laden und in der Funktion des Reglers (sie läuft sofort mit dem Startwert), nicht erst bei einem Ereignis.");
        }
      } catch (e) {
        befunde.push("Schritt " + s + ": Probe ging nicht weiter: " + ((e && e.message) || e));
      }
      sende({ typ: "probe", nr: nr, schritt: s, befunde: befunde.slice(0, MAX_BEFUNDE), teile: sichtbar.slice(0, MAX_LISTE) });
    });
    setzeSchritt(vorher);
    wischen(true);
    PROBE = false;
    if (mausVorher) mausSetze(mausVorher);
    else mausWeg();
    sende({ typ: "probe_ende", nr: nr, schritte: n, teile: Object.keys(teile).sort().slice(0, MAX_LISTE), regler: Object.keys(namen).sort().slice(0, MAX_LISTE), bereiche: Object.keys(namen).sort().slice(0, MAX_LISTE).map(function (k) {
        return namen[k];
      }) });
  }

  // ---- commands ----
  function befehl(b) {
    if (!b || typeof b !== "object") throw new Error("Befehle: schritt, zeige, regler, weg.");
    if ("schritt" in b) {
      var max = schritte();
      if (typeof b.schritt !== "number" || b.schritt % 1 !== 0 || b.schritt < 0 || b.schritt > max) {
        throw new Error("Schritt " + b.schritt + " gibt es nicht; die Kachel hat die Schritte 1 bis " + max + ".");
      }
      var f = setzeSchritt(b.schritt);
      if (f.length) throw new Error(f.join(" "));
      return;
    }
    if ("zeige" in b) return zeige(b.zeige);
    // The stage's: a tile nobody speaks about (after a restart, or a section not or no longer
    // played) shows its whole picture, still and without the mouse, never its empty step 0 (LK1).
    if (b.ende === true) {
      var still = PROBE;
      PROBE = true;
      try {
        var fe = setzeSchritt(schritte());
      } finally {
        PROBE = still;
      }
      if (fe.length) throw new Error(fe.join(" "));
      mausWeg();
      planeHoehe();
      return;
    }
    if (b.regler && typeof b.regler === "object") {
      if (!Object.prototype.hasOwnProperty.call(regler, b.regler.name)) {
        throw new Error("Regler „" + b.regler.name + "“ gibt es nicht; es gibt: " + liste(Object.keys(regler).sort()) + ".");
      }
      if (typeof b.regler.wert !== "number" || !isFinite(b.regler.wert)) throw new Error("Regler „" + b.regler.name + "“ braucht eine Zahl als Wert.");
      return setzeRegler(b.regler.name, b.regler.wert);
    }
    if (b.weg === true) {
      neuerZug();
      wischen(true);
      mausWeg();
      return;
    }
    // The stage's, between two sentences on one step: the last sentence's marks go, strikes stay.
    if (b.weg === "fluechtig") {
      wischen(false);
      pruefeMausOhneZeiger();
      return;
    }
    // From the stage, not the tutor: the whiteboard has one mouse, so it leaves a tile Hans leaves.
    if (b.maus === false) {
      neuerZug();
      return mausWeg();
    }
    // The board's pointer hands over here (E5): the tile's mouse stands there and glides on from it.
    if (Array.isArray(b.maus) && b.maus.length === 2 && b.maus.every(function (v) { return typeof v === "number" && isFinite(v); })) {
      var w = document.documentElement.clientWidth, h = document.documentElement.clientHeight;
      return mausSetze({ x: Math.min(1, Math.max(0, b.maus[0])) * w, y: Math.min(1, Math.max(0, b.maus[1])) * h });
    }
    throw new Error("Befehle: schritt, zeige, regler, weg.");
  }

  // ---- content height for inline auto-sizing (#2025) ----
  var letzteHoehe = 0;
  var letzteBreite = 0;
  function meldeHoehe() {
    if (PROBE || !document.body) return;
    // `.bild-seite` fills 100% of the frame by design (`erklaer-bild.css`); measuring it echoes the iframe height.
    if (document.documentElement.classList.contains("bild-seite")) return;
    var r = document.body.getBoundingClientRect ? document.body.getBoundingClientRect() : { height: 0 };
    var h = Math.ceil(Math.max(r.height || 0, document.body.scrollHeight || 0));
    if (h > 0 && h !== letzteHoehe) {
      letzteHoehe = h;
      sende({ typ: "hoehe", hoehe: h });
    }
  }
  function planeHoehe() {
    if (PROBE) return;
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(meldeHoehe);
    else meldeHoehe();
  }
  window.addEventListener("resize", function () {
    // Only re-measure on width changes so iframe height updates never trigger a feedback loop.
    var b = document.documentElement.clientWidth || 0;
    if (b > 0 && b !== letzteBreite) {
      letzteBreite = b;
      passeFormelnEin();
      planeHoehe();
    }
  });

  var probeKette = Promise.resolve();
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d !== "object" || d.protokoll !== 1) return;
    if (d.typ === "init") {
      tempo = typeof d.tempo === "number" && d.tempo >= 0.5 && d.tempo <= 2 ? d.tempo : 1;
      document.documentElement.style.setProperty("--erklaer-k", String(1 / tempo));
      if (d.bewegung === "an" || d.bewegung === "dezent" || d.bewegung === "aus") document.documentElement.dataset.bewegung = d.bewegung;
      // The sliders were made while the page loaded, before the app listened: say their start
      // values now, or the tutor knows nothing until the first drag.
      meldeStand();
      letzteBreite = document.documentElement.clientWidth || 0;
      passeFormelnEin();
      planeHoehe();
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function () {
          passeFormelnEin();
          planeHoehe();
        });
      }
    } else if (d.typ === "befehl" && typeof d.nr === "number") {
      try {
        befehl(d.befehl);
        sende({ typ: "getan", nr: d.nr });
      } catch (err) {
        sende({ typ: "befehl_fehler", nr: d.nr, grund: String((err && err.message) || err).slice(0, 1000) });
      }
    } else if (d.typ === "probe" && typeof d.nr === "number") {
      // After the fonts, so the probe measures what der Nutzer will see; serialized so two probes never overlap.
      var nr = d.nr;
      var zeichen = Array.isArray(d.zeichen) ? d.zeichen.slice(0, MAX_LISTE) : [];
      var fertig = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
      probeKette = probeKette
        .then(function () {
          return fertig;
        })
        .then(function () {
          probe(nr, zeichen);
        })
        .catch(function () {});
    }
  });

  pulsTimer = setInterval(function () {
    sende({ typ: "puls" });
  }, PULS_MS);
  sende({ typ: "puls" });

  Object.defineProperty(window, "__erklaerTakt", { value: takt, writable: false, configurable: false });
  Object.defineProperty(window, "Erklaer", {
    writable: false,
    configurable: false,
    value: Object.freeze({
      bei: function (n, fn) {
        if (typeof n !== "number" || n % 1 !== 0 || n < 1) throw new Error("Erklaer.bei: Schritt ab 1.");
        if (typeof fn !== "function") throw new Error("Erklaer.bei braucht eine Funktion.");
        (bei[n] = bei[n] || []).push(fn);
      },
      teil: function (name, fn) {
        if (!NAME.test(String(name))) throw new Error("Teil „" + name + "“: Namen aus a-z, 0-9 und -, höchstens 40 Zeichen.");
        if (typeof fn !== "function") throw new Error("Erklaer.teil braucht eine Funktion.");
        teilFn[name] = fn;
      },
      regler: neuerRegler,
      jedesBild: function (fn) {
        if (typeof fn !== "function") throw new Error("Erklaer.jedesBild braucht eine Funktion.");
        if (angehalten) return;
        bilder.push({ fn: fn, k: imSchritt });
        if (!bildLaeuft) {
          bildLaeuft = true;
          requestAnimationFrame(bild);
        }
      },
    }),
  });
})();
