// Drawing kit of an explanation tile (docs/format/erklaerkachel.md, "Zeichen-Baukasten Bild").
// Loaded after erklaer.js and before the page's tafel.js, only for a tafel with `geruest: 1`.
// It gives a page one canvas with running time, a few layout and drawing helpers in the app's
// colours, parts the tutor can point at, handles for mouse and keyboard, and formulas with the
// current numbers. Why a kit and not code in every page: a page that draws coupled views by hand
// is long, and the templates stand in the tutor's context; with the kit a page is its physics.
(function () {
  "use strict";
  if (window.Bild || !window.Erklaer) return;

  var TAU = Math.PI * 2;
  var klemme = function (x, a, b) {
    return Math.min(b, Math.max(a, x));
  };

  // "#rgb" or "#rrggbb" to [r, g, b]; anything else reads as mid grey so a missing token shows.
  function rgb(hex) {
    var h = String(hex || "").trim().replace("#", "");
    if (h.length === 3) h = h.replace(/./g, "$&$&");
    var n = parseInt(h, 16);
    if (h.length !== 6 || isNaN(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function blass(hex, a) {
    var c = rgb(hex);
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
  }
  function misch(a, b, t) {
    var p = rgb(a);
    var q = rgb(b);
    return (
      "#" +
      p
        .map(function (x, i) {
          return Math.round(x + (q[i] - x) * t)
            .toString(16)
            .padStart(2, "0");
        })
        .join("")
    );
  }
  // One quantity, one colour: the names are the roles a page gives them, read from the app's
  // tokens on every frame so a change of theme shows at once.
  function farben() {
    var cs = getComputedStyle(document.documentElement);
    var v = function (n) {
      return cs.getPropertyValue(n).trim();
    };
    return {
      dunkel: document.documentElement.dataset.theme === "dunkel",
      papier: v("--paper"),
      blatt: v("--sheet"),
      feld: v("--faint"),
      linie: v("--rule"),
      linieStark: v("--rule-stark") || v("--rule"),
      tinte: v("--ink"),
      grau: v("--muted"),
      akzent: v("--accent"),
      blau: v("--x1"),
      tuerkis: v("--x2"),
      ocker: v("--x3"),
      rot: v("--x4"),
      violett: v("--x5"),
      gruen: v("--ok"),
      orange: v("--due"),
    };
  }

  // From 10^21 on `toFixed` answers in exponent form ("2.5e+30"), which is no number a reader
  // knows: such a value is written as mantissa and power of ten.
  function gross(wert) {
    var b = Math.abs(wert);
    if (!(b >= 1e21) || !isFinite(b)) return null;
    var e = Math.floor(Math.log10(b));
    var m = Math.round((b / Math.pow(10, e)) * 10) / 10;
    if (m >= 10) {
      m = 1;
      e += 1;
    }
    return { m: m.toFixed(1), e: e, minus: wert < 0 };
  }
  var HOCH = "⁰¹²³⁴⁵⁶⁷⁸⁹";
  // German numbers for readouts and labels: decimal comma and a real minus sign.
  function zahl(wert, stellen) {
    if (!isFinite(wert)) return "–";
    var gr = gross(wert);
    if (gr) {
      var hoch = String(gr.e).replace(/[0-9]/g, function (z) {
        return HOCH[+z];
      });
      return (gr.minus ? "−" : "") + gr.m.replace(".", ",") + " · 10" + hoch;
    }
    var s = Math.abs(wert).toFixed(stellen == null ? 2 : stellen).replace(".", ",");
    return (wert < 0 && parseFloat(s.replace(",", ".")) !== 0 ? "−" : "") + s;
  }
  // The same inside a formula: KaTeX sets "1,5" with a gap unless the comma is braced.
  function zahlTex(wert, stellen) {
    var gr = gross(wert);
    if (gr) return (gr.minus ? "-" : "") + gr.m.replace(".", "{,}") + "\\cdot 10^{" + gr.e + "}";
    return zahl(wert, stellen).replace(",", "{,}").replace("−", "-");
  }

  // A formula with the current numbers: set again only when its text changed, as it runs per frame.
  function formel(el, tex) {
    if (typeof el === "string") el = document.querySelector(el);
    if (!el || el.__bildTex === tex) return;
    el.__bildTex = tex;
    if (window.katex && typeof window.katex.render === "function") {
      window.katex.render(tex, el, { throwOnError: false, displayMode: false });
    } else {
      el.textContent = tex;
    }
  }
  function text(el, s) {
    if (typeof el === "string") el = document.querySelector(el);
    if (!el || el.__bildText === s) return;
    el.__bildText = s;
    el.textContent = s;
  }

  function findeRegler(name, kind) {
    var ziel = "regler-" + name;
    var teile = document.querySelectorAll("[data-teil]");
    for (var i = 0; i < teile.length; i++) {
      if (teile[i].getAttribute("data-teil") === ziel) {
        return teile[i].querySelector(kind);
      }
    }
    return null;
  }

  // Ready-made settings: sets the frame's sliders by name, through their own input event, so the
  // frame reports the new values as if the learner had dragged them.
  function stelle(werte) {
    Object.keys(werte || {}).forEach(function (name) {
      var input = findeRegler(name, "input");
      if (!input) return;
      input.value = String(werte[name]);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  // Buttons with data-fall='{"phi": 180}' are such settings.
  document.addEventListener("click", function (e) {
    var knopf = e.target && e.target.closest ? e.target.closest("[data-fall]") : null;
    if (!knopf) return;
    try {
      stelle(JSON.parse(knopf.getAttribute("data-fall")));
    } catch (err) {
      /* a malformed setting does nothing */
    }
  });

  // Random numbers with a fixed start, so the probe and every picture show the same run.
  function zufall(start) {
    var a = (start >>> 0) || 1;
    var api = {
      // mulberry32: small, fast, good enough for a drawing
      gleich: function () {
        a = (a + 0x6d2b79f5) >>> 0;
        var t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      normal: function () {
        var u = 1 - api.gleich();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * api.gleich());
      },
    };
    return api;
  }

  // A slider whose positions have names (a choice between views or cases). It stays a slider of
  // the frame, so the tutor sets it by number like every other; the learner reads the name.
  function wahl(name, o, fn) {
    var stufen = (o && o.stufen) || [];
    if (stufen.length < 2) throw new Error("Bild.wahl braucht mindestens zwei Stufen.");
    window.Erklaer.regler(name, { titel: o.titel, von: 0, bis: stufen.length - 1, wert: o.wert || 0, schritt: 1 }, function (v) {
      var i = klemme(Math.round(v), 0, stufen.length - 1);
      fn(i);
      // After the frame has written the number.
      Promise.resolve().then(function () {
        var aus = findeRegler(name, "output");
        if (aus) aus.textContent = stufen[i];
      });
    });
  }

  function zeichner(ctx) {
    var g = {
      ctx: ctx,
      B: 0,
      H: 0,
      schmal: false,
      schritt: 0,
      F: farben(),
      // True while the app's setting "Animationen" is off: a page that builds something up over
      // time shows it complete then.
      still: false,
      ab: function (n) {
        return g.schritt >= n;
      },
      // Arc around (x, y) from angle a0 to a1 in radians, measured as on the screen (y down);
      // `spitze` draws an arrow head at its end, for a sense of rotation.
      bogen: function (x, y, r, a0, a1, farbe, breite, spitze) {
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = farbe || g.F.tinte;
        ctx.lineWidth = breite == null ? 1.5 : breite;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0, r), a0, a1, a1 < a0);
        ctx.stroke();
        if (spitze) {
          var h = typeof spitze === "number" ? spitze : 7;
          var ex = x + r * Math.cos(a1), ey = y + r * Math.sin(a1);
          var t = a1 + (a1 < a0 ? -1 : 1) * (Math.PI / 2);
          ctx.beginPath();
          ctx.moveTo(ex + h * 0.6 * Math.cos(t), ey + h * 0.6 * Math.sin(t));
          ctx.lineTo(ex - h * Math.cos(t - 0.45), ey - h * Math.sin(t - 0.45));
          ctx.lineTo(ex - h * Math.cos(t + 0.45), ey - h * Math.sin(t + 0.45));
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      },
      // A label with indices: "Q_AB", "v_{kr}", "E^2". Same options as text(), left-aligned or
      // centred; returns the width. Why: Unicode has no subscript for most letters.
      marke: function (s, x, y, o) {
        o = o || {};
        var teile = [];
        String(s).replace(/([_^])\{([^}]*)\}|([_^])(.)|([^_^]+)/g, function (m, a, b, c, d, e) {
          teile.push(e != null ? { t: e, art: "" } : { t: a ? b : d, art: a || c });
          return "";
        });
        var gr = o.groesse || 13;
        var breite = 0;
        teile.forEach(function (p) {
          ctx.save();
          ctx.font = (o.kursiv ? "italic " : "") + (o.fett ? 650 : 400) + " " + (p.art ? gr * 0.72 : gr) + "px " + (g.schrift || "system-ui, sans-serif");
          p.b = ctx.measureText(p.t).width;
          ctx.restore();
          breite += p.b;
        });
        var cx = o.bei === "mitte" ? x - breite / 2 : o.bei === "rechts" ? x - breite : x;
        teile.forEach(function (p) {
          var dy = p.art === "_" ? gr * 0.28 : p.art === "^" ? -gr * 0.38 : 0;
          g.text(p.t, cx, y + dy, { groesse: p.art ? gr * 0.72 : gr, farbe: o.farbe, fett: o.fett, kursiv: o.kursiv, grund: o.grund, hof: o.hof });
          cx += p.b;
        });
        return breite;
      },
      linie: function (x1, y1, x2, y2, farbe, breite, strich) {
        ctx.save();
        ctx.strokeStyle = farbe || g.F.tinte;
        ctx.lineWidth = breite == null ? 1.5 : breite;
        if (strich) ctx.setLineDash(strich);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
      },
      pfeil: function (x1, y1, x2, y2, farbe, breite, spitze) {
        var a = Math.atan2(y2 - y1, x2 - x1);
        var len = Math.hypot(x2 - x1, y2 - y1);
        if (len < 0.5) return;
        var h = Math.min(spitze == null ? 9 : spitze, len * 0.6);
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = farbe || g.F.tinte;
        ctx.lineWidth = breite == null ? 2 : breite;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2 - Math.cos(a) * h * 0.8, y2 - Math.sin(a) * h * 0.8);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - h * Math.cos(a - 0.42), y2 - h * Math.sin(a - 0.42));
        ctx.lineTo(x2 - h * Math.cos(a + 0.42), y2 - h * Math.sin(a + 0.42));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      },
      kreis: function (x, y, r, fuellung, rand, breite) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0, r), 0, TAU);
        if (fuellung) {
          ctx.fillStyle = fuellung;
          ctx.fill();
        }
        if (rand) {
          ctx.strokeStyle = rand;
          ctx.lineWidth = breite == null ? 1.5 : breite;
          ctx.stroke();
        }
      },
      // punkte: [[x, y], ...]; o: {strich, deckkraft, zu, fuellung}
      zug: function (punkte, farbe, breite, o) {
        o = o || {};
        if (punkte.length < 2) return;
        ctx.save();
        ctx.lineJoin = ctx.lineCap = "round";
        if (o.strich) ctx.setLineDash(o.strich);
        if (o.deckkraft != null) ctx.globalAlpha = o.deckkraft;
        ctx.beginPath();
        ctx.moveTo(punkte[0][0], punkte[0][1]);
        for (var i = 1; i < punkte.length; i++) ctx.lineTo(punkte[i][0], punkte[i][1]);
        if (o.zu) ctx.closePath();
        if (o.fuellung) {
          ctx.fillStyle = o.fuellung;
          ctx.fill();
        }
        if (breite !== 0) {
          ctx.strokeStyle = farbe || g.F.tinte;
          ctx.lineWidth = breite == null ? 1.5 : breite;
          ctx.stroke();
        }
        ctx.restore();
      },
      // o: {fuellung, rand, breite, strich, r}
      rechteck: function (x, y, b, h, o) {
        o = o || {};
        ctx.save();
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, b, h, o.r || 0);
        else ctx.rect(x, y, b, h);
        if (o.fuellung) {
          ctx.fillStyle = o.fuellung;
          ctx.fill();
        }
        if (o.rand) {
          ctx.strokeStyle = o.rand;
          ctx.lineWidth = o.breite || 1;
          if (o.strich) ctx.setLineDash(o.strich);
          ctx.stroke();
        }
        ctx.restore();
      },
      // o: {groesse, farbe, fett, kursiv, bei: "links"|"mitte"|"rechts", grund: "mitte"|"oben", hof}
      // Returns the width, so labels can be set one after another.
      text: function (s, x, y, o) {
        o = o || {};
        ctx.save();
        ctx.font =
          (o.kursiv ? "italic " : "") + (o.fett ? 650 : 400) + " " + (o.groesse || 13) + "px " + (g.schrift || "system-ui, sans-serif");
        ctx.textAlign = o.bei === "mitte" ? "center" : o.bei === "rechts" ? "right" : "left";
        ctx.textBaseline = o.grund === "mitte" ? "middle" : o.grund === "oben" ? "top" : "alphabetic";
        // A halo in the ground's colour keeps a label readable where a curve runs through it.
        if (o.hof) {
          ctx.strokeStyle = o.hof === true ? g.F.blatt : o.hof;
          ctx.lineWidth = 4;
          ctx.lineJoin = "round";
          ctx.strokeText(s, x, y);
        }
        ctx.fillStyle = o.farbe || g.F.tinte;
        ctx.fillText(s, x, y);
        var w = ctx.measureText(s).width;
        ctx.restore();
        return w;
      },
      // A quiet framed view with a small caption; returns the inner rectangle.
      feld: function (r, titel, o) {
        o = o || {};
        g.rechteck(r.x, r.y, r.b, r.h, { fuellung: o.fuellung || g.F.blatt, rand: g.F.linie, r: 10 });
        if (titel) g.text(titel, r.x + 12, r.y + 20, { groesse: 12, farbe: o.farbe || g.F.grau, fett: true });
        var oben = titel ? 30 : 10;
        return { x: r.x + 10, y: r.y + oben, b: r.b - 20, h: r.h - oben - 10 };
      },
      rand: function (r, p) {
        return { x: r.x + p, y: r.y + p, b: r.b - 2 * p, h: r.h - 2 * p };
      },
      spalten: function (r, teile, luecke) {
        luecke = luecke == null ? 12 : luecke;
        var summe = teile.reduce(function (a, b) {
          return a + b;
        }, 0);
        var frei = r.b - luecke * (teile.length - 1);
        var x = r.x;
        return teile.map(function (f) {
          var b = (frei * f) / summe;
          var o = { x: x, y: r.y, b: b, h: r.h };
          x += b + luecke;
          return o;
        });
      },
      zeilen: function (r, teile, luecke) {
        luecke = luecke == null ? 12 : luecke;
        var summe = teile.reduce(function (a, b) {
          return a + b;
        }, 0);
        var frei = r.h - luecke * (teile.length - 1);
        var y = r.y;
        return teile.map(function (f) {
          var h = (frei * f) / summe;
          var o = { x: r.x, y: y, b: r.b, h: h };
          y += h + luecke;
          return o;
        });
      },
      // Side by side in a wide tile, stacked in a narrow one.
      teilung: function (r, teile, luecke, schmalTeile) {
        return g.schmal ? g.zeilen(r, schmalTeile || teile, luecke) : g.spalten(r, teile, luecke);
      },
      // Axes inside r. o: {x: [von, bis], y: [von, bis], xMarken, yMarken, xTitel, yTitel, gitter}
      // Returns X(v), Y(v), their inverses xVon(px), yVon(px) for handles, and the plot rectangle p.
      achsen: function (r, o) {
        var links = o.links == null ? (o.yMarken || o.yTitel ? 38 : 10) : o.links;
        var unten = o.unten == null ? (o.xMarken || o.xTitel ? 30 : 10) : o.unten;
        var p = { x: r.x + links, y: r.y + 8, b: r.b - links - 10, h: r.h - 8 - unten };
        var x0 = o.x[0], x1 = o.x[1], y0 = o.y[0], y1 = o.y[1];
        var X = function (v) {
          return p.x + ((v - x0) / (x1 - x0)) * p.b;
        };
        var Y = function (v) {
          return p.y + p.h - ((v - y0) / (y1 - y0)) * p.h;
        };
        var fmt = o.fmt || function (v) {
          return zahl(v, Math.abs(v) % 1 ? 1 : 0);
        };
        var karte = {
          X: X,
          Y: Y,
          xVon: function (px) {
            return x0 + ((px - p.x) / p.b) * (x1 - x0);
          },
          yVon: function (px) {
            return y0 + ((p.y + p.h - px) / p.h) * (y1 - y0);
          },
          p: p,
        };
        // Only the geometry: for a view whose step has not come yet but whose places are needed.
        if (o.still) return karte;
        (o.gitter === false ? [] : o.xMarken || []).forEach(function (t) {
          g.linie(X(t), p.y, X(t), p.y + p.h, blass(g.F.linieStark, 0.3), 1);
        });
        (o.gitter === false ? [] : o.yMarken || []).forEach(function (t) {
          g.linie(p.x, Y(t), p.x + p.b, Y(t), blass(g.F.linieStark, 0.3), 1);
        });
        var xAchse = y0 < 0 && y1 > 0 ? Y(0) : p.y + p.h;
        var yAchse = x0 < 0 && x1 > 0 ? X(0) : p.x;
        g.linie(p.x, xAchse, p.x + p.b, xAchse, g.F.grau, 1.2);
        g.linie(yAchse, p.y, yAchse, p.y + p.h, g.F.grau, 1.2);
        (o.xMarken || []).forEach(function (t) {
          g.text((o.xFmt || fmt)(t), X(t), p.y + p.h + 14, { groesse: 11, farbe: g.F.grau, bei: "mitte" });
        });
        (o.yMarken || []).forEach(function (t) {
          g.text((o.yFmt || fmt)(t), p.x - 6, Y(t), { groesse: 11, farbe: g.F.grau, bei: "rechts", grund: "mitte" });
        });
        if (o.xTitel) g.text(o.xTitel, p.x + p.b, p.y + p.h + (o.xMarken ? 27 : 16), { groesse: 12, farbe: g.F.grau, bei: "rechts", kursiv: true });
        if (o.yTitel) g.text(o.yTitel, p.x + 6, p.y + 11, { groesse: 12, farbe: g.F.grau, kursiv: true, hof: true });
        return karte;
      },
      // Sampled curve y = f(x) in the data coordinates of an achsen() result, cut at its frame.
      kurve: function (ax, f, von, bis, farbe, breite, o) {
        o = o || {};
        var n = o.n || Math.max(60, Math.round(ax.p.b / 2));
        var punkte = [];
        for (var i = 0; i <= n; i++) {
          var x = von + ((bis - von) * i) / n;
          var y = f(x);
          if (isFinite(y)) punkte.push([ax.X(x), ax.Y(y)]);
        }
        g.ausschnitt({ x: ax.p.x - 1, y: ax.p.y - 1, b: ax.p.b + 2, h: ax.p.h + 2 }, function () {
          g.zug(punkte, farbe, breite == null ? 2 : breite, o);
        });
      },
      ausschnitt: function (r, fn) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.b, r.h);
        ctx.clip();
        fn();
        ctx.restore();
      },
      deckkraft: function (a, fn) {
        ctx.save();
        ctx.globalAlpha *= a;
        fn();
        ctx.restore();
      },
      // Small legend row: [[farbe, text], ...]; returns the x after it.
      legende: function (x, y, eintraege) {
        eintraege.forEach(function (e) {
          g.linie(x, y, x + 16, y, e[0], 3);
          x += 21;
          x += g.text(e[1], x, y, { groesse: 12, farbe: g.F.grau, grund: "mitte" }) + 14;
        });
        return x;
      },
    };
    return g;
  }

  // start("#bild", {schritte: 6, zeichne(g, t, dt) {...}}): one canvas that the frame's loop draws.
  // `t` is the running time in seconds; it stands still while `tempo` is 0 or the app's setting
  // "Animationen" is off, and the picture is still drawn (sliders, steps, the probe).
  function start(wo, o) {
    var canvas = typeof wo === "string" ? document.querySelector(wo) : wo;
    if (!canvas || typeof canvas.getContext !== "function") throw new Error("Bild.start braucht ein <canvas>.");
    if (!o || typeof o.zeichne !== "function") throw new Error("Bild.start braucht zeichne(g, t, dt).");
    var ctx = canvas.getContext("2d");
    var g = zeichner(ctx);
    var schritte = Math.max(0, Math.floor(o.schritte || 0));
    var wirt = canvas.parentElement;
    document.documentElement.classList.add("bild-seite");

    // The frame counts steps from data-schritt in the page. A step that only changes the drawing
    // has no element of its own, so each step gets an empty mark; the marks also say which step
    // the tile is on, which the frame does not tell a page.
    var marken = [];
    for (var n = 1; n <= schritte; n++) {
      var m = document.createElement("i");
      m.className = "bild-marke";
      m.setAttribute("data-schritt", String(n));
      m.setAttribute("aria-hidden", "true");
      wirt.appendChild(m);
      marken.push(m);
    }
    function stand() {
      if (!schritte) return 0;
      var s = 0;
      marken.forEach(function (m, i) {
        if (m.classList.contains("erklaer-an")) s = i + 1;
      });
      return s;
    }

    var teile = {};
    var bildNr = 0;
    g.teil = function (name, r) {
      if (!teile[name]) {
        teile[name] = { nr: -1, r: null };
        window.Erklaer.teil(name, function () {
          var t = teile[name];
          // Drawn in the latest picture and the canvas is in a shown step: else the part has no
          // place now. Asked of the step's class, not the computed style: a step fades in, and
          // the probe looks in the same task, before the fade has begun.
          var huelle = canvas.closest("[data-schritt]");
          if (t.nr !== bildNr || (huelle && !huelle.classList.contains("erklaer-an"))) return null;
          var c = canvas.getBoundingClientRect();
          return { x: c.left + window.scrollX + t.r.x, y: c.top + window.scrollY + t.r.y, b: Math.max(12, t.r.b), h: Math.max(12, t.r.h) };
        });
      }
      teile[name].nr = bildNr;
      teile[name].r = r;
    };

    // Handles: a point the learner drags with the mouse or moves with the arrow keys. Each is a
    // real button over the canvas, so it takes the focus and a screen reader names it.
    var griffe = {};
    g.griff = function (name, x, y, opt) {
      opt = opt || {};
      var h = griffe[name];
      if (!h) {
        var el = document.createElement("button");
        el.type = "button";
        el.className = "bild-griff";
        wirt.appendChild(el);
        h = griffe[name] = { el: el, nr: -1, opt: opt, x: x, y: y };
        var ziehen = false;
        el.addEventListener("pointerdown", function (e) {
          ziehen = true;
          el.setPointerCapture(e.pointerId);
          e.preventDefault();
          el.focus();
        });
        el.addEventListener("pointermove", function (e) {
          if (!ziehen || typeof h.opt.zieh !== "function") return;
          var c = canvas.getBoundingClientRect();
          h.opt.zieh(klemme(e.clientX - c.left, 0, g.B), klemme(e.clientY - c.top, 0, g.H));
          neu();
        });
        var los = function () {
          ziehen = false;
        };
        el.addEventListener("pointerup", los);
        el.addEventListener("pointercancel", los);
        el.addEventListener("keydown", function (e) {
          var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (!d || typeof h.opt.zieh !== "function") return;
          e.preventDefault();
          // Shift for the fine step, as in drawing programs.
          var weite = (h.opt.schritt || 8) * (e.shiftKey ? 0.25 : 1);
          h.opt.zieh(klemme(h.x + d[0] * weite, 0, g.B), klemme(h.y + d[1] * weite, 0, g.H));
          neu();
        });
      }
      h.nr = bildNr;
      h.opt = opt;
      h.x = x;
      h.y = y;
      h.el.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
      h.el.style.setProperty("--griff-farbe", opt.farbe || g.F.akzent);
      h.el.classList.toggle("bild-griff-klein", !!opt.klein);
      if (h.el.getAttribute("aria-label") !== (opt.titel || name)) h.el.setAttribute("aria-label", opt.titel || name);
    };

    var t = 0;
    var api = { tempo: o.tempo == null ? 1 : o.tempo, neu: neu };
    Object.defineProperty(api, "zeit", {
      get: function () {
        return t;
      },
      set: function (v) {
        t = +v || 0;
      },
    });

    var letztesBildKey = "";
    function bildSignatur() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var root = document.documentElement;
      var d = root.dataset;
      var akzent = root.style ? root.style.getPropertyValue("--accent").trim() : "";
      return (
        canvas.clientWidth +
        "x" +
        canvas.clientHeight +
        "@" +
        dpr +
        ":" +
        (d.theme || "") +
        ":" +
        (d.grundHell || "") +
        ":" +
        (d.grundDunkel || "") +
        ":" +
        akzent +
        ":" +
        (d.bewegung || "") +
        ":" +
        api.tempo
      );
    }

    function male(dt) {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var b = canvas.clientWidth;
      var h = canvas.clientHeight;
      if (b < 2 || h < 2) return;
      if (canvas.width !== Math.round(b * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(b * dpr);
        canvas.height = Math.round(h * dpr);
      }
      letztesBildKey = bildSignatur();
      bildNr++;
      g.B = b;
      g.H = h;
      g.schmal = b < 620;
      g.F = farben();
      g.schrift = getComputedStyle(document.body).fontFamily;
      g.schritt = stand();
      g.still = document.documentElement.dataset.bewegung === "aus";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // The whole ground is painted: the tafel frame gives a bare canvas a light ground in the dark
      // themes (for pages drawn for white), which this drawing in the theme's ink must not get.
      ctx.fillStyle = g.F.papier;
      ctx.fillRect(0, 0, b, h);
      o.zeichne(g, t, dt);
      Object.keys(griffe).forEach(function (name) {
        griffe[name].el.hidden = griffe[name].nr !== bildNr;
      });
    }
    function neu() {
      male(0);
    }

    var zuletzt = null;
    window.Erklaer.jedesBild(function (ms) {
      var dt = zuletzt == null ? 0 : Math.min(0.1, (ms - zuletzt) / 1000);
      zuletzt = ms;
      if (document.documentElement.dataset.bewegung === "aus") dt = 0;
      dt *= api.tempo;
      if (dt === 0 && letztesBildKey && letztesBildKey === bildSignatur()) return;
      t += dt;
      male(dt);
    });
    window.addEventListener("resize", neu);
    // A step is complete the moment it is set: the probe looks right after it, without a frame.
    for (var k = 1; k <= schritte; k++) window.Erklaer.bei(k, neu);
    neu();
    return api;
  }

  Object.defineProperty(window, "Bild", {
    writable: false,
    configurable: false,
    value: Object.freeze({ start: start, farben: farben, blass: blass, misch: misch, zahl: zahl, zahlTex: zahlTex, formel: formel, text: text, stelle: stelle, zufall: zufall, wahl: wahl, klemme: klemme, TAU: TAU }),
  });
})();
