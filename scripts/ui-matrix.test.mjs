// Unit tests for scripts/ui-matrix.mjs: `node --test scripts/ui-matrix.test.mjs`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  BASIS_PROFILE,
  erstelleMatrixBericht,
  erstelleMatrixPlan,
  formatiereMatrixBerichtMd,
  KERN_ANSICHTEN,
  KOMPAKT_PROFIL,
  loeseBaselineDir,
  parseMatrixArgs,
  SWEEP_KOMBINATIONEN,
  VIEWPORTS,
  WEITERE_PROFILE,
} from "./ui-matrix.mjs";

test("parseMatrixArgs: parst alle CLI-Flags korrekt", () => {
  const std = parseMatrixArgs(["--aus", "/tmp/matrix"]);
  assert.equal(std.aus, "/tmp/matrix");
  assert.equal(std.voll, false);
  assert.equal(std.baseline, null);
  assert.deepEqual(std.nurThemen, []);
  assert.deepEqual(std.nurSprachen, ["de", "en"]);

  const voll = parseMatrixArgs([
    "--aus",
    "/tmp/m2",
    "--app",
    "/tmp/lern-app",
    "--baseline",
    "/tmp/base",
    "--voll",
    "--nur-themen",
    "hell/papier/salbei,dunkel/optik/optik",
    "--nur-sprachen",
    "en",
  ]);
  assert.equal(voll.voll, true);
  assert.equal(voll.app, "/tmp/lern-app");
  assert.equal(voll.baseline, "/tmp/base");
  assert.deepEqual(voll.nurThemen, ["hell/papier/salbei", "dunkel/optik/optik"]);
  assert.deepEqual(voll.nurSprachen, ["en"]);
});

test("erstelleMatrixPlan: Standard erzeugt 120 Shots (30 Bögen), --voll erzeugt 288 Shots (72 Bögen)", () => {
  assert.equal(KERN_ANSICHTEN.length, 6);
  assert.equal(VIEWPORTS.length, 3);
  assert.equal(BASIS_PROFILE.length, 2);
  assert.equal(WEITERE_PROFILE.length, 6);
  assert.equal(KOMPAKT_PROFIL.dichte, "kompakt");

  const std = erstelleMatrixPlan({ voll: false });
  assert.equal(std.shots.length, 120);
  assert.equal(std.boegenAnzahl, 30);
  const basis = std.shots.filter((s) => s.gruppe === "basis");
  const weitere = std.shots.filter((s) => s.gruppe === "weitere");
  const kompakt = std.shots.filter((s) => s.gruppe === "kompakt");
  assert.equal(basis.length, 72);
  assert.equal(weitere.length, 36);
  assert.equal(kompakt.length, 12);
  // 6 weitere Profile: 3 DE, 3 EN at 1280x720
  assert.equal(weitere.filter((s) => s.lang === "de").length, 18);
  assert.equal(weitere.filter((s) => s.lang === "en").length, 18);
  assert.ok(weitere.every((s) => s.breite === 1280 && s.hoehe === 720));
  // kompakt: 6 Ansichten x {800x720, 1280x720} in en
  assert.ok(kompakt.every((s) => s.lang === "en" && s.dichte === "kompakt"));
  assert.equal(new Set(std.shots.map((s) => s.id)).size, 120, "eindeutige Shot-IDs");

  const voll = erstelleMatrixPlan({ voll: true });
  assert.equal(voll.shots.length, 288);
  assert.equal(voll.boegenAnzahl, 72);
  assert.equal(new Set(voll.shots.map((s) => s.id)).size, 288, "eindeutige Shot-IDs im Vollmodus");
});

test("erstelleMatrixPlan: --nur-themen und --nur-sprachen filtern deterministisch", () => {
  const nurEn = erstelleMatrixPlan({ voll: false, nurSprachen: ["en"] });
  assert.ok(nurEn.shots.length > 0 && nurEn.shots.every((s) => s.lang === "en"));

  const nurOptik = erstelleMatrixPlan({ voll: true, nurThemen: ["dunkel/optik/optik"] });
  assert.equal(nurOptik.shots.length, 36); // 1 Profil x 2 Sprachen x 3 Viewports x 6 Ansichten
  assert.ok(nurOptik.shots.every((s) => s.profilId === "dunkel/optik/optik"));
});

test("SWEEP_KOMBINATIONEN: exakt 64 Kombinationen (8 Gründe × 8 Akzente inkl. schiefer)", () => {
  assert.equal(SWEEP_KOMBINATIONEN.length, 64);
  const hell = SWEEP_KOMBINATIONEN.filter((k) => k.modus === "hell");
  const dunkel = SWEEP_KOMBINATIONEN.filter((k) => k.modus === "dunkel");
  assert.equal(hell.length, 24);
  assert.equal(dunkel.length, 40);
  assert.equal(SWEEP_KOMBINATIONEN.filter((k) => k.akzent === "schiefer").length, 8);
});

test("erstelleMatrixBericht & formatiereMatrixBerichtMd: sammelt zoomInPflicht bei Funden und Baseline-Diff", () => {
  const b = erstelleMatrixBericht({
    modus: "standard",
    shots: [
      {
        id: "heute-hell-papier-salbei-de-1920x1080",
        ansicht: "heute",
        profilId: "hell/papier/salbei",
        lang: "de",
        breite: 1920,
        hoehe: 1080,
        bildDatei: "einzel/heute-hell-papier-salbei-de-1920x1080.png",
        fehlerKategorien: [],
        diffProzent: 0.1,
        unveraendert: true,
        diffDatei: null,
      },
      {
        id: "tutor-dunkel-optik-optik-en-1280x720",
        ansicht: "tutor",
        profilId: "dunkel/optik/optik",
        lang: "en",
        breite: 1280,
        hoehe: 720,
        bildDatei: "einzel/tutor-dunkel-optik-optik-en-1280x720.png",
        fehlerKategorien: ["KONTRAST", "SPRACHE"],
        diffProzent: 2.4,
        unveraendert: false,
        diffDatei: "diff/tutor-dunkel-optik-optik-en-1280x720.diff.png",
      },
    ],
    boegen: ["boegen/bogen-01.png"],
    sweep: {
      geprueft: 192,
      funde: [
        {
          kombi: "dunkel/schwarz/schiefer",
          ansicht: "tutor",
          kategorien: ["KONTRAST"],
          beweisDatei: "sweep-funde/dunkel-schwarz-schiefer-tutor.png",
          anzahl: 1,
        },
      ],
    },
    gestartet: "2027-01-01T00:00:00.000Z",
    beendet: "2027-01-01T00:01:00.000Z",
  });

  assert.equal(b.ok, false);
  assert.equal(b.zoomInPflicht.length, 2);
  assert.equal(b.zoomInPflicht[0].bildDatei, "einzel/tutor-dunkel-optik-optik-en-1280x720.png");
  assert.equal(b.zoomInPflicht[1].bildDatei, "sweep-funde/dunkel-schwarz-schiefer-tutor.png");

  const md = formatiereMatrixBerichtMd(b);
  assert.match(md, /FEHLGESCHLAGEN/);
  assert.match(md, /## Zoom-In-Pflicht/);
  assert.match(md, /tutor-dunkel-optik-optik-en-1280x720\.png/);
  assert.match(md, /dunkel-schwarz-schiefer-tutor\.png/);
});

test("loeseBaselineDir: löst einzel/-Unterordner eines früheren Matrix-Laufs automatisch auf", (t) => {
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-base-"));
  t.after(() => fs.rmSync(basis, { recursive: true, force: true }));

  assert.equal(loeseBaselineDir(null), null);
  assert.equal(loeseBaselineDir(basis), basis, "flacher Ordner ohne einzel/ bleibt direkt");

  const einzel = path.join(basis, "einzel");
  fs.mkdirSync(einzel);
  assert.equal(loeseBaselineDir(basis), einzel, "Matrix-Ausgabeordner mit einzel/ wird aufgelöst");
});
