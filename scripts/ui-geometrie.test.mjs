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
