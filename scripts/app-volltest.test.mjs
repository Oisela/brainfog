// Unit tests for scripts/app-volltest.mjs: `node --test scripts/app-volltest.test.mjs`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  baueKontaktbogen,
  BAUM_MD_KLICK_SCRIPT,
  BAUM_ORDNER_AUFKLAPP_SCRIPT,
  BAUM_PDF_KLICK_SCRIPT,
  CANVAS_PIXELCHECK_SCRIPT,
  erstelleBericht,
  FENSTER_ZIEH_PRUEF_SCRIPT,
  formatiereBerichtMd,
  gruppiereKontaktboegen,
  klappeDateibaumAuf,
  KONTAKTBOGEN_SCRIPT,
  OEFFNE_BRETT_AUS_ZULETZT_SCRIPT,
  pruefeNullGelb,
  pruefeZiehbaresFenster,
  SCHLIESSE_NEU_POPUP_SCRIPT,
  schliesseNeuPopupFallsOffen,
  VOLLTEST_LEKTION_TITEL,
  VOLLTEST_UEBUNG_TITEL,
  VORLAGE_DETAIL_PRUEF_SCRIPT,
  VORLAGE_WAEHLEN_SCRIPT,
  befuelleVolltestBretter,
  wechsleAufLoesungsblattSpalte,
  WECHSLE_LOESUNGSBLATT_SCRIPT,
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

test("FENSTER_ZIEH_PRUEF_SCRIPT & pruefeZiehbaresFenster: prüft gezielt Messen-/Lektion-Fenster, Größe-Ziehen und scheitert bei Fehler", async () => {
  assert.doesNotThrow(() => new Function(FENSTER_ZIEH_PRUEF_SCRIPT));
  assert.doesNotMatch(FENSTER_ZIEH_PRUEF_SCRIPT, /\[role="dialog"\]/);
  assert.match(FENSTER_ZIEH_PRUEF_SCRIPT, /cs\.resize !== "both"/);

  // Erfolgsfall: Messen-Fenster offen, sichtbar und ziehbar
  const aufrufe = [];
  const ok = await pruefeZiehbaresFenster(async (script, arg) => {
    aufrufe.push({ script, arg });
    if (aufrufe.length === 1) {
      return { art: "Messen-Fenster", selektor: '.dialog.messen-fenster[aria-label="Messen"]' };
    }
    assert.equal(script, FENSTER_ZIEH_PRUEF_SCRIPT);
    assert.equal(arg, '.dialog.messen-fenster[aria-label="Messen"]');
    return { ok: true, breiteVorher: 520, hoeheVorher: 380, breiteNachher: 560, hoeheNachher: 410, resize: "both" };
  });
  assert.equal(ok.art, "Messen-Fenster");
  assert.equal(ok.breiteNachher, 560);

  // Fehlerfall 1: Kein Öffnen-Knopf gefunden -> wirft (B1 scheitert mit ok: false)
  await assert.rejects(() => pruefeZiehbaresFenster(async () => null), /Kein Messen- oder Lektion-Fenster-Knopf/);

  // Fehlerfall 2: Fenster nicht sichtbar / nicht ziehbar -> wirft (B1 scheitert mit ok: false)
  let schritt = 0;
  await assert.rejects(
    () =>
      pruefeZiehbaresFenster(async () => {
        schritt += 1;
        if (schritt === 1) return { art: "Messen-Fenster", selektor: '.dialog.messen-fenster[aria-label="Messen"]' };
        return { ok: false, grund: "Fenster nicht gefunden" };
      }),
    /Messen-Fenster.*fehlgeschlagen/,
  );
});

test("B2: wechsleAufLoesungsblattSpalte scrollt .brett-loesungsblatt auf dem Whiteboard in den Blick", async () => {
  assert.doesNotThrow(() => new Function(WECHSLE_LOESUNGSBLATT_SCRIPT));
  assert.match(WECHSLE_LOESUNGSBLATT_SCRIPT, /\.brett-loesungsblatt/);
  assert.doesNotMatch(WECHSLE_LOESUNGSBLATT_SCRIPT, /\.sf-spalten-leiste/);

  const aufrufe = [];
  await wechsleAufLoesungsblattSpalte(
    async (script) => {
      aufrufe.push({ typ: "exec", script });
      return true;
    },
    async (ausdruck, was) => {
      aufrufe.push({ typ: "warte", ausdruck, was });
    },
  );
  assert.equal(aufrufe.length, 2);
  assert.equal(aufrufe[0].script, WECHSLE_LOESUNGSBLATT_SCRIPT);
  assert.match(aufrufe[1].ausdruck, /\.brett-loesungsblatt/);

  await assert.rejects(
    () =>
      wechsleAufLoesungsblattSpalte(
        async () => false,
        async () => {},
      ),
    /Lösungsblatt-Kachel/,
  );
});

test("C: Vorlage wählen scrollt nicht die Karte, sondern .cw-vorlage-detail in den Viewport", () => {
  assert.doesNotThrow(() => new Function(VORLAGE_WAEHLEN_SCRIPT));
  assert.doesNotMatch(VORLAGE_WAEHLEN_SCRIPT, /scrollIntoView/);
  assert.match(VORLAGE_WAEHLEN_SCRIPT, /\.cw-vorlage-karte/);

  assert.doesNotThrow(() => new Function(VORLAGE_DETAIL_PRUEF_SCRIPT));
  assert.match(VORLAGE_DETAIL_PRUEF_SCRIPT, /\.cw-vorlage-detail/);
  assert.match(VORLAGE_DETAIL_PRUEF_SCRIPT, /det\.scrollIntoView/);
});

test("F: klappeDateibaumAuf klappt verschachtelte Ordner rundenweise auf", async () => {
  assert.doesNotThrow(() => new Function(BAUM_ORDNER_AUFKLAPP_SCRIPT));
  assert.match(BAUM_ORDNER_AUFKLAPP_SCRIPT, /baum-ordner\[aria-expanded="false"\]/);

  const runden = [3, 2, 0];
  let idx = 0;
  let pausen = 0;
  const gesamt = await klappeDateibaumAuf(
    async (script) => {
      assert.equal(script, BAUM_ORDNER_AUFKLAPP_SCRIPT);
      return runden[idx++] ?? 0;
    },
    async () => {
      pausen += 1;
    },
  );
  assert.equal(gesamt, 5);
  assert.equal(pausen, 2);
});

test("F: BAUM_PDF_KLICK_SCRIPT & BAUM_MD_KLICK_SCRIPT enthalten echte \\.pdf\\b und \\.md\\b ohne Backspace", () => {
  for (const [script, erwartet] of [
    [BAUM_PDF_KLICK_SCRIPT, "/\\.pdf\\b/i"],
    [BAUM_MD_KLICK_SCRIPT, "/\\.md\\b/i"],
  ]) {
    assert.doesNotThrow(() => new Function(script));
    assert.equal(script.includes("\x08"), false);
    assert.equal(script.includes(erwartet), true);
  }

  const geklickt = [];
  const knopf = (text) => ({ textContent: text, click: () => geklickt.push(text) });
  const fakeDoc = {
    querySelectorAll: () => [knopf("notiz-pdf"), knopf("blatt.pdfx"), knopf("blatt.pdf"), knopf("thema-md"), knopf("notiz.mdx"), knopf("notiz.md")],
  };

  const pdfRes = new Function("document", BAUM_PDF_KLICK_SCRIPT)(fakeDoc);
  assert.deepEqual(pdfRes, { gesamt: 6, pdfGefunden: true });
  const mdRes = new Function("document", BAUM_MD_KLICK_SCRIPT)(fakeDoc);
  assert.equal(mdRes, true);
  assert.deepEqual(geklickt, ["blatt.pdf", "notiz.md"]);
});

test("Start: schliesseNeuPopupFallsOffen klickt sichtbaren Schließen-Knopf weg", async () => {
  assert.doesNotThrow(() => new Function(SCHLIESSE_NEU_POPUP_SCRIPT));
  assert.match(SCHLIESSE_NEU_POPUP_SCRIPT, /neu-popup-schliessen/);

  let geklickt = false;
  const fakeWin = { getComputedStyle: () => ({ visibility: "visible" }) };
  const fakeDoc = {
    querySelector: () => ({
      disabled: false,
      getBoundingClientRect: () => ({ width: 90, height: 32 }),
      click: () => {
        geklickt = true;
      },
    }),
  };
  const sichtbar = new Function("document", "getComputedStyle", SCHLIESSE_NEU_POPUP_SCRIPT)(fakeDoc, fakeWin.getComputedStyle);
  assert.equal(sichtbar, true);
  assert.equal(geklickt, true);

  let aufrufe = 0;
  const geschlossen = await schliesseNeuPopupFallsOffen(
    async (script) => {
      assert.equal(script, SCHLIESSE_NEU_POPUP_SCRIPT);
      aufrufe += 1;
      return aufrufe === 2;
    },
    async () => {},
  );
  assert.equal(geschlossen, true);
  assert.equal(aufrufe, 2);

  const nichtOffen = await schliesseNeuPopupFallsOffen(
    async () => false,
    async () => {},
  );
  assert.equal(nichtOffen, false);
});

test("B1–B3: befuelleVolltestBretter legt 5-Spalten-Lektion, Übung mit Lösungsblatt und gültige Logs an", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "volltest-seed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const dateiId = "01M80000000000000000000099";
  const jetzt = new Date("2026-12-19T08:00:00.000Z");
  const info = befuelleVolltestBretter(dir, { dateiId, jetzt });

  assert.equal(info.lektionTitel, VOLLTEST_LEKTION_TITEL);
  assert.equal(info.uebungTitel, VOLLTEST_UEBUNG_TITEL);

  const bretterOrdner = fs.readdirSync(path.join(dir, "bretter")).sort();
  assert.equal(bretterOrdner.length, 2);

  const lektionMd = fs.readFileSync(path.join(dir, "bretter", bretterOrdner[0], "brett.md"), "utf8");
  assert.match(lektionMd, /typ: brett/);
  assert.match(lektionMd, /cortex: 09-Theoretische Physik III/);

  const blattDateien = fs.readdirSync(path.join(dir, "loesungsblaetter"));
  assert.equal(blattDateien.length, 1);
  const blatt = JSON.parse(fs.readFileSync(path.join(dir, "loesungsblaetter", blattDateien[0]), "utf8"));
  assert.equal(blatt.typ, "loesungsblatt");
  assert.equal(blatt.schema, 1);
  assert.equal(blatt.fassung, 1);
  assert.equal(blatt.sprache, "de");
  assert.equal(blatt.datei, dateiId);
  assert.equal(blatt.brett, info.uebungId);
  assert.ok(Array.isArray(blatt.abschnitte) && blatt.abschnitte.length >= 2);

  const logPfad = path.join(dir, "sitzungen", "testvault-2026-12.jsonl");
  const zeilen = fs.readFileSync(logPfad, "utf8").trim().split("\n").map((z) => JSON.parse(z));
  const plaene = zeilen.filter((e) => e.art === "wb_plan");
  assert.equal(plaene.length, 2);
  const lektionPlan = plaene.find((p) => p.ablauf === "lektion");
  const uebungPlan = plaene.find((p) => p.ablauf === "uebung");
  assert.equal(lektionPlan.schritte.length, 5);
  assert.equal(uebungPlan.theorie_zuerst, true);
  assert.ok(uebungPlan.schritte.length >= 1);

  const lektionMaxT = Math.max(...zeilen.filter((e) => e.brett === info.lektionId).map((e) => Date.parse(e.t)));
  const uebungMaxT = Math.max(...zeilen.filter((e) => e.brett === info.uebungId).map((e) => Date.parse(e.t)));
  assert.ok(lektionMaxT > uebungMaxT);

  const neben = zeilen.find((e) => e.art === "wb_nebenkachel" && e.brett === info.lektionId);
  assert.equal(neben.schritt, 2);
  assert.ok(neben.kachel);

  // Calling seed a second time is idempotent and does not duplicate events.
  befuelleVolltestBretter(dir, { dateiId, jetzt });
  const zeilen2 = fs.readFileSync(logPfad, "utf8").trim().split("\n");
  assert.equal(zeilen2.length, zeilen.length);

  // Existing newer sitzungen events never push the seeded lesson/exercise out of the top 2 recent boards,
  // including lexicographic RFC3339 sorting (localeCompare) used by TutorSeite for mixed-offset logs.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "volltest-seed-neu-"));
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir2, "sitzungen"), { recursive: true });
  const spaeter = new Date(jetzt.getTime() + 5 * 60_000);
  const off = -spaeter.getTimezoneOffset();
  const absOff = Math.abs(off);
  const p2 = (n) => String(n).padStart(2, "0");
  const spaeterIso =
    `${spaeter.getFullYear()}-${p2(spaeter.getMonth() + 1)}-${p2(spaeter.getDate())}` +
    `T${p2(spaeter.getHours())}:${p2(spaeter.getMinutes())}:${p2(spaeter.getSeconds())}` +
    `${off >= 0 ? "+" : "-"}${p2(Math.floor(absOff / 60))}:${p2(absOff % 60)}`;
  const monat2 = `${spaeter.getFullYear()}-${p2(spaeter.getMonth() + 1)}`;
  fs.writeFileSync(
    path.join(dir2, "sitzungen", `testvault-${monat2}.jsonl`),
    JSON.stringify({ art: "wb_angelegt", brett: "01M70000000000000000000001", geraet: "testvault", t: spaeterIso, titel: "Alt" }) + "\n",
  );
  const info2 = befuelleVolltestBretter(dir2, { dateiId, jetzt });
  const zeilenNeu = fs.readFileSync(path.join(dir2, "sitzungen", `testvault-${monat2}.jsonl`), "utf8").trim().split("\n").map((z) => JSON.parse(z));
  const maxStr = (id) => zeilenNeu.filter((e) => e.brett === id).map((e) => e.t).sort().at(-1);
  const uebungStr = maxStr(info2.uebungId);
  const lektionStr = maxStr(info2.lektionId);
  assert.ok(Date.parse(uebungStr) > Date.parse(spaeterIso));
  assert.ok(Date.parse(lektionStr) > Date.parse(uebungStr));
  assert.ok(uebungStr.localeCompare(spaeterIso) > 0, `${uebungStr} <= ${spaeterIso}`);
  assert.ok(lektionStr.localeCompare(uebungStr) > 0, `${lektionStr} <= ${uebungStr}`);
});

test("B2/B3: OEFFNE_BRETT_AUS_ZULETZT_SCRIPT klickt gezielt die gespeicherte Übung aus „Meine Whiteboards“", () => {
  assert.doesNotThrow(() => new Function(OEFFNE_BRETT_AUS_ZULETZT_SCRIPT));
  assert.match(OEFFNE_BRETT_AUS_ZULETZT_SCRIPT, /\.wb-uebersicht \.wb-zuletzt-eintrag/);

  const geklickt = [];
  const knopf = (text) => ({
    disabled: false,
    textContent: text,
    scrollIntoView: () => {},
    click: () => geklickt.push(text),
  });
  const fakeDoc = {
    querySelectorAll: () => [knopf("Brewster-Winkel (Lektion)"), knopf(VOLLTEST_UEBUNG_TITEL)],
  };
  const ok = new Function("document", "arguments", OEFFNE_BRETT_AUS_ZULETZT_SCRIPT)(fakeDoc, [VOLLTEST_UEBUNG_TITEL]);
  assert.equal(ok, true);
  assert.deepEqual(geklickt, [VOLLTEST_UEBUNG_TITEL]);

  const fehlt = new Function("document", "arguments", OEFFNE_BRETT_AUS_ZULETZT_SCRIPT)(fakeDoc, ["Nicht vorhanden"]);
  assert.equal(fehlt, false);
});

test("erstelleBericht: prüft geometrieFunde gegen Ausnahmen (Fail-Closed bei neuen Funden) und weist AT-03-Audits je Block aus", () => {
  const ausnahmen = [{ grund: "leer", ansicht: "einstellungen", element: "akzent-punkt", begruendung: "Farbpunkt" }];

  // Excused geometry finding -> ok stays true
  const gedeckt = erstelleBericht({
    schritte: [{ abfolge: "A", schritt: "Navigation", ok: true, detail: "ok" }],
    geometrieFunde: [{ ort: "einstellungen", grund: "leer", element: "button.akzent-punkt", detail: "Symbol" }],
    ausnahmen,
  });
  assert.equal(gedeckt.ok, true);
  assert.equal(gedeckt.neueGeometrieFunde.length, 0);

  // Unexcused geometry finding -> ok becomes false
  const neuGeo = erstelleBericht({
    schritte: [{ abfolge: "C", schritt: "Kacheln", ok: true, detail: "ok" }],
    geometrieFunde: [{ ort: "kacheln", grund: "abgeschnitten", element: "p.titel", detail: "5 px" }],
    ausnahmen,
  });
  assert.equal(neuGeo.ok, false);
  assert.equal(neuGeo.neueGeometrieFunde.length, 1);
  assert.match(formatiereBerichtMd(neuGeo), /FEHLGESCHLAGEN/);
  assert.match(formatiereBerichtMd(neuGeo), /Neue Geometrie-Befunde.*1/);

  // AT-03 block audits reported in JSON and Markdown
  const mitAudits = erstelleBericht({
    schritte: [{ abfolge: "A", schritt: "Navigation", ok: true, detail: "ok" }],
    auditBloecke: [{ block: "A", ort: "einstellungen", kontrast: 1, gelb: 0, sprache: 0 }],
    auditFunde: [
      { block: "A", ort: "einstellungen", auditor: "kontrast", grund: "kontrast:text", element: "span.schwach", detail: "2.10:1 < 4.5:1" },
    ],
    ausnahmen,
  });
  assert.equal(mitAudits.ok, false);
  assert.equal(mitAudits.neueAuditFunde.length, 1);
  const md = formatiereBerichtMd(mitAudits);
  assert.match(md, /## AT-03-Audits je Block/);
  assert.match(md, /\| A \| einstellungen \| 1 \| 0 \| 0 \|/);
  assert.match(md, /kontrast:text/);
});

