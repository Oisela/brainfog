/*
 * Applet kit, protocol v1 (docs/FORMAT.md, "Applets"). Vanilla JS, no dependencies.
 * Runs inside the sandboxed iframe (opaque origin, no Tauri). The frame loader
 * (public/applet/frame.js) sets `window.__APPLET_META__` (= meta.json), then loads this file
 * and `applet.js`, which calls `Kit.start(...)`:
 *
 *   Kit.start({
 *     zeichnung: "canvas",            // or "svg" (default "canvas")
 *     anim: true,                     // time runs (alias `animiert`): play/pause, tempo, `info.t`
 *     zeichne(flaeche, werte, info) {},  // canvas: 2D context in CSS pixels; svg: the <svg>
 *     messgroessen: { T: (werte) => 2 * Math.PI * Math.sqrt(werte.m / werte.D) },
 *   });
 *
 * Parameters, presets, units, groups, theory and info come from meta.json, the single source
 * of truth that the host also compares in the self test. `info` = { breite, hoehe, t, dunkel,
 * farben, verdeckt, laeuft, tempo }; `t` is the simulation time in seconds (tempo-scaled,
 * stands still while paused).
 *
 * The frame (the "applet frame" of the Lernzentrale, rebuilt for the app):
 *
 *   ┌ Titel ─────────────── [Diagramm|Theorie|Info]  ⏸ ↺ ⛶ ┐
 *   │ Regler (Gruppen,      │ Zeichnung                      │
 *   │ Segmente, Hinweise,   │                                │
 *   │ Beispiele, Tempo)     ├────────────────────────────────┤
 *   │                       │ Live-Werte                     │
 *   └───────────────────────┴────────────────────────────────┘
 *
 * In a narrow frame the drawing comes first. Only the control column (and the text tabs)
 * scroll, never the page, so there is never a second scrollbar.
 */
(function () {
  "use strict";

  var PROTOKOLL = 1;
  var MELDE_ABSTAND_MS = 100; // spec: at most about 10 value messages per second
  var BILD_KANTE = 1568; // long edge of the picture for the tutor (BUEHNE-8)
  var TEMPO = { min: 0.1, max: 5, schritt: 0.1 };
  var SVGNS = "http://www.w3.org/2000/svg";

  var gestartet = false;

  function nachricht(typ, felder) {
    var n = { protokoll: PROTOKOLL, typ: typ };
    for (var k in felder) n[k] = felder[k];
    // The host's origin is invisible to a sandboxed frame, so the target must be "*".
    window.parent.postMessage(n, "*");
  }

  // A drawing (svg or canvas of `breite` x `hoehe` CSS px) as PNG data URL on `grund`, at most
  // BILD_KANTE px on the long edge: the picture for the tutor (BUEHNE-8), also of a tafel's
  // drawing. `fertig` is not called if it cannot be drawn; the app then has no picture.
  function png(el, breite, hoehe, grund, fertig) {
    if (!breite || !hoehe) return;
    var s = Math.min(window.devicePixelRatio || 1, BILD_KANTE / Math.max(breite, hoehe));
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(breite * s));
    c.height = Math.max(1, Math.round(hoehe * s));
    var g = c.getContext("2d");
    if (!g) return;
    function malen(quelle) {
      try {
        g.fillStyle = grund;
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(quelle, 0, 0, c.width, c.height);
        fertig(c.toDataURL("image/png"));
      } catch (e) {
        console.error("Kit: bild:", e);
      }
    }
    if (typeof el.getContext === "function") return malen(el);
    var kopie = el.cloneNode(true);
    kopie.setAttribute("width", String(breite));
    kopie.setAttribute("height", String(hoehe));
    // On its own the SVG loses the page's font; inline it keeps the look of the labels.
    kopie.style.fontFamily = getComputedStyle(el).fontFamily;
    // A formula in a foreignObject: the picture has no KaTeX style sheet, so its HTML would show
    // as raw text beside the MathML, which the webview draws on its own.
    kopie.querySelectorAll(".katex-html").forEach(function (k) {
      k.style.display = "none";
    });
    var img = new Image();
    img.onload = function () {
      malen(img);
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(kopie));
  }

  function istGanzzahl(x) {
    return typeof x === "number" && isFinite(x) && Math.floor(x) === x;
  }

  function klemme(wert, p) {
    return Math.min(p.max, Math.max(p.min, wert));
  }

  function nachkomma(schritt) {
    var teile = String(schritt).split(".");
    return teile.length > 1 ? teile[1].length : 0;
  }

  function zahlenLocale() {
    return document.documentElement.lang === "en" ? "en-US" : "de-DE";
  }

  function zahlText(wert, nk) {
    return wert.toLocaleString(zahlenLocale(), { minimumFractionDigits: nk, maximumFractionDigits: nk });
  }

  // Four significant digits; very large or small values as "1,889 · 10¹³" (superscript node).
  function messInto(ziel, wert) {
    if (typeof wert !== "number" || !isFinite(wert)) {
      ziel.appendChild(document.createTextNode("–"));
      return;
    }
    var loc = zahlenLocale();
    var a = Math.abs(wert);
    if (a !== 0 && (a < 1e-3 || a >= 1e6)) {
      var teile = wert.toExponential(3).split("e");
      var mantisse = Number(teile[0]).toLocaleString(loc, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
      ziel.appendChild(document.createTextNode(mantisse.replace("-", "−") + " · 10"));
      ziel.appendChild(el("sup", null, String(Number(teile[1])).replace("-", "−")));
      return;
    }
    var text = Number(wert.toPrecision(4)).toLocaleString(loc, { maximumFractionDigits: 6 });
    ziel.appendChild(document.createTextNode(text.replace("-", "−")));
  }

  function el(tag, klasse, text) {
    var e = document.createElement(tag);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // Units are written like "kg s^-2"; exponents become superscripts (text nodes only).
  function einheitInto(ziel, text) {
    var teile = String(text).split(/(\^-?\d+)/);
    for (var i = 0; i < teile.length; i++) {
      if (/^\^-?\d+$/.test(teile[i])) ziel.appendChild(el("sup", null, teile[i].slice(1)));
      else if (teile[i]) ziel.appendChild(document.createTextNode(teile[i]));
    }
  }

  /* ===================== formulas ===================== */
  /*
   * `$…$` and `$$…$$` in titles, hints, theory and info. If the frame has KaTeX
   * (`window.katex`), it renders; `katex.render` builds DOM and sets styles through CSSOM, which
   * the frame's CSP allows. Otherwise a small TeX subset is set with HTML and classes (no style
   * attributes): letters italic, \frac stacked, \sqrt with a bar, ^ and _ raised and lowered,
   * Greek letters, relations and operators with math spacing, \text upright.
   */
  var SYMBOL = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ",
    eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν",
    xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ",
    upsilon: "υ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ",
    Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    hbar: "ℏ", ell: "ℓ", partial: "∂", nabla: "∇", infty: "∞", AA: "Å", degree: "°",
    sum: "∑", prod: "∏", int: "∫", oint: "∮", ldots: "…", cdots: "⋯", dots: "…",
    langle: "⟨", rangle: "⟩", lvert: "|", rvert: "|", vert: "|", mid: "|", lVert: "‖",
    rVert: "‖", Vert: "‖", "{": "{", "}": "}", "%": "%", $: "$", "#": "#", "&": "&",
    backslash: "\\", prime: "′", circ: "∘", bullet: "•", star: "⋆", dagger: "†",
    emptyset: "∅", forall: "∀", exists: "∃", neg: "¬", Re: "ℜ", Im: "ℑ",
  };
  var RELATION = {
    "=": "=", "<": "<", ">": ">", approx: "≈", sim: "∼", simeq: "≃", equiv: "≡", cong: "≅",
    propto: "∝", ne: "≠", neq: "≠", le: "≤", leq: "≤", ge: "≥", geq: "≥", ll: "≪", gg: "≫",
    to: "→", rightarrow: "→", leftarrow: "←", gets: "←", leftrightarrow: "↔", Rightarrow: "⇒",
    Leftarrow: "⇐", Leftrightarrow: "⇔", implies: "⇒", iff: "⇔", mapsto: "↦", in: "∈",
    notin: "∉", subset: "⊂", subseteq: "⊆", perp: "⊥", parallel: "∥", coloneqq: "≔",
  };
  var BINAER = {
    "+": "+", "-": "−", "*": "∗", cdot: "·", times: "×", pm: "±", mp: "∓", div: "÷",
    cap: "∩", cup: "∪", wedge: "∧", vee: "∨", oplus: "⊕", otimes: "⊗", setminus: "∖",
  };
  var FUNKTION = /^(sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|coth|arcsin|arccos|arctan|exp|ln|log|lg|lim|max|min|sup|inf|det|dim|arg|deg|ker|tr|sgn|grad|div|rot|Res)$/;
  var AKZENT = { dot: "̇", ddot: "̈", vec: "⃗", hat: "̂", widehat: "̂", bar: "̄", tilde: "̃", widetilde: "̃", check: "̌", acute: "́", grave: "̀", breve: "̆" };
  var ABSTAND = { ",": " ", ":": " ", ";": " ", " ": " ", quad: " ", qquad: "  ", enspace: " ", thinspace: " " };
  var DOPPEL = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ" };
  var IGNORIERT = /^(left|right|middle|big|Big|bigg|Bigg|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|displaystyle|textstyle|scriptstyle|limits|nolimits|!|label|nonumber|notag)$/;

  function Leser(s) {
    this.s = s;
    this.i = 0;
    this.art = "start"; // class of the last atom: start, ord, op, rel, open, punct
  }

  function kx(klasse, text) {
    return el("span", "kx-" + klasse, text);
  }

  function liesBefehl(p) {
    p.i++; // backslash
    var m = /^[A-Za-z]+/.exec(p.s.slice(p.i));
    var name = m ? m[0] : p.s.charAt(p.i);
    p.i += name.length || 1;
    return name;
  }

  function ueberspringeLeer(p) {
    while (p.i < p.s.length && /\s/.test(p.s.charAt(p.i))) p.i++;
  }

  // One argument: `{…}` or a single token. Returns a fragment.
  function liesArgument(p) {
    ueberspringeLeer(p);
    var f = document.createDocumentFragment();
    if (p.s.charAt(p.i) === "{") {
      p.i++;
      p.art = "start"; // a sign at the start of a group is unary: frac{-a}{b}, x^{-1}
      liesListe(p, "}", f);
    } else if (p.i < p.s.length) {
      var a = liesAtom(p);
      if (a) f.appendChild(a);
    }
    return f;
  }

  // Raw text of `{…}` (for \text and friends), braces nested.
  function liesRoh(p) {
    ueberspringeLeer(p);
    if (p.s.charAt(p.i) !== "{") return liesBefehlOderZeichen(p);
    var tiefe = 0;
    var a = p.i + 1;
    for (; p.i < p.s.length; p.i++) {
      var c = p.s.charAt(p.i);
      if (c === "{") tiefe++;
      else if (c === "}" && --tiefe === 0) break;
    }
    var roh = p.s.slice(a, p.i);
    p.i++;
    return roh;
  }

  function liesBefehlOderZeichen(p) {
    var c = p.s.charAt(p.i);
    p.i++;
    return c;
  }

  function mitKlasse(klasse, inhalt) {
    var s = el("span", "kx-" + klasse);
    s.appendChild(inhalt);
    return s;
  }

  function zeichen(p, text, art) {
    var klasse = art === "rel" ? "rel" : art === "op" ? "op" : art === "punct" ? "p" : art === "ord-i" ? "i" : "n";
    // A sign after nothing, an operator, a relation or an opening bracket is unary.
    if (art === "op" && /^(start|op|rel|open|punct)$/.test(p.art)) klasse = "n";
    p.art = art === "ord-i" ? "ord" : art;
    return kx(klasse, text);
  }

  function liesAtom(p) {
    var c = p.s.charAt(p.i);
    if (/\s/.test(c)) {
      p.i++;
      return null;
    }
    if (c === "{") {
      p.i++;
      var g = el("span", "kx-g");
      liesListe(p, "}", g);
      p.art = "ord";
      return g;
    }
    if (c === "}") {
      p.i++;
      return null;
    }
    if (c === "\\") return liesBefehlAtom(p);
    p.i++;
    if (/[0-9.]/.test(c)) {
      var zahl = c;
      while (/[0-9.]/.test(p.s.charAt(p.i))) zahl += p.s.charAt(p.i++);
      p.art = "ord";
      return kx("n", zahl);
    }
    if (/[A-Za-z]/.test(c)) return zeichen(p, c, "ord-i");
    if (RELATION[c]) return zeichen(p, RELATION[c], "rel");
    if (BINAER[c]) return zeichen(p, BINAER[c], "op");
    if (c === "(" || c === "[") return zeichen(p, c, "open");
    if (c === "," || c === ";") return zeichen(p, c, "punct");
    if (c === "'") return zeichen(p, "′", "ord");
    if (c === "~") return zeichen(p, " ", "ord");
    if (c === "&") return null;
    return zeichen(p, c, "ord");
  }

  function liesBefehlAtom(p) {
    var name = liesBefehl(p);
    if (name === "\\") {
      p.art = "start";
      return el("br");
    }
    if (IGNORIERT.test(name)) {
      ueberspringeLeer(p);
      if (/^(left|right|middle)$/.test(name) && p.s.charAt(p.i) === ".") p.i++;
      return null;
    }
    if (ABSTAND[name] !== undefined) return kx("n", ABSTAND[name]);
    if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") {
      var bruch = el("span", "kx-bruch" + (name === "tfrac" ? " kx-klein" : ""));
      bruch.appendChild(mitKlasse("zaehler", liesArgument(p)));
      bruch.appendChild(mitKlasse("nenner", liesArgument(p)));
      p.art = "ord";
      return bruch;
    }
    if (name === "sqrt") {
      ueberspringeLeer(p);
      var w = el("span", "kx-wurzel");
      if (p.s.charAt(p.i) === "[") {
        var e = p.s.indexOf("]", p.i + 1);
        if (e >= 0) {
          w.appendChild(kx("index", p.s.slice(p.i + 1, e)));
          p.i = e + 1;
        }
      }
      w.appendChild(kx("radix", "√"));
      w.appendChild(mitKlasse("radikand", liesArgument(p)));
      p.art = "ord";
      return w;
    }
    if (AKZENT[name]) {
      var arg = liesArgument(p);
      var t = arg.textContent;
      p.art = "ord";
      if (t.length === 1) return kx(/[A-Za-z]/.test(t) ? "i" : "n", t + AKZENT[name]);
      var a = mitKlasse("g", arg);
      a.appendChild(document.createTextNode(AKZENT[name]));
      return a;
    }
    if (name === "overline") {
      p.art = "ord";
      return mitKlasse("strich", liesArgument(p));
    }
    if (/^(mathrm|operatorname|mathsf|mathtt)$/.test(name)) {
      // Math, set upright (units like \mathrm{s^{-1}}).
      var rm = mitKlasse("rm", liesArgument(p));
      p.art = "ord";
      return rm;
    }
    if (/^(text|textrm|textit|textbf|mbox)$/.test(name)) {
      var roh = liesRoh(p);
      var klasse = name === "textbf" ? "text kx-fett" : name === "textit" ? "text kx-kursiv" : "text";
      p.art = "ord";
      // \text may contain $…$ (rare): show it as text.
      return kx(klasse, roh.replace(/\\([{}%$&#_])/g, "$1"));
    }
    if (/^(mathbf|boldsymbol|bm|pmb)$/.test(name)) return mitKlasse("fett", liesArgument(p));
    if (/^(mathit|mathcal|mathscr|mathfrak)$/.test(name)) return mitKlasse("g", liesArgument(p));
    if (name === "mathbb") {
      var b = liesRoh(p);
      p.art = "ord";
      return kx("n", b.replace(/[A-Z]/g, function (x) { return DOPPEL[x] || x; }));
    }
    if (name === "htmlClass" || name === "class") {
      liesRoh(p);
      return mitKlasse("g", liesArgument(p));
    }
    if (name === "phantom" || name === "hphantom" || name === "vphantom") {
      return mitKlasse("phantom", liesArgument(p));
    }
    if (name === "underbrace" || name === "overbrace") {
      var kasten = el("span", "kx-klammer");
      kasten.appendChild(mitKlasse("g", liesArgument(p)));
      ueberspringeLeer(p);
      var z = p.s.charAt(p.i);
      if ((name === "underbrace" && z === "_") || (name === "overbrace" && z === "^")) {
        p.i++;
        kasten.appendChild(mitKlasse("klammertext", liesArgument(p)));
      }
      p.art = "ord";
      return kasten;
    }
    if (FUNKTION.test(name)) {
      p.art = "ord";
      return kx("fn", name);
    }
    if (RELATION[name]) return zeichen(p, RELATION[name], "rel");
    if (BINAER[name]) return zeichen(p, BINAER[name], "op");
    if (SYMBOL[name]) {
      var gross = /^(sum|prod|int|oint)$/.test(name);
      var sym = zeichen(p, SYMBOL[name], /^[a-z]+$/.test(name) && name.length > 1 && /[α-ω]/.test(SYMBOL[name]) ? "ord-i" : "ord");
      if (gross) sym.className = "kx-gross";
      if (name === "langle") p.art = "open";
      return sym;
    }
    // Unknown: show the name upright, and mark it so the test harness can name it.
    p.art = "ord";
    var unbekannt = kx("text", name);
    unbekannt.dataset.unbekannt = name;
    return unbekannt;
  }

  function liesListe(p, ende, ziel) {
    while (p.i < p.s.length) {
      var c = p.s.charAt(p.i);
      if (ende && c === ende) {
        p.i++;
        return;
      }
      var basis = c === "^" || c === "_" ? kx("n", "") : liesAtom(p);
      if (!basis) continue;
      var hoch = null;
      var tief = null;
      ueberspringeLeer(p);
      while (p.s.charAt(p.i) === "^" || p.s.charAt(p.i) === "_") {
        var art = p.s.charAt(p.i);
        p.i++;
        var merk = p.art;
        var skript = el("span", "kx-skript");
        skript.appendChild(liesArgument(p));
        p.art = merk;
        if (art === "^") hoch = skript;
        else tief = skript;
        ueberspringeLeer(p);
      }
      if (hoch || tief) {
        var huelle = el("span", "kx-basis");
        huelle.appendChild(basis);
        if (hoch && tief) {
          var paar = el("span", "kx-paar");
          paar.appendChild(hoch);
          paar.appendChild(tief);
          huelle.appendChild(paar);
        } else if (hoch) {
          hoch.className = "kx-hoch";
          huelle.appendChild(hoch);
        } else {
          tief.className = "kx-tief";
          huelle.appendChild(tief);
        }
        basis = huelle;
        p.art = "ord";
      }
      ziel.appendChild(basis);
    }
  }

  function formelInto(ziel, tex, block) {
    // `<=` and `>=` stand for ≤ and ≥; set as they are they would be two signs (KB3).
    tex = String(tex).replace(/<=/g, "\\le ").replace(/>=/g, "\\ge ");
    var huelle = el("span", block ? "kx kx-block" : "kx");
    var katex = window.katex;
    if (katex && typeof katex.render === "function") {
      try {
        katex.render(tex, huelle, { displayMode: !!block, throwOnError: false, strict: "ignore" });
        ziel.appendChild(huelle);
        return;
      } catch (e) {
        while (huelle.firstChild) huelle.removeChild(huelle.firstChild);
      }
    }
    huelle.setAttribute("role", "math");
    huelle.setAttribute("aria-label", klartext(tex));
    liesListe(new Leser(tex), null, huelle);
    ziel.appendChild(huelle);
  }

  // Inline text: `$…$`, `$$…$$`, `**bold**`, `*italic*`. `\$` is a literal dollar.
  function textInto(ziel, text) {
    var s = String(text);
    var muster = /(\$\$[\s\S]+?\$\$|\$(?:\\\$|[^$])+?\$|\*\*[\s\S]+?\*\*|\*[^*\s][^*]*?\*)/g;
    var stelle = 0;
    var m;
    while ((m = muster.exec(s))) {
      if (m.index > stelle) ziel.appendChild(document.createTextNode(s.slice(stelle, m.index).replace(/\\\$/g, "$")));
      var t = m[0];
      if (t.slice(0, 2) === "$$") formelInto(ziel, t.slice(2, -2), true);
      else if (t.charAt(0) === "$") formelInto(ziel, t.slice(1, -1), false);
      else if (t.slice(0, 2) === "**") textInto(ziel.appendChild(el("strong")), t.slice(2, -2));
      else textInto(ziel.appendChild(el("em")), t.slice(1, -1));
      stelle = m.index + t.length;
    }
    if (stelle < s.length) ziel.appendChild(document.createTextNode(s.slice(stelle).replace(/\\\$/g, "$")));
    return ziel;
  }

  // Blocks: paragraphs separated by blank lines, `- ` lists, `$$…$$` alone as display formula.
  function absaetzeInto(ziel, text) {
    String(text)
      .replace(/\r\n/g, "\n")
      .split(/\n\s*\n/)
      .forEach(function (block) {
        var zeilen = block.split("\n").filter(function (z) { return z.trim(); });
        if (!zeilen.length) return;
        var liste = null;
        var absatz = null;
        zeilen.forEach(function (z) {
          var punkt = /^\s*[-•]\s+(.*)$/.exec(z);
          if (punkt) {
            if (!liste) liste = ziel.appendChild(el("ul"));
            absatz = null;
            textInto(liste.appendChild(el("li")), punkt[1]);
            return;
          }
          liste = null;
          var anzeige = /^\s*\$\$([\s\S]+)\$\$\s*$/.exec(z);
          if (anzeige) {
            absatz = null;
            formelInto(ziel, anzeige[1], true);
            return;
          }
          if (absatz) absatz.appendChild(document.createTextNode(" "));
          else absatz = ziel.appendChild(el("p"));
          textInto(absatz, z.trim());
        });
      });
    return ziel;
  }

  function klartext(text) {
    return String(text)
      .replace(/\$+/g, "")
      .replace(/\\(text|mathrm)\{([^}]*)\}/g, "$2")
      .replace(/\\([A-Za-z]+)/g, function (m, n) { return SYMBOL[n] || RELATION[n] || BINAER[n] || n; })
      .replace(/[{}^_]/g, "")
      .replace(/\*+/g, "");
  }

  /* ===================== icons ===================== */
  // Drawn with attributes only (the CSP drops style attributes), in currentColor.
  var ICONS = {
    pause: [["rect", { x: 5, y: 4, width: 3.5, height: 12, rx: 1 }], ["rect", { x: 11.5, y: 4, width: 3.5, height: 12, rx: 1 }]],
    play: [["path", { d: "M6.5 4.2v11.6c0 .6.6.9 1.1.6l9-5.8c.5-.3.5-1 0-1.3l-9-5.8c-.5-.2-1.1.1-1.1.7z" }]],
    zurueck: [["path", { d: "M4.5 10a5.5 5.5 0 1 0 1.7-4", fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round" }], ["path", { d: "M3.6 2.8l.4 4.4 4.3-.9z" }]],
    vollbild: [["path", { d: "M3.5 8V3.5H8M12 3.5h4.5V8M16.5 12v4.5H12M8 16.5H3.5V12", fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round" }]],
    verlassen: [["path", { d: "M8 3.5V8H3.5M16.5 8H12V3.5M12 16.5V12h4.5M3.5 12H8v4.5", fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round" }]],
  };

  function icon(name) {
    var svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    ICONS[name].forEach(function (teil) {
      var e = document.createElementNS(SVGNS, teil[0]);
      e.setAttribute("fill", "currentColor");
      for (var k in teil[1]) e.setAttribute(k, String(teil[1][k]));
      svg.appendChild(e);
    });
    return svg;
  }

  function knopf(klasse, beschriftung, iconName) {
    var b = el("button", klasse);
    b.type = "button";
    b.title = beschriftung;
    b.setAttribute("aria-label", beschriftung);
    if (iconName) b.appendChild(icon(iconName));
    return b;
  }

  function setzeIcon(b, name, beschriftung) {
    while (b.firstChild) b.removeChild(b.firstChild);
    b.appendChild(icon(name));
    b.title = beschriftung;
    b.setAttribute("aria-label", beschriftung);
  }

  /* ===================== start ===================== */
  function start(opts) {
    if (gestartet) throw new Error("Kit.start darf nur einmal aufgerufen werden");
    var meta = window.__APPLET_META__;
    if (!meta) throw new Error("Kit: meta.json fehlt (__APPLET_META__ wurde nicht gesetzt)");
    gestartet = true;
    opts = opts || {};
    var svgModus = opts.zeichnung === "svg";
    var anim = !!(opts.anim || opts.animiert);
    var parameterNamen = Object.keys(meta.parameter);
    var presetNamen = Object.keys(meta.presets);
    var messNamen = Object.keys(meta.messgroessen);
    var messFns = opts.messgroessen || {};
    messNamen.forEach(function (n) {
      if (typeof messFns[n] !== "function") {
        console.warn("Kit: keine Funktion für die Messgröße " + n);
      }
    });
    var theorie = typeof meta.theorie === "string" ? meta.theorie : opts.theorie;
    var infoText = typeof meta.info === "string" ? meta.info : opts.info;

    // --- state -------------------------------------------------------------------------
    var werte = {};
    parameterNamen.forEach(function (n) {
      werte[n] = meta.parameter[n].standard;
    });
    // Start of the current step: standard values, then the state after each `szene`.
    // "Zurücksetzen" returns here.
    var ausgang = Object.assign({}, werte);
    var fest = {};
    var gesperrt = false;
    var nr; // number of the last processed `preset` / `szene`, absent until the first one
    var zuletztGesendet = {};
    var standGesendet = "";
    var letzteSendung = 0;
    var meldeTimer = null;
    var dunkel = true;
    var farben = {};
    // DESIGN.md: never query prefers-reduced-motion; only the app setting (`init.bewegung`) disables motion.
    var wenigBewegung = false;
    var laeuft = anim;
    // Once the learner pressed play or pause, a later `init` (theme switch) keeps that choice.
    var laufGewaehlt = false;
    var bewegungsHinweis = null;

    // `init.bewegung` (app setting): "aus" starts paused without hint, "dezent" pauses with hint,
    // "an" or missing runs.
    function wendeBewegungAn(bewegung) {
      if (laufGewaehlt) return;
      wenigBewegung = bewegung === "aus" || bewegung === "dezent";
      wurzel.dataset.wenigBewegung = wenigBewegung ? "1" : "0";
      if (bewegungsHinweis) bewegungsHinweis.hidden = !wenigBewegung || bewegung === "aus";
      setzeLauf(!wenigBewegung);
    }
    var tempo = 1;
    var simT = 0;
    var reiter = "diagramm";

    // --- DOM ---------------------------------------------------------------------------
    var wurzel = el("div", "kit");
    wurzel.dataset.regler = "an";
    wurzel.dataset.werte = "an";
    wurzel.dataset.sperre = "0";
    wurzel.dataset.reiter = reiter;
    wurzel.dataset.wenigBewegung = wenigBewegung ? "1" : "0";

    // Header: title, tabs, buttons.
    var kopf = el("header", "kit-kopf");
    var titel = textInto(el("h1", "kit-titel"), meta.titel);
    titel.title = klartext(meta.titel);
    kopf.appendChild(titel);
    var reiterKnoepfe = {};
    var reiterFlaechen = {};
    var reiterListe = [["diagramm", "Diagramm"]];
    if (theorie) reiterListe.push(["theorie", "Theorie"]);
    if (infoText) reiterListe.push(["info", "Info"]);
    if (reiterListe.length > 1) {
      var tabs = el("div", "kit-reiter");
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", "Ansicht des Applets");
      reiterListe.forEach(function (r) {
        var b = el("button", null, r[1]);
        b.type = "button";
        b.id = "kit-reiter-" + r[0];
        b.setAttribute("role", "tab");
        b.setAttribute("aria-controls", "kit-flaeche-" + r[0]);
        b.addEventListener("click", function () {
          zeigeReiter(r[0]);
        });
        b.addEventListener("keydown", function (e) {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          var frei = reiterListe.filter(function (x) { return !reiterKnoepfe[x[0]].disabled; });
          var i = frei.map(function (x) { return x[0]; }).indexOf(r[0]);
          var ziel = frei[(i + (e.key === "ArrowRight" ? 1 : frei.length - 1)) % frei.length][0];
          zeigeReiter(ziel);
          reiterKnoepfe[ziel].focus();
          e.preventDefault();
        });
        tabs.appendChild(b);
        reiterKnoepfe[r[0]] = b;
      });
      kopf.appendChild(tabs);
    }
    var knopfLeiste = el("div", "kit-knoepfe");
    var playKnopf = null;
    if (anim) {
      playKnopf = knopf("kit-knopf kit-play", "Pause", "pause");
      playKnopf.addEventListener("click", function () {
        laufGewaehlt = true;
        setzeLauf(!laeuft);
        nachricht("ereignis", { name: laeuft ? "abspielen" : "pause" });
      });
      knopfLeiste.appendChild(playKnopf);
    }
    var resetKnopf = knopf("kit-knopf", "Zurücksetzen", "zurueck");
    resetKnopf.addEventListener("click", function () {
      if (resetKnopf.disabled) return;
      zuruecksetzen();
    });
    knopfLeiste.appendChild(resetKnopf);
    var vollKnopf = null;
    // Only when the host allows it (iframe `allow="fullscreen"`); a dead button would be worse.
    if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
      vollKnopf = knopf("kit-knopf", "Vollbild", "vollbild");
      vollKnopf.addEventListener("click", function () {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(function () {});
      });
      document.addEventListener("fullscreenchange", function () {
        var an = !!document.fullscreenElement;
        setzeIcon(vollKnopf, an ? "verlassen" : "vollbild", an ? "Vollbild verlassen" : "Vollbild");
      });
      knopfLeiste.appendChild(vollKnopf);
    }
    kopf.appendChild(knopfLeiste);
    wurzel.appendChild(kopf);

    // Body of the Diagramm tab: controls and stage.
    var koerper = el("div", "kit-koerper");
    koerper.id = "kit-flaeche-diagramm";
    koerper.setAttribute("role", "tabpanel");
    reiterFlaechen.diagramm = koerper;

    var reglerBox = el("aside", "kit-regler");
    reglerBox.setAttribute("aria-label", "Regler");
    var sperrHinweis = el("p", "kit-sperrhinweis", "Gesperrt, bis die Wette entschieden ist.");
    reglerBox.appendChild(sperrHinweis);

    var zeilen = {};
    var eingaben = {}; // range input per slider parameter
    var ausgaben = {}; // value output per slider parameter
    var segmente = {}; // [button] per segment parameter

    function gruppeKopf(text) {
      return textInto(el("h2", "kit-gruppe"), text);
    }

    function baueZeile(n) {
      var p = meta.parameter[n];
      var optionen = Array.isArray(p.optionen) ? p.optionen.filter(function (o) {
        return o && typeof o.wert === "number" && isFinite(o.wert);
      }) : null;
      var zeile;
      if (optionen && optionen.length) {
        zeile = el("div", "kit-zeile");
        zeile.dataset.art = "segmente";
        var name = textInto(el("span", "kit-zeile-name"), p.titel);
        name.id = "kit-name-" + n;
        var kopfZeile = el("span", "kit-zeile-kopf");
        kopfZeile.appendChild(name);
        zeile.appendChild(kopfZeile);
        var gruppe = el("div", "kit-segmente");
        gruppe.setAttribute("role", "group");
        gruppe.setAttribute("aria-labelledby", name.id);
        // Short labels fit four in a row; longer ones wrap into two or three columns.
        var k = optionen.length;
        var laengste = Math.max.apply(null, optionen.map(function (o) {
          return klartext(o.titel != null ? o.titel : o.wert).length;
        }));
        gruppe.dataset.spalten = String(k <= 3 ? k : k === 4 ? (laengste <= 5 ? 4 : 2) : laengste <= 4 && k === 8 ? 4 : 3);
        segmente[n] = optionen.map(function (o) {
          var b = textInto(el("button"), o.titel != null ? o.titel : String(o.wert));
          b.type = "button";
          b.dataset.wert = String(o.wert);
          b.addEventListener("click", function () {
            if (gesperrt || fest[n] || b.disabled) return;
            werte[n] = klemme(o.wert, p);
            aktualisiere();
            meldeAenderung();
            nachricht("ereignis", { name: "regler", daten: { name: n, wert: werte[n] } });
          });
          gruppe.appendChild(b);
          return b;
        });
        zeile.appendChild(gruppe);
      } else {
        zeile = el("label", "kit-zeile");
        zeile.dataset.art = "regler";
        var kopf2 = el("span", "kit-zeile-kopf");
        kopf2.appendChild(textInto(el("span", "kit-zeile-name"), p.titel));
        var aus = el("output");
        kopf2.appendChild(aus);
        var regler = el("input");
        regler.type = "range";
        regler.min = String(p.min);
        regler.max = String(p.max);
        regler.step = String(p.schritt);
        regler.value = String(werte[n]);
        regler.setAttribute("aria-label", klartext(p.titel));
        zeile.appendChild(kopf2);
        zeile.appendChild(regler);
        eingaben[n] = regler;
        ausgaben[n] = aus;
        // `input` updates the drawing and values live; `change` (release) is the logged event.
        regler.addEventListener("input", function () {
          if (gesperrt || fest[n]) return;
          werte[n] = klemme(Number(regler.value), p);
          aktualisiere();
          meldeAenderung();
        });
        regler.addEventListener("change", function () {
          if (gesperrt || fest[n]) return;
          nachricht("ereignis", { name: "regler", daten: { name: n, wert: werte[n] } });
        });
      }
      zeile.dataset.param = n;
      if (typeof p.hinweis === "string" && p.hinweis) {
        zeile.appendChild(textInto(el("small", "kit-hinweis"), p.hinweis));
      }
      zeilen[n] = zeile;
      return zeile;
    }

    // Order and groups: `gruppen` of meta.json, then the remaining visible parameters.
    var sichtbar = parameterNamen.filter(function (n) {
      return meta.parameter[n].regler !== false;
    });
    var verteilt = {};
    var gruppen = Array.isArray(meta.gruppen) ? meta.gruppen : [];
    gruppen.forEach(function (g) {
      if (!g || !Array.isArray(g.parameter)) return;
      var namen = g.parameter.filter(function (n) {
        return sichtbar.indexOf(n) >= 0 && !verteilt[n];
      });
      if (!namen.length) return;
      var box = el("section", "kit-abschnitt");
      if (g.titel) box.appendChild(gruppeKopf(g.titel));
      namen.forEach(function (n) {
        verteilt[n] = true;
        box.appendChild(baueZeile(n));
      });
      reglerBox.appendChild(box);
    });
    var rest = sichtbar.filter(function (n) { return !verteilt[n]; });
    if (rest.length) {
      var restBox = el("section", "kit-abschnitt");
      if (gruppen.length) restBox.appendChild(gruppeKopf("Weitere"));
      rest.forEach(function (n) { restBox.appendChild(baueZeile(n)); });
      reglerBox.appendChild(restBox);
    }

    var presetKnoepfe = [];
    if (presetNamen.length) {
      var presetAbschnitt = el("section", "kit-abschnitt");
      presetAbschnitt.appendChild(gruppeKopf("Beispiele"));
      var presetBox = el("div", "kit-presets");
      presetNamen.forEach(function (n) {
        var b = textInto(el("button"), meta.presets[n].titel);
        b.type = "button";
        b.dataset.preset = n;
        b.addEventListener("click", function () {
          if (gesperrt) return;
          // A learner's click must not move parameters the lesson has fixed. The protocol's
          // `preset` (e.g. of a wette) sets everything.
          wendePresetAn(n, true);
          aktualisiere();
          meldeAenderung();
          nachricht("ereignis", { name: "preset", daten: { name: n } });
        });
        presetBox.appendChild(b);
        presetKnoepfe.push(b);
      });
      presetAbschnitt.appendChild(presetBox);
      reglerBox.appendChild(presetAbschnitt);
    }

    var tempoRegler = null;
    var tempoAus = null;
    if (anim) {
      var zeit = el("section", "kit-abschnitt kit-zeit");
      zeit.appendChild(gruppeKopf("Zeit"));
      var tz = el("label", "kit-zeile");
      tz.dataset.art = "tempo";
      var tk = el("span", "kit-zeile-kopf");
      tk.appendChild(el("span", "kit-zeile-name", "Tempo"));
      tempoAus = el("output");
      tk.appendChild(tempoAus);
      tempoRegler = el("input");
      tempoRegler.type = "range";
      tempoRegler.min = String(TEMPO.min);
      tempoRegler.max = String(TEMPO.max);
      tempoRegler.step = String(TEMPO.schritt);
      tempoRegler.value = "1";
      tempoRegler.setAttribute("aria-label", "Tempo");
      tempoRegler.addEventListener("input", function () {
        tempo = Math.min(TEMPO.max, Math.max(TEMPO.min, Number(tempoRegler.value)));
        tempoAus.textContent = zahlText(tempo, 1) + " ×";
      });
      tempoAus.textContent = zahlText(1, 1) + " ×";
      tz.appendChild(tk);
      tz.appendChild(tempoRegler);
      zeit.appendChild(tz);
      bewegungsHinweis = el("small", "kit-hinweis kit-bewegungshinweis");
      bewegungsHinweis.hidden = !wenigBewegung;
      bewegungsHinweis.textContent = "Steht still, weil das System weniger Bewegung wünscht. ▶ startet die Zeit.";
      zeit.appendChild(bewegungsHinweis);
      reglerBox.appendChild(zeit);
    }

    var buehne = el("main", "kit-buehne");
    var zeichnung = el("div", "kit-zeichnung");
    var flaeche;
    var ctx = null;
    if (svgModus) {
      flaeche = document.createElementNS(SVGNS, "svg");
    } else {
      flaeche = el("canvas");
      ctx = flaeche.getContext("2d");
    }
    flaeche.setAttribute("role", "img");
    flaeche.setAttribute("aria-label", klartext(meta.titel));
    zeichnung.appendChild(flaeche);
    buehne.appendChild(zeichnung);

    var werteBox = el("dl", "kit-werte");
    werteBox.setAttribute("aria-live", "off");
    var messAusgaben = {};
    messNamen.forEach(function (n) {
      var m = meta.messgroessen[n];
      var karte = el("div", "kit-wert");
      karte.appendChild(textInto(el("dt"), m.titel));
      var dd = el("dd");
      karte.appendChild(dd);
      werteBox.appendChild(karte);
      messAusgaben[n] = dd;
    });
    if (messNamen.length) buehne.appendChild(werteBox);
    koerper.appendChild(reglerBox);
    koerper.appendChild(buehne);
    wurzel.appendChild(koerper);

    function textReiter(name, text) {
      var f = el("section", "kit-text");
      f.id = "kit-flaeche-" + name;
      f.setAttribute("role", "tabpanel");
      f.setAttribute("aria-labelledby", "kit-reiter-" + name);
      f.tabIndex = 0;
      f.hidden = true;
      absaetzeInto(f.appendChild(el("div", "kit-text-inhalt")), text);
      wurzel.appendChild(f);
      reiterFlaechen[name] = f;
    }
    if (theorie) textReiter("theorie", theorie);
    if (infoText) textReiter("info", infoText);
    if (reiterListe.length > 1) koerper.setAttribute("aria-labelledby", "kit-reiter-diagramm");
    document.body.appendChild(wurzel);

    // --- tabs and time --------------------------------------------------------------------
    // Theory names the formulas a wette asks for: closed while values are locked or hidden.
    function theorieZu() {
      return gesperrt || wurzel.dataset.werte === "aus";
    }

    function zeigeReiter(name) {
      if (!reiterFlaechen[name]) name = "diagramm";
      if (name === "theorie" && theorieZu()) name = "diagramm";
      if (name !== reiter) nachricht("ereignis", { name: "reiter", daten: { name: name } });
      reiter = name;
      wurzel.dataset.reiter = name;
      Object.keys(reiterFlaechen).forEach(function (k) {
        reiterFlaechen[k].hidden = k !== name;
        if (reiterKnoepfe[k]) {
          reiterKnoepfe[k].setAttribute("aria-selected", String(k === name));
          reiterKnoepfe[k].tabIndex = k === name ? 0 : -1;
        }
      });
      if (name === "diagramm") passeGroesseAn();
    }

    function setzeLauf(an) {
      laeuft = anim && an;
      if (playKnopf) setzeIcon(playKnopf, laeuft ? "pause" : "play", laeuft ? "Pause" : "Abspielen");
      wurzel.dataset.laeuft = laeuft ? "1" : "0";
      if (laeuft) starteSchleife();
      else zeichneNeu();
    }

    function zuruecksetzen() {
      parameterNamen.forEach(function (n) {
        if (!fest[n]) werte[n] = ausgang[n];
      });
      simT = 0;
      aktualisiere();
      zeichneNeu();
      meldeAenderung();
      nachricht("ereignis", { name: "zuruecksetzen" });
    }

    // --- values ------------------------------------------------------------------------
    function messwerte() {
      var aus = {};
      var kopie = Object.assign({}, werte);
      messNamen.forEach(function (n) {
        if (typeof messFns[n] !== "function") return;
        var v;
        try {
          v = messFns[n](kopie);
        } catch (e) {
          console.error("Kit: Messgröße " + n + ":", e);
          return;
        }
        if (typeof v === "number" && isFinite(v)) aus[n] = v;
      });
      return aus;
    }

    function sendeWerte(nurGeaendert) {
      // The slider values for a tutor outside the app (BUEHNE-8): like `wert`, only on change.
      var stand = JSON.stringify(werte);
      if (!nurGeaendert || stand !== standGesendet) {
        standGesendet = stand;
        nachricht("stand", { werte: Object.assign({}, werte) });
      }
      var mw = messwerte();
      messNamen.forEach(function (n) {
        if (!(n in mw)) return;
        if (nurGeaendert && zuletztGesendet[n] === mw[n]) return;
        zuletztGesendet[n] = mw[n];
        var felder = { name: n, wert: mw[n] };
        if (nr !== undefined) felder.nr = nr;
        nachricht("wert", felder);
      });
      letzteSendung = Date.now();
    }

    // Leading and trailing edge: the first change goes out at once, a burst afterwards at
    // most every MELDE_ABSTAND_MS, and the last value of a burst always arrives.
    function meldeAenderung() {
      if (meldeTimer !== null) return;
      var warte = MELDE_ABSTAND_MS - (Date.now() - letzteSendung);
      if (warte <= 0) {
        sendeWerte(true);
        return;
      }
      meldeTimer = setTimeout(function () {
        meldeTimer = null;
        sendeWerte(true);
      }, warte);
    }

    // --- display -----------------------------------------------------------------------
    function aktualisiere() {
      var reglerAus = wurzel.dataset.regler === "aus";
      parameterNamen.forEach(function (n) {
        var p = meta.parameter[n];
        var zu = gesperrt || !!fest[n];
        if (zeilen[n]) zeilen[n].dataset.fest = fest[n] ? "1" : "0";
        if (eingaben[n]) {
          eingaben[n].value = String(werte[n]);
          eingaben[n].disabled = zu;
          ausgaben[n].textContent = "";
          ausgaben[n].appendChild(document.createTextNode(zahlText(werte[n], nachkomma(p.schritt))));
          if (p.einheit) {
            ausgaben[n].appendChild(document.createTextNode(" "));
            var einheit = el("span", "kit-einheit");
            einheitInto(einheit, p.einheit);
            ausgaben[n].appendChild(einheit);
          }
        }
        if (segmente[n]) {
          // The pressed button is the option closest to the value (szene does not snap).
          var beste = null;
          segmente[n].forEach(function (b) {
            var d = Math.abs(Number(b.dataset.wert) - werte[n]);
            if (!beste || d < beste.d) beste = { b: b, d: d };
          });
          segmente[n].forEach(function (b) {
            b.setAttribute("aria-pressed", String(beste && beste.b === b));
            b.disabled = zu;
          });
        }
      });
      presetKnoepfe.forEach(function (b) {
        b.disabled = gesperrt;
      });
      resetKnopf.disabled = gesperrt || reglerAus;
      if (reiterKnoepfe.theorie) {
        reiterKnoepfe.theorie.disabled = theorieZu();
        reiterKnoepfe.theorie.title = theorieZu() ? "Theorie öffnet sich nach der Frage" : "";
        if (reiter === "theorie" && theorieZu()) zeigeReiter("diagramm");
      }
      var mw = messwerte();
      messNamen.forEach(function (n) {
        var dd = messAusgaben[n];
        dd.textContent = "";
        // While locked or hidden no value is rendered at all, not even invisibly.
        if (gesperrt || wurzel.dataset.werte === "aus") {
          dd.textContent = "?";
          return;
        }
        messInto(dd, n in mw ? mw[n] : NaN);
        if (meta.messgroessen[n].einheit) {
          dd.appendChild(document.createTextNode(" "));
          var einheit = el("span", "kit-einheit");
          einheitInto(einheit, meta.messgroessen[n].einheit);
          dd.appendChild(einheit);
        }
      });
      if (!laeuft) zeichneNeu();
    }

    function leseFarben() {
      var cs = getComputedStyle(document.documentElement);
      [
        "bg", "flaeche", "rand", "text", "gedaempft", "hover",
        "paper", "sheet", "faint", "rule", "ink", "muted", "accent",
      ].forEach(function (n) {
        farben[n] = cs.getPropertyValue("--" + n).trim();
      });
    }

    var breite = 0;
    var hoehe = 0;
    var fehlerEl = null;

    function zeichneNeu() {
      if (!breite || !hoehe || typeof opts.zeichne !== "function") return;
      var info = {
        breite: breite,
        hoehe: hoehe,
        t: simT,
        dunkel: dunkel,
        farben: farben,
        verdeckt: gesperrt || wurzel.dataset.werte === "aus",
        laeuft: laeuft,
        tempo: tempo,
      };
      try {
        if (svgModus) {
          while (flaeche.firstChild) flaeche.removeChild(flaeche.firstChild);
          opts.zeichne(flaeche, Object.assign({}, werte), info);
        } else {
          var dpr = window.devicePixelRatio || 1;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, breite, hoehe);
          opts.zeichne(ctx, Object.assign({}, werte), info);
        }
        if (fehlerEl) {
          fehlerEl.remove();
          fehlerEl = null;
        }
      } catch (e) {
        var meldung = "Fehler beim Zeichnen: " + ((e && e.message) || String(e));
        if (!fehlerEl) {
          console.error("Kit: zeichne:", e);
          fehlerEl = el("p", "kit-fehler", meldung);
          fehlerEl.setAttribute("role", "alert");
          zeichnung.appendChild(fehlerEl);
        } else {
          fehlerEl.textContent = meldung;
        }
      }
    }

    function passeGroesseAn() {
      var r = zeichnung.getBoundingClientRect();
      breite = Math.floor(r.width);
      hoehe = Math.floor(r.height);
      if (!breite || !hoehe) return;
      if (svgModus) {
        flaeche.setAttribute("viewBox", "0 0 " + breite + " " + hoehe);
      } else {
        var dpr = window.devicePixelRatio || 1;
        flaeche.width = Math.max(1, Math.round(breite * dpr));
        flaeche.height = Math.max(1, Math.round(hoehe * dpr));
      }
      zeichneNeu();
    }

    if (typeof ResizeObserver === "function") {
      new ResizeObserver(passeGroesseAn).observe(zeichnung);
    }
    window.addEventListener("resize", passeGroesseAn);

    // The clock runs only while playing: `t` advances by the frame time times the tempo
    // (at most 0.1 s per frame, so a background tab does not jump), as in the Lernzentrale.
    var schleifeAktiv = false;
    function starteSchleife() {
      if (schleifeAktiv || typeof requestAnimationFrame !== "function") return;
      schleifeAktiv = true;
      var letzte = null;
      requestAnimationFrame(function schritt(jetzt) {
        if (!laeuft) {
          schleifeAktiv = false;
          return;
        }
        if (letzte !== null) simT += Math.min(0.1, Math.max(0, jetzt - letzte) / 1000) * tempo;
        letzte = jetzt;
        if (reiter === "diagramm") zeichneNeu();
        requestAnimationFrame(schritt);
      });
    }

    // --- applying scenes -----------------------------------------------------------------
    function wendePresetAn(name, festAuslassen) {
      var preset = Object.prototype.hasOwnProperty.call(meta.presets, name) ? meta.presets[name] : null;
      if (!preset) return false;
      Object.keys(preset.parameter).forEach(function (n) {
        if (festAuslassen && fest[n]) return;
        if (meta.parameter[n] && typeof preset.parameter[n] === "number") {
          werte[n] = klemme(preset.parameter[n], meta.parameter[n]);
        }
      });
      return true;
    }

    function setzeTheme(schema, thema) {
      dunkel = schema !== "hell";
      var root = document.documentElement;
      root.dataset.theme = dunkel ? "dunkel" : "hell";
      var th = thema && typeof thema === "object" ? thema : null;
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
      leseFarben();
    }

    function istTextListe(x) {
      return Array.isArray(x) && x.every(function (e) { return typeof e === "string"; });
    }

    // --- protocol: app -> applet --------------------------------------------------------
    // Esc and Alt+T belong to the app (close modal stage/dialog, tutor bar): forwarded from the
    // iframe unless consumed by the applet itself or exiting fullscreen.
    window.addEventListener("keydown", function (e) {
      var esc = e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      var altT = (e.key === "t" || e.key === "T") && e.altKey && !e.ctrlKey && !e.metaKey;
      if (!esc && !altT) return;
      if (esc && document.fullscreenElement) return;
      if (altT) e.preventDefault();
      setTimeout(function () {
        if (esc && (e.defaultPrevented || document.fullscreenElement)) return;
        nachricht("taste", { taste: esc ? "Escape" : "Alt+T" });
      });
    });

    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var d = e.data;
      if (!d || typeof d !== "object" || d.protokoll !== PROTOKOLL) return;
      switch (d.typ) {
        case "init":
          if (d.sprache === "en" || d.sprache === "de") document.documentElement.lang = d.sprache;
          setzeTheme(d.farbschema, d.thema);
          if (anim) {
            wendeBewegungAn(d.bewegung);
            if (tempoAus) tempoAus.textContent = zahlText(tempo, 1) + " ×";
          }
          var bereit = {
            key: meta.key,
            version: meta.version,
            parameter: parameterNamen,
            presets: presetNamen,
            messgroessen: messNamen,
          };
          if (anim) bereit.anim = true;
          nachricht("bereit", bereit);
          aktualisiere();
          zeichneNeu();
          sendeWerte(false);
          break;
        case "preset":
          // An unknown preset or a missing `nr` is ignored: `nr` would otherwise claim a
          // state the applet never reached.
          if (typeof d.name !== "string" || !istGanzzahl(d.nr)) return;
          if (!wendePresetAn(d.name)) return;
          nr = d.nr;
          aktualisiere();
          sendeWerte(false);
          break;
        case "szene":
          if (!istGanzzahl(d.nr)) return;
          if (typeof d.preset === "string") wendePresetAn(d.preset);
          if (d.parameter && typeof d.parameter === "object") {
            Object.keys(d.parameter).forEach(function (n) {
              if (meta.parameter[n] && typeof d.parameter[n] === "number" && isFinite(d.parameter[n])) {
                werte[n] = klemme(d.parameter[n], meta.parameter[n]);
              }
            });
          }
          // `fest` is replaced completely; without it nothing is fixed.
          fest = {};
          if (istTextListe(d.fest)) {
            d.fest.forEach(function (n) {
              if (meta.parameter[n]) fest[n] = true;
            });
          }
          nr = d.nr;
          ausgang = Object.assign({}, werte);
          aktualisiere();
          sendeWerte(false);
          break;
        case "sperre":
          if (typeof d.aktiv !== "boolean") return;
          gesperrt = d.aktiv;
          wurzel.dataset.sperre = gesperrt ? "1" : "0";
          aktualisiere();
          break;
        case "bild":
          if (!istGanzzahl(d.nr)) return;
          png(flaeche, breite, hoehe, farben.sheet || (dunkel ? "#000" : "#fff"), function (bild) {
            nachricht("bild", { nr: d.nr, png: bild });
          });
          break;
        case "ausblenden":
          if (!istTextListe(d.teile)) return;
          wurzel.dataset.regler = d.teile.indexOf("regler") >= 0 ? "aus" : "an";
          wurzel.dataset.werte = d.teile.indexOf("werte") >= 0 ? "aus" : "an";
          aktualisiere();
          break;
      }
    });

    setzeTheme("dunkel");
    zeigeReiter("diagramm");
    setzeLauf(laeuft);
    aktualisiere();
    passeGroesseAn();
  }

  window.Kit = { start: start, formel: formelInto, text: textInto, absaetze: absaetzeInto, png: png };
})();
