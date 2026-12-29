// Unit & fixture tests for the modular in-page UI auditors (AT-03, Karte 3224):
// `node --test scripts/ui-audits/audits.test.mjs`

import assert from "node:assert/strict";
import test from "node:test";
import {
  istGrossText,
  KAPUTT_KONTRAST,
  KONTRAST_GRUENDE,
  kontrastVerhaeltnis,
  mischeAlpha,
  parseFarbe,
  pruefeKontrast,
  relativeLuminanz,
} from "./kontrast.mjs";
import {
  BERNSTEIN_WERTE,
  istVerbotenesGelb,
  KAPUTT_TOKENS_GELB,
  KERN_TOKENS,
  pruefeTokensUndGelb,
  rgbZuHsl,
  TOKENS_GELB_GRUENDE,
} from "./tokens-gelb.mjs";
import {
  KAPUTT_SPRACHE,
  pruefeSpracheLecks,
  pruefeTextAufLeck,
  SPRACHE_EIGENNAMEN,
  SPRACHE_GRUENDE,
} from "./sprache-leck.mjs";

// ---- Minimal zero-dep HTML-to-DOM harness for executing serialized in-page functions ----

const VOID_TAGS = new Set(["input", "br", "hr", "img", "meta", "link"]);

function camelCase(prop) {
  return prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function parseInlineStyle(raw = "") {
  const map = {};
  for (const teil of raw.split(";")) {
    const idx = teil.indexOf(":");
    if (idx < 0) continue;
    const k = teil.slice(0, idx).trim();
    const v = teil.slice(idx + 1).trim();
    if (k && v) {
      map[k] = v;
      map[camelCase(k)] = v;
    }
  }
  return map;
}

function matchSimpleSelector(el, sel) {
  const s = sel.trim();
  if (!s) return false;
  if (s === "*") return true;
  let rest = s;
  const tagM = rest.match(/^([a-zA-Z0-9-]+)/);
  if (tagM) {
    if (el.tagName.toLowerCase() !== tagM[1].toLowerCase()) return false;
    rest = rest.slice(tagM[0].length);
  }
  // Handle :not([type="hidden"])
  const notM = rest.match(/:not\(\[([a-zA-Z0-9-]+)="([^"]*)"\]\)/);
  if (notM) {
    if (el.getAttribute(notM[1]) === notM[2]) return false;
    rest = rest.replace(notM[0], "");
  }
  const attrRe = /\[([a-zA-Z0-9-]+)(?:="([^"]*)")?\]/g;
  let am;
  while ((am = attrRe.exec(rest))) {
    const val = el.getAttribute(am[1]);
    if (val === null) return false;
    if (am[2] !== undefined && val !== am[2]) return false;
  }
  rest = rest.replace(attrRe, "");
  const clsRe = /\.([a-zA-Z0-9_-]+)/g;
  let cm;
  while ((cm = clsRe.exec(rest))) {
    if (!el.classList.includes(cm[1])) return false;
  }
  return true;
}

function createEl(tag, attrs = {}, parent = null) {
  const tagName = tag.toUpperCase();
  const classList = (attrs.class || "").split(/\s+/).filter(Boolean);
  const dataset = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("data-")) dataset[camelCase(k.slice(5))] = v;
  }
  const el = {
    nodeType: 1,
    tagName,
    id: attrs.id || "",
    className: attrs.class || "",
    classList,
    dataset,
    attrs,
    disabled: "disabled" in attrs,
    type: attrs.type || "",
    value: attrs.value || "",
    parentElement: parent,
    childNodes: [],
    getAttribute(k) {
      return k in attrs ? attrs[k] : null;
    },
    matches(selList) {
      return selList.split(",").some((s) => matchSimpleSelector(el, s));
    },
    closest(selList) {
      for (let p = el; p; p = p.parentElement) {
        if (p.matches(selList)) return p;
      }
      return null;
    },
    querySelectorAll(selList) {
      const out = [];
      const walk = (node) => {
        for (const c of node.childNodes) {
          if (c.nodeType !== 1) continue;
          if (c.matches(selList)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    getBoundingClientRect() {
      const w = parseFloat(attrs.width) || 120;
      const h = parseFloat(attrs.height) || 24;
      return { left: 0, top: 0, right: w, bottom: h, width: w, height: h };
    },
    get textContent() {
      return el.childNodes.map((c) => (c.nodeType === 3 ? c.textContent : c.textContent)).join("");
    },
  };
  return el;
}

function buildMockEnv(html, { theme = "hell", lang = "de", rootVars = {} } = {}) {
  const root = createEl("html", { "data-theme": theme, lang }, null);
  root.lang = lang;
  const body = createEl("body", {}, root);
  root.childNodes.push(body);

  const stack = [body];
  const tokenRe = /<\/([a-zA-Z0-9-]+)>|<([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(html))) {
    if (m[1]) {
      if (stack.length > 1) stack.pop();
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const rawAttrs = m[3] || "";
      const attrs = {};
      const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRe.exec(rawAttrs))) {
        attrs[am[1]] = am[2] !== undefined ? am[2] : "";
      }
      const parent = stack[stack.length - 1];
      const el = createEl(tag, attrs, parent);
      parent.childNodes.push(el);
      if (!VOID_TAGS.has(tag) && !rawAttrs.trim().endsWith("/")) stack.push(el);
    } else if (m[4]) {
      const parent = stack[stack.length - 1];
      parent.childNodes.push({ nodeType: 3, textContent: m[4] });
    }
  }

  const document = {
    documentElement: root,
    body,
    createElement() {
      return { width: 1, height: 1, getContext: () => null };
    },
  };

  const getComputedStyle = (el, pseudo) => {
    const inline = parseInlineStyle(el.getAttribute("style") || "");
    if (pseudo === "::placeholder") {
      return {
        color: el.getAttribute("data-placeholder-color") || inline.color || "rgb(92, 99, 110)",
        opacity: "1",
        getPropertyValue: () => "",
      };
    }
    const base = {
      display: inline.display || "block",
      visibility: inline.visibility || "visible",
      opacity: inline.opacity ?? "1",
      color: inline.color || "rgb(26, 29, 35)",
      backgroundColor: inline.backgroundColor || "rgba(0, 0, 0, 0)",
      borderColor: inline.borderColor || inline.borderTopColor || "",
      borderTopColor: inline.borderTopColor || inline.borderColor || "",
      borderTopWidth: inline.borderTopWidth || "0px",
      borderTopStyle: inline.borderTopStyle || "none",
      outlineColor: inline.outlineColor || "",
      outlineStyle: inline.outlineStyle || "none",
      fontSize: inline.fontSize || "16px",
      fontWeight: inline.fontWeight || "400",
      stroke: inline.stroke || "none",
      fill: inline.fill || "none",
      getPropertyValue(prop) {
        if (prop in inline) return inline[prop];
        if (el === root && prop in rootVars) return rootVars[prop];
        return "";
      },
    };
    return base;
  };

  return { document, getComputedStyle };
}

function fuehreSerialisiertAus(fn, env, ...args) {
  const runner = new Function("document", "getComputedStyle", `return (${fn.toString()});`);
  return runner(env.document, env.getComputedStyle)(...args);
}

const STANDARD_ROOT_VARS = {
  "--paper": "#f2f3f3",
  "--sheet": "#fbfcfc",
  "--faint": "#e7e9ea",
  "--rule": "#cdd1d5",
  "--ink": "#1a1d23",
  "--muted": "#5c636e",
  "--accent": "#4a5d4e",
  "--on-accent": "#ffffff",
  "--due": "#984a25",
  "--ok": "#3b6b49",
  "--bad": "#a3402f",
  "--st1": "#7d5a12",
  "--x3": "#855715",
  "--sk-gelb": "#766117",
};

// ---- 1. Pure color, compositing, luminance, contrast, HSL tests ----

test("kontrast: parseFarbe unterstützt rgb, rgba, color(srgb), transparent und 1x1-Canvas-Fallback", () => {
  assert.deepEqual(parseFarbe("rgb(26, 29, 35)"), [26, 29, 35, 1]);
  assert.deepEqual(parseFarbe("rgba(255, 0, 128, 0.5)"), [255, 0, 128, 0.5]);
  assert.deepEqual(parseFarbe("rgb(255 128 0 / 50%)"), [255, 128, 0, 0.5]);
  assert.deepEqual(parseFarbe("color(srgb 1 0.5 0 / 0.25)"), [255, 127.5, 0, 0.25]);
  assert.deepEqual(parseFarbe("transparent"), [0, 0, 0, 0]);
  assert.equal(parseFarbe("none"), null);

  let gespeicherterStil = "";
  const mockCanvasCtx = {
    get fillStyle() {
      return gespeicherterStil;
    },
    set fillStyle(v) {
      if (v === "oklch(0.7 0.1 120)" || v === "#010203") gespeicherterStil = v;
    },
    clearRect() {},
    fillRect() {},
    getImageData() {
      return { data: new Uint8ClampedArray([120, 160, 80, 255]) };
    },
  };
  assert.deepEqual(parseFarbe("oklch(0.7 0.1 120)", mockCanvasCtx), [120, 160, 80, 1]);
  assert.equal(parseFarbe("ungueltige-farbe", mockCanvasCtx), null);
});

test("kontrast: mischeAlpha (Porter-Duff source-over), relativeLuminanz, kontrastVerhaeltnis und istGrossText", () => {
  const halbSchwarzAufWeiss = mischeAlpha([0, 0, 0, 0.5], [255, 255, 255, 1]);
  assert.deepEqual(halbSchwarzAufWeiss, [127.5, 127.5, 127.5, 1]);

  const kette = mischeAlpha([0, 0, 0, 0.5], mischeAlpha([255, 0, 0, 0.5], [255, 255, 255, 1]));
  assert.equal(kette[3], 1);
  assert.ok(Math.abs(kette[0] - 127.5) < 0.01);
  assert.ok(Math.abs(kette[1] - 63.75) < 0.01);

  assert.equal(relativeLuminanz([0, 0, 0]), 0);
  assert.equal(relativeLuminanz([255, 255, 255]), 1);
  assert.ok(Math.abs(kontrastVerhaeltnis([0, 0, 0], [255, 255, 255]) - 21) < 0.01);
  assert.equal(kontrastVerhaeltnis([100, 100, 100], [100, 100, 100]), 1);

  assert.equal(istGrossText(24, "400"), true);
  assert.equal(istGrossText(23, "400"), false);
  assert.equal(istGrossText(18.67, "700"), true);
  assert.equal(istGrossText(18.67, "bold"), true);
  assert.equal(istGrossText(18.67, "400"), false);
  assert.equal(istGrossText(18, "700"), false);
});

test("tokens-gelb: rgbZuHsl und istVerbotenesGelb inkl. Allowlist-Grenzen (bernstein)", () => {
  const gelb = rgbZuHsl(255, 255, 0);
  assert.equal(Math.round(gelb.h), 60);
  assert.equal(Math.round(gelb.s), 100);
  assert.equal(Math.round(gelb.l), 50);

  assert.equal(istVerbotenesGelb([255, 212, 0, 1]), true, "gesättigtes Gelb (#ffd400) verboten");
  assert.equal(istVerbotenesGelb([255, 255, 0, 1]), true, "reines Gelb verboten");
  assert.equal(istVerbotenesGelb([255, 212, 0, 0]), false, "transparent ist nie verboten");
  assert.equal(istVerbotenesGelb([217, 204, 138, 1]), false, "--sk-gelb dunkel hat S < 55%");

  for (const bw of BERNSTEIN_WERTE) {
    assert.equal(istVerbotenesGelb(bw, BERNSTEIN_WERTE), false, `bernstein ${bw.join(",")} erlaubt`);
  }
  assert.equal(
    istVerbotenesGelb([255, 212, 0, 1], [[255, 212, 0]]),
    false,
    "exakt aufgelöster Allowlist-Wert wird nicht gemeldet",
  );
});

test("sprache-leck: pruefeTextAufLeck erkennt alle 4 Klassen und ignoriert Eigennamen/Deutsch", () => {
  assert.deepEqual(
    pruefeTextAufLeck("Übersicht").map((t) => t.klasse),
    ["umlaut"],
  );
  assert.deepEqual(
    pruefeTextAufLeck("Einstellungen").map((t) => t.klasse),
    ["lexikon"],
  );
  for (const fmt of ["Strg+K", "Umschalt+Tab", "29.12.2026", "in 3 Tagen", "vor 5 Min"]) {
    const klassen = pruefeTextAufLeck(fmt).map((t) => t.klasse);
    assert.ok(klassen.includes("format"), `format erwartet für "${fmt}"`);
  }
  for (const roh of ["{count} items", "Value is undefined", "Score: NaN"]) {
    const klassen = pruefeTextAufLeck(roh).map((t) => t.klasse);
    assert.ok(klassen.includes("platzhalter_roh"), `platzhalter_roh erwartet für "${roh}"`);
  }

  assert.deepEqual(pruefeTextAufLeck("Settings and Notes"), []);
  assert.deepEqual(pruefeTextAufLeck(SPRACHE_EIGENNAMEN.join(" ")), []);
  assert.deepEqual(pruefeTextAufLeck("Deutsch"), []);
});

// ---- 2. WebDriver executeScript serialization proof ----

test("Serialisierung: alle drei In-Page-Auditoren sind per new Function(fn.toString()) ausführbar", () => {
  for (const fn of [pruefeKontrast, pruefeTokensUndGelb, pruefeSpracheLecks]) {
    assert.doesNotThrow(() => new Function(`return (${fn.toString()});`), `${fn.name} muss gültiges JS sein`);
  }
});

// ---- 3. Positive / Negative Fixture Tests (executed via serialized function!) ----

test("Fixture KAPUTT_KONTRAST: findet alle kaputten Fälle und 0 False-Positives auf erlaubten Fällen", () => {
  const env = buildMockEnv(KAPUTT_KONTRAST, { theme: "hell" });
  const befunde = fuehreSerialisiertAus(pruefeKontrast, env);

  const klassen = new Set(befunde.map((b) => b.element));
  for (const kaputt of [
    "p.k-text-kaputt",
    "h2.k-gross-kaputt",
    "p.k-opacity-kaputt",
    "input.k-platzhalter-kaputt",
    "button.k-rand-kaputt",
    "button.k-icon-kaputt",
  ]) {
    assert.ok(klassen.has(kaputt), `erwarteter Fund fehlt: ${kaputt} (gefunden: ${[...klassen].join(", ")})`);
  }

  for (const grund of Object.keys(KONTRAST_GRUENDE)) {
    assert.ok(
      befunde.some((b) => b.grund === grund),
      `erwarteter Grund fehlt: ${grund}`,
    );
  }

  for (const erlaubt of [
    "k-text-gut",
    "k-gross-gut",
    "k-disabled-erlaubt",
    "k-hidden-erlaubt",
    "k-pdf-erlaubt",
  ]) {
    assert.equal(
      befunde.some((b) => b.element.includes(erlaubt)),
      false,
      `False-Positive auf erlaubtem Element: ${erlaubt}`,
    );
  }
});

test("Fixture KAPUTT_TOKENS_GELB: findet alle 4 Gründe und 0 False-Positives auf Allowlist", () => {
  const env = buildMockEnv(KAPUTT_TOKENS_GELB, { theme: "hell", rootVars: STANDARD_ROOT_VARS });
  const befunde = fuehreSerialisiertAus(pruefeTokensUndGelb, env);

  for (const grund of Object.keys(TOKENS_GELB_GRUENDE)) {
    assert.ok(
      befunde.some((b) => b.grund === grund),
      `erwarteter Grund fehlt: ${grund}`,
    );
  }

  for (const erlaubt of [
    "tg-erlaubt-pdf",
    "tg-erlaubt-logo",
    "tg-erlaubt-start",
    "tg-erlaubt-bernstein",
    "tg-erlaubt-subtheme",
  ]) {
    assert.equal(
      befunde.some((b) => b.element.includes(erlaubt)),
      false,
      `False-Positive auf Allowlist-Element: ${erlaubt}`,
    );
  }

  // Dev mode suppresses dev_leck
  const devBefunde = fuehreSerialisiertAus(pruefeTokensUndGelb, env, { devModus: true });
  assert.equal(devBefunde.some((b) => b.grund === "dev_leck"), false);

  // Dark mode polarity + missing core token
  const dunkelEnv = buildMockEnv(
    `<div class="shell" style="background-color: rgb(22, 24, 26);"><div class="dialog" style="background-color: rgb(255, 255, 255);">Weiss im Dunkelmodus</div></div>`,
    { theme: "dunkel", rootVars: { ...STANDARD_ROOT_VARS, "--paper": "" } },
  );
  const dunkelBefunde = fuehreSerialisiertAus(pruefeTokensUndGelb, dunkelEnv);
  assert.ok(dunkelBefunde.some((b) => b.grund === "polaritaet" && b.element.includes("dialog")));
  assert.ok(dunkelBefunde.some((b) => b.grund === "token_fehlt" && b.text === "--paper"));
  assert.equal(KERN_TOKENS.includes("--paper"), true);
});

test("Fixture KAPUTT_SPRACHE: nur bei lang=en aktiv, findet alle 4 Klassen und 0 False-Positives", () => {
  const deEnv = buildMockEnv(KAPUTT_SPRACHE, { lang: "de" });
  assert.deepEqual(fuehreSerialisiertAus(pruefeSpracheLecks, deEnv), [], "inaktiv bei lang=de");

  const enEnv = buildMockEnv(KAPUTT_SPRACHE, { lang: "en" });
  const befunde = fuehreSerialisiertAus(pruefeSpracheLecks, enEnv);

  for (const grund of Object.keys(SPRACHE_GRUENDE)) {
    assert.ok(
      befunde.some((b) => b.grund === grund),
      `erwartete Klasse fehlt: ${grund}`,
    );
  }

  for (const erwartet of [
    "sp-umlaut",
    "sp-lexikon",
    "sp-format-shortcut",
    "sp-format-datum",
    "sp-format-relativ",
    "sp-format-vor",
    "sp-platzhalter-roh",
    "sp-nan",
    "sp-attr-placeholder",
    "sp-attr-aria",
    "sp-alert",
  ]) {
    assert.ok(
      befunde.some((b) => b.element.includes(erwartet)),
      `erwarteter Fund fehlt: ${erwartet}`,
    );
  }

  for (const erlaubt of [
    "sp-erlaubt-en",
    "sp-erlaubt-namen",
    "sp-erlaubt-sprache",
    "testvault-streifen",
    "katex",
    "md-inhalt",
    "pdf-seite",
    "baum-name",
    "code",
  ]) {
    assert.equal(
      befunde.some((b) => b.element.includes(erlaubt)),
      false,
      `False-Positive auf ausgeschlossenem Element: ${erlaubt}`,
    );
  }
});
