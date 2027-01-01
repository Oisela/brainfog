#!/usr/bin/env node
// Comprehensive visual & DOM audit matrix (Karte 3242, AT-05).
// Drives the real Tauri app via W3C WebDriver (started by scripts/ui-matrix.sh):
// - Standard mode: 120 shots (72 basis + 36 canonical profiles + 12 kompakt) -> 30 2x2 contact sheets
// - --voll mode: 288 shots (8 profiles x 2 languages x 3 viewports x 6 views) -> 72 2x2 contact sheets
// - Plus live 64-combo DOM audit sweep (8 grounds x 8 accents incl. schiefer) on heute/einstellungen/tutor
// Reuses ui-geometrie.mjs, ui-audits/* (AT-03), ui-kontaktbogen.mjs (AT-04), and wd.mjs.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bewerte, geometrie, leseAusnahmen } from "./ui-geometrie.mjs";
import { pruefeKontrast } from "./ui-audits/kontrast.mjs";
import { pruefeSpracheLecks } from "./ui-audits/sprache-leck.mjs";
import { pruefeTokensUndGelb } from "./ui-audits/tokens-gelb.mjs";
import {
  baueMatrixKontaktbogen,
  bestimmeStatusBadge,
  DIFF_SCHWELLE_PROZENT,
  formatKopfzeile,
  vergleicheMitBaseline,
} from "./ui-kontaktbogen.mjs";
import { basisUrl, wdAnfrage } from "./wd.mjs";

export const KERN_ANSICHTEN = ["heute", "dateien", "faecher", "einstellungen", "tutor", "gehirn"];
export const SWEEP_ANSICHTEN = ["heute", "einstellungen", "tutor"];
export const VIEWPORTS = [
  [1920, 1080],
  [1280, 720],
  [800, 720],
];

export const BASIS_PROFILE = [
  { id: "hell/papier/salbei", modus: "hell", grund: "papier", akzent: "salbei", dichte: "normal" },
  { id: "dunkel/graphit/salbei", modus: "dunkel", grund: "graphit", akzent: "salbei", dichte: "normal" },
];

export const WEITERE_PROFILE = [
  { id: "hell/weiss/blau", modus: "hell", grund: "weiss", akzent: "blau", dichte: "normal", stdLang: "de" },
  { id: "hell/warm/bernstein", modus: "hell", grund: "warm", akzent: "bernstein", dichte: "normal", stdLang: "en" },
  { id: "dunkel/schwarz/petrol", modus: "dunkel", grund: "schwarz", akzent: "petrol", dichte: "normal", stdLang: "de" },
  { id: "dunkel/nacht/violett", modus: "dunkel", grund: "nacht", akzent: "violett", dichte: "normal", stdLang: "en" },
  { id: "dunkel/warm/rost", modus: "dunkel", grund: "warm", akzent: "rost", dichte: "normal", stdLang: "de" },
  { id: "dunkel/optik/optik", modus: "dunkel", grund: "optik", akzent: "optik", dichte: "normal", stdLang: "en" },
];

export const KOMPAKT_PROFIL = {
  id: "hell/papier/salbei/kompakt",
  modus: "hell",
  grund: "papier",
  akzent: "salbei",
  dichte: "kompakt",
};

const AKZENT_HEX = {
  salbei: { hell: "#4a5d4e", dunkel: "#a7c0ab", onHell: "#ffffff", onDunkel: "#16181a" },
  blau: { hell: "#2f5d8a", dunkel: "#8eb8e5", onHell: "#ffffff", onDunkel: "#16181a" },
  petrol: { hell: "#246661", dunkel: "#7ec4be", onHell: "#ffffff", onDunkel: "#16181a" },
  violett: { hell: "#5b538a", dunkel: "#b5aee0", onHell: "#ffffff", onDunkel: "#16181a" },
  bernstein: { hell: "#815113", dunkel: "#e0b56c", onHell: "#ffffff", onDunkel: "#16181a" },
  rost: { hell: "#944734", dunkel: "#e29a88", onHell: "#ffffff", onDunkel: "#16181a" },
  schiefer: { hell: "#3f4652", dunkel: "#b8c0cc", onHell: "#ffffff", onDunkel: "#16181a" },
  optik: { hell: "#3f6a4c", dunkel: "#9fd0ad", onHell: "#ffffff", onDunkel: "#16181a" },
};

const ALLE_AKZENTE = Object.keys(AKZENT_HEX);
const ALLE_GRUENDE = [
  { modus: "hell", grund: "papier" },
  { modus: "hell", grund: "weiss" },
  { modus: "hell", grund: "warm" },
  { modus: "dunkel", grund: "graphit" },
  { modus: "dunkel", grund: "schwarz" },
  { modus: "dunkel", grund: "nacht" },
  { modus: "dunkel", grund: "warm" },
  { modus: "dunkel", grund: "optik" },
];

/** All 64 combinations (8 grounds x 8 accents incl. schiefer) for the live DOM audit sweep. */
export const SWEEP_KOMBINATIONEN = ALLE_GRUENDE.flatMap((g) =>
  ALLE_AKZENTE.map((akzent) => ({
    id: `${g.modus}/${g.grund}/${akzent}`,
    modus: g.modus,
    grund: g.grund,
    akzent,
  })),
);

/** Parses CLI flags for scripts/ui-matrix.mjs. */
export function parseMatrixArgs(argv) {
  const opt = {
    aus: null,
    app: null,
    vault: null,
    baseline: null,
    port: Number(process.env.LERN_TREIBER_PORT || 4444),
    voll: false,
    nurThemen: [],
    nurSprachen: ["de", "en"],
  };
  const liste = (val) =>
    String(val || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--aus") opt.aus = argv[++i] ?? null;
    else if (a === "--app") opt.app = argv[++i] ?? null;
    else if (a === "--vault") opt.vault = argv[++i] ?? null;
    else if (a === "--baseline") opt.baseline = argv[++i] ?? null;
    else if (a === "--port") opt.port = Number(argv[++i]);
    else if (a === "--voll") opt.voll = true;
    else if (a === "--nur-themen") opt.nurThemen = liste(argv[++i]);
    else if (a === "--nur-sprachen") opt.nurSprachen = liste(argv[++i]).filter((s) => s === "de" || s === "en");
    else throw new Error(`Unbekanntes Argument: ${a}`);
  }
  if (opt.nurSprachen.length === 0) opt.nurSprachen = ["de", "en"];
  return opt;
}

function passtThemaFilter(profil, nurThemen) {
  if (!nurThemen || nurThemen.length === 0) return true;
  return nurThemen.some(
    (f) => f === profil.id || f === profil.modus || f === profil.grund || f === profil.akzent || f === profil.dichte,
  );
}

function shotId(ansicht, profil, lang, breite, hoehe) {
  const dichte = profil.dichte === "kompakt" ? "-kompakt" : "";
  return `${ansicht}-${profil.modus}-${profil.grund}-${profil.akzent}${dichte}-${lang}-${breite}x${hoehe}`;
}

/** Builds the deterministic shot plan (Standard: 120 shots / 30 sheets; --voll: 288 shots / 72 sheets). */
export function erstelleMatrixPlan({ voll = false, nurThemen = [], nurSprachen = ["de", "en"] } = {}) {
  const sprachen = nurSprachen.length > 0 ? nurSprachen : ["de", "en"];
  const shots = [];
  const fuegeHinzu = (gruppe, profil, lang, [breite, hoehe], ansicht) => {
    if (!passtThemaFilter(profil, nurThemen)) return;
    if (!sprachen.includes(lang)) return;
    shots.push({
      id: shotId(ansicht, profil, lang, breite, hoehe),
      gruppe,
      profilId: profil.id,
      modus: profil.modus,
      grund: profil.grund,
      akzent: profil.akzent,
      dichte: profil.dichte,
      lang,
      breite,
      hoehe,
      ansicht,
    });
  };

  if (voll) {
    const alleProfile = [...BASIS_PROFILE, ...WEITERE_PROFILE];
    for (const profil of alleProfile) {
      for (const lang of sprachen) {
        for (const vp of VIEWPORTS) {
          for (const ansicht of KERN_ANSICHTEN) {
            fuegeHinzu("voll", profil, lang, vp, ansicht);
          }
        }
      }
    }
  } else {
    // 1. 72 Basis shots: 2 basis profiles x 2 languages x 3 viewports x 6 views
    for (const profil of BASIS_PROFILE) {
      for (const lang of sprachen) {
        for (const vp of VIEWPORTS) {
          for (const ansicht of KERN_ANSICHTEN) {
            fuegeHinzu("basis", profil, lang, vp, ansicht);
          }
        }
      }
    }
    // 2. 36 canonical profile shots: 6 profiles (3 DE, 3 EN) x 6 views @ 1280x720
    for (const profil of WEITERE_PROFILE) {
      for (const ansicht of KERN_ANSICHTEN) {
        fuegeHinzu("weitere", profil, profil.stdLang, [1280, 720], ansicht);
      }
    }
    // 3. 12 kompakt shots: 6 views @ 800x720 & 1280x720 in en
    for (const vp of [
      [800, 720],
      [1280, 720],
    ]) {
      for (const ansicht of KERN_ANSICHTEN) {
        fuegeHinzu("kompakt", KOMPAKT_PROFIL, "en", vp, ansicht);
      }
    }
  }

  return {
    modus: voll ? "voll" : "standard",
    shots,
    boegenAnzahl: Math.ceil(shots.length / 4),
    sweepKombinationen: SWEEP_KOMBINATIONEN.filter((k) => passtThemaFilter({ ...k, dichte: "normal" }, nurThemen)),
  };
}

/** Builds the structured JSON matrix report including `zoomInPflicht`. */
export function erstelleMatrixBericht({
  modus = "standard",
  shots = [],
  boegen = [],
  sweep = { geprueft: 0, funde: [] },
  gestartet = new Date().toISOString(),
  beendet = new Date().toISOString(),
} = {}) {
  const dauerSek = Math.max(0, Number(((Date.parse(beendet) - Date.parse(gestartet)) / 1000).toFixed(1)) || 0);
  const fehlerShots = shots.filter((s) => (s.fehlerKategorien?.length ?? 0) > 0);
  const diffShots = shots.filter((s) => Number.isFinite(s.diffProzent) && s.diffProzent > DIFF_SCHWELLE_PROZENT);
  const sweepFunde = Array.isArray(sweep?.funde) ? sweep.funde : [];

  const zoomInPflicht = [];
  for (const s of shots) {
    const gruende = [];
    if (s.fehlerKategorien?.length) gruende.push(`FAIL: ${s.fehlerKategorien.join("/")}`);
    if (Number.isFinite(s.diffProzent) && s.diffProzent > DIFF_SCHWELLE_PROZENT) {
      gruende.push(`DIFF +${Number(s.diffProzent).toFixed(1)}%`);
    }
    if (gruende.length > 0) {
      zoomInPflicht.push({
        quelle: "matrix",
        id: s.id,
        ansicht: s.ansicht,
        profilId: s.profilId,
        lang: s.lang,
        viewport: `${s.breite}×${s.hoehe}`,
        gruende,
        bildDatei: s.bildDatei,
        diffDatei: s.diffDatei ?? null,
      });
    }
  }
  for (const f of sweepFunde) {
    zoomInPflicht.push({
      quelle: "sweep",
      id: `${f.kombi}:${f.ansicht}`,
      ansicht: f.ansicht,
      profilId: f.kombi,
      lang: "de",
      viewport: "1280×720",
      gruende: [`SWEEP: ${(f.kategorien || []).join("/")}`],
      bildDatei: f.beweisDatei ?? null,
      diffDatei: null,
    });
  }

  return {
    ok: fehlerShots.length === 0 && sweepFunde.length === 0,
    modus,
    gestartet,
    beendet,
    dauerSek,
    zusammenfassung: {
      shotsGesamt: shots.length,
      shotsFehler: fehlerShots.length,
      shotsDiff: diffShots.length,
      boegenGesamt: boegen.length,
      sweepGeprueft: sweep?.geprueft ?? 0,
      sweepFunde: sweepFunde.length,
      zoomInPflicht: zoomInPflicht.length,
    },
    zoomInPflicht,
    boegen,
    shots,
    sweep: { geprueft: sweep?.geprueft ?? 0, funde: sweepFunde },
  };
}

/** Formats the matrix report as concise Markdown for review. */
export function formatiereMatrixBerichtMd(b) {
  const z = b.zusammenfassung;
  const zeilen = [
    `# UI-Matrix Bericht (${b.ok ? "BESTANDEN" : "FEHLGESCHLAGEN"})`,
    "",
    `- **Modus:** ${b.modus}`,
    `- **Dauer:** ${b.dauerSek} s`,
    `- **Screenshots:** ${z.shotsGesamt} (${z.shotsFehler} mit Audit-Funden, ${z.shotsDiff} mit Baseline-Diff > ${DIFF_SCHWELLE_PROZENT} %)`,
    `- **2×2-Kontaktbögen:** ${z.boegenGesamt}`,
    `- **64-Kombinationen DOM-Audit-Sweep:** ${z.sweepGeprueft} Prüfungen, ${z.sweepFunde} Funde`,
    `- **Zoom-In-Pflicht:** ${z.zoomInPflicht} Bilder`,
  ];

  if (b.zoomInPflicht.length > 0) {
    zeilen.push("", "## Zoom-In-Pflicht", "", "| Quelle | Ansicht | Profil | Gründe | Bild |", "|---|---|---|---|---|");
    for (const zItem of b.zoomInPflicht) {
      zeilen.push(
        `| ${zItem.quelle} | ${zItem.ansicht} | ${zItem.profilId} (${zItem.lang}, ${zItem.viewport}) | ${zItem.gruende.join(", ")} | \`${zItem.bildDatei || "-"}\` |`,
      );
    }
  }

  if (b.sweep.funde.length > 0) {
    zeilen.push("", "## 64-Kombinationen DOM-Audit-Sweep (Funde)", "");
    for (const f of b.sweep.funde.slice(0, 50)) {
      zeilen.push(`- \`${f.kombi}\` auf \`${f.ansicht}\`: ${f.anzahl} Fund(e) (${(f.kategorien || []).join(", ")}) → \`${f.beweisDatei || "-"}\``);
    }
  }

  zeilen.push("", "## Kontaktbögen (`boegen/`)", "");
  for (const p of b.boegen) zeilen.push(`- \`${p}\``);
  return zeilen.join("\n") + "\n";
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const APPLY_LIVE_COMBO_SCRIPT = `
const { modus, grund, akzent, hex, onAccent } = arguments[0];
const root = document.documentElement;
root.dataset.theme = modus;
if (modus === "hell") {
  if (grund === "papier") delete root.dataset.grundHell;
  else root.dataset.grundHell = grund;
} else {
  if (grund === "graphit") delete root.dataset.grundDunkel;
  else root.dataset.grundDunkel = grund;
}
if (akzent === "salbei") {
  root.style.removeProperty("--accent");
  root.style.removeProperty("--accent-soft");
  root.style.removeProperty("--on-accent");
} else {
  root.style.setProperty("--accent", hex);
  root.style.setProperty("--accent-soft", "color-mix(in srgb, " + hex + " " + (modus === "dunkel" ? "20%" : "14%") + ", var(--paper))");
  root.style.setProperty("--on-accent", onAccent);
}
return true;
`;

/** Resolves `<baseline>/einzel` when a previous matrix output folder is passed, else `<baseline>`. */
export function loeseBaselineDir(baseline) {
  if (!baseline) return null;
  const einzel = path.join(baseline, "einzel");
  return fs.existsSync(einzel) && fs.statSync(einzel).isDirectory() ? einzel : baseline;
}

async function main() {
  const opt = parseMatrixArgs(process.argv.slice(2));
  if (!opt.app || !opt.vault || !opt.aus) {
    console.error(
      "Aufruf: node scripts/ui-matrix.mjs --app <lern-app> --vault <vault> --aus <ordner> [--baseline <ordner>] [--voll] [--nur-themen ...] [--nur-sprachen de,en] [--port 4444]",
    );
    process.exit(2);
  }

  const einzelDir = path.join(opt.aus, "einzel");
  const boegenDir = path.join(opt.aus, "boegen");
  const sweepDir = path.join(opt.aus, "sweep-funde");
  fs.mkdirSync(einzelDir, { recursive: true });
  fs.mkdirSync(boegenDir, { recursive: true });
  fs.mkdirSync(sweepDir, { recursive: true });

  const baselineDir = loeseBaselineDir(opt.baseline);
  const ausnahmenDatei = new URL("./ui-geometrie.ausnahmen", import.meta.url);
  const ausnahmen = fs.existsSync(ausnahmenDatei) ? leseAusnahmen(fs.readFileSync(ausnahmenDatei, "utf8")).ausnahmen : [];
  const plan = erstelleMatrixPlan({ voll: opt.voll, nurThemen: opt.nurThemen, nurSprachen: opt.nurSprachen });
  const gestartet = new Date().toISOString();
  const basis = basisUrl(opt.port);

  const wd = (m, p, b) => wdAnfrage(basis, m, p, b);
  let sid;
  const exec = (script, ...args) => wd("POST", `/session/${sid}/execute/sync`, { script, args });
  const execAsync = (script, ...args) => wd("POST", `/session/${sid}/execute/async`, { script, args });

  async function warte(ausdruck, was, ms = 15000) {
    const ende = Date.now() + ms;
    while (Date.now() < ende) {
      if (await exec(`return !!(${ausdruck});`).catch(() => false)) return;
      await pause(150);
    }
    throw new Error(`Zeitüberschreitung: ${was}`);
  }

  async function zeige(ort) {
    const sel = `header.kopfzeile button[data-ort="${ort}"]`;
    await warte(`document.querySelector(${JSON.stringify(sel)})`, `Knopf ${ort}`);
    await exec(`document.querySelector(${JSON.stringify(sel)}).click();`);
    await warte(`document.querySelector('.shell[data-ansicht="${ort}"]')`, `Ansicht ${ort}`);
    await pause(500);
  }

  async function wendeProfilLiveAn(profil, lang) {
    await zeige("einstellungen");
    await warte(`document.querySelector('[data-testid="einstellungen-darstellung"]')`, "Einstellungen Darstellung");
    await exec(`document.querySelector('[data-testid="einstellungen-darstellung"]').click();`);
    await warte(`document.querySelector('[data-testid="darstellung-sprache-${lang}"]')`, `Sprache ${lang}`);
    await exec(
      `const klick = (tid) => document.querySelector('[data-testid="' + tid + '"]')?.click();
       klick("darstellung-sprache-" + arguments[0]);
       klick("darstellung-thema-" + arguments[1]);
       klick("darstellung-modus-" + arguments[1]);
       klick("darstellung-dichte-" + arguments[4]);`,
      lang,
      profil.modus,
      profil.grund,
      profil.akzent,
      profil.dichte,
    );
    await pause(150);
    await exec(
      `document.querySelector('[data-testid="darstellung-grund-' + arguments[0] + '"]')?.click();
       document.querySelector('[data-testid="darstellung-akzent-' + arguments[1] + '"]')?.click();`,
      profil.grund,
      profil.akzent,
    );
    await warte(
      `document.documentElement.lang === ${JSON.stringify(lang)} && document.documentElement.dataset.theme === ${JSON.stringify(profil.modus)}`,
      `Profil ${profil.id} (${lang})`,
    );
    await pause(250);
  }

  const GEO_SCRIPT = `return (${geometrie.toString()})();`;
  const KONTRAST_SCRIPT = `return (${pruefeKontrast.toString()})();`;
  const GELB_SCRIPT = `return (${pruefeTokensUndGelb.toString()})();`;
  const SPRACHE_SCRIPT = `return (${pruefeSpracheLecks.toString()})();`;

  async function pruefeDom(ansicht) {
    const geo = await exec(GEO_SCRIPT);
    const kontrast = await exec(KONTRAST_SCRIPT);
    const gelb = await exec(GELB_SCRIPT);
    const sprache = await exec(SPRACHE_SCRIPT);
    if (!Array.isArray(geo) || !Array.isArray(kontrast) || !Array.isArray(gelb) || !Array.isArray(sprache)) {
      throw new Error(`DOM-Audit lieferte ungültige Antwort auf ${ansicht}`);
    }
    const kombiniert = [
      ...geo.map((f) => ({ ansicht, kategorie: "GEO", ...f })),
      ...kontrast.map((f) => ({ ansicht, kategorie: "KONTRAST", ...f, grund: `kontrast:${f.grund}` })),
      ...gelb.map((f) => ({ ansicht, kategorie: "GELB", ...f, grund: `gelb:${f.grund}` })),
      ...sprache.map((f) => ({ ansicht, kategorie: "SPRACHE", ...f, grund: `sprache:${f.grund}` })),
    ];
    const neu = bewerte(kombiniert, ausnahmen).neu;
    const kategorien = [...new Set(neu.map((f) => f.kategorie))];
    return { neu, kategorien };
  }

  sid = (await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: opt.app } } } })).sessionId;
  const shotErgebnisse = [];
  const boegenDateien = [];
  const sweepFunde = [];
  let sweepGeprueft = 0;

  try {
    await warte(`document.readyState === "complete"`, "Seite geladen");
    await exec(
      `localStorage.setItem("lern.letzterVault", arguments[0]);
       localStorage.setItem("lern.darstellung", JSON.stringify({ thema: "hell", wenigerBewegung: true }));
       localStorage.setItem("lern.appSprache", "de");
       localStorage.setItem("lern.neuGesehenVersion", "99.99.99");
       window.__vorReload = true;
       location.reload();`,
      opt.vault,
    );
    await warte(`!window.__vorReload && document.querySelector('header.kopfzeile button[data-ort="faecher"]')`, "Vault offen", 30000);
    await exec(
      `const s = document.createElement("style");
       s.textContent = ".update-hinweis:not(.neuerungen-kopf *) { display: none !important; }";
       document.head.append(s);`,
    );

    let letztesProfilKey = "";
    let letztesViewportKey = "";

    for (const shot of plan.shots) {
      const profilKey = `${shot.profilId}:${shot.lang}`;
      if (profilKey !== letztesProfilKey) {
        await wendeProfilLiveAn(shot, shot.lang);
        letztesProfilKey = profilKey;
      }
      const vpKey = `${shot.breite}x${shot.hoehe}`;
      if (vpKey !== letztesViewportKey) {
        await wd("POST", `/session/${sid}/window/rect`, { width: shot.breite, height: shot.hoehe });
        await pause(300);
        letztesViewportKey = vpKey;
      }

      await zeige(shot.ansicht);
      const png = await wd("GET", `/session/${sid}/screenshot`);
      const bildPfad = path.join(einzelDir, `${shot.id}.png`);
      fs.writeFileSync(bildPfad, Buffer.from(png, "base64"));

      const audit = await pruefeDom(shot.ansicht);
      let diff = { vorhanden: false, diffProzent: null, unveraendert: false, diffDatei: null };
      if (baselineDir) {
        diff = await vergleicheMitBaseline({
          aktuellPfad: bildPfad,
          baselineDir,
          ausDir: opt.aus,
          name: shot.id,
          execAsync: (script, args) => execAsync(script, ...args),
        });
      }

      shotErgebnisse.push({
        ...shot,
        bildDatei: path.relative(opt.aus, bildPfad),
        bildPfad,
        fehlerKategorien: audit.kategorien,
        funde: audit.neu,
        diffProzent: diff.diffProzent,
        unveraendert: diff.unveraendert,
        diffDatei: diff.diffDatei ? path.relative(opt.aus, diff.diffDatei) : null,
      });
    }

    // Build 2x2 contain contact sheets via AT-04 (ui-kontaktbogen.mjs)
    for (let i = 0; i < shotErgebnisse.length; i += 4) {
      const gruppe = shotErgebnisse.slice(i, i + 4);
      const bogenNr = String(Math.floor(i / 4) + 1).padStart(2, "0");
      const ziel = path.join(boegenDir, `bogen-${bogenNr}.png`);
      await baueMatrixKontaktbogen({
        eintraege: gruppe.map((s) => ({
          bildPfad: s.bildPfad,
          kopfzeile: formatKopfzeile(s),
          badge: bestimmeStatusBadge({ fehler: s.fehlerKategorien, diffProzent: s.diffProzent }),
        })),
        ausgabeDatei: ziel,
        execAsync: (script, args) => execAsync(script, ...args),
      });
      boegenDateien.push(path.relative(opt.aus, ziel));
    }

    // Live 64-combo DOM audit sweep without reload on heute, einstellungen, tutor @ 1280x720
    await wd("POST", `/session/${sid}/window/rect`, { width: 1280, height: 720 });
    await wendeProfilLiveAn(BASIS_PROFILE[0], "de");
    for (const ansicht of SWEEP_ANSICHTEN) {
      await zeige(ansicht);
      for (const kombi of plan.sweepKombinationen) {
        const akz = AKZENT_HEX[kombi.akzent];
        await exec(APPLY_LIVE_COMBO_SCRIPT, {
          modus: kombi.modus,
          grund: kombi.grund,
          akzent: kombi.akzent,
          hex: kombi.modus === "dunkel" ? akz.dunkel : akz.hell,
          onAccent: kombi.modus === "dunkel" ? akz.onDunkel : akz.onHell,
        });
        const audit = await pruefeDom(ansicht);
        sweepGeprueft++;
        if (audit.neu.length > 0) {
          const dateiName = `${kombi.modus}-${kombi.grund}-${kombi.akzent}-${ansicht}.png`;
          const beweisPfad = path.join(sweepDir, dateiName);
          const png = await wd("GET", `/session/${sid}/screenshot`);
          fs.writeFileSync(beweisPfad, Buffer.from(png, "base64"));
          sweepFunde.push({
            kombi: kombi.id,
            ansicht,
            kategorien: audit.kategorien,
            anzahl: audit.neu.length,
            funde: audit.neu,
            beweisDatei: path.relative(opt.aus, beweisPfad),
          });
        }
      }
    }
  } finally {
    await wd("DELETE", `/session/${sid}`).catch(() => {});
    fs.rmSync(path.join(opt.vault, ".lern", "lauf-marker.json"), { force: true });
  }

  const beendet = new Date().toISOString();
  const berichtObj = erstelleMatrixBericht({
    modus: plan.modus,
    shots: shotErgebnisse.map(({ bildPfad: _bp, ...rest }) => rest),
    boegen: boegenDateien,
    sweep: { geprueft: sweepGeprueft, funde: sweepFunde },
    gestartet,
    beendet,
  });

  fs.writeFileSync(path.join(opt.aus, "matrix-bericht.json"), JSON.stringify(berichtObj, null, 2) + "\n");
  fs.writeFileSync(path.join(opt.aus, "matrix-bericht.md"), formatiereMatrixBerichtMd(berichtObj));
  console.log(`Matrix-Bericht: ${path.join(opt.aus, "matrix-bericht.md")}`);
  process.exit(berichtObj.ok ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(`ui-matrix Fehler: ${e.message}`);
    process.exit(1);
  });
}
