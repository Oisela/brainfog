// Unit-Tests für scripts/ui-kontaktbogen.mjs: `node --test scripts/ui-kontaktbogen.test.mjs`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  baueMatrixKontaktbogen,
  berechneContainRechteck,
  bestimmeStatusBadge,
  dekodierePng,
  formatKopfzeile,
  KACHEL_BREITE,
  KACHEL_HOEHE,
  kodierePng,
  KONTAKTBOGEN_MATRIX_SCRIPT,
  KOPF_HOEHE,
  PIXEL_DIFF_SCRIPT,
  vergleicheMitBaseline,
} from "./ui-kontaktbogen.mjs";

function macheEinfarbigesPng(width, height, [r, g, b, a = 255]) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  }
  return kodierePng(width, height, rgba);
}

test("berechneContainRechteck: exakte Seitenverhältnisse für 1920x1080, 1280x720 und 800x720", () => {
  const fhd = berechneContainRechteck(1920, 1080, KACHEL_BREITE, KACHEL_HOEHE);
  assert.deepEqual({ x: fhd.x, y: fhd.y, width: fhd.width, height: fhd.height }, { x: 0, y: 0, width: 960, height: 540 });
  assert.ok(Math.abs(fhd.width / fhd.height - 1920 / 1080) < 1e-6);

  const hd = berechneContainRechteck(1280, 720, KACHEL_BREITE, KACHEL_HOEHE);
  assert.deepEqual({ x: hd.x, y: hd.y, width: hd.width, height: hd.height }, { x: 0, y: 0, width: 960, height: 540 });
  assert.ok(Math.abs(hd.width / hd.height - 1280 / 720) < 1e-6);

  // 800x720 (10:9) darf nicht auf 16:9 gestreckt werden -> 600x540 zentriert (x=180, y=0).
  const schmal = berechneContainRechteck(800, 720, KACHEL_BREITE, KACHEL_HOEHE);
  assert.deepEqual(
    { x: schmal.x, y: schmal.y, width: schmal.width, height: schmal.height },
    { x: 180, y: 0, width: 600, height: 540 },
  );
  assert.ok(Math.abs(schmal.width / schmal.height - 800 / 720) < 1e-6);

  assert.throws(() => berechneContainRechteck(0, 720), /Ungültige Bildgröße/);
  assert.throws(() => berechneContainRechteck(800, 720, -1, 540), /Ungültige Kachelgröße/);
});

test("formatKopfzeile: formatiert Ansicht, Modus/Grund/Akzent, Sprache und Größe", () => {
  assert.equal(
    formatKopfzeile({
      ansicht: "fach",
      modus: "dunkel",
      grund: "nacht",
      akzent: "#3b82f6",
      lang: "de",
      breite: 1280,
      hoehe: 720,
    }),
    "fach · dunkel/nacht/#3b82f6 · de · 1280×720",
  );
  assert.equal(
    formatKopfzeile({ ansicht: "start", thema: "hell", grund: "warm", akzent: "rot", lang: "en", viewport: { w: 800, h: 720 } }),
    "start · hell/warm/rot · en · 800×720",
  );
  assert.equal(formatKopfzeile({}), "unbekannt · ?/?/? · ? · ?×?");
});

test("bestimmeStatusBadge: OK grün, DIFF +X% blau, FAIL rot mit Kategorien", () => {
  const ok = bestimmeStatusBadge({ diffProzent: 0.2 });
  assert.equal(ok.typ, "ok");
  assert.equal(ok.text, "OK");
  assert.equal(ok.farbe, "#1e8e4e");

  const diff = bestimmeStatusBadge({ diffProzent: 2.34 });
  assert.equal(diff.typ, "diff");
  assert.equal(diff.text, "DIFF +2.3%");
  assert.equal(diff.farbe, "#2563eb");

  const fail = bestimmeStatusBadge({
    diffProzent: 4.0,
    fehler: ["kontrast", "leak", "overflow", "gelb", "KONTRAST"],
  });
  assert.equal(fail.typ, "fail");
  assert.equal(fail.text, "FAIL: KONTRAST/LEAK/OVERFLOW/GELB");
  assert.equal(fail.farbe, "#c93b3b");
});

test("In-Page-Skripte KONTAKTBOGEN_MATRIX_SCRIPT und PIXEL_DIFF_SCRIPT sind gültiges JS", () => {
  assert.doesNotThrow(() => new Function(KONTAKTBOGEN_MATRIX_SCRIPT));
  assert.doesNotThrow(() => new Function(PIXEL_DIFF_SCRIPT));
});

test("baueMatrixKontaktbogen: erzeugt 2x2-PNG mit 36-px-Kopfzeile und contain-Matte (Node & Pillow)", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kontaktbogen-test-"));
  try {
    // Kleines Testbild mit 10:9-Verhältnis (80x72, proportional zu 800x720) in Kachel 160x90 -> 100x90 bei x=30.
    const bild800x720 = macheEinfarbigesPng(80, 72, [40, 180, 220, 255]);
    const pfad = path.join(tmp, "kachel1.png");
    fs.writeFileSync(pfad, bild800x720);
    const aus = path.join(tmp, "bogen-node.png");

    const ergNode = await baueMatrixKontaktbogen({
      eintraege: [
        {
          bildPfad: pfad,
          meta: { ansicht: "fach", modus: "dunkel", grund: "nacht", akzent: "blau", lang: "de", breite: 800, hoehe: 720 },
          status: { diffProzent: 0 },
        },
      ],
      ausgabeDatei: aus,
      kachelBreite: 160,
      kachelHoehe: 90,
      kopfHoehe: KOPF_HOEHE,
      ohnePillow: true,
    });
    assert.equal(ergNode.ok, true);
    assert.equal(ergNode.renderer, "node");
    assert.equal(ergNode.breite, 320);
    assert.equal(ergNode.hoehe, (90 + KOPF_HOEHE) * 2);
    assert.ok(fs.existsSync(aus));

    const dek = dekodierePng(fs.readFileSync(aus));
    assert.equal(dek.width, 320);
    assert.equal(dek.height, 252);
    // Links im Kachelbereich (x=5, y=KOPF_HOEHE+20) muss neutrale Matte #181a1f (24,26,31) liegen:
    const pMatte = ((KOPF_HOEHE + 20) * dek.width + 5) * 4;
    assert.deepEqual([...dek.data.subarray(pMatte, pMatte + 3)], [24, 26, 31]);
    // In der Mitte (x=80, y=KOPF_HOEHE+45) muss die Bildfarbe (40,180,220) liegen:
    const pBild = ((KOPF_HOEHE + 45) * dek.width + 80) * 4;
    assert.deepEqual([...dek.data.subarray(pBild, pBild + 3)], [40, 180, 220]);

    // Standard-Aufruf (nutzt Pillow wenn installiert, sonst Node-Fallback):
    const ergAuto = await baueMatrixKontaktbogen({
      eintraege: [{ base64: bild800x720.toString("base64"), meta: { ansicht: "start" }, status: { fehler: ["OVERFLOW"] } }],
      kachelBreite: 160,
      kachelHoehe: 90,
    });
    assert.equal(ergAuto.ok, true);
    assert.equal(dekodierePng(ergAuto.buffer).width, 320);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("baueMatrixKontaktbogen: delegiert an execAsync wenn WebView-Runner übergeben wird", async () => {
  const miniPng = macheEinfarbigesPng(2, 2, [10, 20, 30, 255]).toString("base64");
  let erhalten = null;
  const erg = await baueMatrixKontaktbogen({
    eintraege: [{ base64: miniPng, meta: { ansicht: "brett" }, status: { diffProzent: 1.5 } }],
    execAsync: async (script, args) => {
      erhalten = { script, args };
      return { ok: true, data: miniPng };
    },
  });
  assert.equal(erg.renderer, "webview");
  assert.equal(erhalten.script, KONTAKTBOGEN_MATRIX_SCRIPT);
  assert.equal(erhalten.args[0][0].badge.text, "DIFF +1.5%");
});

test("vergleicheMitBaseline: 0 % -> unveraendert, > 0,5 % -> schreibt echtes .diff.png", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "baseline-diff-test-"));
  try {
    const baselineDir = path.join(tmp, "baseline");
    const ausDir = path.join(tmp, "aus");
    fs.mkdirSync(baselineDir, { recursive: true });
    fs.mkdirSync(ausDir, { recursive: true });

    // 20x20 = 400 Pixel
    const basisRgba = new Uint8Array(20 * 20 * 4);
    for (let i = 0; i < basisRgba.length; i += 4) {
      basisRgba[i] = 50;
      basisRgba[i + 1] = 80;
      basisRgba[i + 2] = 120;
      basisRgba[i + 3] = 255;
    }
    const basisPng = kodierePng(20, 20, basisRgba);
    const aktuellPfad = path.join(tmp, "aktuell.png");
    fs.writeFileSync(aktuellPfad, basisPng);

    // 1. Keine Baseline vorhanden
    const fehlt = await vergleicheMitBaseline({ aktuellPfad, baselineDir, ausDir, name: "k1" });
    assert.equal(fehlt.vorhanden, false);
    assert.equal(fehlt.unveraendert, false);
    assert.equal(fehlt.diffDatei, null);

    // 2. Identische Baseline -> 0 %, unveraendert: true, kein .diff.png
    fs.writeFileSync(path.join(baselineDir, "k1.png"), basisPng);
    const gleich = await vergleicheMitBaseline({ aktuellPfad, baselineDir, ausDir, name: "k1" });
    assert.equal(gleich.vorhanden, true);
    assert.equal(gleich.diffProzent, 0);
    assert.equal(gleich.diffPixel, 0);
    assert.equal(gleich.gesamtPixel, 400);
    assert.equal(gleich.unveraendert, true);
    assert.equal(gleich.diffDatei, null);

    // 3. 1 von 400 Pixeln geändert (0,25 % <= 0,5 %) -> unveraendert: true
    const leichtRgba = new Uint8Array(basisRgba);
    leichtRgba[0] = 200;
    fs.writeFileSync(aktuellPfad, kodierePng(20, 20, leichtRgba));
    const unterSchwelle = await vergleicheMitBaseline({ aktuellPfad, baselineDir, ausDir, name: "k1" });
    assert.equal(unterSchwelle.diffProzent, 0.25);
    assert.equal(unterSchwelle.unveraendert, true);
    assert.equal(unterSchwelle.diffDatei, null);

    // 4. 40 von 400 Pixeln geändert (10 % > 0,5 %) -> unveraendert: false + echtes .diff.png
    const starkRgba = new Uint8Array(basisRgba);
    for (let px = 0; px < 40; px++) {
      starkRgba[px * 4] = 240;
      starkRgba[px * 4 + 1] = 20;
      starkRgba[px * 4 + 2] = 20;
    }
    fs.writeFileSync(aktuellPfad, kodierePng(20, 20, starkRgba));
    const geaendert = await vergleicheMitBaseline({ aktuellPfad, baselineDir, ausDir, name: "k1" });
    assert.equal(geaendert.vorhanden, true);
    assert.equal(geaendert.diffPixel, 40);
    assert.equal(geaendert.diffProzent, 10);
    assert.equal(geaendert.unveraendert, false);
    assert.equal(geaendert.diffDatei, path.join(ausDir, "diff", "k1.diff.png"));
    assert.ok(fs.existsSync(geaendert.diffDatei));

    const diffImg = dekodierePng(fs.readFileSync(geaendert.diffDatei));
    assert.equal(diffImg.width, 20);
    assert.equal(diffImg.height, 20);
    // Geändertes Pixel 0 muss rot (255,48,48) markiert sein:
    assert.deepEqual([...diffImg.data.subarray(0, 4)], [255, 48, 48, 255]);
    // Unverändertes Pixel 100 muss abgedunkelt sein:
    const p100 = 100 * 4;
    assert.deepEqual([...diffImg.data.subarray(p100, p100 + 3)], [Math.round(50 * 0.35), Math.round(80 * 0.35), Math.round(120 * 0.35)]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
