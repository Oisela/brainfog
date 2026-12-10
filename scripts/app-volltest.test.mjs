// Unit tests for scripts/app-volltest.mjs: `node --test scripts/app-volltest.test.mjs`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  baueKontaktbogen,
  CANVAS_PIXELCHECK_SCRIPT,
  erstelleBericht,
  formatiereBerichtMd,
  gruppiereKontaktboegen,
  KONTAKTBOGEN_SCRIPT,
  pruefeNullGelb,
} from "./app-volltest.mjs";

test("gruppiereKontaktboegen: teilt 21 Kacheln in 6 Bögen (5×4 + 1×1)", () => {
  const dateien = Array.from({ length: 21 }, (_, i) => `kachel-${i + 1}.png`);
  const boegen = gruppiereKontaktboegen(dateien, 4);
  assert.equal(boegen.length, 6);
  assert.equal(boegen[0].length, 4);
  assert.equal(boegen[5].length, 1);
});

test("pruefeNullGelb: erkennt verbotene Dev-/Gelb-Marker und besteht auf sauberem Build", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "volltest-ng-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><div id='root'></div>");
  fs.writeFileSync(path.join(dir, "assets", "app.js"), "console.log('sauber');");
  assert.equal(pruefeNullGelb(dir).ok, true);

  fs.writeFileSync(path.join(dir, "assets", "leaked.js"), "const x = 'DEMO · Vorschau';");
  const schmutzig = pruefeNullGelb(dir);
  assert.equal(schmutzig.ok, false);
  assert.equal(schmutzig.treffer.length, 1);
  assert.equal(schmutzig.treffer[0].muster, "DEMO ·");
});

test("erstelleBericht & formatiereBerichtMd: fasst Erfolg/Fehler, FPS, Geometrie und Bilder zusammen", () => {
  const okBericht = erstelleBericht({
    schritte: [
      { abfolge: "A", schritt: "Navigation", ok: true, detail: "alle 6 Ansichten" },
      { abfolge: "C", schritt: "Kacheln", ok: true, detail: "21 Vorlagen" },
    ],
    bilderUebersicht: ["uebersicht/C-kacheln-bogen-1.png"],
    bilderEinzel: ["einzel/A-home.png"],
    fpsMessungen: [{ name: "D-gehirn-3d", fps: 58.2, p50Ms: 16.7, p95Ms: 19.1, maxMs: 24.0, haenger: 0 }],
    geometrieFunde: [],
    konsolenFehler: [],
    gestartet: "2026-12-10T22:00:00.000Z",
    beendet: "2026-12-10T22:00:12.500Z",
  });
  assert.equal(okBericht.ok, true);
  assert.equal(okBericht.dauerSek, 12.5);
  const md = formatiereBerichtMd(okBericht);
  assert.match(md, /BESTANDEN/);
  assert.match(md, /D-gehirn-3d \| 58\.2/);
  assert.match(md, /uebersicht\/C-kacheln-bogen-1\.png/);

  const fehlerBericht = erstelleBericht({
    schritte: [
      { abfolge: "A", schritt: "Navigation", ok: true, detail: "ok" },
      { abfolge: "F", schritt: "Null-Gelb", ok: false, detail: "DevLeiste gefunden" },
    ],
    konsolenFehler: [{ quelle: "console.error", nachricht: "Boom" }],
  });
  assert.equal(fehlerBericht.ok, false);
  assert.equal(fehlerBericht.zusammenfassung.fehlgeschlagen, 1);
  assert.match(formatiereBerichtMd(fehlerBericht), /FEHLGESCHLAGEN/);
});

test("KONTAKTBOGEN_SCRIPT & CANVAS_PIXELCHECK_SCRIPT: gültiges JS mit WebDriver-Async-Callback", () => {
  assert.doesNotThrow(() => new Function(KONTAKTBOGEN_SCRIPT));
  assert.match(KONTAKTBOGEN_SCRIPT, /arguments\[arguments\.length - 1\]/);
  assert.match(KONTAKTBOGEN_SCRIPT, /done\(\{\s*ok:\s*false/);
  assert.doesNotThrow(() => new Function(CANVAS_PIXELCHECK_SCRIPT));
  assert.match(CANVAS_PIXELCHECK_SCRIPT, /arguments\[arguments\.length - 1\]/);
});

test("baueKontaktbogen: nutzt execAsync-Callback und schreibt PNG-Datei", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "volltest-kb-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const q1 = path.join(dir, "a.png");
  const ziel = path.join(dir, "bogen.png");
  fs.writeFileSync(q1, Buffer.from("fake-png"));

  const payload = Buffer.alloc(128, 0x42).toString("base64");
  let aufrufSkript = "";
  let aufrufLabels = [];
  const ok = await baueKontaktbogen(
    async (script, bilder, labels) => {
      aufrufSkript = script;
      aufrufLabels = labels;
      assert.equal(bilder.length, 1);
      return { ok: true, data: payload };
    },
    [q1],
    ziel,
  );
  assert.equal(ok, true);
  assert.equal(aufrufSkript, KONTAKTBOGEN_SCRIPT);
  assert.deepEqual(aufrufLabels, ["a"]);
  assert.equal(fs.readFileSync(ziel).toString("base64"), payload);
});

