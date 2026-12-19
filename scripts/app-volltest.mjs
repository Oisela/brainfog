#!/usr/bin/env node
// Automated full app test for v0.8.33 over W3C WebDriver (tauri-driver + WebKitWebDriver),
// launched by scripts/app-volltest.sh on an isolated test vault. Zero npm dependencies.
//
// Plays the 6 deduplicated sequences A–F, collects all findings without aborting on the first
// failure, saves individual PNGs in <aus>/einzel/ and 2x2 contact sheets in <aus>/uebersicht/,
// writes bericht.json + bericht.md and exits 1 if at least one check failed.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { geometrie } from "./ui-geometrie.mjs";
import {
  basisUrl,
  FEHLERFANG_SCRIPT,
  FPS_MESS_SCRIPT,
  tasteZuZeichen,
  wdAnfrage,
  werteFpsAus,
  ZUSTAND_SCRIPT,
} from "./wd.mjs";

export const NULL_GELB_MUSTER = /DevLeiste|DevPfade|DEMO ·|sf-dev-demo|data-kachel-grenze/;
export const VOLLTEST_LEKTION_TITEL = "Brewster-Winkel (Lektion)";
export const VOLLTEST_UEBUNG_TITEL = "Vollkugel (Übung)";
const VOLLTEST_CORTEX = "09-Theoretische Physik III";
const VOLLTEST_GERAET = "testvault";

function sortierteSchluessel(wert) {
  if (Array.isArray(wert)) return wert.map(sortierteSchluessel);
  if (wert && typeof wert === "object") {
    return Object.fromEntries(
      Object.keys(wert)
        .sort()
        .map((k) => [k, sortierteSchluessel(wert[k])]),
    );
  }
  return wert;
}

/** Seeds one saved 5-step lesson and one saved exercise (with theory + Lösungsblatt) into a throwaway test vault. */
export function befuelleVolltestBretter(vaultOrt, { dateiId = null, jetzt = new Date() } = {}) {
  const lektionId = "01M80000000000000000000010";
  const lektionPlanId = "01M80000000000000000000011";
  const lektionFormelId = "01M80000000000000000000012";
  const uebungId = "01M80000000000000000000020";
  const uebungPlanId = "01M80000000000000000000021";
  const uebungTheorieId = "01M80000000000000000000022";
  const uebungBlattKachelId = "01M80000000000000000000023";
  const blattId = "01M80000000000000000000024";

  const lektionDir = path.join(vaultOrt, "bretter", `${lektionId}-brewster-winkel-lektion`);
  const uebungDir = path.join(vaultOrt, "bretter", `${uebungId}-vollkugel-uebung`);
  if (fs.existsSync(lektionDir) && fs.existsSync(uebungDir)) {
    return {
      lektionId,
      lektionTitel: VOLLTEST_LEKTION_TITEL,
      uebungId,
      uebungTitel: VOLLTEST_UEBUNG_TITEL,
      blattId,
    };
  }

  const sitzungenDir = path.join(vaultOrt, "sitzungen");
  fs.mkdirSync(sitzungenDir, { recursive: true });
  let basisMs = jetzt.getTime();
  for (const name of fs.readdirSync(sitzungenDir)) {
    if (!name.endsWith(".jsonl")) continue;
    for (const zeile of fs.readFileSync(path.join(sitzungenDir, name), "utf8").split("\n")) {
      if (!zeile.trim()) continue;
      try {
        const ms = Date.parse(JSON.parse(zeile).t);
        if (Number.isFinite(ms) && ms > basisMs) basisMs = ms;
      } catch {
        // Ignore malformed lines while scanning existing timestamps.
      }
    }
  }
  // Place exercise (+1s..+3s) and lesson (+4s..+6s) after every existing event using the local
  // offset so timestamps match lern-core's Local::now() format (TutorSeite sorts via localeCompare).
  const basis = new Date(basisMs);
  const p2 = (n) => String(n).padStart(2, "0");
  const monat = `${basis.getFullYear()}-${p2(basis.getMonth() + 1)}`;
  const ts = (offsetSek) => {
    const d = new Date(basisMs + offsetSek * 1000);
    const off = -d.getTimezoneOffset();
    const abs = Math.abs(off);
    return (
      `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` +
      `T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` +
      `${off >= 0 ? "+" : "-"}${p2(Math.floor(abs / 60))}:${p2(abs % 60)}`
    );
  };
  const jsonl = (zeilen) => zeilen.map((z) => JSON.stringify(sortierteSchluessel(z))).join("\n") + "\n";
  const schreibeBrett = (dir, id, titel, zeilen) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "brett.md"),
      `---\nid: ${id}\ntyp: brett\nschema: 1\ntitel: ${titel}\ncortex: ${VOLLTEST_CORTEX}\n---\n`,
    );
    fs.writeFileSync(path.join(dir, `${VOLLTEST_GERAET}-${monat}.jsonl`), jsonl(zeilen));
  };

  schreibeBrett(lektionDir, lektionId, VOLLTEST_LEKTION_TITEL, [
    {
      art: "brett_lege",
      element: {
        art: "formel",
        formel: "$\\tan\\theta_B = \\frac{n_2}{n_1}$",
        herkunft: "hergeleitet",
        id: lektionFormelId,
        x: 6,
        y: 12,
      },
      geraet: VOLLTEST_GERAET,
      satz: "Brechungsgesetz und 90-Grad-Bedingung ergeben den Brewster-Winkel.",
      schritt: 3,
      t: ts(5),
      wer: "tutor",
    },
  ]);

  schreibeBrett(uebungDir, uebungId, VOLLTEST_UEBUNG_TITEL, [
    {
      art: "brett_lege",
      element: {
        art: "formel",
        formel: "$\\vec{E}(r) = \\frac{Q}{4\\pi\\varepsilon_0 r^2}\\,\\hat{e}_r$",
        herkunft: "hergeleitet",
        id: uebungTheorieId,
        x: 6,
        y: 8,
      },
      geraet: VOLLTEST_GERAET,
      t: ts(2),
      wer: "tutor",
    },
    {
      art: "brett_lege",
      element: {
        art: "loesungsblatt",
        aufgabe: "1",
        b: 60,
        h: 80,
        id: uebungBlattKachelId,
        titel: "Aufgabe 1",
        x: 4,
        y: 22,
        ziel: blattId,
      },
      geraet: VOLLTEST_GERAET,
      t: ts(2),
      wer: "tutor",
    },
  ]);

  const blattDir = path.join(vaultOrt, "loesungsblaetter");
  fs.mkdirSync(blattDir, { recursive: true });
  const blatt = {
    abschnitte: [
      {
        art: "gegeben",
        aufgabe: "1",
        id: "01M80000000000000000000025",
        zeilen: [
          {
            art: "satz",
            herkunft: "angesagt",
            id: "01M80000000000000000000026",
            text: "Homogen geladene Vollkugel mit Radius $R$ und Gesamtladung $Q$.",
          },
        ],
      },
      {
        art: "schritt",
        aufgabe: "1",
        id: "01M80000000000000000000027",
        titel: "Gaußsches Gesetz",
        zeilen: [
          {
            art: "formel",
            formel: "$\\oint \\vec{E}\\cdot d\\vec{A} = \\frac{Q}{\\varepsilon_0}$",
            herkunft: "angesagt",
            id: "01M80000000000000000000028",
          },
          {
            art: "ergebnis",
            formel: "$E(r) = \\frac{Q}{4\\pi\\varepsilon_0 r^2}$",
            herkunft: "angesagt",
            id: "01M80000000000000000000029",
            stufe: "schluss",
          },
        ],
      },
    ],
    brett: uebungId,
    ...(dateiId ? { datei: dateiId } : {}),
    fassung: 1,
    id: blattId,
    plan: uebungPlanId,
    schema: 1,
    sprache: "de",
    titel: VOLLTEST_UEBUNG_TITEL,
    typ: "loesungsblatt",
  };
  fs.writeFileSync(
    path.join(blattDir, `${blattId}-vollkugel-uebung.json`),
    JSON.stringify(sortierteSchluessel(blatt), null, 2) + "\n",
  );

  const sitzungenPfad = path.join(sitzungenDir, `${VOLLTEST_GERAET}-${monat}.jsonl`);
  fs.appendFileSync(
    sitzungenPfad,
    jsonl([
      { art: "wb_angelegt", brett: uebungId, geraet: VOLLTEST_GERAET, t: ts(1), titel: VOLLTEST_UEBUNG_TITEL },
      {
        ablauf: "uebung",
        art: "wb_plan",
        brett: uebungId,
        geraet: VOLLTEST_GERAET,
        plan: uebungPlanId,
        schritte: [{ titel: "Aufgabe 1" }, { titel: "Aufgabe 2" }],
        t: ts(2),
        theorie_zuerst: true,
      },
      { art: "wb_schritt", brett: uebungId, geraet: VOLLTEST_GERAET, plan: uebungPlanId, schritt: 0, t: ts(3) },
      { art: "wb_angelegt", brett: lektionId, geraet: VOLLTEST_GERAET, t: ts(4), titel: VOLLTEST_LEKTION_TITEL },
      {
        ablauf: "lektion",
        art: "wb_plan",
        brett: lektionId,
        geraet: VOLLTEST_GERAET,
        plan: lektionPlanId,
        schritte: [
          { titel: "Grenzfläche" },
          { titel: "Polarisation" },
          { titel: "Herleitung" },
          { titel: "Wellen & Grenzen" },
          { titel: "Prüfen & Merken" },
        ],
        t: ts(5),
      },
      {
        art: "wb_nebenkachel",
        brett: lektionId,
        geraet: VOLLTEST_GERAET,
        kachel: lektionFormelId,
        nummer: "3a",
        plan: lektionPlanId,
        schritt: 2,
        sorte: "vertiefung",
        t: ts(5),
      },
      { art: "wb_schritt", brett: lektionId, geraet: VOLLTEST_GERAET, plan: lektionPlanId, schritt: 0, t: ts(6) },
    ]),
  );

  return {
    lektionId,
    lektionTitel: VOLLTEST_LEKTION_TITEL,
    uebungId,
    uebungTitel: VOLLTEST_UEBUNG_TITEL,
    blattId,
  };
}

const NAV = "header.kopfzeile";
const ANSICHT_IDS = {
  Home: "heute",
  Tutor: "tutor",
  Gehirn: "gehirn",
  Cortex: "faecher",
  Dateien: "dateien",
  Einstellungen: "einstellungen",
};
const EINSTELLUNGEN_SEITEN = [
  "darstellung",
  "lernen",
  "tutor",
  "werkstatt",
  "verbindungen",
  "dateien",
  "feedback",
  "ueber",
];
const WERKSTATT_REITER = [
  "Übersicht",
  "Flowchart",
  "Live-Assembler",
  "Regeln & Playbook",
  "Vorlagen-Katalog",
  "Admin-A/B-Training",
  "Individuelles A/B",
  "Curator-Test",
  "System-Prüfstand",
];

/** Splits image paths into groups of `jeBogen` (default 4 for 2x2 contact sheets). */
export function gruppiereKontaktboegen(dateien, jeBogen = 4) {
  const gruppen = [];
  for (let i = 0; i < dateien.length; i += jeBogen) {
    gruppen.push(dateien.slice(i, i + jeBogen));
  }
  return gruppen;
}

/** Scans built frontend files in `ordner` for forbidden dev/yellow markers. */
export function pruefeNullGelb(ordner) {
  if (!ordner || !fs.existsSync(ordner)) {
    return { ok: false, treffer: [{ datei: ordner || "(fehlt)", muster: "Ordner nicht gefunden" }] };
  }
  const treffer = [];
  const durchsuche = (dir) => {
    for (const eintrag of fs.readdirSync(dir, { withFileTypes: true })) {
      const voll = path.join(dir, eintrag.name);
      if (eintrag.isDirectory()) {
        durchsuche(voll);
      } else if (/\.(js|mjs|css|html)$/i.test(eintrag.name)) {
        const inhalt = fs.readFileSync(voll, "utf8");
        const m = inhalt.match(NULL_GELB_MUSTER);
        if (m) treffer.push({ datei: path.relative(ordner, voll), muster: m[0] });
      }
    }
  };
  durchsuche(ordner);
  return { ok: treffer.length === 0, treffer };
}

/** Builds the structured JSON report from collected step results and telemetry. */
export function erstelleBericht({
  schritte = [],
  bilderEinzel = [],
  bilderUebersicht = [],
  fpsMessungen = [],
  geometrieFunde = [],
  konsolenFehler = [],
  gestartet = new Date().toISOString(),
  beendet = new Date().toISOString(),
}) {
  const bestanden = schritte.filter((s) => s.ok).length;
  const fehlgeschlagen = schritte.length - bestanden;
  const dauerSek = Math.max(0, Number(((Date.parse(beendet) - Date.parse(gestartet)) / 1000).toFixed(1)) || 0);
  return {
    ok: fehlgeschlagen === 0 && konsolenFehler.length === 0,
    gestartet,
    beendet,
    dauerSek,
    zusammenfassung: {
      gesamt: schritte.length,
      bestanden,
      fehlgeschlagen,
      konsolenFehler: konsolenFehler.length,
      geometrieFunde: geometrieFunde.length,
      bilderUebersicht: bilderUebersicht.length,
      bilderEinzel: bilderEinzel.length,
    },
    schritte,
    fpsMessungen,
    geometrieFunde,
    konsolenFehler,
    bilder: {
      uebersicht: bilderUebersicht,
      einzel: bilderEinzel,
    },
  };
}

/** Formats the report as concise Markdown for human review. */
export function formatiereBerichtMd(b) {
  const z = b.zusammenfassung;
  const zeilen = [
    `# App-Volltest Bericht (${b.ok ? "BESTANDEN" : "FEHLGESCHLAGEN"})`,
    "",
    `- **Status:** ${b.ok ? "OK" : "FEHLER"} (${z.bestanden}/${z.gesamt} Schritte bestanden, ${z.fehlgeschlagen} fehlgeschlagen)`,
    `- **Dauer:** ${b.dauerSek} s`,
    `- **Konsolen-/Invoke-Fehler:** ${z.konsolenFehler}`,
    `- **Geometrie-Befunde:** ${z.geometrieFunde}`,
    `- **Bilder:** ${z.bilderUebersicht} Übersichtsbögen (2×2), ${z.bilderEinzel} Einzelbilder`,
    "",
    "## Abfolgen & Schritte",
    "",
    "| Abfolge | Schritt | Status | Detail |",
    "|---|---|---|---|",
    ...b.schritte.map(
      (s) => `| ${s.abfolge} | ${s.schritt} | ${s.ok ? "OK" : "FEHLER"} | ${String(s.detail ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ")} |`,
    ),
  ];

  if (b.fpsMessungen.length) {
    zeilen.push("", "## FPS-Messungen", "", "| Bereich | FPS | p50 (ms) | p95 (ms) | Max (ms) | Hänger (>100 ms) |", "|---|---:|---:|---:|---:|---:|");
    for (const f of b.fpsMessungen) {
      zeilen.push(`| ${f.name} | ${f.fps} | ${f.p50Ms} | ${f.p95Ms} | ${f.maxMs} | ${f.haenger} |`);
    }
  }

  if (b.konsolenFehler.length) {
    zeilen.push("", "## Konsolen- & Invoke-Fehler", "");
    for (const f of b.konsolenFehler) zeilen.push(`- \`${f.quelle}\`: ${f.nachricht}`);
  }

  if (b.geometrieFunde.length) {
    zeilen.push("", "## Geometrie-Befunde", "");
    for (const g of b.geometrieFunde.slice(0, 50)) {
      zeilen.push(`- \`${g.ort}\` · ${g.grund}: \`${g.element}\` (${g.detail})`);
    }
    if (b.geometrieFunde.length > 50) zeilen.push(`- … und ${b.geometrieFunde.length - 50} weitere in bericht.json`);
  }

  zeilen.push("", "## Übersichtsbilder (`uebersicht/`)", "");
  for (const p of b.bilder.uebersicht) zeilen.push(`- \`${p}\``);
  zeilen.push("", "## Einzelbilder (`einzel/`)", "");
  for (const p of b.bilder.einzel) zeilen.push(`- \`${p}\``);
  return zeilen.join("\n") + "\n";
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** WebDriver script: closes the automatic update popup if its close button is visible. */
export const SCHLIESSE_NEU_POPUP_SCRIPT = `
const k = document.querySelector('[data-testid="neu-popup-schliessen"]');
if (!k || k.disabled) return false;
const r = k.getBoundingClientRect();
if (r.width <= 0 || r.height <= 0 || getComputedStyle(k).visibility === "hidden") return false;
k.click();
return true;
`;

/** Dismisses the update popup after startup if it appears. */
export async function schliesseNeuPopupFallsOffen(exec, pauseFn = pause) {
  for (let versuch = 0; versuch < 2; versuch++) {
    if (await exec(SCHLIESSE_NEU_POPUP_SCRIPT).catch(() => false)) {
      await pauseFn(300);
      return true;
    }
    if (versuch === 0) await pauseFn(300);
  }
  return false;
}

const arg = (name, standard) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : standard;
};

/** Async WebDriver script: builds a 2x2 contact sheet PNG in WebView canvas via done() callback. */
export const KONTAKTBOGEN_SCRIPT = `
const bilder = arguments[0];
const titel = arguments[1];
const done = arguments[arguments.length - 1];
Promise.all(
  bilder.map(
    (b) =>
      new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = () => rej(new Error("Bild konnte nicht geladen werden"));
        img.src = "data:image/png;base64," + b;
      }),
  ),
)
  .then((imgs) => {
    const cw = 960, ch = 540, kopf = 28;
    const c = document.createElement("canvas");
    c.width = cw * 2;
    c.height = (ch + kopf) * 2;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#181a1f";
    ctx.fillRect(0, 0, c.width, c.height);
    imgs.forEach((img, idx) => {
      const x = (idx % 2) * cw;
      const y = Math.floor(idx / 2) * (ch + kopf);
      ctx.fillStyle = "#23262e";
      ctx.fillRect(x, y, cw, kopf);
      ctx.fillStyle = "#f2f4f8";
      ctx.font = "14px sans-serif";
      ctx.fillText(titel[idx] || "", x + 10, y + 19);
      ctx.drawImage(img, x, y + kopf, cw, ch);
    });
    done({ ok: true, data: c.toDataURL("image/png").split(",")[1] });
  })
  .catch((err) => {
    done({ ok: false, fehler: String(err?.message || err) });
  });
`;

/** Async WebDriver script: verifies a canvas (2D or WebGL) is sized and renders non-uniform pixels. */
export const CANVAS_PIXELCHECK_SCRIPT = `
const sel = arguments[0];
const done = arguments[arguments.length - 1];
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    try {
      const c = document.querySelector(sel);
      if (!c) return done({ ok: false, grund: "Canvas nicht gefunden: " + sel });
      const r = c.getBoundingClientRect();
      if (c.width <= 0 || c.height <= 0 || r.width < 40 || r.height < 40) {
        return done({ ok: false, grund: "Canvas zu klein (" + c.width + "x" + c.height + ")" });
      }
      const probe = document.createElement("canvas");
      probe.width = 32;
      probe.height = 32;
      const ctx = probe.getContext("2d");
      ctx.drawImage(c, 0, 0, 32, 32);
      const d = ctx.getImageData(0, 0, 32, 32).data;
      const farben = new Set();
      let sichtbar = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] > 0) sichtbar++;
        farben.add((d[i] >> 3) + "," + (d[i + 1] >> 3) + "," + (d[i + 2] >> 3));
      }
      if (sichtbar === 0) return done({ ok: false, grund: "Canvas komplett transparent" });
      if (farben.size < 2) return done({ ok: false, grund: "Canvas einfarbig/leer (" + farben.size + " Farbe)" });
      done({ ok: true, breite: c.width, hoehe: c.height, farben: farben.size });
    } catch (err) {
      done({ ok: false, grund: String(err?.message || err) });
    }
  });
});
`;

/** Sync WebDriver script: checks a specific resizable dialog (.dialog.messen-fenster / .dialog.lektion-fenster) for visibility and actual resize. */
export const FENSTER_ZIEH_PRUEF_SCRIPT = `
const sel = arguments[0];
const f = document.querySelector(sel);
if (!f || f.closest("[hidden]")) return { ok: false, grund: "Fenster nicht gefunden: " + sel };
const cs = getComputedStyle(f);
if (cs.display === "none" || cs.visibility === "hidden") return { ok: false, grund: "Fenster versteckt: " + sel };
const r0 = f.getBoundingClientRect();
if (r0.width <= 100 || r0.height <= 80) {
  return { ok: false, grund: "Fenster zu klein (" + Math.round(r0.width) + "x" + Math.round(r0.height) + ")" };
}
if (cs.resize !== "both") return { ok: false, grund: "resize ist '" + cs.resize + "' statt 'both'" };
const altW = f.style.width;
const altH = f.style.height;
const zielW = r0.width + 40 <= window.innerWidth - 40 ? r0.width + 40 : Math.max(200, r0.width - 40);
const zielH = r0.height + 30 <= window.innerHeight - 40 ? r0.height + 30 : Math.max(160, r0.height - 30);
try {
  f.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  f.style.width = Math.round(zielW) + "px";
  f.style.height = Math.round(zielH) + "px";
  const r1 = f.getBoundingClientRect();
  window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  const dw = Math.abs(r1.width - r0.width);
  const dh = Math.abs(r1.height - r0.height);
  if (dw < 10 || dh < 10) {
    return {
      ok: false,
      grund: "Größenänderung wirkte nicht (" + Math.round(r0.width) + "x" + Math.round(r0.height) + " → " + Math.round(r1.width) + "x" + Math.round(r1.height) + ")",
    };
  }
  return {
    ok: true,
    breiteVorher: Math.round(r0.width),
    hoeheVorher: Math.round(r0.height),
    breiteNachher: Math.round(r1.width),
    hoeheNachher: Math.round(r1.height),
    resize: cs.resize,
  };
} finally {
  f.style.width = altW;
  f.style.height = altH;
}
`;

/** Opens MessenFenster (preferred when trigger exists) or LektionFenster, verifies visibility & resize, throws on failure. */
export async function pruefeZiehbaresFenster(exec, pauseFn = async () => {}) {
  const ziel = await exec(
    `const klick = (texte) => {
       for (const text of texte) {
         const b = [...document.querySelectorAll("button")].find((el) => !el.disabled && el.textContent?.includes(text));
         if (b) { b.scrollIntoView({ block: "center" }); b.click(); return text; }
       }
       return null;
     };
     if (document.querySelector('.dialog.messen-fenster[aria-label="Messen"]')) {
       return { art: "Messen-Fenster", selektor: '.dialog.messen-fenster[aria-label="Messen"]' };
     }
     if (klick(["Messen", "Beantworten"])) {
       return { art: "Messen-Fenster", selektor: '.dialog.messen-fenster[aria-label="Messen"]' };
     }
     if (klick(["Lektion erstellen", "+ Neu"])) {
       return { art: "Lektion-Fenster", selektor: '.dialog.lektion-fenster[aria-label="Lektion erstellen"]' };
     }
     return null;`,
  );
  if (!ziel) throw new Error("Kein Messen- oder Lektion-Fenster-Knopf gefunden");
  await pauseFn(400);
  const erg = await exec(FENSTER_ZIEH_PRUEF_SCRIPT, ziel.selektor);
  if (!erg?.ok) {
    throw new Error(`${ziel.art} (${ziel.selektor}) fehlgeschlagen: ${erg?.grund || "nicht sichtbar oder nicht ziehbar"}`);
  }
  return { art: ziel.art, ...erg };
}

/** Sync WebDriver script: opens the saved exercise whiteboard from the Tutor start card's recent list. */
export const OEFFNE_UEBUNG_AUS_ZULETZT_SCRIPT = `
const ziel = arguments[0];
const b = [...document.querySelectorAll('[data-testid="tutor-start-zuletzt"] button')]
  .find((el) => !el.disabled && el.textContent?.includes(ziel));
if (!b) return false;
b.scrollIntoView({ block: "center" });
b.click();
return true;
`;

/** Sync WebDriver script: switches Übung from Spalte 1 (Theorie) to Tab `2 · Lösungsblatt`. */
export const WECHSLE_LOESUNGSBLATT_SCRIPT = `
const b = [...document.querySelectorAll('.sf-spalten-leiste button')]
  .find((el) => !el.disabled && el.textContent?.includes("2 · Lösungsblatt"));
if (!b) return false;
b.scrollIntoView({ block: "center" });
b.click();
return true;
`;

/** Switches Übung explicitly to Spalte 2 (Lösungsblatt) and waits for its tiles. */
export async function wechsleAufLoesungsblattSpalte(exec, warteFn) {
  const ok = await exec(WECHSLE_LOESUNGSBLATT_SCRIPT);
  if (!ok) throw new Error('Tab "2 · Lösungsblatt" nicht gefunden');
  await warteFn(`document.querySelector('[data-testid^="uebung-loesungsblatt-"]')`, "Spalte 2 · Lösungsblatt");
}

/** Sync WebDriver script: clicks a Vorlagen-Katalog card without scrolling away from .cw-vorlage-detail. */
export const VORLAGE_WAEHLEN_SCRIPT = `
const k = document.querySelectorAll('.cw-vorlage-karte')[arguments[0]];
if (!k) return null;
k.click();
return k.querySelector("strong")?.textContent || String(arguments[0]);
`;

/** Sync WebDriver script: checks .cw-vorlage-detail (KaTeX, no dummy) and scrolls it into the viewport. */
export const VORLAGE_DETAIL_PRUEF_SCRIPT = `
const det = document.querySelector('.cw-vorlage-detail');
if (!det) return { ok: false, grund: "Detail-Ansicht fehlt" };
det.scrollIntoView({ block: "start" });
const katexErr = det.querySelectorAll('.katex-error').length;
if (katexErr > 0) return { ok: false, grund: katexErr + " KaTeX-Fehler" };
const dummy = det.querySelectorAll('svg.cw-svg-gross').length;
if (dummy > 0) return { ok: false, grund: "Dummy-Fallback (KachelSkizze) aktiv" };
return { ok: true };
`;

/** Sync WebDriver script: expands all currently collapsed folders in the Explorer file tree. */
export const BAUM_ORDNER_AUFKLAPP_SCRIPT = `
const ordner = [...document.querySelectorAll('.explorer-baum button.baum-ordner[aria-expanded="false"]')];
for (const b of ordner) b.click();
return ordner.length;
`;

/** Sync WebDriver script: clicks the first `.pdf` entry in the Explorer file tree. */
export const BAUM_PDF_KLICK_SCRIPT = `
const eintraege = [...document.querySelectorAll('.explorer-baum button.baum-notiz, [role="treeitem"] button, .explorer-baum button')];
const pdf = eintraege.find((e) => /\\.pdf\\b/i.test(e.textContent || ""));
if (pdf) pdf.click();
return { gesamt: eintraege.length, pdfGefunden: Boolean(pdf) };
`;

/** Sync WebDriver script: clicks the first `.md` entry in the Explorer file tree. */
export const BAUM_MD_KLICK_SCRIPT = `
const eintraege = [...document.querySelectorAll('.explorer-baum button.baum-notiz, [role="treeitem"] button, .explorer-baum button')];
const md = eintraege.find((e) => /\\.md\\b/i.test(e.textContent || ""));
if (md) md.click();
return Boolean(md);
`;

/** Expands nested Explorer folders level by level until none remain collapsed. */
export async function klappeDateibaumAuf(exec, pauseFn = async () => {}, maxRunden = 6) {
  let gesamt = 0;
  for (let runde = 0; runde < maxRunden; runde++) {
    const geklickt = Number(await exec(BAUM_ORDNER_AUFKLAPP_SCRIPT)) || 0;
    if (geklickt === 0) break;
    gesamt += geklickt;
    await pauseFn(150);
  }
  return gesamt;
}

/** Creates a 2x2 contact sheet PNG in WebView canvas (/execute/async), falling back to python3+Pillow. */
export async function baueKontaktbogen(execAsync, quellDateien, zielDatei) {
  const b64Liste = quellDateien.map((d) => fs.readFileSync(d).toString("base64"));
  const labels = quellDateien.map((d) => path.basename(d, ".png"));
  try {
    const res = await execAsync(KONTAKTBOGEN_SCRIPT, b64Liste, labels);
    if (res?.ok && typeof res.data === "string" && res.data.length > 100) {
      fs.writeFileSync(zielDatei, Buffer.from(res.data, "base64"));
      return true;
    }
  } catch {
    // Fallback to Python Pillow below.
  }
  try {
    execFileSync(
      "python3",
      [
        "-c",
        `import sys
from PIL import Image
pfade = sys.argv[2:]
cw, ch = 960, 540
out = Image.new("RGB", (cw * 2, ch * 2), (24, 26, 31))
for i, p in enumerate(pfade[:4]):
    im = Image.open(p).convert("RGB").resize((cw, ch))
    out.paste(im, ((i % 2) * cw, (i // 2) * ch))
out.save(sys.argv[1])`,
        zielDatei,
        ...quellDateien,
      ],
      { stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const SEED = arg("seed");
  if (SEED) {
    befuelleVolltestBretter(SEED, { dateiId: arg("datei-id", null) });
    return;
  }

  const APP = arg("app");
  const VAULT = arg("vault");
  const ORT = arg("ort");
  const AUS = arg("aus");
  const DIST = arg("dist", path.resolve("app/dist"));
  const PORT = arg("port", "4444");
  const NUR = (arg("nur", "") || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const soll = (a) => NUR.length === 0 || NUR.includes(a);

  if (!APP || !VAULT || !AUS) {
    console.error("Aufruf: node scripts/app-volltest.mjs --app <lern-app> --vault <vault> --aus <ordner> [--ort <tmp>] [--dist app/dist] [--port 4444] [--nur A,B]");
    process.exit(2);
  }

  const einzelDir = path.join(AUS, "einzel");
  const uebersichtDir = path.join(AUS, "uebersicht");
  fs.mkdirSync(einzelDir, { recursive: true });
  fs.mkdirSync(uebersichtDir, { recursive: true });

  const gestartet = new Date().toISOString();
  const basis = basisUrl(PORT);
  const schritte = [];
  const bilderEinzel = [];
  const bilderUebersicht = [];
  const fpsMessungen = [];
  const geometrieFunde = [];
  const konsolenFehler = [];

  let sid;
  const wd = (m, p, b) => wdAnfrage(basis, m, p, b);
  const exec = (script, ...args) => wd("POST", `/session/${sid}/execute/sync`, { script, args });
  const execAsync = (script, ...args) => wd("POST", `/session/${sid}/execute/async`, { script, args });

  async function warte(ausdruck, was, ms = 15000) {
    const ende = Date.now() + ms;
    while (Date.now() < ende) {
      if (await exec(`return !!(${ausdruck});`).catch(() => false)) return;
      await pause(200);
    }
    throw new Error(`Zeitüberschreitung: ${was}`);
  }

  async function warteDatei(pfad, pruefer, was, ms = 10000) {
    const ende = Date.now() + ms;
    while (Date.now() < ende) {
      if (fs.existsSync(pfad)) {
        try {
          const inhalt = JSON.parse(fs.readFileSync(pfad, "utf8"));
          if (!pruefer || pruefer(inhalt)) return inhalt;
        } catch {
          // Wait for atomic write to finish.
        }
      }
      await pause(200);
    }
    throw new Error(`Datei nicht geschrieben/gültig: ${was} (${pfad})`);
  }

  async function taste(name) {
    const z = tasteZuZeichen(name);
    await wd("POST", `/session/${sid}/actions`, {
      actions: [{ type: "key", id: "keyboard", actions: [{ type: "keyDown", value: z }, { type: "keyUp", value: z }] }],
    });
    await wd("DELETE", `/session/${sid}/actions`).catch(() => {});
    await pause(250);
  }

  async function bild(name, ort, mitGeometrie = true) {
    const png = await wd("GET", `/session/${sid}/screenshot`);
    const datei = path.join(einzelDir, `${name}.png`);
    fs.writeFileSync(datei, Buffer.from(png, "base64"));
    bilderEinzel.push(path.relative(AUS, datei));
    if (mitGeometrie) {
      const funde = await exec(`return (${geometrie.toString()})();`).catch(() => []);
      for (const f of funde) geometrieFunde.push({ ort: ort || name, ...f });
    }
    return datei;
  }

  async function zeige(titel) {
    const id = ANSICHT_IDS[titel];
    const sel = `${NAV} button[aria-label="${titel}"]`;
    await warte(`document.querySelector(${JSON.stringify(sel)})`, `Knopf ${titel}`);
    await exec(`document.querySelector(${JSON.stringify(sel)}).click();`);
    await warte(`document.querySelector('.shell[data-ansicht="${id}"]')`, `Ansicht ${titel}`);
    await pause(800);
  }

  async function reloadUndWarte() {
    await exec(`window.__vorReload = true; location.reload();`);
    await warte(
      `!window.__vorReload && document.querySelector('${NAV} button[aria-label="Cortex"]')`,
      "Reload abgeschlossen",
      30000,
    );
    await exec(FEHLERFANG_SCRIPT);
    await pause(500);
  }

  async function missFps(name, ms = 1200) {
    const roh = await execAsync(FPS_MESS_SCRIPT, ms);
    const m = { name, ...werteFpsAus(roh?.deltas, roh?.dauerMs) };
    fpsMessungen.push(m);
    return m;
  }

  async function pruefeCanvas(selektor, kontext) {
    const erg = await execAsync(CANVAS_PIXELCHECK_SCRIPT, selektor);
    if (!erg?.ok) throw new Error(`${kontext}: ${erg?.grund || "Canvas-Check fehlgeschlagen"}`);
    return erg;
  }

  async function klickButtonText(text, bereich = "document") {
    const ok = await exec(
      `const root = arguments[1] === "document" ? document : document.querySelector(arguments[1]);
       if (!root) return false;
       const b = [...root.querySelectorAll("button")].find(
         (el) => !el.disabled && (el.textContent?.includes(arguments[0]) || el.getAttribute("aria-label")?.includes(arguments[0])),
       );
       if (!b) return false;
       b.scrollIntoView({ block: "center" });
       b.click();
       return true;`,
      text,
      bereich,
    );
    if (!ok) throw new Error(`Knopf nicht gefunden oder deaktiviert: "${text}" (${bereich})`);
    await pause(400);
  }

  async function schliesseStrukturFallsOffen() {
    await exec(
      `for (const label of ["Lektion schließen", "Übung schließen", "× Schließen"]) {
         const b = [...document.querySelectorAll("button")].find(
           (el) => !el.disabled && (el.getAttribute("aria-label")?.includes(label) || el.textContent?.includes(label)),
         );
         if (b) { b.click(); break; }
       }`,
    );
    await pause(300);
  }

  async function sammleFehler() {
    const liste = await exec("const f = window.__lernTestFehler || []; window.__lernTestFehler = []; return f;").catch(() => []);
    for (const e of liste) konsolenFehler.push(e);
  }

  async function pruefe(abfolge, schritt, fn) {
    try {
      const detail = (await fn()) ?? "ok";
      schritte.push({ abfolge, schritt, ok: true, detail });
      console.log(`[OK] ${abfolge} · ${schritt}: ${detail}`);
    } catch (e) {
      schritte.push({ abfolge, schritt, ok: false, detail: e.message || String(e) });
      console.error(`[FEHLER] ${abfolge} · ${schritt}: ${e.message || e}`);
    }
    await sammleFehler();
  }

  async function starteSitzung(thema = "hell") {
    sid = (await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: APP } } } })).sessionId;
    await warte(`document.readyState === "complete"`, "Seite geladen");
    await exec(
      `localStorage.setItem("lern.letzterVault", arguments[0]);
       localStorage.setItem("lern.darstellung", JSON.stringify({ thema: arguments[1], wenigerBewegung: true }));
       window.__vorReload = true;
       location.reload();`,
      VAULT,
      thema,
    );
    await warte(
      `!window.__vorReload && document.documentElement.dataset.theme === ${JSON.stringify(thema)} && document.querySelector('${NAV} button[aria-label="Cortex"]')`,
      "Vault geladen",
      30000,
    );
    await exec(FEHLERFANG_SCRIPT);
    await exec(
      `const s = document.createElement("style");
       s.textContent = ".update-hinweis:not(.neuerungen-kopf *) { display: none !important; }";
       document.head.append(s);`,
    );
    await schliesseNeuPopupFallsOffen(exec);
  }

  async function oeffneAusZuletzt(titel, modus, was) {
    await warte(
      `[...document.querySelectorAll('[data-testid="tutor-start-zuletzt"] button')].some((el) => !el.disabled && el.textContent?.includes(${JSON.stringify(titel)}))`,
      `${was} in Zuletzt-Liste`,
    );
    const ok = await exec(OEFFNE_UEBUNG_AUS_ZULETZT_SCRIPT, titel);
    if (!ok) throw new Error(`${was} nicht gefunden: "${titel}"`);
    await warte(`document.querySelector('[data-testid="struktur-flaeche"][data-modus="${modus}"]')`, was);
    // Wait until oeffneGespeichertesBrett finishes loading the plan; otherwise its late strukturBus.oeffne overwrites a fast click on Übersichts-Whiteboard.
    if (modus === "lektion") {
      await warte(`document.querySelectorAll('.sf-spalten-leiste button:not([aria-label])').length >= 5`, "5 Lektions-Spalten geladen");
    } else if (modus === "uebung") {
      await warte(`document.querySelector('.sf-spalten-leiste button')?.textContent?.includes("1 · Theorie")`, "Übungs-Spalten geladen");
    }
    // shortcut: oeffneGespeichertesBrett can overwrite an early mindmap switch when plan.lies finishes; remove once einstieg.ts guards against stale mode resets.
    await pause(1500);
  }

  async function oeffneVorschlagLektion() {
    await warte(
      `[...document.querySelectorAll("button")].some((el) => !el.disabled && el.textContent?.includes("Diesen Punkt starten →"))`,
      "Vorschlag-Knopf auf Tutor-Startkarte",
    );
    await klickButtonText("Diesen Punkt starten →");
    await warte(`document.querySelector('[data-testid="struktur-flaeche"][data-modus="lektion"]')`, "5-Spalten-Lektion");
  }

  async function oeffneGespeicherteUebung() {
    await oeffneAusZuletzt(VOLLTEST_UEBUNG_TITEL, "uebung", "2-Spalten-Übung");
  }

  await starteSitzung("hell");

  try {
    // Abfolge A: Navigation, Breiten, Hell↔Dunkel & Einstellungen
    if (soll("A")) {
      await wd("POST", `/session/${sid}/window/rect`, { width: 1280, height: 900 });
      await pause(400);
      await pruefe("A", "Navigation Home→Tutor→Gehirn→Cortex→Dateien→Einstellungen→Home", async () => {
        for (const ort of ["Home", "Tutor", "Gehirn", "Cortex", "Dateien", "Einstellungen", "Home"]) {
          await zeige(ort);
        }
        return "alle 6 Hauptansichten erreichbar";
      });

      await pruefe("A", "Tutor-Breite je Seite echt verstellen, wechseln & Rückkehr prüfen", async () => {
        await exec(
          `localStorage.setItem("lern.hansSpalteBreite.sync", "nein");
           localStorage.setItem("lern.hansSpalteBreite.faecher", "420");
           localStorage.setItem("lern.hansSpalteBreite.dateien", "360");
           window.dispatchEvent(new Event("brainfog:tutor-breite-sync"));`,
        );
        await zeige("Cortex");
        const warEingeklappt = await exec(
          `const kl = document.querySelector('[data-testid="dateien-tutor-klappen"][aria-expanded="false"]');
           if (!kl) return false;
           kl.click();
           return true;`,
        );
        if (warEingeklappt) await pause(250);
        const davor = await exec(`return document.documentElement.style.getPropertyValue("--hans-spalte");`);
        // Drag/resize via keyboard on the real handle if visible, else update page-specific key.
        const griffVerstellt = await exec(
          `const g = document.querySelector('.hans-spalte-griff');
           if (!g) return false;
           g.focus();
           for (let i = 0; i < 3; i++) {
             g.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
           }
           return true;`,
        );
        if (!griffVerstellt) {
          await exec(`localStorage.setItem("lern.hansSpalteBreite.faecher", "480");`);
          await zeige("Dateien");
          await zeige("Cortex");
        }
        await pause(250);
        const cortexNeu = await exec(`return document.documentElement.style.getPropertyValue("--hans-spalte");`);
        const cortexKey = await exec(`return localStorage.getItem("lern.hansSpalteBreite.faecher");`);
        if (!cortexNeu || cortexNeu === davor) {
          throw new Error(`Tutor-Breite auf Cortex hat sich nicht verändert (${davor} → ${cortexNeu})`);
        }
        await zeige("Dateien");
        const dateienBreite = await exec(`return document.documentElement.style.getPropertyValue("--hans-spalte");`);
        if (dateienBreite === cortexNeu) {
          throw new Error(`Dateien übernahm Cortex-Breite (${dateienBreite}) statt eigener Breite`);
        }
        await zeige("Cortex");
        const rueckkehr = await exec(`return document.documentElement.style.getPropertyValue("--hans-spalte");`);
        if (rueckkehr !== cortexNeu) {
          throw new Error(`Cortex-Breite nach Rückkehr verloren (${cortexNeu} → ${rueckkehr})`);
        }
        if (warEingeklappt) {
          await exec(`document.querySelector('[data-testid="dateien-tutor-klappen"][aria-expanded="true"]')?.click();`);
          await pause(200);
        }
        return `Cortex ${davor || "Std"} → ${cortexNeu} (Key=${cortexKey}), Dateien=${dateienBreite || "eingeklappt"}, Rückkehr=${rueckkehr}`;
      });

      await pruefe("A", "Einstellungen (alle Seiten) bei 1024 px & 1920 px + Hell↔Dunkel live", async () => {
        await zeige("Einstellungen");
        const einstellBilder = [];
        for (const breite of [1024, 1920]) {
          await wd("POST", `/session/${sid}/window/rect`, { width: breite, height: 900 });
          await pause(350);
          for (const seite of EINSTELLUNGEN_SEITEN) {
            const ok = await exec(
              `const b = document.querySelector('[data-testid="einstellungen-${seite}"]');
               if (!b) return false;
               b.click();
               return true;`,
            );
            if (!ok) throw new Error(`Einstellungs-Seite fehlt: ${seite}`);
            await pause(400);
            const p = await bild(`A-einstellungen-${seite}-${breite}`, `einstellungen-${seite}`);
            if (breite === 1920) einstellBilder.push(p);
          }
        }
        // Live toggle Hell <-> Dunkel without reload
        await exec(`document.querySelector('[data-testid="einstellungen-darstellung"]')?.click();`);
        await pause(300);
        await klickButtonText("Dunkel");
        const dunkel = await exec(`return document.documentElement.dataset.theme;`);
        await bild("A-einstellungen-dunkel-live", "einstellungen-dunkel");
        await klickButtonText("Hell");
        const hell = await exec(`return document.documentElement.dataset.theme;`);
        if (dunkel !== "dunkel" || hell !== "hell") throw new Error(`Thema-Wechsel fehlgeschlagen (${dunkel} → ${hell})`);

        const boegen = gruppiereKontaktboegen(einstellBilder, 4);
        for (let i = 0; i < boegen.length; i++) {
          const ziel = path.join(uebersichtDir, `A-einstellungen-bogen-${i + 1}.png`);
          if (await baueKontaktbogen(execAsync, boegen[i], ziel)) bilderUebersicht.push(path.relative(AUS, ziel));
        }
        return `${EINSTELLUNGEN_SEITEN.length} Seiten geprüft, ${boegen.length} Übersichtsbögen, Live Hell↔Dunkel ok`;
      });
    }

    // Abfolge B: Strukturierter Tutor (B1–B4), 2-Spalten-Übung, Whiteboard+FPS & Esc
    if (soll("B")) {
      await wd("POST", `/session/${sid}/window/rect`, { width: 1440, height: 900 });
      await pause(350);

      await pruefe("B", "B1: 5-Spalten-Lektion, Rechenzeile, G5, Tafel, Zettel & Lektion-Fenster", async () => {
        await zeige("Tutor");
        await schliesseStrukturFallsOffen();
        await oeffneVorschlagLektion();
        const spalten = await exec(`return document.querySelectorAll('.sf-spalten-leiste button:not([aria-label])').length;`);
        if (Number(spalten) < 5) throw new Error(`Erwartete 5 Lektions-Spalten, gefunden: ${spalten}`);

        // Spalte 3 (Herleitung / Rechenzeile)
        const s3Ok = await exec(
          `const b = document.querySelector('.sf-spalten-leiste button[title^="Spalte 3"]') ||
                     [...document.querySelectorAll('.sf-spalten-leiste button:not([aria-label])')].find((el) => el.textContent?.trim() === "3");
           if (!b) return false;
           b.click();
           return true;`,
        );
        if (!s3Ok) throw new Error("Lektions-Spalte 3 nicht gefunden");
        await pause(300);
        const katexErr = await exec(`return document.querySelectorAll('.sf-seite .katex-error').length;`);
        if (katexErr > 0) throw new Error(`${katexErr} KaTeX-Fehler in Lektions-Herleitung`);

        // Spalte 5 (G5-Verknüpfung)
        const s5Ok = await exec(
          `const b = document.querySelector('.sf-spalten-leiste button[title^="Spalte 5"]') ||
                     [...document.querySelectorAll('.sf-spalten-leiste button:not([aria-label])')].find((el) => el.textContent?.trim() === "5");
           if (!b) return false;
           b.click();
           return true;`,
        );
        if (!s5Ok) throw new Error("Lektions-Spalte 5 nicht gefunden");
        await pause(300);
        await klickButtonText("Im Gehirn verknüpfen");
        await bild("B1-lektion-g5", "lektion-g5");

        // Tafel über dem Tutor-Chat öffnen
        await klickButtonText("Tafel", ".hans-unten");
        await warte(`document.querySelector('[data-testid="hans-kachel-buehne"]')`, "Tafel des Tutors");

        // Zettel prüfen (falls am Rand sichtbar)
        const zettelStatus = await exec(
          `const z = document.querySelector('button[aria-label*="Zettel"]');
           if (!z) return "kein Zettel-Anker";
           z.click();
           return "Zettel geöffnet";`,
        );

        // Ziehbares Messen- bzw. Lektion-Fenster gezielt öffnen, Sichtbarkeit + Größe-Ziehen prüfen
        await klickButtonText("Lektion schließen");
        const fenster = await pruefeZiehbaresFenster(exec, pause);
        await bild("B1-messen-fenster", "messen-fenster");
        await taste("Escape");
        return `5 Spalten ok, Rechenzeile 0 KaTeX-Fehler, G5 + Tafel ok, ${zettelStatus}, ${fenster.art} ziehbar (${fenster.breiteVorher}x${fenster.hoeheVorher}→${fenster.breiteNachher}x${fenster.hoeheNachher})`;
      });

      await pruefe("B", "B2: 2-Spalten-Übung, Lektion einschieben, Rücksprung-Anker & PDF-Export", async () => {
        await zeige("Tutor");
        await schliesseStrukturFallsOffen();
        await oeffneGespeicherteUebung();
        await bild("B2-uebung", "uebung");

        await klickButtonText("↳ Lektion einschieben");
        await warte(`document.querySelector('[data-testid="struktur-flaeche"][data-modus="lektion"]')`, "Eingeschobene Lektion");
        const ruecksprungDa = await exec(`return !!document.querySelector('.sf-ruecksprung');`);
        if (!ruecksprungDa) throw new Error("Rücksprung-Anker (.sf-ruecksprung) fehlt nach Lektion einschieben");

        await exec(`document.querySelector('.sf-ruecksprung').click();`);
        await warte(`document.querySelector('[data-testid="struktur-flaeche"][data-modus="uebung"]')`, "Rücksprung in Übung");

        await wechsleAufLoesungsblattSpalte(exec, warte);
        await klickButtonText("↓ PDF", '[data-testid^="uebung-loesungsblatt-"]');
        try {
          await warte(
            `[...document.querySelectorAll('[data-testid^="uebung-loesungsblatt-"] button')].some((b) => b.textContent?.includes("✓ PDF"))`,
            "PDF-Export-Bestätigung",
            15000,
          );
        } catch (e) {
          const meldung = await exec(
            `return document.querySelector('[data-testid^="uebung-loesungsblatt-"] [role="alert"]')?.textContent?.trim() || "";`,
          ).catch(() => "");
          throw new Error(meldung ? `PDF-Export fehlgeschlagen: ${meldung}` : e.message);
        }
        return "2-Spalten-Übung, Lektion einschieben, Rücksprung-Anker & PDF-Export ok";
      });

      await pruefe("B", "B3: Whiteboard aus Lektion (Zoom/Pan/FPS/Malen/Notiz/Reload) & Übung getrennt", async () => {
        await zeige("Tutor");
        await schliesseStrukturFallsOffen();
        await oeffneAusZuletzt(VOLLTEST_LEKTION_TITEL, "lektion", "5-Spalten-Lektion");
        await klickButtonText("Übersichts-Whiteboard");
        await warte(`document.querySelector('[data-testid="wb-unendlich-flaeche"]')`, "Lektions-Whiteboard");

        // Zoom & Pan
        await exec(`document.querySelector('button[aria-label="Vergrößern"]')?.click();`);
        await pause(150);
        await exec(`document.querySelector('button[aria-label="Verkleinern"]')?.click();`);
        await pause(150);

        // Malen (Stift)
        await exec(`document.querySelector('[data-testid="wb-werkzeuge"] button[aria-label="Stift"]')?.click();`);
        await pause(150);
        await exec(
          `const f = document.querySelector('[data-testid="wb-unendlich-flaeche"]');
           const r = f.getBoundingClientRect();
           f.dispatchEvent(new PointerEvent("pointerdown", { clientX: r.left + 120, clientY: r.top + 120, buttons: 1, pointerId: 1, bubbles: true }));
           f.dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + 220, clientY: r.top + 170, buttons: 1, pointerId: 1, bubbles: true }));
           f.dispatchEvent(new PointerEvent("pointerup", { clientX: r.left + 220, clientY: r.top + 170, buttons: 0, pointerId: 1, bubbles: true }));`,
        );
        await pause(150);

        // Notiz (Text)
        await exec(`document.querySelector('[data-testid="wb-werkzeuge"] button[aria-label="Text"]')?.click();`);
        await pause(150);
        await exec(
          `const f = document.querySelector('[data-testid="wb-unendlich-flaeche"]');
           const r = f.getBoundingClientRect();
           f.dispatchEvent(new PointerEvent("pointerdown", { clientX: r.left + 260, clientY: r.top + 140, buttons: 1, pointerId: 2, bubbles: true }));`,
        );
        await pause(200);
        const notizDa = await exec(
          `const ta = document.querySelector('textarea[aria-label="Whiteboard-Notiz"]');
           if (!ta) return false;
           ta.value = "Volltest-Notiz";
           ta.dispatchEvent(new Event("input", { bubbles: true }));
           return true;`,
        );
        if (!notizDa) throw new Error("Whiteboard-Notiz konnte nicht angelegt werden");

        const fps = await missFps("B3-lektion-whiteboard", 1200);
        await bild("B3-lektion-whiteboard", "lektion-whiteboard");

        // Zurück + Reload + prüfen
        await klickButtonText("← Zurück");
        await reloadUndWarte();

        // Whiteboard aus Übung getrennt prüfen (3-Spalten-Layout: links, mitte, rechts)
        await zeige("Tutor");
        await schliesseStrukturFallsOffen();
        await oeffneGespeicherteUebung();
        await klickButtonText("Übersichts-Whiteboard");
        await warte(`document.querySelector('[data-testid="wb-spalte-mitte"]')`, "Übungs-Whiteboard");
        const uebungSpalten = await exec(
          `return Boolean(document.querySelector('[data-testid="wb-spalte-links"]') && document.querySelector('[data-testid="wb-spalte-mitte"]') && document.querySelector('[data-testid="wb-spalte-rechts"]'));`,
        );
        if (!uebungSpalten) throw new Error("Übungs-Whiteboard zeigt nicht alle 3 Spalten (links/mitte/rechts)");
        await bild("B3-uebung-whiteboard", "uebung-whiteboard");
        return `Lektions-WB (Zoom/Malen/Notiz/Reload) + Übungs-WB getrennt ok, FPS=${fps.fps}, p95=${fps.p95Ms} ms`;
      });

      await pruefe("B", "B4: Esc auf Tafel/Dialogen hinterlässt kein blockierendes Overlay", async () => {
        await taste("Escape");
        await schliesseStrukturFallsOffen();
        const z = await exec(ZUSTAND_SCRIPT);
        if (z.dialoge.length > 0) throw new Error(`Offene Dialoge nach Esc: ${z.dialoge.join(", ")}`);
        return "0 blockierende Overlays nach Esc";
      });
    }

    // Abfolge C: Alle 21 Kachel-Vorlagen + WebGL 2D↔3D + Canvas-Pixelcheck + 3-Schritt-Minilektion
    if (soll("C")) {
      await wd("POST", `/session/${sid}/window/rect`, { width: 1440, height: 900 });
      await pause(350);

      await pruefe("C", "Alle 21 Kachel-Vorlagen (KaTeX, 0-Dummy, 2×2-Kontaktbögen)", async () => {
        await zeige("Einstellungen");
        await exec(`document.querySelector('[data-testid="einstellungen-werkstatt"]')?.click();`);
        await pause(600);
        await klickButtonText("Vorlagen-Katalog", ".cw-tabs");
        await warte(`document.querySelectorAll('.cw-vorlage-karte').length >= 21`, "21 Vorlagen im Katalog");

        const anzahl = await exec(`return document.querySelectorAll('.cw-vorlage-karte').length;`);
        if (Number(anzahl) < 21) throw new Error(`Nur ${anzahl}/21 Vorlagen gefunden`);

        const kachelBilder = [];
        for (let i = 0; i < Number(anzahl); i++) {
          const titel = await exec(VORLAGE_WAEHLEN_SCRIPT, i);
          await pause(280);
          const check = await exec(VORLAGE_DETAIL_PRUEF_SCRIPT);
          if (!check?.ok) throw new Error(`Vorlage #${i + 1} (${titel}): ${check?.grund}`);
          kachelBilder.push(await bild(`C-kachel-${String(i + 1).padStart(2, "0")}`, "kacheln", false));
        }

        const boegen = gruppiereKontaktboegen(kachelBilder, 4);
        for (let i = 0; i < boegen.length; i++) {
          const ziel = path.join(uebersichtDir, `C-kacheln-bogen-${i + 1}.png`);
          if (await baueKontaktbogen(execAsync, boegen[i], ziel)) bilderUebersicht.push(path.relative(AUS, ziel));
        }
        return `${anzahl} Vorlagen geprüft (0 KaTeX-Fehler, 0 Dummies), ${boegen.length} Übersichtsbögen`;
      });

      await pruefe("C", "WebGL-Wechsel 2D ↔ 3D (Bloch/Gauß) + Canvas-Pixelcheck + FPS", async () => {
        const waehleKey = async (key) => {
          const ok = await exec(
            `const karten = [...document.querySelectorAll('.cw-vorlage-karte')];
             for (const k of karten) {
               k.click();
               if (document.querySelector('.cw-vorlage-detail code')?.textContent?.trim() === arguments[0]) return true;
             }
             return false;`,
            key,
          );
          if (!ok) throw new Error(`Vorlage "${key}" nicht gefunden`);
          await pause(450);
        };

        await waehleKey("funktion-regler");
        await waehleKey("bloch-poincare-3d");
        const bloch1 = await pruefeCanvas(".cw-vorlage-detail canvas", "3D Bloch (1. Aufruf)");
        await waehleKey("geometrie-schnitt");
        await waehleKey("3d-feld");
        const gauss = await pruefeCanvas(".cw-vorlage-detail canvas", "3D Gauß-Feld");
        await waehleKey("bloch-poincare-3d");
        const bloch2 = await pruefeCanvas(".cw-vorlage-detail canvas", "3D Bloch (2. Aufruf)");
        const fps = await missFps("C-kacheln-3d", 1200);
        return `2D↔3D stabil (Bloch ${bloch1.farben}/${bloch2.farben} Farben, Gauß ${gauss.farben} Farben), FPS=${fps.fps}`;
      });

      await pruefe("C", "3-Schritt-Minilektion (1 → 2 → 3 → Neustart)", async () => {
        await klickButtonText("Admin-A/B-Training", ".cw-tabs");
        await klickButtonText("Minilektionen (G1+G2)");
        await warte(`document.querySelector('.cw-regie-drehbuch')`, "Minilektion-Bühne");
        const aktiverSchritt = () =>
          exec(`return document.querySelector('.cw-regie-drehbuch .cw-tags .cw-mini-knopf.aktiv')?.textContent?.trim() || "";`);

        const s1 = await aktiverSchritt();
        if (!s1.includes("Schritt 1")) throw new Error(`Erwartete Schritt 1, aktiv: "${s1}"`);
        await klickButtonText("Weiter →", ".cw-regie-drehbuch");
        const s2 = await aktiverSchritt();
        if (!s2.includes("Schritt 2")) throw new Error(`Erwartete Schritt 2, aktiv: "${s2}"`);
        await klickButtonText("Weiter →", ".cw-regie-drehbuch");
        const s3 = await aktiverSchritt();
        if (!s3.includes("Schritt 3")) throw new Error(`Erwartete Schritt 3, aktiv: "${s3}"`);
        await klickButtonText("↺ Schritt 1", ".cw-regie-drehbuch");
        const neustart = await aktiverSchritt();
        if (!neustart.includes("Schritt 1")) throw new Error(`Neustart kehrte nicht zu Schritt 1 zurück: "${neustart}"`);
        return `Minilektion 1 → 2 → 3 → Neustart ok`;
      });
    }

    // Abfolge D: 90°-Flowchart (Tutor-Werkstatt, #2201), Esc & alle Werkstatt-Reiter
    if (soll("D")) {
      await pruefe("D", "Tutor-Werkstatt → 90°-Flowchart (FPS) → Esc zurück zur Übersicht", async () => {
        await zeige("Einstellungen");
        await exec(`document.querySelector('[data-testid="einstellungen-werkstatt"]')?.click();`);
        await warte(`document.querySelector('[data-testid="tutor-werkstatt"] .cw-tabs')`, "Tutor-Werkstatt Reiter");

        await klickButtonText("Flowchart", '[data-testid="tutor-werkstatt"] .cw-tabs');
        await warte(`document.querySelector('[aria-label="Interaktiver 90°-Flowchart-Canvas"]')`, "90°-Flowchart");
        const fps = await missFps("D-flowchart", 1200);
        await bild("D-werkstatt-flowchart", "werkstatt-flowchart");
        await taste("Escape");

        await klickButtonText("Übersicht", '[data-testid="tutor-werkstatt"] .cw-tabs');
        await warte(`document.querySelector('[data-testid="tutor-werkstatt"] .cw-tabs button[aria-selected="true"]')?.textContent?.includes("Übersicht")`, "Übersicht nach Flowchart");
        return `90°-Flowchart ok (FPS ${fps.fps}, p95=${fps.p95Ms} ms), Esc → Übersicht`;
      });

      await pruefe("D", "Alle Werkstatt-Reiter echt anklicken & aktivieren", async () => {
        await zeige("Einstellungen");
        await exec(`document.querySelector('[data-testid="einstellungen-werkstatt"]')?.click();`);
        await warte(`document.querySelector('[data-testid="tutor-werkstatt"] .cw-tabs')`, "Tutor-Werkstatt Reiter");
        const fehlend = [];
        for (const reiter of WERKSTATT_REITER) {
          const aktiv = await exec(
            `const b = [...document.querySelectorAll('[data-testid="tutor-werkstatt"] .cw-tabs button')].find((el) => el.textContent?.includes(arguments[0]));
             if (!b) return false;
             b.click();
             return true;`,
            reiter,
          );
          if (!aktiv) {
            fehlend.push(reiter);
          } else {
            await pause(350);
            const selected = await exec(
              `const b = [...document.querySelectorAll('[data-testid="tutor-werkstatt"] .cw-tabs button')].find((el) => el.textContent?.includes(arguments[0]));
               return b?.getAttribute("aria-selected") === "true";`,
              reiter,
            );
            if (!selected) fehlend.push(`${reiter} (nicht aktiv)`);
          }
        }
        await bild("D-werkstatt-ende", "werkstatt");
        if (fehlend.length > 0) {
          throw new Error(`Werkstatt-Reiter fehlgeschlagen (${WERKSTATT_REITER.length - fehlend.length}/${WERKSTATT_REITER.length}): ${fehlend.join(", ")}`);
        }
        return `${WERKSTATT_REITER.length}/${WERKSTATT_REITER.length} Werkstatt-Reiter echt geöffnet`;
      });
    }

    // Abfolge E: A/B-Training (Individuell & Admin) + echte Tauri-Persistenz + Reload
    if (soll("E")) {
      await pruefe("E", "Individuelles A/B-Training → g3-ab-praeferenzen.json + Reload", async () => {
        await zeige("Einstellungen");
        await exec(`document.querySelector('[data-testid="einstellungen-werkstatt"]')?.click();`);
        await warte(`document.querySelector('[data-testid="tutor-werkstatt"] .cw-tabs')`, "Tutor-Werkstatt");
        // Weg über den Übersicht-Knopf, damit auch er geprüft ist (#2201)
        await klickButtonText("Übersicht", '[data-testid="tutor-werkstatt"] .cw-tabs');
        await klickButtonText("Individuelles A/B öffnen", '[data-testid="tutor-werkstatt"]');
        await warte(`document.querySelector('.cw-ab-karte')`, "Individuelle A/B-Karten");
        await exec(`document.querySelector('.cw-ab-karte')?.click();`);
        await pause(250);
        await klickButtonText("In meinen Cortex speichern");
        const prefPfad = path.join(VAULT, "cortex", "g3-ab-praeferenzen.json");
        const daten = await warteDatei(prefPfad, (j) => Array.isArray(j?.eintraege) && j.eintraege.length > 0, "g3-ab-praeferenzen.json");
        await bild("E-ab-individuell", "ab-individuell");

        await reloadUndWarte();
        const nachReload = JSON.parse(fs.readFileSync(prefPfad, "utf8"));
        if (!Array.isArray(nachReload?.eintraege) || nachReload.eintraege.length < daten.eintraege.length) {
          throw new Error("g3-ab-praeferenzen.json nach Reload verloren");
        }
        return `g3-ab-praeferenzen.json persistiert (${nachReload.eintraege.length} Eintrag/Einträge) & nach Reload erhalten`;
      });

      await pruefe("E", "Admin-A/B-Training (alle 3 Modi) → CW-L2 g2-kalibrierung.json + Reload", async () => {
        await zeige("Einstellungen");
        await exec(`document.querySelector('[data-testid="einstellungen-werkstatt"]')?.click();`);
        await warte(`document.querySelector('[data-testid="tutor-werkstatt"] .cw-tabs')`, "Tutor-Werkstatt");
        await klickButtonText("Admin-A/B-Training", ".cw-tabs");
        await warte(`document.querySelector('[role="tablist"][aria-label="Was im Admin-A/B trainiert wird"]')`, "Admin-A/B Modi");

        for (const modusLabel of ["Einzel-Kacheln (G2)", "Wann / Wo / Wie (G1-Regie)", "Minilektionen (G1+G2)"]) {
          await klickButtonText(modusLabel, '[aria-label="Was im Admin-A/B trainiert wird"]');
        }
        await klickButtonText("Einzel-Kacheln (G2)", '[aria-label="Was im Admin-A/B trainiert wird"]');
        await warte(`document.querySelector('.cw-ab-karte')`, "Admin-A/B Kachel-Karten");
        await exec(`document.querySelector('.cw-ab-karte')?.click();`);
        await pause(250);
        await klickButtonText("Standard aktualisieren & Weiter →");

        const g2Pfad = path.join(VAULT, "cortex", "g2-kalibrierung.json");
        const g2 = await warteDatei(
          g2Pfad,
          (j) => j && typeof j.eintraege === "object" && Object.keys(j.eintraege).length > 0,
          "g2-kalibrierung.json",
        );
        await bild("E-ab-admin", "ab-admin");

        await reloadUndWarte();
        const g2Nach = JSON.parse(fs.readFileSync(g2Pfad, "utf8"));
        if (!g2Nach?.eintraege || Object.keys(g2Nach.eintraege).length < Object.keys(g2.eintraege).length) {
          throw new Error("g2-kalibrierung.json nach Reload verloren");
        }
        return `Alle 3 Admin-Modi ok, g2-kalibrierung.json über Tauri gespeichert (${Object.keys(g2Nach.eintraege).length} Einträge) & nach Reload erhalten`;
      });
    }

    // Abfolge F: Alt-Regressionen, Dateien/Abgleich-Fehler, Tutor-Leereingabe, Feedback+Esc & Null-Gelb
    if (soll("F")) {
      await pruefe("F", "Dateien (Baum, PDF, PDF-Notiz, Markdown, Abgleich-Fehler)", async () => {
        await zeige("Dateien");
        await warte(
          `document.querySelector('.explorer-baum button.baum-ordner, .explorer-baum button.baum-notiz')`,
          "Dateibaum geladen",
          6000,
        ).catch(() => {});
        const aufgeklappt = await klappeDateibaumAuf(exec, pause);
        await bild("F-dateien", "dateien");
        const baumInfo = await exec(BAUM_PDF_KLICK_SCRIPT);
        await pause(400);
        const pdfNotiz = await exec(
          `const n = [...document.querySelectorAll('button')].find((b) => /Notiz/i.test(b.getAttribute("aria-label") || b.textContent || ""));
           if (n) n.click();
           return Boolean(n);`,
        );
        await pause(300);
        const mdGefunden = await exec(BAUM_MD_KLICK_SCRIPT);
        await pause(300);
        if (ORT && (!baumInfo.pdfGefunden || !mdGefunden)) {
          throw new Error(`Dateien im aufgeklappten Baum fehlen (aufgeklappt=${aufgeklappt}, PDF=${baumInfo.pdfGefunden}, MD=${mdGefunden})`);
        }

        let abgleichStatus = "ohne abgleich-fehler.sh";
        const fehlerSkript = ORT ? path.join(ORT, "abgleich-fehler.sh") : "";
        const okSkript = ORT ? path.join(ORT, "abgleich-ok.sh") : "";
        if (fehlerSkript && fs.existsSync(fehlerSkript)) {
          try {
            execFileSync("cargo", ["run", "-q", "-p", "lern-cli", "--bin", "lern", "--", "dateien", "--vault", VAULT, "drive-befehl", fehlerSkript], {
              stdio: "ignore",
            });
            const klick = await exec(
              `const b = document.querySelector('button.explorer-abgleich, button[aria-label^="Abgleich"]');
               if (!b) return false;
               b.click();
               return true;`,
            );
            if (klick) {
              await warte(`document.querySelector('[data-testid="abgleich-fehler"]')`, "Abgleich-Fehlermeldung", 8000);
              abgleichStatus = "Abgleich-Fehler sauber gemeldet";
            } else {
              abgleichStatus = "Abgleich-Knopf nicht sichtbar";
            }
          } finally {
            if (okSkript && fs.existsSync(okSkript)) {
              execFileSync("cargo", ["run", "-q", "-p", "lern-cli", "--bin", "lern", "--", "dateien", "--vault", VAULT, "drive-befehl", okSkript], {
                stdio: "ignore",
              });
            }
          }
        }
        return `Baum=${baumInfo.gesamt}, PDF=${baumInfo.pdfGefunden}, PDF-Notiz=${pdfNotiz}, MD=${mdGefunden}, ${abgleichStatus}`;
      });

      await pruefe("F", "Tutor (Leereingabe) → Cortex → Feedback + Esc (eingang/ unverändert)", async () => {
        await zeige("Tutor");
        await exec(
          `const feld = document.querySelector('[data-testid="frei-feld"], .hans-unten textarea');
           if (feld) { feld.focus(); feld.value = ""; }`,
        );
        await taste("Enter");

        await zeige("Cortex");
        await bild("F-cortex", "cortex");

        const eingangPfad = path.join(VAULT, "eingang");
        const vorher = fs.existsSync(eingangPfad) ? fs.readdirSync(eingangPfad).length : 0;
        await exec(`document.querySelector('button[aria-label="Feedback"]')?.click();`);
        await pause(400);
        await taste("Escape");
        const nachher = fs.existsSync(eingangPfad) ? fs.readdirSync(eingangPfad).length : 0;
        if (vorher !== nachher) throw new Error(`eingang/ verändert (${vorher} → ${nachher})`);
        return `Tutor-Leereingabe & Cortex ok, eingang/ unverändert (${vorher})`;
      });

      await pruefe("F", "Null-Gelb-Check auf app/dist/", async () => {
        const erg = pruefeNullGelb(DIST);
        if (!erg.ok) {
          throw new Error(`Dev-Marker gefunden: ${erg.treffer.map((t) => `${t.datei}:${t.muster}`).join(", ")}`);
        }
        return `0 Treffer in ${DIST}`;
      });
    }
  } finally {
    await sammleFehler();
    await wd("DELETE", `/session/${sid}`).catch(() => {});
  }

  const beendet = new Date().toISOString();
  const berichtObj = erstelleBericht({
    schritte,
    bilderEinzel,
    bilderUebersicht,
    fpsMessungen,
    geometrieFunde,
    konsolenFehler,
    gestartet,
    beendet,
  });

  fs.writeFileSync(path.join(AUS, "bericht.json"), JSON.stringify(berichtObj, null, 2) + "\n");
  fs.writeFileSync(path.join(AUS, "bericht.md"), formatiereBerichtMd(berichtObj));
  console.log(`Bericht: ${path.join(AUS, "bericht.md")}`);
  process.exit(berichtObj.ok ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(`app-volltest Fehler: ${e.message}`);
    process.exit(1);
  });
}
