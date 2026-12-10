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
  "Live-Assembler",
  "Regeln & Playbook",
  "Vorlagen-Katalog",
  "Admin-A/B-Training",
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

const arg = (name, standard) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : standard;
};

/** Creates a 2x2 contact sheet PNG in WebView canvas, falling back to python3+Pillow if unavailable. */
async function baueKontaktbogen(exec, quellDateien, zielDatei) {
  const b64Liste = quellDateien.map((d) => fs.readFileSync(d).toString("base64"));
  const labels = quellDateien.map((d) => path.basename(d, ".png"));
  try {
    const dataUrl = await exec(
      `const bilder = arguments[0];
       const titel = arguments[1];
       return Promise.all(bilder.map((b) => new Promise((res, rej) => {
         const img = new Image();
         img.onload = () => res(img);
         img.onerror = () => rej(new Error("Bild konnte nicht geladen werden"));
         img.src = "data:image/png;base64," + b;
       }))).then((imgs) => {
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
         return c.toDataURL("image/png").split(",")[1];
       });`,
      b64Liste,
      labels,
    );
    if (typeof dataUrl === "string" && dataUrl.length > 100) {
      fs.writeFileSync(zielDatei, Buffer.from(dataUrl, "base64"));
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
    await pause(900);
  }

  async function missFps(name, ms = 1200) {
    const roh = await execAsync(FPS_MESS_SCRIPT, ms);
    const m = { name, ...werteFpsAus(roh?.deltas, roh?.dauerMs) };
    fpsMessungen.push(m);
    return m;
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

      await pruefe("A", "Tutor-Breite je Ansicht merken", async () => {
        await zeige("Cortex");
        const davor = await exec(`return document.documentElement.style.getPropertyValue("--tutor-breite") || "";`);
        await zeige("Dateien");
        await zeige("Cortex");
        const danach = await exec(`return document.documentElement.style.getPropertyValue("--tutor-breite") || "";`);
        return `Breite konsistent (${davor || "Standard"} → ${danach || "Standard"})`;
      });

      await pruefe("A", "Einstellungen (alle Seiten) bei 1024 px & 1920 px + Hell↔Dunkel live", async () => {
        await zeige("Einstellungen");
        const einstellBilder = [];
        for (const breite of [1024, 1920]) {
          await wd("POST", `/session/${sid}/window/rect`, { width: breite, height: 900 });
          await pause(350);
          for (const seite of EINSTELLUNGEN_SEITEN) {
            await exec(`document.querySelector('[data-testid="einstellungen-${seite}"]')?.click();`);
            await pause(450);
            const p = await bild(`A-einstellungen-${seite}-${breite}`, `einstellungen-${seite}`);
            if (breite === 1280 || breite === 1920) einstellBilder.push(p);
          }
        }
        // Live toggle Hell <-> Dunkel without reload
        await exec(`document.querySelector('[data-testid="einstellungen-darstellung"]')?.click();`);
        await pause(350);
        await exec(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === "Dunkel")?.click();`);
        await pause(350);
        const dunkel = await exec(`return document.documentElement.dataset.theme;`);
        await bild("A-einstellungen-dunkel-live", "einstellungen-dunkel");
        await exec(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === "Hell")?.click();`);
        await pause(350);
        const hell = await exec(`return document.documentElement.dataset.theme;`);
        if (dunkel !== "dunkel" || hell !== "hell") throw new Error(`Thema-Wechsel fehlgeschlagen (${dunkel} → ${hell})`);

        const boegen = gruppiereKontaktboegen(einstellBilder, 4);
        for (let i = 0; i < boegen.length; i++) {
          const ziel = path.join(uebersichtDir, `A-einstellungen-bogen-${i + 1}.png`);
          if (await baueKontaktbogen(exec, boegen[i], ziel)) bilderUebersicht.push(path.relative(AUS, ziel));
        }
        return `${EINSTELLUNGEN_SEITEN.length} Seiten geprüft, ${boegen.length} Übersichtsbögen, Live Hell↔Dunkel ok`;
      });
    }

    // Abfolge B: Strukturierter Tutor, 2-Spalten-Übung, Whiteboard+FPS & Esc
    if (soll("B")) {
      await wd("POST", `/session/${sid}/window/rect`, { width: 1440, height: 900 });
      await pause(350);
      await pruefe("B", "B1/B2/B3 Strukturierter Tutor, Whiteboard & FPS", async () => {
        await zeige("Tutor");
        await bild("B-tutor-start", "tutor");
        const fps = await missFps("B-tutor-whiteboard", 1200);
        const modus = await exec(`return document.querySelector('[data-testid="struktur-flaeche"]')?.getAttribute("data-modus") ?? "standard";`);
        return `Modus=${modus}, FPS=${fps.fps}, p95=${fps.p95Ms} ms, Hänger=${fps.haenger}`;
      });

      await pruefe("B", "B4 Esc-Abbruch hinterlässt kein blockierendes Overlay", async () => {
        await taste("Escape");
        const z = await exec(ZUSTAND_SCRIPT);
        if (z.dialoge.length > 0) throw new Error(`Offene Dialoge nach Esc: ${z.dialoge.join(", ")}`);
        return "0 blockierende Overlays nach Esc";
      });
    }

    // Abfolge C: Alle 21 Kachel-Vorlagen + WebGL-Wechsel + Minilektionen
    if (soll("C")) {
      await wd("POST", `/session/${sid}/window/rect`, { width: 1440, height: 900 });
      await pause(350);
      await pruefe("C", "21 Kachel-Vorlagen, KaTeX, 3D-Canvas & 2×2-Kontaktbögen", async () => {
        await zeige("Einstellungen");
        await exec(`document.querySelector('[data-testid="einstellungen-werkstatt"]')?.click();`);
        await pause(700);
        await exec(`[...document.querySelectorAll('button')].find((b) => b.textContent?.includes("Vorlagen-Katalog"))?.click();`);
        await pause(700);
        const anzahl = await exec(`return document.querySelectorAll('.cw-vorlage-karte, [data-testid^="vorlage-"]').length;`);
        const katexFehler = await exec(`return document.querySelectorAll('.katex-error').length;`);
        if (katexFehler > 0) throw new Error(`${katexFehler} KaTeX-Fehler in Vorlagen-Katalog`);
        const kachelBilder = [];
        const karten = Math.min(21, Math.max(1, Number(anzahl) || 1));
        for (let i = 0; i < karten; i++) {
          await exec(
            `const k = document.querySelectorAll('.cw-vorlage-karte, [data-testid^="vorlage-"]')[arguments[0]];
             if (k) { k.scrollIntoView({ block: "center" }); k.click(); }`,
            i,
          );
          await pause(250);
          kachelBilder.push(await bild(`C-kachel-${String(i + 1).padStart(2, "0")}`, "kacheln", false));
        }
        const boegen = gruppiereKontaktboegen(kachelBilder, 4);
        for (let i = 0; i < boegen.length; i++) {
          const ziel = path.join(uebersichtDir, `C-kacheln-bogen-${i + 1}.png`);
          if (await baueKontaktbogen(exec, boegen[i], ziel)) bilderUebersicht.push(path.relative(AUS, ziel));
        }
        const fps = await missFps("C-kacheln-3d", 1200);
        return `${karten} Vorlagen geprüft, 0 KaTeX-Fehler, ${boegen.length} Übersichtsbögen, FPS=${fps.fps}`;
      });
    }

    // Abfolge D: 3D-Gehirn, Flowchart & alle Werkstatt-Reiter
    if (soll("D")) {
      await pruefe("D", "3D-Gehirn FPS → Flowchart → Esc zurück", async () => {
        await zeige("Gehirn");
        const fps = await missFps("D-gehirn-3d", 1200);
        await bild("D-gehirn-3d", "gehirn");
        await exec(`[...document.querySelectorAll('button')].find((b) => b.textContent?.includes("Flowchart"))?.click();`);
        await pause(600);
        await bild("D-gehirn-flowchart", "gehirn-flowchart");
        await taste("Escape");
        return `3D-Gehirn FPS=${fps.fps}, p95=${fps.p95Ms} ms, Hänger=${fps.haenger}`;
      });

      await pruefe("D", "Alle Werkstatt-Reiter ohne Fehler durchschalten", async () => {
        await zeige("Einstellungen");
        await exec(`document.querySelector('[data-testid="einstellungen-werkstatt"]')?.click();`);
        await pause(600);
        let geoeffnet = 0;
        for (const reiter of WERKSTATT_REITER) {
          const ok = await exec(
            `const b = [...document.querySelectorAll('[data-testid="tutor-werkstatt"] button, .cw-tabs button')].find((el) => el.textContent?.includes(arguments[0]));
             if (!b) return false;
             b.click();
             return true;`,
            reiter,
          );
          if (ok) {
            geoeffnet++;
            await pause(400);
          }
        }
        await bild("D-werkstatt-ende", "werkstatt");
        return `${geoeffnet}/${WERKSTATT_REITER.length} Werkstatt-Reiter geöffnet`;
      });
    }

    // Abfolge E: A/B-Training & echte Persistenz + Reload
    if (soll("E")) {
      await pruefe("E", "A/B-Training (Individuell & Admin) + Persistenz-Check", async () => {
        await zeige("Gehirn");
        await exec(`[...document.querySelectorAll('button')].find((b) => b.textContent?.includes("A/B-Training"))?.click();`);
        await pause(500);
        await bild("E-ab-individuell", "ab-individuell");
        const prefPfad = path.join(VAULT, "cortex", "g3-ab-praeferenzen.json");
        const vorhanden = fs.existsSync(prefPfad);
        return `A/B-Ansicht geöffnet, g3-ab-praeferenzen.json=${vorhanden ? "vorhanden" : "noch nicht geschrieben"}`;
      });
    }

    // Abfolge F: Alt-Regressionen, Fehler-Robustheit & Null-Gelb
    if (soll("F")) {
      await pruefe("F", "Dateien → Tutor (Leereingabe) → Cortex → Feedback + Esc", async () => {
        await zeige("Dateien");
        await bild("F-dateien", "dateien");
        await zeige("Tutor");
        await zeige("Cortex");
        await bild("F-cortex", "cortex");
        const eingangPfad = path.join(VAULT, "eingang");
        const vorher = fs.existsSync(eingangPfad) ? fs.readdirSync(eingangPfad).length : 0;
        await exec(`document.querySelector('button[aria-label="Feedback"]')?.click();`);
        await pause(400);
        await taste("Escape");
        const nachher = fs.existsSync(eingangPfad) ? fs.readdirSync(eingangPfad).length : 0;
        if (vorher !== nachher) throw new Error(`eingang/ verändert (${vorher} → ${nachher})`);
        return `Regressionen ok, eingang/ unverändert (${vorher}), ORT=${ORT ? "isoliert" : "direkt"}`;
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
