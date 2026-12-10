// Unit tests for scripts/audio-auswerten.mjs: `node --test scripts/audio-auswerten.test.mjs`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  erstelleAudioBericht,
  erzeugeSprachPcm,
  erzeugeSprachWav,
  extrahierePcm,
  formatiereAudioBerichtMd,
  pruefeDiktatText,
  werteBargeInAus,
  werteLiveLatenzAus,
  wertePcmAus,
} from "./audio-auswerten.mjs";

test("erzeugeSprachWav & wertePcmAus: gültige WAV mit messbarem RMS, Peak und frühem Einsatz", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audio-wav-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const ziel = path.join(dir, "test.wav");
  const info = erzeugeSprachWav(ziel, { dauerSek: 1.0, frequenzHz: 300, amplitude: 0.5 });
  assert.equal(info.abtastrate, 16000);
  assert.equal(info.bytes, 44 + 16000 * 2);

  const roh = fs.readFileSync(ziel);
  assert.equal(roh.toString("ascii", 0, 4), "RIFF");
  assert.equal(roh.toString("ascii", 8, 12), "WAVE");
  assert.equal(extrahierePcm(roh).length, 16000 * 2);

  const aus = wertePcmAus(roh, { abtastrate: 16000 });
  assert.equal(aus.dauerMs, 1000);
  assert.ok(aus.rms > 0.1, `RMS zu niedrig: ${aus.rms}`);
  assert.ok(aus.peak > 0.2, `Peak zu niedrig: ${aus.peak}`);
  assert.equal(aus.ersterTonMs, 0);
});

test("wertePcmAus: erkennt Stille und verzögerten Toneinsatz exakt in ms", () => {
  const stille = Buffer.alloc(16000 * 2); // 1 s silence
  const stillAus = wertePcmAus(stille, { abtastrate: 16000 });
  assert.equal(stillAus.rms, 0);
  assert.equal(stillAus.ersterTonMs, null);

  const vorlauf = Buffer.alloc(Math.round(0.35 * 16000) * 2); // 350 ms silence
  const ton = erzeugeSprachPcm({ dauerSek: 0.5, amplitude: 0.4 });
  const gemischt = Buffer.concat([vorlauf, ton]);
  const aus = wertePcmAus(gemischt, { abtastrate: 16000, fensterMs: 50 });
  assert.equal(aus.ersterTonMs, 350);
  assert.ok(aus.rms > 0.05);
});

test("werteBargeInAus: erkennt Abfall nach Reinreden und lehnt durchlaufenden Ton ab", () => {
  const ton1s = erzeugeSprachPcm({ dauerSek: 1.0, amplitude: 0.45 });
  const nachlauf = erzeugeSprachPcm({ dauerSek: 0.15, amplitude: 0.45 });
  const stille = Buffer.alloc(Math.round(0.85 * 16000) * 2);
  const okMix = Buffer.concat([ton1s, nachlauf, stille]);

  const okRes = werteBargeInAus(okMix, { einspielMs: 1000, fensterMs: 50 });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, "ok");
  assert.ok(okRes.rmsVorher > 0.1);
  assert.ok(okRes.abfallMs >= 100 && okRes.abfallMs <= 200, `unerwarteter Abfall: ${okRes.abfallMs}`);

  const durchgehend = erzeugeSprachPcm({ dauerSek: 2.0, amplitude: 0.45 });
  const failRes = werteBargeInAus(durchgehend, { einspielMs: 1000, fensterMs: 50 });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.status, "fehler");
  assert.equal(failRes.abfallMs, null);

  const nurStille = Buffer.alloc(2 * 16000 * 2);
  const stillRes = werteBargeInAus(nurStille, { einspielMs: 1000, fensterMs: 50 });
  assert.equal(stillRes.ok, false);
  assert.equal(stillRes.status, "nicht_geprueft");
});

test("werteLiveLatenzAus: liest echte LiveRunde-Felder, überspringt kaputte Zeilen und fehlt-Datei", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audio-latenz-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const leer = werteLiveLatenzAus(path.join(dir, "fehlt.jsonl"));
  assert.equal(leer.runden, 0);
  assert.equal(leer.unterlaeufe, 0);

  const pfad = path.join(dir, "live-latenz.jsonl");
  const zeilen = [
    JSON.stringify({
      zeit: "2026-12-10T22:00:00+01:00",
      weg: "api",
      sprachende_ms: 0,
      erkennung_fertig_ms: 210,
      erstes_token_ms: 680,
      quittung_ms: 320,
      ton_hoerbar_ms: 1450,
      unterlaeufe: 1,
      unterlauf_ms: 25,
    }),
    "{kaputte zeile",
    JSON.stringify({
      zeit: "2026-12-10T22:00:10+01:00",
      weg: "abo",
      sprachende_ms: 0,
      erkennung_fertig_ms: 310,
      erstes_token_ms: 920,
      ton_hoerbar_ms: 1850,
      unterlaeufe: 2,
      unterlauf_ms: 40,
      abgebrochen_durch: "unterbrechen",
    }),
  ];
  fs.writeFileSync(pfad, zeilen.join("\n") + "\n");

  const aus = werteLiveLatenzAus(pfad);
  assert.equal(aus.runden, 2);
  assert.equal(aus.kennzahlen.erkennung_fertig_ms.median_ms, 260);
  assert.equal(aus.kennzahlen.erkennung_fertig_ms.max_ms, 310);
  assert.equal(aus.kennzahlen.erstes_token_ms.median_ms, 800);
  assert.equal(aus.kennzahlen.quittung_ms.median_ms, 320);
  assert.equal(aus.kennzahlen.ton_hoerbar_ms.median_ms, 1650);
  assert.equal(aus.unterlaeufe, 3);
  assert.equal(aus.unterlauf_ms, 65);
  assert.deepEqual(aus.abbrueche, { unterbrechen: 1 });
});

test("pruefeDiktatText & erstelleAudioBericht/formatiereAudioBerichtMd", () => {
  const m = pruefeDiktatText("Hallo Brainfog, dies ist ein deutscher Sprachtest.", "hallo, ein deutscher sprachtest!");
  assert.equal(m.ok, true);
  assert.ok(m.treffer.includes("deutscher"));
  assert.ok(m.treffer.includes("sprachtest"));

  const b = erstelleAudioBericht({
    espeakVerfuegbar: false,
    schritte: [
      { name: "1. Gerätewahl & Mikrofon-Pegel", status: "ok", dauerMs: 1200, detail: "maxPegel=0.42" },
      { name: "2. Diktat-Input", status: "nicht_geprueft", dauerMs: 15, detail: "nicht geprüft: Modell fehlt" },
    ],
    latenz: werteLiveLatenzAus("", { istText: true }),
    gestartet: "2026-12-10T22:00:00.000Z",
    beendet: "2026-12-10T22:00:05.000Z",
  });
  assert.equal(b.ok, true);
  assert.equal(b.zusammenfassung.bestanden, 1);
  assert.equal(b.zusammenfassung.nichtGeprueft, 1);
  const md = formatiereAudioBerichtMd(b);
  assert.match(md, /BESTANDEN/);
  assert.match(md, /nicht geprüft: Modell fehlt/);
  assert.match(md, /live-latenz\.jsonl/);
});
