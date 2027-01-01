// Tests for the node side of ui-geometrie.mjs: `node --test scripts/ui-geometrie.test.mjs`.
// The in-page measurement is proven in the real webview by `scripts/ui-bilder.sh --selbsttest`.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  AUDIT_GRUENDE,
  bericht,
  bewerte,
  geometrie,
  GRUENDE,
  KAPUTT,
  LEER_DETAILS,
  leseAusnahmen,
} from "./ui-geometrie.mjs";

test("leseAusnahmen: liest Zeilen und verlangt eine Begründung", () => {
  const gut = leseAusnahmen("# Kommentar\nklein | notizen | a.x | weil es so sein soll\n");
  assert.deepEqual(gut.fehler, []);
  assert.equal(gut.ausnahmen[0].element, "a.x");
  assert.equal(gut.ausnahmen[0].zeile, 2);

  const neuGruende = leseAusnahmen(
    "offscreen | heute | button.x | bewusst\nkollabiert | heute | div.y | bewusst\numbruch_clip | heute | p.z | bewusst\n",
  );
  assert.deepEqual(neuGruende.fehler, []);
  assert.equal(neuGruende.ausnahmen.length, 3);

  const auditGruende = leseAusnahmen(
    "kontrast:text | einstellungen | span.x | Altfund\ngelb:gelb | heute | div.y | Altfund\nsprache:lexikon | tutor | button.z | Altfund\n",
  );
  assert.deepEqual(auditGruende.fehler, []);
  assert.equal(auditGruende.ausnahmen.length, 3);

  assert.equal(leseAusnahmen("klein | * | a.x |\n").fehler.length, 1, "ohne Begründung");
  assert.equal(leseAusnahmen("unbekannt | * | a.x | weil\n").fehler.length, 1, "unbekannter Grund");
});

test("bewerte: trennt neue Befunde und meldet ungenutzte Ausnahmen", () => {
  const ausnahmen = [
    { grund: "klein", ansicht: "*", element: "a.x" },
    { grund: "leer", ansicht: "faecher", element: "button.zelle" },
    { grund: "ragt", ansicht: "*", element: "div.weg" },
  ];
  const befunde = [
    { ansicht: "heute", grund: "klein", element: "a.x.y" },
    { ansicht: "faecher", grund: "leer", element: "button.zelle.neutral" },
    { ansicht: "heute", grund: "leer", element: "button.zelle.neutral" },
    { ansicht: "heute", grund: "abgeschnitten", element: "a.x" },
  ];
  const { neu, ungenutzt } = bewerte(befunde, ausnahmen);
  assert.deepEqual(
    neu.map((b) => `${b.ansicht}/${b.grund}`),
    ["heute/leer", "heute/abgeschnitten"],
  );
  assert.deepEqual(ungenutzt.map((a) => a.element), ["div.weg"]);
});

test("bericht: fasst gleiche Funde über Ansichten, Breiten und Themen zusammen", () => {
  const b = { grund: "klein", element: "a.x", text: "Budget", detail: "117 × 22 px" };
  const zeilen = bericht([
    { ...b, ansicht: "tutor-seite", breite: 1024, thema: "hell" },
    { ...b, ansicht: "tutor-seite", breite: 1920, thema: "dunkel" },
  ]);
  assert.equal(zeilen.length, 1);
  assert.match(zeilen[0], /unter 24 × 24 px: a\.x „Budget“/);
  assert.match(zeilen[0], /tutor-seite 1024 hell, tutor-seite 1920 dunkel/);
});

test("Messung und Testseite: gültiges JavaScript, alle 9 Gründe inkl. offscreen/kollabiert/umbruch_clip", () => {
  assert.doesNotThrow(() => new Function(`return (${geometrie.toString()});`));
  for (const neu of ["offscreen", "kollabiert", "umbruch_clip"]) {
    assert.ok(neu in GRUENDE, `Neuer Grund ${neu} in GRUENDE`);
  }
  assert.ok("kontrast:text" in AUDIT_GRUENDE && "gelb:gelb" in AUDIT_GRUENDE && "sprache:umlaut" in AUDIT_GRUENDE);
  for (const grund of Object.keys(GRUENDE)) {
    assert.ok(KAPUTT.includes(`class="t ${grund}`) || grund === "ueberlappung", `Fall für ${grund}`);
  }
  assert.ok(KAPUTT.includes("ueber-a") && KAPUTT.includes("ueber-b"));
  assert.equal(KAPUTT.match(/class="t leer/g).length, LEER_DETAILS.length, "je ein leerer Knopf je Detail");
});

test("die Ausnahmeliste im Repo ist gültig", () => {
  const liste = leseAusnahmen(fs.readFileSync(new URL("./ui-geometrie.ausnahmen", import.meta.url), "utf8"));
  assert.deepEqual(liste.fehler, []);
});

test("ui-bilder: sprachunabhängiges nachReload, Viewports und Kernansichten", async () => {
  const { KERN_ANSICHTEN, nachReload, VIEWPORTS } = await import("./ui-bilder.mjs");
  assert.deepEqual(VIEWPORTS, [
    [1920, 1080],
    [1280, 720],
    [800, 720],
  ]);
  assert.deepEqual(KERN_ANSICHTEN, ["heute", "dateien", "faecher", "einstellungen", "tutor", "gehirn"]);

  const pruefe = (thema, { marke = false, theme, cortex = true }) =>
    new Function("window", "document", `return !!(${nachReload(thema)});`)(
      marke ? { __vorReload: true } : {},
      {
        documentElement: { dataset: { theme } },
        querySelector: (s) => (cortex && s.includes('data-ort="faecher"') ? {} : null),
      },
    );
  // The old page of the light run: header and Cortex are there, but it is about to go.
  assert.equal(pruefe("dunkel", { marke: true, theme: "hell" }), false, "alte Seite vor dem Reload");
  assert.equal(pruefe("dunkel", { theme: "hell" }), false, "Thema noch nicht angewandt");
  assert.equal(pruefe("dunkel", { theme: "dunkel", cortex: false }), false, "Kopfzeile noch im Aufbau");
  assert.equal(pruefe("dunkel", { theme: "dunkel" }), true);
  assert.equal(pruefe("hell", { theme: "hell" }), true);
});

test("ui-bilder: trenneBefunde trennt Geometrie (Fail-Closed) und AT-03-Audits (Report-Only)", async () => {
  const { trenneBefunde } = await import("./ui-bilder.mjs");
  const eingabe = [
    { grund: "klein", ansicht: "gehirn", element: "button.x" },
    { grund: "offscreen", ansicht: "heute", element: "button.y" },
    { grund: "kontrast:text", ansicht: "dateien", element: "span.a" },
    { grund: "kontrast:grafik", ansicht: "faecher", element: "button.b" },
    { grund: "gelb:gelb", ansicht: "heute", element: "div.c" },
    { grund: "sprache:umlaut", ansicht: "tutor", element: "p.d" },
  ];
  const { geometrieBefunde, auditBefunde, zaehler } = trenneBefunde(eingabe);
  assert.deepEqual(
    geometrieBefunde.map((b) => b.grund),
    ["klein", "offscreen"],
  );
  assert.deepEqual(
    auditBefunde.map((b) => b.grund),
    ["kontrast:text", "kontrast:grafik", "gelb:gelb", "sprache:umlaut"],
  );
  assert.deepEqual(zaehler, { kontrast: 2, gelb: 1, sprache: 1 });
});

test("geometrie: offscreen meldet Bedienelemente unterhalb innerHeight in Dialog/position:fixed, nicht im normalen Scrollfluss", () => {
  const mkBtn = ({ left, top, width, height, dialog = false, fixed = false, cls }) => {
    const el = {
      tagName: "BUTTON",
      id: "",
      classList: [cls],
      dataset: {},
      disabled: false,
      textContent: "OK",
      childNodes: [],
      clientWidth: width,
      clientHeight: height,
      clientLeft: 0,
      clientTop: 0,
      scrollWidth: width,
      scrollHeight: height,
      parentElement: null,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ left, top, right: left + width, bottom: top + height, width, height }),
      matches: (s) => s.includes("button"),
      closest: (s) => (dialog && s.includes('[role="dialog"]') ? {} : null),
      contains: () => false,
      querySelectorAll: () => [],
      querySelector: () => null,
      _fixed: fixed,
    };
    return el;
  };
  const dialogBtn = mkBtn({ left: 20, top: 700, width: 80, height: 40, dialog: true, cls: "dialog-unten" });
  const fixedBtn = mkBtn({ left: 120, top: 725, width: 80, height: 32, fixed: true, cls: "fixed-unten" });
  const scrollBtn = mkBtn({ left: 220, top: 800, width: 80, height: 32, cls: "scroll-unten" });
  const doc = {
    documentElement: { scrollWidth: 1280 },
    body: { querySelectorAll: () => [dialogBtn, fixedBtn, scrollBtn] },
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
    createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 0 }) }) }),
    getElementById: () => null,
    querySelector: () => null,
  };
  const getComputedStyle = (e) => ({
    visibility: "visible",
    opacity: "1",
    display: "block",
    overflowX: "visible",
    overflowY: "visible",
    position: e._fixed ? "fixed" : "static",
    color: "rgb(0, 0, 0)",
    backgroundColor: "rgb(255, 255, 255)",
    textOverflow: "clip",
  });
  const fn = new Function(
    "window",
    "document",
    "getComputedStyle",
    "innerWidth",
    "innerHeight",
    `return (${geometrie.toString()})();`,
  );
  const funde = fn({ scrollY: 0 }, doc, getComputedStyle, 1280, 720).filter((f) => f.grund === "offscreen");
  assert.deepEqual(
    funde.map((f) => f.element).sort(),
    ["button.dialog-unten", "button.fixed-unten"],
  );
});

test("geometrie: kollabiert ignoriert leere 0-px-Wrapper wie div.t-popover trotz scrollWidth > 0, meldet aber echten kollabierten Inhalt", () => {
  const mkDiv = ({ cls, width, height, scrollWidth, scrollHeight, text = "" }) => ({
    tagName: "DIV",
    id: "",
    classList: [cls],
    dataset: {},
    disabled: false,
    textContent: text,
    childNodes: text ? [{ nodeType: 3, textContent: text }] : [],
    clientWidth: width,
    clientHeight: height,
    clientLeft: 0,
    clientTop: 0,
    scrollWidth,
    scrollHeight,
    parentElement: null,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height }),
    matches: () => false,
    closest: () => null,
    contains: () => false,
    querySelectorAll: () => [],
    querySelector: () => null,
  });
  const leerWrapper = mkDiv({ cls: "t-popover", width: 1024, height: 0, scrollWidth: 1024, scrollHeight: 0 });
  const kollabiertH = mkDiv({ cls: "kollabiert-h", width: 120, height: 0, scrollWidth: 120, scrollHeight: 20, text: "Inhalt" });
  const kollabiertW = mkDiv({ cls: "kollabiert-w", width: 0, height: 40, scrollWidth: 80, scrollHeight: 40 });
  const doc = {
    documentElement: { scrollWidth: 1024 },
    body: { querySelectorAll: () => [leerWrapper, kollabiertH, kollabiertW] },
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
    createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 0 }) }) }),
    getElementById: () => null,
    querySelector: () => null,
  };
  const getComputedStyle = () => ({
    visibility: "visible",
    opacity: "1",
    display: "block",
    overflowX: "hidden",
    overflowY: "hidden",
    position: "static",
    clip: "auto",
    clipPath: "none",
    color: "rgb(0, 0, 0)",
    backgroundColor: "rgb(255, 255, 255)",
    textOverflow: "clip",
  });
  const fn = new Function(
    "window",
    "document",
    "getComputedStyle",
    "innerWidth",
    "innerHeight",
    `return (${geometrie.toString()})();`,
  );
  const funde = fn({ scrollY: 0 }, doc, getComputedStyle, 1024, 900).filter((f) => f.grund === "kollabiert");
  assert.deepEqual(
    funde.map((f) => f.element).sort(),
    ["div.kollabiert-h", "div.kollabiert-w"],
  );
});

