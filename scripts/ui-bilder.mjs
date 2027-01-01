// Screenshots and the geometry check of the real app over WebDriver (tauri-driver +
// WebKitWebDriver), started by scripts/ui-bilder.sh. Plain HTTP against the W3C WebDriver API, so no
// extra npm package.
//
//   node scripts/ui-bilder.mjs --app <lern-app> --vault <vault copy> --aus <folder> [--port 4444]
//                              [--geometrie <ausnahmen> | --selbsttest]
//
// Without a mode: pictures at 800, 1280 and 1920 px, each with its measured faults as JSON.
// --geometrie: the views at 1024, 1280 and 1920 px; fails on any fault not in the exceptions file and
// on exceptions nothing needs any more. --selbsttest: proves on a broken page that every reason fires.
// Per theme one fresh app session (the theme is only read when the page loads).
// A lesson is opened first so all resolutions capture the same consistent state (with "Weitermachen").

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bericht, bewerte, geometrie, GRUENDE, KAPUTT, LEER_DETAILS, leseAusnahmen } from "./ui-geometrie.mjs";
import { pruefeKontrast } from "./ui-audits/kontrast.mjs";
import { pruefeSpracheLecks } from "./ui-audits/sprache-leck.mjs";
import { pruefeTokensUndGelb } from "./ui-audits/tokens-gelb.mjs";

const arg = (name, standard) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : standard;
};
const APP = arg("app");
const VAULT = arg("vault");
const AUS = arg("aus");
const AUSNAHMEN = arg("geometrie");
const SELBSTTEST = process.argv.includes("--selbsttest");
const BASIS = `http://127.0.0.1:${arg("port", "4444")}`;
const THEMEN = ["hell", "dunkel"];
export const VIEWPORTS = [
  [1920, 1080],
  [1280, 720],
  [800, 720],
];
export const KERN_ANSICHTEN = ["heute", "dateien", "faecher", "einstellungen", "tutor", "gehirn"];
const SELBSTTEST_HOEHE = 900;

async function wd(methode, pfad, body) {
  const r = await fetch(BASIS + pfad, {
    method: methode,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${methode} ${pfad}: ${j.value?.message ?? r.status}`);
  return j.value;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

let sid;
const js = (script, ...args) => wd("POST", `/session/${sid}/execute/sync`, { script, args });

/** Polls a JS expression until it is truthy. */
async function warte(ausdruck, was, ms = 15000) {
  const ende = Date.now() + ms;
  while (Date.now() < ende) {
    if (await js(`return !!(${ausdruck});`).catch(() => false)) return;
    await pause(200);
  }
  throw new Error(`Zeitüberschreitung: ${was}`);
}

const NAV = "header.kopfzeile";
const knopf = (ort) => `document.querySelector('${NAV} button[data-ort="${ort}"]')`;

/** Opens a view via language-independent `data-ort` (or Ctrl+9 for Bau). */
async function zeige(ort) {
  if (ort === "bau") {
    await js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", ctrlKey: true }));`);
  } else {
    // Waits instead of clicking blindly: right after a reload the header is still being built (#809).
    await warte(knopf(ort), `Knopf ${ort}`);
    await js(`${knopf(ort)}.click();`);
  }
  await warte(`document.querySelector('.shell[data-ansicht="${ort}"]')`, `Ansicht ${ort}`);
  // Views load their data from the core after mounting; give them a moment to fill.
  await pause(1200);
}

/** Switches UI language in-session via AT-02 data-testids without reload. */
async function wechsleSprache(sprache) {
  await zeige("einstellungen");
  await warte(`document.querySelector('[data-testid="einstellungen-darstellung"]')`, "Einstellungen Darstellung");
  await js(`document.querySelector('[data-testid="einstellungen-darstellung"]').click();`);
  await warte(`document.querySelector('[data-testid="darstellung-sprache-${sprache}"]')`, `Sprach-Knopf ${sprache}`);
  await js(`document.querySelector('[data-testid="darstellung-sprache-${sprache}"]').click();`);
  await warte(`document.documentElement.lang === ${JSON.stringify(sprache)}`, `Sprache ${sprache} aktiv`);
  await pause(400);
}

// Measured layout & AT-03 audit scripts executed inside the live page.
const MESSUNG = `return (${geometrie.toString()})(arguments[0]);`;
const AUDIT_KONTRAST = `return (${pruefeKontrast.toString()})();`;
const AUDIT_GELB = `return (${pruefeTokensUndGelb.toString()})();`;
const AUDIT_SPRACHE = `return (${pruefeSpracheLecks.toString()})();`;

const befunde = [];

async function bild(name, ansicht, breite, thema, popoverSelektor = null, { mitAudits = false, lang = "de" } = {}) {
  const png = await wd("GET", `/session/${sid}/screenshot`);
  const datei = path.join(AUS, `${name}.png`);
  fs.writeFileSync(datei, Buffer.from(png, "base64"));
  const funde = await js(MESSUNG, popoverSelektor);
  const eintraege = [...funde];
  if (mitAudits) {
    const kontrast = await js(AUDIT_KONTRAST);
    const gelb = await js(AUDIT_GELB);
    const sprache = await js(AUDIT_SPRACHE);
    if (!Array.isArray(kontrast) || !Array.isArray(gelb) || !Array.isArray(sprache)) {
      throw new Error(`AT-03-Audit lieferte ungültige Antwort auf ${ansicht}`);
    }
    for (const f of kontrast) eintraege.push({ ...f, grund: `kontrast:${f.grund}` });
    for (const f of gelb) eintraege.push({ ...f, grund: `gelb:${f.grund}` });
    for (const f of sprache) eintraege.push({ ...f, grund: `sprache:${f.grund}` });
  }
  fs.writeFileSync(path.join(AUS, `${name}.json`), JSON.stringify(eintraege, null, 2) + "\n");
  for (const f of eintraege) befunde.push({ ansicht, breite, thema: `${thema}/${lang}`, ...f });
  console.log(datei);
}

/** Hans' bar with its commands open: "/" typed into the field like a key, closed again with Escape. */
async function befehleBild(name, ansicht, breite, thema) {
  const geoeffnet = await js(
    `const k = document.querySelector('[data-testid="dateien-tutor-klappen"][aria-expanded="false"]');
     if (!k) return false;
     k.click();
     return true;`,
  );
  if (geoeffnet) {
    await warte(`(document.querySelector('[data-testid="frei-feld"]')?.getBoundingClientRect().height ?? 0) > 0`, "Tutor-Feld sichtbar");
    await pause(200);
  }
  const feld = Object.values(await wd("POST", `/session/${sid}/element`, { using: "css selector", value: '[data-testid="frei-feld"]' }))[0];
  await wd("POST", `/session/${sid}/element/${feld}/value`, { text: "/" });
  await warte(`document.querySelector('.hans-befehle')`, "Befehle der Leiste");
  await pause(300);
  // The list must end above the field, or what is typed is hidden.
  const lage = await js(
    `const l = document.querySelector('.hans-befehle').getBoundingClientRect();
     const f = document.querySelector('[data-testid="frei-feld"]').getBoundingClientRect();
     return l.bottom <= f.top ? "Liste über dem Feld" : "Liste deckt das Feld um " + Math.round(l.bottom - f.top) + " px";`,
  );
  if (lage !== "Liste über dem Feld") throw new Error(`${name}: ${lage}`);
  console.log(`${name}: ${lage}`);
  await bild(name, ansicht, breite, thema);
  await wd("POST", `/session/${sid}/element/${feld}/value`, { text: "\uE00C" });
  if (geoeffnet) await js(`document.querySelector('[data-testid="dateien-tutor-klappen"][aria-expanded="true"]')?.click();`);
}

/** Only the header, for before/after pictures of its parts. */
async function leistenBild(name) {
  const el = await wd("POST", `/session/${sid}/element`, { using: "css selector", value: NAV });
  const id = Object.values(el)[0];
  const png = await wd("GET", `/session/${sid}/element/${id}/screenshot`);
  fs.writeFileSync(path.join(AUS, `${name}.png`), Buffer.from(png, "base64"));
}

/** Clicks the row of the Explorer's tree that starts with `name` (a folder only if it is shut) and waits a moment. */
async function zeile(name) {
  await js(
    `const b = [...document.querySelectorAll('[data-testid="explorer-baum"] button')].find((b) => b.textContent.startsWith(arguments[0]));
     if (b.getAttribute("aria-expanded") !== "true") b.click();`,
    name,
  );
  await pause(1200);
}

/** True only on the freshly loaded page: marker gone, theme applied, header with Cortex built. */
export const nachReload = (thema) =>
  `!window.__vorReload && document.documentElement.dataset.theme === ${JSON.stringify(thema)} && ${knopf("faecher")}`;

async function sitzung(thema) {
  sid = (await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: APP } } } })).sessionId;
  await warte(`document.readyState === "complete"`, "Seite geladen");
  // The marker dies with the old page; that page may already show the header, since localStorage keeps
  // the vault from the run before (#809).
  await js(
    `localStorage.setItem("lern.letzterVault", arguments[0]);
     // Without movement: no start animation over the pictures, and nothing is caught half-way.
     localStorage.setItem("lern.darstellung", JSON.stringify({ thema: arguments[1], wenigerBewegung: true }));
     localStorage.setItem("lern.appSprache", "de");
     // Mark the "Was ist neu" popup as seen so it does not cover the measured views (#2444).
     localStorage.setItem("lern.neuGesehenVersion", "99.99.99");
     window.__vorReload = true;
     location.reload();`,
    VAULT,
    thema,
  );
  await warte(nachReload(thema), `Vault offen im Thema ${thema} (Kopfzeile)`, 30000);
  // The corner note comes from a live GitHub check: whenever a newer release is out than the debug
  // build, it lies over other controls and every run turns red. Hide it so the pictures stay alike.
  await js(
    `const s = document.createElement("style");
     s.textContent = ".update-hinweis:not(.neuerungen-kopf *) { display: none !important; }";
     document.head.append(s);`,
  );
}

async function durchgang(thema) {
  await sitzung(thema);
  try {
    for (const [breite, hoehe] of VIEWPORTS) {
      await wd("POST", `/session/${sid}/window/rect`, { width: breite, height: hoehe });
      await pause(500);
      const n = (s, lang = "de") => (lang === "de" ? `${s}-${breite}-${thema}` : `${s}-${breite}-${thema}-${lang}`);
      // Core view: Home (heute)
      await zeige("heute");
      await bild(n("0-heute"), "heute", breite, thema, null, { mitAudits: true, lang: "de" });
      // Dateien (0.5, D5): the tree, a PDF and a plain Markdown file.
      await zeige("dateien");
      // The example has no tutor ready, so the field shows the short hint; measure the longest one it gets.
      await js(`document.querySelector('[data-testid="frei-feld"]').placeholder = "Frag etwas zu deinen Dateien, oder / für Befehle";`);
      await bild(n("1-dateien"), "dateien", breite, thema, null, { mitAudits: true, lang: "de" });
      await leistenBild(n("1-dateien-kopfzeile"));
      // The tree keeps what was open over a change of page; `zeile` opens a folder only if it is shut.
      await zeile("Mechanik");
      await zeile("Übungen");
      await zeile("Blatt 1.pdf");
      await bild(n("1b-dateien-pdf"), "dateien-pdf", breite, thema);
      await zeile("Drehimpuls.md");
      await bild(n("1c-dateien-md"), "dateien-md", breite, thema);
      // The sync on start found the files of the example not filed yet: its proposals in the pop-up (0.5, D6).
      await js(`document.querySelector('[data-testid="explorer-baum"] .explorer-neu-knopf[aria-expanded="false"]')?.click();`);
      await warte(`document.querySelector(".explorer-neu")`, "Neue Dateien geöffnet");
      await pause(800);
      await bild(n("1d-dateien-neu"), "dateien-neu", breite, thema, ".explorer-neu");
      // The pop-up lies over the tree on purpose; a click into the field would close it, too.
      await js(`document.querySelector('.explorer-neu-knopf[aria-expanded="true"]')?.click();`);
      // From 1000 px the bar is a column with the field in its own row: the commands must open above it.
      await befehleBild(n("1e-dateien-befehle"), "dateien-befehle", breite, thema);
      await zeige("faecher");
      await bild(n("2-faecher"), "faecher", breite, thema, null, { mitAudits: true, lang: "de" });
      // P1 (0.8.56): the plan wizard from the Cortex header (Home opens the same), step 1 of "update".
      const updaten = `[...document.querySelectorAll('[data-testid="plan-wizard"] button')].find((b) => b.textContent === "Bestehenden Stand updaten")`;
      await js(`document.querySelector('[data-testid="plan-wizard-oeffnen"]').click();`);
      await warte(updaten, "Plan-Assistent");
      await js(`${updaten}.click();`);
      await pause(800);
      await bild(n("2b-plan-assistent"), "plan-assistent", breite, thema, ".plan-wizard");
      await js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));`);
      await warte(`!document.querySelector('[data-testid="plan-wizard"]')`, "Plan-Assistent geschlossen");
      await zeige("gehirn");
      await bild(n("3-gehirn"), "gehirn", breite, thema, null, { mitAudits: true, lang: "de" });
      await zeige("bau");
      // The pages of Bau; it remembers the page, so Stand is clicked first, too.
      for (const [seite, name] of [["stand", "9-bau"], ["neuerungen", "9e-bau-neuerungen"], ["ideen", "9b-bau-ideen"], ["feedback", "9c-bau-feedback"], ["einblick", "9d-bau-einblick"]]) {
        await js(`document.querySelector('[data-testid="bau-${seite}"]').click();`);
        await pause(1200);
        await bild(n(name), "bau", breite, thema);
      }
      // Hans' bar in Cortex with its commands open (UI-G-2): typed into the field like a key.
      await zeige("faecher");
      await befehleBild(n("5-leiste-befehle"), "leiste-befehle", breite, thema);
      await zeige("einstellungen");
      await bild(n("6-einstellungen"), "einstellungen", breite, thema, null, { mitAudits: true, lang: "de" });
      // Verbindungen & MCP (Daten merged into Dateien below, CW-1).
      await js(`document.querySelector('[data-testid="einstellungen-verbindungen"]').click();`);
      await pause(800);
      await bild(n("6c-einstellungen-verbindungen"), "einstellungen", breite, thema);
      // One connection open with "Verbindung testen" and its answer (0.5, D8); without a keychain here it says why not.
      await js(`document.querySelector('.vliste .vzeile')?.click();`);
      await pause(300);
      await js(`[...document.querySelectorAll('.vdetail button')].find((b) => b.textContent === "Verbindung testen")?.click();`);
      await pause(1500);
      await bild(n("6c2-verbindung-testen"), "einstellungen", breite, thema);
      // Settings › Dateien (0.5, D7): the vaults, then the switches of the first folder.
      await js(`document.querySelector('[data-testid="einstellungen-dateien"]').click();`);
      await pause(800);
      await bild(n("6d-einstellungen-dateien"), "einstellungen", breite, thema);
      await js(`document.querySelector('.dateien-ordner-liste button')?.click();`);
      await pause(800);
      await bild(n("6e-einstellungen-dateien-ordner"), "einstellungen", breite, thema);
      await js(`document.querySelector('[data-testid="einstellungen-darstellung"]').click();`);
      await zeige("tutor");
      await bild(n("7-tutor-seite"), "tutor-seite", breite, thema, null, { mitAudits: true, lang: "de" });
      // The PDF beside the whiteboard (0.6, A8): "Dateien" in the head opens his PDFs, then one of them.
      // From the second width on it brings that PDF back at once. It toggles (4. 12.), so only click while closed.
      await js(`const b = document.querySelector('.wb-kopf [aria-label="Dateien"]'); if (b && b.getAttribute('aria-pressed') !== 'true') b.click();`);
      await pause(1200);
      await bild(n("7b-tutor-pdf-wahl"), "tutor-pdf", breite, thema);
      await js(`document.querySelector('.wb-pdf-wahl button')?.click();`);
      await pause(2500);
      await bild(n("7c-tutor-pdf"), "tutor-pdf", breite, thema);
      // A note at a place in the PDF (0.6, P2): set once, later runs open the one that is there.
      await js(`if (document.querySelector('.pdf-notiz-marke')) { document.querySelector('.pdf-notiz-marke').click(); return; }
        [...document.querySelectorAll('.pdf-leiste button')].find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith("Notiz"))?.click();`);
      await warte(`document.querySelector('.pdf-notiz-marke') || document.querySelector('.pdf-notiz-flaeche')`, "PDF-Notiz bereit");
      if (await js(`return !!document.querySelector('.pdf-notiz-flaeche');`)) {
        await js(`document.querySelector('.pdf-notiz-flaeche').click();`);
        await warte(`document.querySelector('.pdf-notiz textarea')`, "PDF-Notiz-Feld");
        await js(`const feld = document.querySelector('.pdf-notiz textarea');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(feld, "Hier ist der Brewster-Winkel wichtig.");
          feld.dispatchEvent(new Event("input", { bubbles: true }));`);
        await warte(`document.querySelector('.pdf-notiz button[type="submit"]:not(:disabled)')`, "PDF-Notiz-Speichern");
        await js(`document.querySelector('.pdf-notiz button[type="submit"]').click();`);
      }
      await warte(
        `document.querySelector('.pdf-notiz-marke') && document.querySelector('.pdf-notiz-text[role="note"]') && !document.querySelector('.pdf-notiz textarea')`,
        "PDF-Notiz geöffnet",
      );
      await bild(n("7c2-tutor-pdf-notiz"), "tutor-pdf", breite, thema);
      await js(`document.querySelector('.pdf-notiz-marke')?.click();`);
      await js(`document.querySelector('button[aria-label="Nach links"]')?.click();`);
      await pause(500);
      await bild(n("7d-tutor-pdf-links"), "tutor-pdf", breite, thema);
      await js(`const k = (t) => document.querySelector('button[aria-label="' + t + '"]'); k("Nach rechts")?.click(); k("Schließen")?.click();`);

      // In-session switch to English on all 6 core views including AT-03 audits.
      await wechsleSprache("en");
      for (const ort of KERN_ANSICHTEN) {
        await zeige(ort);
        await bild(n(`en-${ort}`, "en"), ort, breite, thema, null, { mitAudits: true, lang: "en" });
      }
      await wechsleSprache("de");
    }
  } finally {
    await wd("DELETE", `/session/${sid}`).catch(() => {});
    // WebDriver ends the app process without a clean shutdown; clear the run marker so the next theme pass starts clean.
    fs.rmSync(path.join(VAULT, ".lern", "lauf-marker.json"), { force: true });
  }
}

/** The broken page in the real webview: every reason exactly once (`leer` once per LEER_DETAILS), nothing else. */
async function selbsttest() {
  await sitzung("hell");
  try {
    await wd("POST", `/session/${sid}/window/rect`, { width: 1024, height: SELBSTTEST_HOEHE });
    await pause(500);
    // Replaces the app's page; the app's own CSS stays, as it would for a real view.
    await js(`document.body.innerHTML = arguments[0]; document.body.style.overflow = "visible";`, KAPUTT);
    await pause(300);
    const funde = await js(MESSUNG);
    let gut = true;
    for (const grund of Object.keys(GRUENDE)) {
      const n = funde.filter((f) => f.grund === grund);
      const ok =
        grund === "leer"
          ? n.map((f) => f.detail).sort().join("|") === [...LEER_DETAILS].sort().join("|")
          : n.length === 1;
      gut &&= ok;
      console.log(`${ok ? "ROT wie erwartet" : "FALSCH"}: ${GRUENDE[grund]} (${n.length}×)${n.map((f) => ` ${f.element}: ${f.detail}`).join(";")}`);
    }
    const mitPopover = await js(MESSUNG, ".t-popover");
    const getrennt = mitPopover.every((f) => f.grund !== "ueberlappung") && mitPopover.length === funde.length - 1;
    await js(`document.querySelector(".t-popover").append(document.querySelector(".ueber-a"));`);
    const imPopover = await js(MESSUNG, ".t-popover");
    const innen = imPopover.filter((f) => f.grund === "ueberlappung").length === 1;
    console.log(`${getrennt && innen ? "OK" : "FALSCH"}: Überlappungen innerhalb eines Pop-ups werden geprüft.`);
    // Nothing else may fire: the allowed look-alikes on the page must stay quiet.
    return gut && getrennt && innen && funde.length === Object.keys(GRUENDE).length + LEER_DETAILS.length - 1;
  } finally {
    await wd("DELETE", `/session/${sid}`).catch(() => {});
    // WebDriver ends the app process without a clean shutdown; clear the run marker so the next theme pass starts clean.
    fs.rmSync(path.join(VAULT, ".lern", "lauf-marker.json"), { force: true });
  }
}

const AUDIT_PRAEFIXE = ["kontrast:", "gelb:", "sprache:"];

/** Splits geometry findings (fail-closed) from AT-03 audit findings (report-only in ui-bilder). */
export function trenneBefunde(alle) {
  const geometrieBefunde = [];
  const auditBefunde = [];
  const zaehler = { kontrast: 0, gelb: 0, sprache: 0 };
  for (const b of alle) {
    const praefix = AUDIT_PRAEFIXE.find((p) => b.grund?.startsWith(p));
    if (praefix) {
      auditBefunde.push(b);
      zaehler[praefix.slice(0, -1)] += 1;
    } else {
      geometrieBefunde.push(b);
    }
  }
  return { geometrieBefunde, auditBefunde, zaehler };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (!APP || !VAULT || !AUS) {
    console.error("Aufruf: node scripts/ui-bilder.mjs --app <lern-app> --vault <vault-kopie> --aus <ordner> [--geometrie <ausnahmen> | --selbsttest]");
    process.exit(2);
  }
  fs.mkdirSync(AUS, { recursive: true });
  try {
    if (SELBSTTEST) {
      const gut = await selbsttest();
      console.log(gut ? "Selbsttest UI-Geometrie bestanden." : "Selbsttest UI-Geometrie FEHLGESCHLAGEN.");
      process.exit(gut ? 0 : 1);
    }
    const liste = AUSNAHMEN ? leseAusnahmen(fs.readFileSync(AUSNAHMEN, "utf8")) : null;
    if (liste?.fehler.length) {
      console.error(liste.fehler.join("\n"));
      process.exit(1);
    }
    for (const thema of THEMEN) await durchgang(thema);
    fs.writeFileSync(path.join(AUS, "befunde.json"), JSON.stringify(befunde, null, 2) + "\n");
    if (liste) {
      const { geometrieBefunde, auditBefunde, zaehler } = trenneBefunde(befunde);
      console.log(
        `AT-03 Report-Only: ${auditBefunde.length} Befunde (kontrast: ${zaehler.kontrast}, gelb: ${zaehler.gelb}, sprache: ${zaehler.sprache})`,
      );
      if (auditBefunde.length) console.log(bericht(auditBefunde).join("\n"));
      const { neu, ungenutzt } = bewerte(geometrieBefunde, liste.ausnahmen);
      if (neu.length) console.error(`UI-Geometrie: ${neu.length} neue Befunde\n${bericht(neu).join("\n")}`);
      for (const a of ungenutzt) {
        console.error(`UI-Geometrie: Ausnahme in Zeile ${a.zeile} greift nicht mehr, bitte streichen: ${a.grund} | ${a.ansicht} | ${a.element}`);
      }
      if (neu.length || ungenutzt.length) process.exit(1);
      console.log(`UI-Geometrie OK (${geometrieBefunde.length} Messpunkte durch ${liste.ausnahmen.length} Ausnahmen gedeckt).`);
    }
  } catch (e) {
    console.error(`Fehler: ${e.message}`);
    process.exit(1);
  }
}
