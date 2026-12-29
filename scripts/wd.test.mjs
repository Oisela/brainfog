// Unit tests for scripts/wd.mjs: `node --test scripts/wd.test.mjs`.
import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIT_MODI,
  basisUrl,
  FEHLERFANG_SCRIPT,
  FPS_MESS_SCRIPT,
  fuehreAuditAus,
  parseArgs,
  tasteZuZeichen,
  werteFpsAus,
  ZUSTAND_SCRIPT,
} from "./wd.mjs";

test("parseArgs: liest --port, --session, Befehl und Positionsargumente", () => {
  const a = parseArgs(["--port", "4555", "--session=abc-1", "tippen", "input.suche", "Hallo", "Welt"]);
  assert.equal(a.port, 4555);
  assert.equal(a.session, "abc-1");
  assert.equal(a.befehl, "tippen");
  assert.deepEqual(a.args, ["input.suche", "Hallo", "Welt"]);

  const b = parseArgs(["--port=4446", "fps", "2000"]);
  assert.equal(b.port, 4446);
  assert.equal(b.befehl, "fps");
  assert.deepEqual(b.args, ["2000"]);
});

test("basisUrl: baut Localhost-URL und lehnt ungültige Ports ab", () => {
  assert.equal(basisUrl(4444), "http://127.0.0.1:4444");
  assert.throws(() => basisUrl(0), /Ungültiger Port/);
  assert.throws(() => basisUrl(70000), /Ungültiger Port/);
  assert.throws(() => basisUrl("abc"), /Ungültiger Port/);
});

test("tasteZuZeichen: übersetzt Sondertasten und Einzelzeichen", () => {
  assert.equal(tasteZuZeichen("Escape"), "\uE00C");
  assert.equal(tasteZuZeichen("Esc"), "\uE00C");
  assert.equal(tasteZuZeichen("Enter"), "\uE007");
  assert.equal(tasteZuZeichen("ArrowDown"), "\uE015");
  assert.equal(tasteZuZeichen("a"), "a");
  assert.throws(() => tasteZuZeichen(""), /Taste fehlt/);
  assert.throws(() => tasteZuZeichen("NichtDa"), /Unbekannte Taste/);
});

test("werteFpsAus: berechnet FPS, p50, p95, max und Hänger > 100 ms", () => {
  const leer = werteFpsAus([], 1000);
  assert.deepEqual(leer, { frames: 0, dauerMs: 1000, fps: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, haenger: 0 });

  const deltas = [16.5, 16.7, 16.8, 17.0, 16.6, 16.9, 16.5, 16.7, 16.8, 125.0];
  const erg = werteFpsAus(deltas, 275.5);
  assert.equal(erg.frames, 10);
  assert.equal(erg.haenger, 1);
  assert.equal(erg.maxMs, 125);
  assert.equal(erg.p50Ms, 16.7);
  assert.ok(erg.p95Ms >= 17.0);
  assert.ok(erg.fps > 35 && erg.fps < 37);
});

test("In-Page-Skripte sind gültiges JavaScript", () => {
  assert.doesNotThrow(() => new Function(FEHLERFANG_SCRIPT));
  assert.doesNotThrow(() => new Function(FPS_MESS_SCRIPT));
  assert.doesNotThrow(() => new Function(ZUSTAND_SCRIPT));
});

test("FEHLERFANG_SCRIPT: zyklische Objekte in console.error crashen nicht", () => {
  const mockWin = { addEventListener() {} };
  const origCalls = [];
  const mockConsole = { error: (...args) => origCalls.push(args) };
  const init = new Function("window", "console", FEHLERFANG_SCRIPT);
  init(mockWin, mockConsole);

  const zyklisch = { name: "dom" };
  zyklisch.self = zyklisch;
  assert.doesNotThrow(() => mockConsole.error("kaputt", zyklisch, new Error("boom"), null));
  assert.equal(mockWin.__lernTestFehler.length, 1);
  assert.equal(mockWin.__lernTestFehler[0].quelle, "console.error");
  assert.match(mockWin.__lernTestFehler[0].nachricht, /kaputt .*\[object Object\] boom null/);
  assert.equal(origCalls.length, 1);
});

test("ZUSTAND_SCRIPT: liefert grundHell, grundDunkel, akzent, dichte, lang und viewport", () => {
  const mockDoc = {
    title: "Brainfog",
    documentElement: {
      lang: "de",
      dataset: { theme: "dunkel", grundHell: "warm", grundDunkel: "nacht", dichte: "kompakt" },
    },
    querySelector: (sel) => (sel === ".shell" ? { getAttribute: () => "fach" } : null),
    querySelectorAll: () => [{ getAttribute: () => "Einstellungen", dataset: {}, className: "", tagName: "DIV" }],
  };
  const mockLoc = { href: "http://localhost/#fach", hash: "#fach" };
  const mockWin = { innerWidth: 1280, innerHeight: 720 };
  const mockStyle = () => ({ getPropertyValue: (p) => (p === "--accent" ? " #2563eb " : "") });

  const fn = new Function("document", "location", "window", "getComputedStyle", ZUSTAND_SCRIPT);
  const z = fn(mockDoc, mockLoc, mockWin, mockStyle);

  assert.deepEqual(z, {
    url: "http://localhost/#fach",
    hash: "#fach",
    ansicht: "fach",
    thema: "dunkel",
    grundHell: "warm",
    grundDunkel: "nacht",
    akzent: "#2563eb",
    dichte: "kompakt",
    lang: "de",
    viewport: { w: 1280, h: 720 },
    dialoge: ["Einstellungen"],
    titel: "Brainfog",
  });
});

test("fuehreAuditAus: unterstützt alle, geometrie, kontrast, gelb, sprache, fehlende Module und lehnt ungültige Modi ab", async () => {
  assert.deepEqual(AUDIT_MODI, ["alle", "geometrie", "kontrast", "gelb", "sprache"]);

  const ausgefuehrt = [];
  const fakeExec = async (script) => {
    ausgefuehrt.push(script);
    return [{ ok: true, len: script.length }];
  };
  const fakeLoader = async (pfad) => {
    if (pfad.endsWith("kontrast.mjs")) return { pruefeKontrast: () => ["k"] };
    if (pfad.endsWith("tokens-gelb.mjs")) return { pruefeTokensUndGelb: () => ["g"] };
    if (pfad.endsWith("sprache-leck.mjs")) return { pruefeSpracheLecks: () => ["s"] };
    throw new Error("unerwartet: " + pfad);
  };

  for (const modus of ["geometrie", "kontrast", "gelb", "sprache"]) {
    const erg = await fuehreAuditAus(modus, fakeExec, fakeLoader);
    assert.equal(erg.modus, modus);
    assert.ok(Array.isArray(erg.ergebnis));
  }

  const alle = await fuehreAuditAus("alle", fakeExec, fakeLoader);
  assert.equal(alle.modus, "alle");
  assert.deepEqual(Object.keys(alle.ergebnisse), ["geometrie", "kontrast", "gelb", "sprache"]);
  assert.equal(ausgefuehrt.length, 8);

  // Fehlende Module aus AT-03 brechen `audit alle` nicht ab, sondern melden verfuegbar: false.
  const fehlendLoader = async (pfad) => {
    const err = new Error(`Cannot find module '${pfad}'`);
    err.code = "ERR_MODULE_NOT_FOUND";
    throw err;
  };
  const teil = await fuehreAuditAus("alle", fakeExec, fehlendLoader);
  assert.ok(Array.isArray(teil.ergebnisse.geometrie));
  assert.equal(teil.ergebnisse.kontrast.verfuegbar, false);
  assert.match(teil.ergebnisse.kontrast.fehler, /nicht verfügbar/);
  assert.equal(teil.ergebnisse.gelb.verfuegbar, false);
  assert.equal(teil.ergebnisse.sprache.verfuegbar, false);

  await assert.rejects(() => fuehreAuditAus("ungueltig", fakeExec, fakeLoader), /Unbekannter Audit-Modus/);
});


