// UI test of the Lernplattform over the Chrome DevTools Protocol (CDP).
//
// Connects to an already running app instance that was started with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>
//   WEBVIEW2_USER_DATA_FOLDER=<own profile>
//   LERN_APP_DATEN=<own app data folder>
// (ui-test.ps1 does that), opens the vault copy without the native dialog and plays one pass:
// settings pages, the learning-time line on "Heute", the round feedback button (opened, never
// sent), subjects with the tabs of one subject, the note of a topic, the lesson list, the start
// choice (C/H/A), one lesson to the end with its images and a feedback sent from the running
// lesson, and a mock exam up to the grade. After every step: a screenshot in bilder/, console
// errors and the app's own error lines in the log. Writes protokoll.json and bericht.md.
//
//   node ui-test.mjs --vault <vault copy> [--port 9333] [--echt <real vault, never touched>]
//                    [--durchgang <file>]
//
// Which subject, lesson and answers the pass uses comes from a local JSON file (default
// durchgang.json next to this script, or --durchgang / LERN_UI_DURCHGANG). It is git-ignored on
// purpose: lesson content belongs in the vault, not in the code repo. durchgang.beispiel.json
// documents the structure, docs/TESTEN.md explains every field.
//
// Selectors prefer `data-testid` and fall back to the class names of builds without them.
//
// Exit code: 0 all steps passed, 1 at least one step failed, 2 setup failed (no connection,
// wrong vault, missing pass file). The test refuses to run against the real vault given by --echt.

import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HIER = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, standard) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : standard;
};
const PORT = Number(arg("port", "9333"));
const VAULT = path.resolve(arg("vault", path.join(HIER, "vault-kopie")));
const ECHT = arg("echt") ? path.resolve(arg("echt")) : null;
const BILDER = path.join(HIER, "bilder");
const FEEDBACK_TEXT = "UI-Test: automatisches Feedback aus ui-test.mjs, bitte ignorieren.";

const DURCHGANG = path.resolve(arg("durchgang", process.env.LERN_UI_DURCHGANG || path.join(HIER, "durchgang.json")));
const durchgang = ladeDurchgang(DURCHGANG);
const FACH = durchgang.fach;
const LEKTION = durchgang.lektion;
// Topic in "Fächer" that leads to the lesson; usually it has the lesson's title.
const THEMA = durchgang.thema ?? LEKTION;
const STUFE = durchgang.stufe ?? "C";
// Tabs the subject page must show (Aufgaben and Probe only appear with past exams in the vault).
// An older walkthrough may still name the tab by its former word.
const REITER = (durchgang.reiter ?? ["Themen"]).map((r) => (r === "Altprüfungen" || r === "Probeprüfungen" ? "Prüfung" : r));
const KERNAUSSAGE = durchgang.kernaussage;
// Per step id ({#...} in the lesson): text answer, "esc", {"auswahl": [i, ...]} or {"wette": i}.
const ANTWORT = durchgang.antworten;
// One step is first answered wrong on purpose (missing or extra factor 2), then hints, "Weiß ich nicht".
const FALSCH_FAKTOR_2 = durchgang.falsch;
// Step in which the feedback is sent from the running lesson (default: the wrong-answer step).
const FEEDBACK_SCHRITT = durchgang.feedback ?? FALSCH_FAKTOR_2.schritt;
// At least this many images (`:::bild`) the played lesson must show, each loaded as a data: URL.
const BILDER_MIN = durchgang.bilder ?? 0;
// Mock exam: subject, optional exam text, expected points, points per part, expected grade.
const PROBE = durchgang.probe ?? null;
// Daily limit the test sets for a moment in the copy when none is set (minutes).
const GRENZE_TEST = 600;

function ladeDurchgang(datei) {
  if (!fs.existsSync(datei)) {
    console.error(
      `Abbruch: Durchgangsdatei fehlt (${datei}).
` +
        `Kopiere durchgang.beispiel.json nach durchgang.json und trage Fach, Lektion, Antworten und Kernaussage ` +
        `einer Lektion aus deinem Vault ein (oder gib den Pfad mit --durchgang bzw. LERN_UI_DURCHGANG an).`,
    );
    process.exit(2);
  }
  let d;
  try {
    d = JSON.parse(fs.readFileSync(datei, "utf8"));
  } catch (e) {
    console.error(`Abbruch: Durchgangsdatei ${datei} ist kein gültiges JSON: ${e.message}`);
    process.exit(2);
  }
  const fehlt = ["fach", "lektion", "kernaussage"].filter((k) => typeof d[k] !== "string" || !d[k]);
  if (typeof d.antworten !== "object" || d.antworten === null) fehlt.push("antworten");
  if (typeof d.falsch?.schritt !== "string" || typeof d.falsch?.text !== "string") fehlt.push("falsch.schritt/falsch.text");
  if (d.stufe !== undefined && !["C", "H", "A"].includes(d.stufe)) fehlt.push("stufe (C, H oder A)");
  if (d.reiter !== undefined && !Array.isArray(d.reiter)) fehlt.push("reiter (Liste)");
  if (d.ergaenzen !== undefined && !Array.isArray(d.ergaenzen)) fehlt.push("ergaenzen (Liste)");
  if (d.bilder !== undefined && !(Number.isInteger(d.bilder) && d.bilder >= 0)) fehlt.push("bilder (ganze Zahl ab 0)");
  if (d.probe !== undefined && (typeof d.probe !== "object" || d.probe === null || typeof d.probe.fach !== "string")) {
    fehlt.push("probe.fach");
  }
  if (fehlt.length) {
    console.error(`Abbruch: In ${datei} fehlt oder stimmt nicht: ${fehlt.join(", ")}. Vorlage: durchgang.beispiel.json`);
    process.exit(2);
  }
  return d;
}

const gleicherPfad = (a, b) => path.normalize(a).toLowerCase().replace(/\\+$/, "") === path.normalize(b).toLowerCase().replace(/\\+$/, "");

if (ECHT && gleicherPfad(VAULT, ECHT)) {
  console.error(`Abbruch: --vault zeigt auf den echten Vault (${ECHT}).`);
  process.exit(2);
}

// --- log --------------------------------------------------------------------------------------

const lauf = {
  start: new Date().toISOString(),
  vault: VAULT,
  port: PORT,
  durchgang: DURCHGANG,
  schritte: [],
  konsole: [],
  befunde: [],
};
let offeneKonsole = [];
let bildNr = 0;

function notiere(eintrag) {
  const e = { zeit: new Date().toISOString(), ...eintrag };
  lauf.konsole.push(e);
  offeneKonsole.push(e);
}

function befund(text) {
  lauf.befunde.push(text);
  console.log(`  ! ${text}`);
}

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const einzeilig = (t) => (t ?? "").replace(/\s+/g, " ").trim();

async function bisWahr(page, fn, arg, timeout = 8000) {
  await page.waitForFunction(fn, arg, { timeout, polling: 100 });
}

/** CSS selector: the test id first, the class name of older builds as fallback. */
const T = (id, alt) => (alt ? `[data-testid="${id}"], ${alt}` : `[data-testid="${id}"]`);
const SEL = {
  vaultPfad: T("vault-pfad", "#e-vault p.pfad"),
  fachkarte: T("fachkarte", "li.fachkarte"),
  fachOeffnen: T("fach-oeffnen", "button.fachkarte-titel"),
  fachAnsicht: T("fach-ansicht", "section.fach-ansicht"),
  themaLernpfad: T("thema-lernpfad", "button.thema-titel"),
  lektionSuche: T("lektion-suche", "input.lernen-suche"),
  lektionWaehlen: T("lektion-waehlen", "button.lektion-zeile-titel"),
  startwahl: T("startwahl", "section.startwahl"),
  spieler: T("spieler", "section.spieler"),
  feld: T("spieler-feld", ".spieler-feld"),
  denkfeld: T("denkfeld", "textarea.denkfeld-eingabe"),
  ergebnis: T("ergebnis", ".feld-ergebnis"),
  hinweis: T("hinweis", "button.taste-h"),
  weiter: T("weiter"),
  wetteOption: T("wette-option", ".feld-wette-optionen button"),
  ende: T("lektion-ende", ".feld-ende"),
  feedbackStatus: T("feedback-status", ".feedback-status"),
  feedbackSymbol: T("feedback-symbol", "button.feedback-symbol"),
  notizKnopf: T("notiz-knopf", "button.notiz-knopf"),
  themaNotiz: T("thema-notiz", ".thema-notiz"),
  lernzeitHinweis: T("lernzeit-hinweis", ".lernzeit-hinweis"),
};

// --- vault copy: add what the pass needs (e.g. past exams) -------------------------------------

/** Copies folders named in `ergaenzen` into the vault copy, never into the real vault. */
function ergaenzeKopie() {
  const notizen = [];
  for (const e of durchgang.ergaenzen ?? []) {
    const ziel = path.resolve(VAULT, e.nach);
    if (!ziel.toLowerCase().startsWith(path.resolve(VAULT).toLowerCase() + path.sep)) {
      throw new Error(`ergaenzen.nach liegt außerhalb der Vault-Kopie: ${e.nach}`);
    }
    // A relative source is relative to the pass file (e.g. beispiel-ergaenzung/ next to it).
    const von = path.resolve(path.dirname(DURCHGANG), e.von);
    if (ECHT && gleicherPfad(von, ECHT)) throw new Error("ergaenzen.von zeigt auf den echten Vault");
    if (!fs.existsSync(von)) throw new Error(`ergaenzen.von fehlt: ${von}`);
    if (fs.existsSync(ziel)) {
      notizen.push(`Ergänzen übersprungen, liegt schon im Vault: ${e.nach}`);
      continue;
    }
    fs.cpSync(von, ziel, { recursive: true });
    notizen.push(`In die Kopie ergänzt: ${e.nach}`);
  }
  return notizen;
}

// --- connect ----------------------------------------------------------------------------------

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 15000 });
} catch (e) {
  console.error(`Keine Verbindung zum Debug-Anschluss ${PORT}: ${e.message}`);
  process.exit(2);
}
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => p.url().includes("tauri.localhost")) ?? ctx.pages()[0];
// The window may sit off-screen or behind other windows: emulate focus so focus/blur
// behaviour does not depend on what the user is doing on his desktop meanwhile.
const cdp = await ctx.newCDPSession(page);
await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});

page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") {
    notiere({ art: `console.${m.type()}`, text: m.text(), ort: m.location()?.url ?? "" });
  }
});
page.on("pageerror", (e) => notiere({ art: "pageerror", text: String(e.stack ?? e) }));
page.on("requestfailed", (r) =>
  notiere({ art: "requestfailed", text: `${r.method()} ${r.url()} ${r.failure()?.errorText ?? ""}` }),
);
page.on("response", (r) => {
  if (r.status() >= 400) notiere({ art: "http", text: `${r.status()} ${r.url()}` });
});

fs.rmSync(BILDER, { recursive: true, force: true });
fs.mkdirSync(BILDER, { recursive: true });

// --- helpers ----------------------------------------------------------------------------------

/** Error lines the app itself shows (not the console). */
async function appMeldungen() {
  return page.evaluate(() => {
    const sel = [".fehler", ".spieler-zeile", ".feedback-status", ".ansicht > p.gedaempft", ".startwahl [role=status]"];
    const out = [];
    for (const s of sel) {
      for (const el of document.querySelectorAll(s)) {
        const t = el.textContent.trim();
        if (t) out.push(`${s}: ${t}`);
      }
    }
    return out;
  });
}

/** Phase of the player, read from the DOM only. */
async function lage() {
  return page.evaluate((SEL) => {
    const spieler = document.querySelector(SEL.spieler);
    const feld = document.querySelector(SEL.feld);
    const artikel = [...document.querySelectorAll("article.schritt")];
    const letzter = artikel.at(-1);
    let phase = "liste";
    if (spieler) {
      if (feld?.querySelector(SEL.ende)) phase = "beendet";
      else if (feld?.querySelector(".denkfeld-titel")?.textContent.includes("Kernaussage")) phase = "kernaussage";
      else if (feld?.querySelector(".feld")) phase = "schritt";
      else if ([...(feld?.querySelectorAll("button") ?? [])].some((b) => b.textContent.startsWith("Los"))) phase = "einleitung";
      else phase = spieler.dataset.phase ?? "unbekannt";
    } else if (document.querySelector(SEL.startwahl)) phase = "startwahl";
    const erg = feld?.querySelector(SEL.ergebnis);
    const weiter = [...(feld?.querySelectorAll(".feld-weiter button") ?? [])].find((b) => b.textContent.startsWith("Weiter"));
    return {
      phase,
      schritt: letzter?.dataset.schritt ?? null,
      titel: letzter?.querySelector("h2")?.textContent ?? null,
      schritte: artikel.length,
      ergebnis: erg ? erg.innerText.replace(/\s+/g, " ").trim() : null,
      auswahl: feld?.querySelectorAll(".feld-auswahl label").length ?? 0,
      auswahlOffen: !!feld?.querySelector(".feld-auswahl:not([disabled])"),
      wette: !!feld?.querySelector(".feld-wette"),
      wetteOffen: (feld?.querySelectorAll(SEL.wetteOption).length ?? 0) > 0,
      textfeld: !!feld?.querySelector(SEL.denkfeld),
      hinweise: letzter?.querySelectorAll(".schritt-hinweise li").length ?? 0,
      loesung: !!letzter?.querySelector(".schritt-loesung"),
      weiter: weiter ? !weiter.disabled : false,
      knoepfe: [...(feld?.querySelectorAll("button") ?? [])].map((b) => `${b.textContent.trim()}${b.disabled ? " (aus)" : ""}`),
      zeile: feld?.querySelector(".spieler-zeile")?.textContent ?? null,
      stufe: document.querySelector(".spieler-stufe")?.innerText.replace(/\s+/g, " ").trim() ?? null,
      applet: document.querySelector(".spieler-applet")?.innerText.trim().slice(0, 80) ?? null,
    };
  }, SEL);
}

/**
 * How much of the current step can the learner actually see without scrolling: share of the
 * question and of the newest hint inside every scrolling ancestor and the window (0..1).
 */
async function sicht() {
  // The column glides to the new content (smooth scrolling): measure once it has settled.
  let vorher = null;
  for (let i = 0; i < 20; i++) {
    const jetzt = await page.evaluate(() => document.querySelector(".spieler-schritte")?.scrollTop ?? 0);
    if (jetzt === vorher) break;
    vorher = jetzt;
    await warte(100);
  }
  return page.evaluate(() => {
    function anteil(el) {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      let oben = Math.max(r.top, 0);
      let unten = Math.min(r.bottom, innerHeight);
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowY)) {
          const pr = p.getBoundingClientRect();
          oben = Math.max(oben, pr.top);
          unten = Math.min(unten, pr.bottom);
        }
      }
      return Math.round((Math.max(0, unten - oben) / Math.max(1, r.height)) * 100) / 100;
    }
    const art = [...document.querySelectorAll("article.schritt")].at(-1);
    const hinweise = art ? [...art.querySelectorAll(".schritt-hinweise li")] : [];
    const kinder = art ? [...art.children] : [];
    // The question is the paragraph block after the heading/explanation; take the last Markdown
    // block before hints/solution as a stand-in.
    const frage = kinder.filter((k) => !k.matches("h2, ol, ul, .schritt-loesung, button")).at(-1);
    return {
      titel: anteil(art?.querySelector("h2")),
      frage: anteil(frage),
      hinweis: anteil(hinweise.at(-1)),
      loesung: anteil(art?.querySelector(".schritt-loesung")),
    };
  });
}

const gemeldet = new Set();
function sichtBefund(s, wo) {
  const fehlt = Object.entries(s)
    .filter(([, v]) => v !== null && v < 0.5)
    .map(([k]) => k);
  for (const k of fehlt) {
    if (gemeldet.has(k)) continue;
    gemeldet.add(k);
    const was = { titel: "Die Überschrift", frage: "Die Frage", hinweis: "Der neueste Hinweis", loesung: "Die Lösung" }[k];
    befund(`Linke Spalte scrollt nicht mit: ${was} des aktuellen Schritts liegt außerhalb des sichtbaren Bereichs (zuerst bei ${wo}).`);
  }
  return `Sichtbar (Anteil): ${Object.entries(s).filter(([, v]) => v !== null).map(([k, v]) => `${k} ${v}`).join(", ")}`;
}

async function bild(name) {
  bildNr += 1;
  const datei = `${String(bildNr).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: path.join(BILDER, datei) });
  return datei;
}

/** One step of the pass: runs `fn`, then screenshot, console and app messages into the log. */
async function schritt(name, beschreibung, fn) {
  offeneKonsole = [];
  const t0 = Date.now();
  const s = { name, beschreibung, ok: true, notizen: [], bild: null, dauerMs: 0 };
  console.log(`- ${name}: ${beschreibung}`);
  try {
    const r = await fn(s);
    if (r) s.notizen.push(...[].concat(r));
  } catch (e) {
    s.ok = false;
    s.fehler = e.message.split("\n")[0];
    console.log(`  FEHLER: ${s.fehler}`);
  }
  s.dauerMs = Date.now() - t0;
  await warte(250);
  try {
    s.bild = await bild(name);
  } catch (e) {
    s.notizen.push(`Screenshot fehlgeschlagen: ${e.message}`);
  }
  s.meldungen = await appMeldungen().catch(() => []);
  s.konsole = offeneKonsole.map((k) => `${k.art}: ${k.text}`);
  for (const n of s.notizen) console.log(`  ${n}`);
  lauf.schritte.push(s);
  return s;
}

/**
 * Timed action: runs `tu`, then waits until `bis(neu, vorher)` holds (default: the player state
 * differs at all).
 */
async function handle(tu, vorher, timeout = 8000, bis = (neu, alt) => JSON.stringify(neu) !== JSON.stringify(alt)) {
  const t0 = Date.now();
  await tu();
  const ende = Date.now() + timeout;
  let neu = await lage();
  while (!bis(neu, vorher) && Date.now() < ende) {
    await warte(50);
    neu = await lage();
  }
  return { neu, ms: Date.now() - t0, geaendert: bis(neu, vorher) };
}

/** The core answered an attempt: new result, or the step or phase moved on. */
const beantwortet = (neu, alt) => neu.ergebnis !== alt.ergebnis || neu.schritt !== alt.schritt || neu.phase !== alt.phase || neu.loesung !== alt.loesung;

const textfeld = () => page.locator(SEL.feld).locator(SEL.denkfeld).first();

async function antworte(text) {
  const feld = textfeld();
  await feld.click();
  await feld.fill(text);
  // Measured after typing: the enabled send button alone must not count as the answer.
  const vorher = await lage();
  return handle(() => page.keyboard.press("Control+Enter"), vorher, 8000, beantwortet);
}

/** Buttons with the same label twice in the right column (e.g. two „Lösung zeigen“). */
async function doppelteKnoepfe(wo) {
  const k = (await lage()).knoepfe.map((t) => t.replace(/ \(aus\)$/, ""));
  const doppelt = [...new Set(k.filter((t, i) => k.indexOf(t) !== i))];
  if (doppelt.length) befund(`${wo}: Im Feld steht derselbe Knopf zweimal: ${doppelt.map((t) => `„${t}“`).join(", ")}.`);
}

// What the pass expects in the end-of-lesson tally.
const bilanzErwartet = { allein: 0, offen: 0, wetten: 0 };

function feldKnopf(beginn) {
  return page
    .locator(SEL.feld)
    .locator("button")
    .filter({ hasText: new RegExp(`^${esc(beginn)}`) })
    .first();
}

async function weiter() {
  const vorher = await lage();
  if (!vorher.weiter) return { neu: vorher, ms: 0, geaendert: false, gesperrt: true };
  return handle(() => feldKnopf("Weiter").click(), vorher);
}

const eingang = path.join(VAULT, "eingang");
const listeEingang = () =>
  fs.existsSync(eingang)
    ? fs.readdirSync(eingang, { recursive: true }).filter((f) => fs.statSync(path.join(eingang, f)).isFile())
    : [];

/** Frontmatter fields of a feedback file (flat `key: value` lines only). */
function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const felder = {};
  for (const z of (m?.[1] ?? "").split(/\r?\n/)) {
    const k = /^([a-z_]+):\s*(.*)$/.exec(z);
    if (k) felder[k[1]] = k[2].replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
  }
  return felder;
}

let feedbackGesendet = false;

/** Feedback from the round button while the lesson runs; checks the file and the context it carries. */
async function feedbackAusLektion(erwartet) {
  const vorherEingang = new Set(listeEingang());
  const vorLage = await lage();
  await schritt("feedback-offen", `Feedback aus der laufenden Lektion öffnen (Schritt ${erwartet.schritt ?? "-"})`, async () => {
    await page.locator('[data-testid="feedback-symbol"]').click();
    const dialog = page.getByRole("dialog", { name: "Feedback" });
    await dialog.waitFor({ timeout: 3000 });
    await dialog.locator("textarea").fill(FEEDBACK_TEXT);
    const fokus = await page.evaluate(() => document.activeElement?.tagName);
    return [`Dialog offen, Fokus auf ${fokus}`];
  });

  await schritt("feedback-gesendet", "Feedback senden, Datei in eingang/ mit Lektion, Schritt und Stufe prüfen", async () => {
    const dialog = page.getByRole("dialog", { name: "Feedback" });
    const t0 = Date.now();
    await dialog.getByRole("button", { name: /Senden/ }).click();
    await bisWahr(
      page,
      (sel) => /Danke, gespeichert|Nicht gespeichert/.test(document.querySelector(sel)?.textContent ?? ""),
      SEL.feedbackStatus,
      5000,
    );
    const status = await page.locator(SEL.feedbackStatus).first().innerText();
    const ms = Date.now() - t0;
    await warte(200);
    // The screenshot lands beside the note (eingang/feedback/bilder/); only the note counts here.
    const neu = listeEingang().filter((f) => !vorherEingang.has(f) && f.endsWith(".md"));
    if (neu.length !== 1) throw new Error(`Status „${status}“, aber ${neu.length} neue Notizen in eingang/`);
    feedbackGesendet = true;
    const inhalt = fs.readFileSync(path.join(eingang, neu[0]), "utf8");
    lauf.feedbackDatei = { datei: neu[0], inhalt };
    const f = frontmatter(inhalt);
    const notizen = [`Status „${status}“ nach ${ms} ms`, `Neue Datei: eingang/${neu[0]}`];
    notizen.push(`Kontext: ansicht=${f.ansicht ?? "-"}, lektion=${f.lektion ?? "-"}, schritt=${f.schritt ?? "-"}, stufe=${f.stufe ?? "-"}, letzte_eingabe=${f.letzte_eingabe ?? "-"}`);
    const fehlt = [];
    if (!f.lektion) fehlt.push("Lektion");
    if (erwartet.schritt && f.schritt !== erwartet.schritt) fehlt.push(`Schritt (erwartet ${erwartet.schritt}, steht ${f.schritt ?? "nichts"})`);
    if (f.stufe !== STUFE) fehlt.push(`Stufe (erwartet ${STUFE}, steht ${f.stufe ?? "nichts"})`);
    if (erwartet.eingabe && f.letzte_eingabe !== erwartet.eingabe) {
      notizen.push(`letzte_eingabe weicht ab: erwartet „${erwartet.eingabe}“`);
    }
    if (fehlt.length) {
      befund(`Feedback aus der laufenden Lektion: In der Datei fehlt oder stimmt nicht: ${fehlt.join(", ")}.`);
      throw new Error(`Feedback-Kontext unvollständig: ${fehlt.join(", ")}`);
    }
    return notizen;
  });

  await schritt("feedback-zu", "Overlay schließt sich von selbst, die Lektion steht noch am selben Schritt", async () => {
    await page.getByRole("dialog", { name: "Feedback" }).waitFor({ state: "detached", timeout: 4000 });
    const fokus = await page.evaluate(() => {
      const el = document.activeElement;
      return el ? `${el.tagName.toLowerCase()}${el.className ? "." + String(el.className).split(" ")[0] : ""}` : "nichts";
    });
    const l = await lage();
    if (l.schritt !== vorLage.schritt || l.phase !== vorLage.phase) {
      throw new Error(`Lektion hat sich verändert: vorher ${vorLage.phase}/${vorLage.schritt}, jetzt ${l.phase}/${l.schritt}`);
    }
    const imSpieler = await page.evaluate((sel) => !!document.activeElement?.closest(sel), SEL.spieler);
    if (!imSpieler) befund(`Nach dem Feedback liegt der Fokus nicht in der Lektion, sondern auf ${fokus}; mit der Tastatur geht es erst nach einem Klick weiter.`);
    return [`Fokus danach: ${fokus}`, `Lektion weiter bei ${l.phase}/${l.schritt}`];
  });
}

// --- the pass ---------------------------------------------------------------------------------

const nav = page.locator("header.kopfzeile");
// A place of the header, or one of today's views in the row of the Ablage (UI-G-1), opened first.
const navKnopf = (name) => ({
  click: async () => {
    const reihe = page.locator("nav.ablage-reihe").getByRole("button", { name, exact: true });
    const kopf = nav.getByRole("button", { name, exact: true });
    if ((await kopf.count()) > 0) return kopf.click();
    if ((await reihe.count()) === 0) await nav.getByRole("button", { name: "Ablage", exact: true }).click();
    await reihe.click();
  },
});
const haupt = page.locator("main.hauptbereich");
let abbruch = null;

await schritt("start", "Vault-Kopie ergänzen, App neu laden, Kopie über localStorage öffnen", async () => {
  const notizen = ergaenzeKopie();
  await page.evaluate((p) => {
    localStorage.clear();
    localStorage.setItem("lern.letzterVault", p);
  }, VAULT);
  const t0 = Date.now();
  await page.reload({ waitUntil: "load" });
  await nav.waitFor({ timeout: 15000 });
  const ms = Date.now() - t0;
  const fokus = await page.evaluate(() => document.querySelector(".shell")?.classList.contains("fokus"));
  if (fokus) throw new Error("Fokus-Modus ist an, Kopfzeile fehlt");
  const eintraege = await nav.locator("button").allInnerTexts();
  const live = await page.locator(".live-marke").count();
  if (live > 0) befund("Die LIVE-Marke ist im Release-Build sichtbar.");
  await haupt.locator("h1").first().waitFor({ timeout: 8000 });
  const h1 = await haupt.locator("h1").first().innerText();
  return [
    ...notizen,
    `Neu laden bis Kopfzeile sichtbar: ${ms} ms`,
    `Kopfzeile: ${eintraege.map(einzeilig).join(" | ")}`,
    `Startansicht: ${h1}`,
  ];
});

await schritt("einstellungen", "Einstellungen: Seiten da, offen ist die Vault-Kopie", async () => {
  await navKnopf("Einstellungen").click();
  // Since 30. 10. the settings are pages; the vault path stands on "Über". Older builds show all at once.
  const seiten = page.locator('.einstellungen-index [role="tab"]');
  const mitSeiten = (await seiten.count()) > 0;
  if (mitSeiten) await page.locator(T("einstellungen-ueber")).first().click();
  const pfadEl = page.locator(SEL.vaultPfad).first();
  await pfadEl.waitFor({ timeout: 8000 });
  const pfad = (await pfadEl.innerText()).trim();
  if (!gleicherPfad(pfad, VAULT)) {
    abbruch = `Falscher Vault offen: ${pfad}`;
    throw new Error(abbruch);
  }
  const abschnitte = mitSeiten
    ? (await seiten.allInnerTexts()).map(einzeilig)
    : (await page.locator(".einstellungen-inhalt h2").allInnerTexts()).map(einzeilig);
  const erwartet = mitSeiten
    ? ["Darstellung", "Lernen", "Daten", "Feedback", "Über"]
    : ["Aussehen", "Schrift", "Anordnung", "Lernen", "Vault und Gerät"];
  const fehlen = erwartet.filter((a) => !abschnitte.includes(a));
  if (fehlen.length) throw new Error(`Abschnitte fehlen: ${fehlen.join(", ")} (da: ${abschnitte.join(", ")})`);
  const version = einzeilig(await page.locator("#e-ueber").innerText().catch(() => ""));
  const testids = (await page.locator('[data-testid="vault-pfad"]').count()) > 0;
  return [
    `Vault: ${pfad}`,
    `Abschnitte: ${abschnitte.join(" | ")}`,
    `Über die App: ${version}`,
    `Build mit data-testid: ${testids ? "ja" : "nein (Selektoren fallen auf Klassennamen zurück)"}`,
  ];
});

if (abbruch) {
  await ende(2);
}

const SEITEN = [
  ["darstellung", "Darstellung"],
  ["lernen", "Lernen"],
  ["daten", "Daten"],
  ["feedback", "Feedback"],
  ["tutor", "Tutor"],
  ["ueber", "Über"],
];
const seitenPanel = () => page.locator('.einstellungen-inhalt[role="tabpanel"]').first();

/** Opens a settings page by its tab and waits until the panel and the address show it. */
async function einstellungsSeite(id) {
  if ((await page.locator(".einstellungen-index").count()) === 0) await navKnopf("Einstellungen").click();
  await page.locator(T(`einstellungen-${id}`)).first().click();
  await bisWahr(
    page,
    (id) => document.querySelector('.einstellungen-inhalt[role="tabpanel"]')?.dataset.seite === id && location.hash === `#einstellungen/${id}`,
    id,
    4000,
  );
}

await schritt("einstellungen-seiten", "Einstellungen: jede Seite einzeln, Adresse #einstellungen/<seite>", async () => {
  if ((await page.locator('.einstellungen-index [role="tab"]').count()) === 0) throw new Error("Build ohne Seiten in den Einstellungen");
  const notizen = [];
  for (const [id, titel] of SEITEN) {
    await einstellungsSeite(id).catch(async () => {
      const ist = await page.evaluate(() => ({ seite: document.querySelector('.einstellungen-inhalt[role="tabpanel"]')?.dataset.seite, hash: location.hash }));
      throw new Error(`Seite ${id}: Panel ${ist.seite ?? "-"}, Adresse ${ist.hash || "(leer)"}`);
    });
    const tab = page.locator(T(`einstellungen-${id}`)).first();
    if ((await tab.getAttribute("aria-selected")) !== "true") throw new Error(`Reiter „${titel}“ ist nicht ausgewählt`);
    const panel = seitenPanel();
    // Closed help text: not visible, but in the document (design/Hilfe.tsx).
    const kurz = einzeilig(await page.locator(".einstellungen .ansicht-kopf .hilfe-text").first().textContent().catch(() => ""));
    const ueberschriften = (await panel.locator("h2").allInnerTexts()).map(einzeilig);
    if (!kurz && ueberschriften.length === 0) throw new Error(`Seite „${titel}“ ist leer`);
    notizen.push(`${titel}: ${ueberschriften.join(", ") || kurz}`);
  }
  await bild("einstellungen-ueber");
  return notizen;
});

await schritt("version-und-neu", "Version sichtbar, Was ist neu: aufklappen, Feedback zum Eintrag, abhaken", async () => {
  const marke = einzeilig(await page.locator(T("version-marke")).first().innerText());
  const info = einzeilig(await page.locator(T("version-info")).first().innerText());
  if (!/^v\d+\.\d+\.\d+/.test(marke)) throw new Error(`Kopfzeile zeigt keine Version: ${marke}`);
  if (!info.includes(marke)) throw new Error(`Über zeigt eine andere Version (${info}) als die Kopfzeile (${marke})`);
  if (/LIVE/.test(marke)) befund("Die Version in der Kopfzeile sagt LIVE, im Release-Build darf sie das nicht.");

  const klapp = page.locator(T("was-ist-neu")).first();
  if ((await klapp.getAttribute("aria-expanded")) !== "true") await klapp.click();
  const zeilen = page.locator(".neu-liste > li");
  const vorher = await zeilen.count();
  if (vorher === 0) throw new Error("Was ist neu: keine Einträge");
  const erste = zeilen.first();
  const id = await erste.getAttribute("data-id");
  const titel = einzeilig(await erste.locator(".neu-titel").innerText());
  await bild("was-ist-neu");

  await erste.getByRole("button", { name: `Feedback zu: ${titel}` }).click();
  const dialog = page.locator('[role="dialog"][aria-label="Feedback"]');
  await dialog.waitFor({ timeout: 4000 });
  const bezug = await dialog.getByLabel("Kommentar zu Markierung 1").getAttribute("placeholder");
  if (!bezug?.includes(titel)) throw new Error(`Feedback nennt den Eintrag nicht: ${bezug}`);
  // Leaves no draft behind for the feedback step further down.
  await dialog.getByRole("button", { name: "Markierung 1 löschen" }).click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: 4000 });

  await erste.getByRole("checkbox", { name: `Abhaken: ${titel}` }).click();
  await bisWahr(page, (n) => document.querySelectorAll(".neu-liste > li").length === n, vorher - 1, 4000);
  const datei = JSON.parse(fs.readFileSync(path.join(VAULT, "neuigkeiten.json"), "utf8"));
  if (!datei.abgehakt?.includes(id)) throw new Error(`neuigkeiten.json nennt ${id} nicht: ${JSON.stringify(datei)}`);

  await navKnopf("Heute").click();
  if ((await page.locator(".neu-karte").count()) > 0) throw new Error("Die Karte steht noch auf Heute");
  await einstellungsSeite("ueber");
  const offen = await page.locator(T("was-ist-neu")).first().getAttribute("aria-expanded");
  if (offen !== "true") throw new Error("Die Liste hat vergessen, dass sie offen war");
  if ((await page.locator(".neu-liste > li").count()) !== vorher - 1) throw new Error("Abgehakter Eintrag ist wieder da");
  return [`Kopfzeile: ${marke}`, `Über: ${info}`, `abgehakt: ${titel}`, `offen bleibt nach Ansichtswechsel: ${offen}`];
});

/** Value of the daily limit on the settings page "Lernen" ("" = none), once it is loaded. */
async function leseGrenze() {
  await einstellungsSeite("lernen");
  await bisWahr(page, () => {
    const f = document.querySelector("#tagesgrenze");
    return f && !f.disabled;
  });
  return (await page.locator("#tagesgrenze").inputValue()).trim();
}

/** Changes the daily limit (must differ from the stored one, else "Speichern" stays off). */
async function setzeGrenze(wert) {
  await leseGrenze();
  const feld = page.locator("#tagesgrenze");
  await feld.fill(wert);
  await page.locator("form", { has: feld }).getByRole("button", { name: "Speichern" }).click();
  await bisWahr(page, () => /Gespeichert|Keine Obergrenze/.test(document.querySelector("#tagesgrenze-meldung")?.textContent ?? ""), null, 5000);
  return einzeilig(await page.locator("#tagesgrenze-meldung").innerText());
}

/** The learning-time line on "Heute", or null. It is read after the view shows. */
async function heuteZeile(erwartet) {
  await navKnopf("Heute").click();
  await haupt.locator("h1").first().waitFor({ timeout: 8000 });
  const z = page.locator(SEL.lernzeitHinweis).first();
  if (erwartet) await z.waitFor({ timeout: 4000 }).catch(() => {});
  else await warte(1200);
  return (await z.count()) ? einzeilig(await z.innerText()) : null;
}

await schritt("lernzeit-heute", "Tagesgrenze nicht ständig sichtbar: tagsüber keine Lernzeit-Zeile, abends nur die gelernte Zeit", async () => {
  const original = await leseGrenze();
  const abends = new Date().getHours() >= 18;
  const gesetzt = original === "" ? await setzeGrenze(String(GRENZE_TEST)) : null;
  const zeile = await heuteZeile(abends);
  await bild("lernzeit-mit-grenze");
  const zurueck = gesetzt ? await setzeGrenze("") : null;
  if (zeile && /von \d+ Minuten/.test(zeile)) throw new Error(`Auf Heute steht die Grenze: „${zeile}“`);
  if (zeile && !abends && !/reicht/.test(zeile)) throw new Error(`Tagsüber steht Lernzeit auf Heute: „${zeile}“`);
  return [`Grenze ${original || GRENZE_TEST} min${gesetzt ? ` („${gesetzt}“)` : ""}`, `Heute: ${zeile ? `„${zeile}“` : "keine Zeile"}`, ...(zurueck ? [`wieder entfernt: ${zurueck}`] : [])];
});

await schritt("feedback-symbol", "Rundes Feedback-Symbol unten rechts: Dialog mit Fokus im Feld, Art, Stelle markieren und Esc; nicht senden", async () => {
  const vorherEingang = new Set(listeEingang());
  // The round button stays only where Hans' bar is not (UI-G-2); there /feedback replaces it.
  await navKnopf("Bau").click();
  const symbol = page.locator(SEL.feedbackSymbol).first();
  await symbol.waitFor({ timeout: 4000 });
  const lageSymbol = await symbol.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { rechts: Math.round(innerWidth - r.right), unten: Math.round(innerHeight - r.bottom), b: Math.round(r.width), h: Math.round(r.height), rund: getComputedStyle(el).borderRadius };
  });
  if (lageSymbol.rechts > 80 || lageSymbol.unten > 120) befund(`Feedback-Symbol liegt nicht unten rechts (Abstand rechts ${lageSymbol.rechts} px, unten ${lageSymbol.unten} px).`);
  const t0 = Date.now();
  await symbol.click();
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await dialog.waitFor({ timeout: 3000 });
  // The field takes text at once; the screenshot is only taken on sending (0.8.11, B4).
  await bisWahr(page, () => document.activeElement?.matches('[role="dialog"][aria-label="Feedback"] textarea') ?? false, null, 3000).catch(() => {});
  const fokusMs = Date.now() - t0;
  const fokus = await page.evaluate(() => document.activeElement?.matches('[role="dialog"][aria-label="Feedback"] textarea') ?? false);
  if (await page.locator(SEL.feedbackSymbol).count()) befund("Das Feedback-Symbol bleibt sichtbar, während der Dialog offen ist (es landet im Screenshot).");
  const gruppe = dialog.getByRole("group", { name: "Art des Feedbacks" });
  const arten = (await gruppe.getByRole("button").allInnerTexts()).map(einzeilig);
  const wunsch = gruppe.getByRole("button", { name: "Wunsch", exact: true });
  await wunsch.click();
  if ((await wunsch.getAttribute("aria-pressed")) !== "true") throw new Error("Art „Wunsch“ lässt sich nicht wählen");
  await bild("feedback-symbol-dialog");
  if (!fokus) throw new Error("Nach dem Öffnen steht der Fokus nicht im Feedback-Feld");
  await dialog.getByRole("button", { name: /Stelle markieren/ }).click();
  const ebene = page.getByRole("dialog", { name: "Stelle markieren" });
  await ebene.waitFor({ timeout: 3000 });
  const leiste = einzeilig(await ebene.locator(".markier-leiste").innerText().catch(() => ""));
  await page.keyboard.press("Escape");
  await ebene.waitFor({ state: "detached", timeout: 3000 });
  await dialog.waitFor({ timeout: 3000 });
  // Take the kind back and close: the draft stays empty, so the lesson feedback later starts fresh.
  await wunsch.click();
  await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
  await dialog.waitFor({ state: "detached", timeout: 3000 });
  await symbol.waitFor({ timeout: 3000 });
  await warte(300);
  const neu = listeEingang().filter((f) => !vorherEingang.has(f));
  if (neu.length) throw new Error(`Nichts gesendet, aber neu in eingang/: ${neu.join(", ")}`);
  return [
    `Symbol: ${lageSymbol.b}×${lageSymbol.h} px, rechts ${lageSymbol.rechts} px, unten ${lageSymbol.unten} px, Radius ${lageSymbol.rund}`,
    `Arten: ${arten.join(" | ")}, „Wunsch“ gewählt und zurückgenommen`,
    `Feld fokussiert nach ${fokusMs} ms (Klick bis Fokus)`,
    `Markieren: „${leiste}“, mit Esc beendet, Dialog wieder da`,
    "Geschlossen ohne Senden, eingang/ unverändert",
  ];
});

/** Opens the subject overview (a second click if a subject page was still open). */
async function zuDenFaechern(name) {
  const karte = page.locator(SEL.fachkarte).filter({ hasText: name }).first();
  await navKnopf("Fächer").click();
  if (await karte.waitFor({ timeout: 3000 }).then(() => true, () => false)) return karte;
  await navKnopf("Fächer").click();
  await karte.waitFor({ timeout: 8000 });
  return karte;
}

const fachkarte = () => page.locator(SEL.fachkarte).filter({ hasText: FACH }).first();

await schritt("faecher", `Fächer öffnen, Karte ${FACH} suchen`, async () => {
  const t0 = Date.now();
  await navKnopf("Fächer").click();
  await fachkarte().waitFor({ timeout: 8000 });
  const notizen = [`Fächer geladen in ${Date.now() - t0} ms`];
  const karten = await page.locator(SEL.fachkarte).allInnerTexts();
  notizen.push(`Karten: ${karten.map((t) => einzeilig(t).slice(0, 120)).join(" || ")}`);
  const countdown = await fachkarte().locator(".countdown").count();
  if (!countdown) notizen.push(`Kein Countdown auf der Karte ${FACH} (Prüfungsdatum im Fach gesetzt?).`);
  return notizen;
});

await schritt("fach-seite", `${FACH} öffnen: Fach-Seite mit Reitern`, async () => {
  await fachkarte().locator(SEL.fachOeffnen).first().click();
  const ansicht = page.locator(SEL.fachAnsicht).first();
  await ansicht.waitFor({ timeout: 8000 });
  const titel = einzeilig(await ansicht.locator("h1").first().innerText());
  if (!titel.includes(FACH)) throw new Error(`Fach-Seite zeigt „${titel}“`);
  const reiterListe = page.getByRole("tablist", { name: "Reiter des Fachs" });
  // The past exams are read after the page shows: give the tabs a moment.
  if (REITER.length > 1) await reiterListe.waitFor({ timeout: 4000 }).catch(() => {});
  const reiter = (await reiterListe.count()) ? await reiterListe.getByRole("tab").evaluateAll((tabs) => tabs.map((t) => t.getAttribute("aria-label"))) : ["Themen"];
  const fehlen = REITER.filter((r) => !reiter.includes(r));
  if (fehlen.length) {
    // Why: ask the core directly which exam files it could not read.
    const kaputt = await page
      .evaluate(async (titel) => {
        const inv = window.__TAURI_INTERNALS__?.invoke;
        if (!inv) return null;
        const u = await inv("faecher_uebersicht");
        const fach = u.faecher.find((f) => f.titel.includes(titel));
        if (!fach) return null;
        const a = await inv("altpruefungen", { fachId: fach.id });
        return { pruefungen: a.pruefungen.length, kaputt: a.kaputt.map((k) => `${k.pfad}: ${k.grund}`) };
      }, FACH)
      .catch((e) => ({ fehler: String(e) }));
    throw new Error(
      `Reiter fehlen: ${fehlen.join(", ")} (da: ${reiter.join(", ")}). Aufgaben und Probeprüfungen erscheinen nur mit lesbaren Altprüfungen im Vault (faecher/<fach>/pruefungen/, siehe „ergaenzen“). Kern: ${JSON.stringify(kaputt)}`,
    );
  }
  return [`Titel: ${titel}`, `Reiter: ${reiter.join(" | ")}`];
});

const fachReiter = (name) => page.getByRole("tablist", { name: "Reiter des Fachs" }).getByRole("tab", { name, exact: true });

if (REITER.includes("Aufgaben")) {
  await schritt("fach-aufgaben", "Reiter „Aufgaben“", async () => {
    await fachReiter("Aufgaben").click();
    const panel = page.getByRole("tabpanel", { name: "Aufgaben" });
    await panel.waitFor({ timeout: 4000 });
    if ((await fachReiter("Aufgaben").getAttribute("aria-selected")) !== "true") throw new Error("Reiter ist nicht ausgewählt");
    const bloecke = await panel.locator(".aufgaben-block").count();
    const text = einzeilig(await panel.innerText()).slice(0, 160);
    if (!bloecke && !text) throw new Error("Reiter „Aufgaben“ ist leer");
    return [`${bloecke} Prüfungen mit Teilaufgaben`, `Anfang: ${text}`];
  });
}

if (REITER.includes("Prüfung")) {
  await schritt("fach-probe", "Reiter „Prüfung“", async () => {
    await fachReiter("Prüfung").click();
    const panel = page.getByRole("tabpanel", { name: "Prüfung" });
    await panel.waitFor({ timeout: 4000 });
    await panel.locator("h2").first().waitFor({ timeout: 4000 });
    const titel = einzeilig(await panel.locator("h2").first().innerText());
    const text = einzeilig(await panel.innerText()).slice(0, 160);
    return [`Überschrift: ${titel}`, `Anfang: ${text}`];
  });
}

await schritt("fach-themen", `Reiter „Themen“, Kapitel mit „${THEMA}“ suchen`, async () => {
  if (await fachReiter("Themen").count()) await fachReiter("Themen").click();
  const kapitel = page.getByRole("tablist", { name: "Kapitel" }).getByRole("tab");
  const n = await kapitel.count();
  const namen = (await kapitel.allInnerTexts()).map(einzeilig);
  const thema = page.locator(SEL.themaLernpfad).filter({ hasText: new RegExp(`^${esc(THEMA)}$`) });
  for (let i = 0; i < n && (await thema.count()) === 0; i++) {
    await kapitel.nth(i).click();
    await warte(100);
  }
  if ((await thema.count()) === 0) throw new Error(`Thema „${THEMA}“ in keinem Kapitel gefunden`);
  const aktiv = einzeilig(await page.getByRole("tablist", { name: "Kapitel" }).getByRole("tab", { selected: true }).innerText());
  const themen = await page.locator(SEL.themaLernpfad).count();
  return [`Kapitel: ${namen.join(" | ")}`, `Gewählt: ${aktiv}, ${themen} Themen darin`];
});

/** Note files in the copy (notizen/) whose text contains `text`. */
function notizDateienMit(text) {
  const ordner = path.join(VAULT, "notizen");
  if (!fs.existsSync(ordner)) return [];
  return fs
    .readdirSync(ordner, { recursive: true })
    .filter((f) => f.endsWith(".md") && fs.readFileSync(path.join(ordner, f), "utf8").includes(text));
}

await schritt("thema-notiz", `Notiz zu „${THEMA}“: Knopf „Notiz“ klappt auf, tippen, „Gespeichert“`, async () => {
  const zeile = page.locator("li.thema-zeile", { has: page.locator(SEL.themaLernpfad).filter({ hasText: new RegExp(`^${esc(THEMA)}$`) }) }).first();
  const knopf = zeile.locator(SEL.notizKnopf).first();
  if ((await knopf.count()) === 0) throw new Error("Kein Knopf „Notiz“ beim Thema");
  await knopf.click();
  const notiz = zeile.locator(SEL.themaNotiz).first();
  await notiz.waitFor({ timeout: 4000 });
  if ((await knopf.getAttribute("aria-expanded")) !== "true") befund("Der Knopf „Notiz“ meldet aufgeklappt nicht (aria-expanded).");
  const feld = notiz.locator("textarea").first();
  // The note loads after opening: wait for the field or, if it has text, the preview (a click edits it).
  await notiz.locator("textarea, button").first().waitFor({ timeout: 4000 });
  if ((await feld.count()) === 0) await notiz.getByRole("button").first().click();
  await feld.waitFor({ timeout: 3000 });
  const vorher = await feld.inputValue();
  const zusatz = `UI-Test-Notiz ${Date.now()}`;
  await feld.click();
  await page.keyboard.press("Control+End");
  await feld.pressSequentially(`${vorher ? "\n" : ""}${zusatz}`, { delay: 5 });
  const status = notiz.getByRole("status");
  await bisWahr(page, (sel) => [...document.querySelectorAll(`${sel} [role="status"]`)].some((s) => /^Gespeichert/.test(s.textContent.trim())), SEL.themaNotiz, 6000).catch(() => {});
  const text = einzeilig(await status.innerText().catch(() => ""));
  await bild("thema-notiz");
  if (!/^Gespeichert/.test(text)) throw new Error(`Status nach dem Tippen: „${text || "nichts"}“ statt „Gespeichert“`);
  const dateien = notizDateienMit(zusatz);
  if (dateien.length !== 1) throw new Error(`Text steht in ${dateien.length} Dateien unter notizen/ statt in einer`);
  // Fold it again: leaving writes what is still open.
  await knopf.click();
  await notiz.waitFor({ state: "detached", timeout: 3000 });
  return [`Status: „${text}“`, `Datei in der Kopie: notizen/${dateien[0]}`, vorher ? "Notiz hatte schon Text, Zeile angehängt" : "Neue Notiz angelegt"];
});

await schritt("thema-oeffnen", `Thema „${THEMA}“ öffnen: Lernpfad mit Stufenwahl`, async () => {
  const t0 = Date.now();
  await page.locator(SEL.themaLernpfad).filter({ hasText: new RegExp(`^${esc(THEMA)}$`) }).first().click();
  await bisWahr(
    page,
    (sel) => document.querySelector(sel.startwahl) || document.querySelector(".lernpfad-filter") || document.querySelector(sel.spieler),
    SEL,
    8000,
  );
  const nachher = await page.evaluate((sel) => ({
    ansicht: document.querySelector(".shell")?.dataset.ansicht,
    startwahl: document.querySelector(sel.startwahl)?.querySelector("h1")?.textContent ?? null,
    filter: document.querySelector(".lernpfad-filter")?.textContent ?? null,
  }), SEL);
  if (nachher.ansicht !== "lernen") throw new Error(`Thema öffnet nicht „Lernen“ (Ansicht ${nachher.ansicht})`);
  if (nachher.startwahl !== LEKTION && !nachher.filter) throw new Error(`Weder Stufenwahl noch Liste: ${JSON.stringify(nachher)}`);
  return [`Nach ${Date.now() - t0} ms: ${nachher.startwahl ? `Stufenwahl für „${nachher.startwahl}“` : `Liste „${nachher.filter}“`}`];
});

await schritt("tutor", "Tutor: Seite mit freier Frage, ohne Schlüssel bleibt alles bedienbar", async () => {
  await navKnopf("Tutor").click();
  await page.locator("#gefuehrt-titel", { hasText: "Tutor" }).waitFor({ timeout: 4000 });
  await page.locator('[data-testid="frei-feld"]').waitFor({ timeout: 4000 });
  return ["Seite „Tutor“ mit Feld für freie Fragen"];
});

await schritt("notizen", "Notizen: Liste, Seite mit Live-Vorschau, Speichern, Löschen und Rückgängig", async () => {
  await navKnopf("Notizen").click();
  const liste = page.locator('[data-testid="notizen-liste"]');
  await liste.waitFor({ timeout: 6000 });
  const zuThema = liste.locator('[data-testid="notiz-zeile"]', { hasText: `Notiz: ${THEMA}` }).first();
  await zuThema.waitFor({ timeout: 4000 });
  await zuThema.click();
  // The editor is loaded on demand, so this also proves that its chunk arrives.
  const editor = page.locator('[data-testid="notiz-editor"] .cm-content');
  await editor.waitFor({ timeout: 8000 });
  const zusatz = `UI-Test-Seite ${Date.now()}`;
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(`
${zusatz} $E=mc^2$`, { delay: 5 });
  const status = page.locator('[data-testid="notiz-status"]');
  await status.filter({ hasText: /^Gespeichert/ }).waitFor({ timeout: 6000 });
  // Live preview: once the cursor leaves the line, the formula stands there rendered.
  await page.keyboard.press("Enter");
  await page.locator('[data-testid="notiz-editor"] .cm-formel-bild .katex').first().waitFor({ timeout: 4000 });
  await bild("notizen-seite");
  if (notizDateienMit(zusatz).length !== 1) throw new Error("Der Text der Seite steht nicht in genau einer Datei");
  await page.locator(".notiz-seite .brotkrumen").getByRole("button", { name: "Notizen" }).click();

  await liste.locator('[data-testid="notiz-neu"]').click();
  const titel = `UI-Test-frei ${Date.now()}`;
  const titelFeld = page.locator('[data-testid="notiz-titel"]');
  await titelFeld.waitFor({ timeout: 4000 });
  await titelFeld.fill(titel);
  await page.locator('[data-testid="notiz-loeschen"]').waitFor({ timeout: 4000 });
  await page.locator('[data-testid="notiz-loeschen"]').click();
  const rueck = page.locator('[data-testid="notiz-rueckgaengig"]');
  await rueck.waitFor({ timeout: 4000 });
  const korb = path.join(VAULT, "papierkorb", "notizen");
  const imKorb = () => (fs.existsSync(korb) ? fs.readdirSync(korb).filter((f) => f.endsWith(".md")).length : 0);
  if (imKorb() !== 1) throw new Error(`${imKorb()} Dateien im Papierkorb statt einer`);
  await rueck.getByRole("button", { name: "Rückgängig" }).click();
  await rueck.waitFor({ state: "detached", timeout: 4000 });
  if (imKorb() !== 0) throw new Error("Rückgängig hat die Datei nicht zurückgeholt");
  return [`Seite gespeichert: ${zusatz}`, `Freie Notiz gelöscht und zurückgeholt: ${titel}`];
});

await schritt("lernen-liste", "Lernen: Lektionsliste nach Kapiteln, Suche", async () => {
  await navKnopf("Lernen").click();
  // From the topic's start choice back to its list, then to all lessons.
  const zurueck = page.locator(SEL.startwahl).getByRole("button", { name: "Lektionen", exact: true });
  if (await zurueck.count()) await zurueck.click();
  const alle = page.locator(".lernpfad-filter").getByRole("button", { name: "Alle Lektionen" });
  if (await alle.count()) await alle.click();
  const t0 = Date.now();
  await page.locator(SEL.lektionWaehlen).first().waitFor({ timeout: 8000 });
  const n = await page.locator(SEL.lektionWaehlen).count();
  const kapitel = (await page.locator("section.lernen-kapitel").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))));
  const suche = page.locator(SEL.lektionSuche).first();
  const wort = LEKTION.split(/\s+/)[0];
  await suche.fill(wort);
  await warte(200);
  const treffer = await page.locator(SEL.lektionWaehlen).count();
  const zahl = einzeilig(await page.locator(".lernen-zahl").innerText().catch(() => ""));
  if (treffer === 0) throw new Error(`Suche „${wort}“ findet nichts`);
  if (treffer >= n && n > 1) throw new Error(`Suche „${wort}“ filtert nicht (${treffer} von ${n})`);
  return [`${n} Lektionen in ${kapitel.length} Kapiteln (${Date.now() - t0} ms)`, `Kapitel: ${kapitel.join(" | ")}`, `Suche „${wort}“: ${treffer} Treffer, Anzeige „${zahl}“`];
});

await schritt("lektion-waehlen", `„${LEKTION}“ wählen: Stufenwahl`, async () => {
  const knopf = page.locator(SEL.lektionWaehlen).filter({ hasText: new RegExp(`^${esc(LEKTION)}$`) });
  if ((await knopf.count()) !== 1) throw new Error(`Lektion „${LEKTION}“ ${await knopf.count()}× gefunden`);
  await knopf.click();
  const wahl = page.locator(SEL.startwahl).first();
  await wahl.waitFor({ timeout: 4000 });
  const titel = einzeilig(await wahl.locator("h1").innerText());
  if (titel !== LEKTION) throw new Error(`Stufenwahl zeigt „${titel}“`);
  const optionen = (await wahl.locator(".startwahl-name").allInnerTexts()).map(einzeilig);
  const haupt = einzeilig(await wahl.locator(".startwahl-option.primaer .startwahl-name").innerText().catch(() => "keine"));
  const meta = einzeilig(await wahl.locator(".startwahl-kopf p").innerText().catch(() => ""));
  if (optionen.length !== 3) throw new Error(`${optionen.length} Stufen statt 3: ${optionen.join(", ")}`);
  return [`Optionen: ${optionen.join(" | ")}`, `Hauptknopf: ${haupt}`, `Ort: ${meta}`];
});

await schritt("stufe-waehlen", `Stufe ${STUFE} wählen, Spieler offen`, async () => {
  const wahl = page.locator(SEL.startwahl).first();
  const knopf = wahl.locator(`[data-testid="stufe-${STUFE}"]`);
  const ziel = (await knopf.count())
    ? knopf
    : wahl.locator(".startwahl-option").filter({ has: page.locator(".modus-zeichen", { hasText: new RegExp(`^${STUFE}$`) }) });
  const name = einzeilig(await ziel.locator(".startwahl-name").innerText());
  const t0 = Date.now();
  await ziel.click();
  await page.locator(SEL.spieler).first().waitFor({ timeout: 8000 });
  const l = await lage();
  if (!l.stufe?.includes(name)) throw new Error(`Spieler zeigt Stufe „${l.stufe}“ statt „${name}“`);
  return [`„${name}“ gewählt, Spieler offen nach ${Date.now() - t0} ms, Phase ${l.phase}`, `Kopf: ${l.stufe}`, `Knöpfe: ${l.knoepfe.join(" | ")}`];
});

await schritt("einleitung-los", "Einleitung: „Los“", async () => {
  const vorher = await lage();
  if (vorher.phase !== "einleitung") return [`Keine Einleitung, Phase ${vorher.phase}`];
  const r = await handle(() => feldKnopf("Los").click(), vorher);
  // Give the applet frame a moment to draw before the screenshot.
  await warte(1200);
  const frames = page
    .frames()
    .map((f) => f.url().split("#")[0])
    .filter((u) => u && u !== "about:blank");
  return [`Nach „Los“: Schritt ${r.neu.schritt} „${r.neu.titel}“ in ${r.ms} ms`, `Frames: ${frames.join(", ")}`];
});

await schritt("applet-sicht", "Zeichnung des Applets ohne Scrollen sichtbar", async () => {
  const notizen = [];
  const iframe = page.locator(".spieler-applet iframe").first();
  if ((await iframe.count()) === 0) return ["Kein Applet in dieser Stufe oder Lektion"];
  const rahmen = await iframe.boundingBox();
  notizen.push(`Applet-Rahmen: ${Math.round(rahmen?.width ?? 0)}×${Math.round(rahmen?.height ?? 0)} px (CSS)`);
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    const info = await f
      .evaluate(() => {
        const grafik = [...document.querySelectorAll("canvas, svg")]
          .map((el) => ({ el, r: el.getBoundingClientRect() }))
          .filter(({ r }) => r.width * r.height > 5000)
          .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
        return {
          hoehe: innerHeight,
          inhalt: document.documentElement.scrollHeight,
          regler: document.querySelectorAll("input[type=range]").length,
          grafik: grafik ? { tag: grafik.el.tagName, oben: Math.round(grafik.r.top), hoehe: Math.round(grafik.r.height) } : null,
        };
      })
      .catch((e) => ({ fehler: e.message.split(/\r?\n/)[0] }));
    notizen.push(`Frame ${f.url().split("#")[0].slice(0, 60)}: ${JSON.stringify(info)}`);
    if (info.grafik && info.grafik.oben > info.hoehe * 0.8) {
      befund(`Applet: Die Zeichnung (${info.grafik.tag}) beginnt erst bei y=${info.grafik.oben} px, der Rahmen ist ${info.hoehe} px hoch.`);
    }
    if (info.inhalt > info.hoehe + 2) befund(`Applet: Die Seite im Rahmen scrollt (Inhalt ${info.inhalt} px, Rahmen ${info.hoehe} px).`);
  }
  return notizen;
});

// Narrower windows: the right column must not be cut off at the window edge.
for (const [breite, hoehe] of [
  [1100, 800],
  [800, 600],
]) {
  await schritt(`spieler-${breite}`, `Fenster ${breite}×${hoehe}: Antwortfeld rechts nicht abgeschnitten, kein Querscrollen`, async () => {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: breite, height: hoehe, deviceScaleFactor: 0, mobile: false });
    await warte(500);
    const m = await page.evaluate((sel) => {
      const r = (s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { links: Math.round(b.left), rechts: Math.round(b.right), oben: Math.round(b.top), unten: Math.round(b.bottom) };
      };
      const h = document.querySelector(".hauptbereich");
      const sp = document.querySelector(sel.spieler);
      return {
        breite: innerWidth,
        feld: r(sel.feld),
        applet: r(".spieler-applet iframe"),
        querScroll: h ? h.scrollWidth - h.clientWidth : null,
        spalten: sp ? getComputedStyle(sp).gridTemplateColumns : null,
      };
    }, SEL);
    if (m.feld && m.feld.rechts > m.breite + 1) befund(`Spieler bei ${breite} px: Das Antwortfeld ist rechts abgeschnitten (rechter Rand ${m.feld.rechts} px).`);
    if (m.querScroll > 1) befund(`Spieler bei ${breite} px: Der Hauptbereich scrollt quer (${m.querScroll} px).`);
    return [
      `Spalten: ${m.spalten}`,
      `Applet ${JSON.stringify(m.applet)}, Feld ${JSON.stringify(m.feld)}`,
      `Querscrollen: ${m.querScroll} px`,
      m.feld && m.feld.oben >= hoehe ? `Das Antwortfeld beginnt erst unterhalb des Fensters (y=${m.feld.oben}), man muss scrollen.` : "",
    ].filter(Boolean);
  });
}
await cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
await warte(300);

// --- the lesson: one loop over all steps, driven by the pass file -------------------------------

async function auswahlSchritt(id, wahl) {
  await schritt(`${id}-auswahl`, `Auswahlfrage: Option ${wahl.map((i) => i + 1).join(", ")} ankreuzen, Prüfen`, async () => {
    const optionen = page.locator(SEL.feld).locator(".feld-auswahl label");
    const texte = (await optionen.allInnerTexts()).map(einzeilig);
    for (const i of wahl) await optionen.nth(i).locator("input").check();
    const r = await handle(() => feldKnopf("Prüfen").click(), await lage(), 8000, beantwortet);
    if (!r.neu.ergebnis?.startsWith("Stimmt")) befund(`Schritt ${id}: Auswahl ${wahl.map((i) => i + 1).join(", ")} nicht als richtig gewertet: „${r.neu.ergebnis}“`);
    else if (r.neu.hinweise === 0) bilanzErwartet.allein += 1;
    if (r.neu.auswahl === 0) befund(`Schritt ${id}: Nach dem Prüfen sind die Optionen verschwunden.`);
    return [`Optionen: ${texte.join(" || ")}`, `Ergebnis nach ${r.ms} ms: ${r.neu.ergebnis}`, `Weiter möglich: ${r.neu.weiter}`];
  });
}

async function wettSchritt(id, wahl) {
  await schritt(`${id}-wette`, `Wette: Option ${wahl + 1}, auf die Messung des Applets warten`, async () => {
    const opt = page.locator(SEL.wetteOption);
    const texte = (await opt.allInnerTexts()).map(einzeilig);
    const t0 = Date.now();
    await opt.nth(wahl).click();
    await bisWahr(page, () => /Gemessen|Keine Messung/.test(document.querySelector(".feld-wette")?.innerText ?? ""), null, 9000).catch(() => {});
    const text = einzeilig(await page.locator(".feld-wette").innerText());
    if (/Keine Messung/.test(text)) befund(`Wette in ${id}: Das Applet hat keine Messung geliefert, die Wette zählt nicht.`);
    else if (!/Gemessen/.test(text)) throw new Error(`Keine Rückmeldung nach der Wette: ${text}`);
    bilanzErwartet.wetten += 1;
    return [`Optionen: ${texte.join(" || ")}`, `Nach ${Date.now() - t0} ms: ${text}`];
  });
}

/** After a step is done: "Weiter", or Esc when the core keeps "Weiter" locked. */
async function weiterNach(id, wo) {
  await schritt(`${id}-weiter`, `Weiter nach ${wo}`, async () => {
    const r = await weiter();
    if (r.gesperrt) {
      befund(`Schritt ${id}: Nach ${wo} ist „Weiter“ gesperrt; nur „Später (Esc)“ führt heraus.`);
      const r2 = await handle(() => page.keyboard.press("Escape"), await lage());
      return [`Weiter gesperrt, mit Esc übersprungen: ${r2.neu.phase}/${r2.neu.schritt}`];
    }
    return [`${r.neu.phase === "schritt" ? `Schritt ${r.neu.schritt} „${r.neu.titel}“` : `Phase ${r.neu.phase}`} (${r.ms} ms)`, sichtBefund(await sicht(), r.neu.titel ?? r.neu.phase)];
  });
}

let runden = 0;
let feedbackGeprueft = false;
while (runden++ < 30) {
  const l = await lage();
  if (l.phase === "kernaussage" || l.phase === "beendet") break;
  if (l.phase !== "schritt") {
    await schritt(`unerwartet-${l.phase}`, "Unerwartete Phase", async () => {
      throw new Error(`Phase ${l.phase}, Knöpfe: ${l.knoepfe.join(" | ")}`);
    });
    break;
  }
  const id = l.schritt;
  const antwort = ANTWORT[id];

  if (id === FALSCH_FAKTOR_2.schritt) {
    await schritt(`${id}-falsch`, `Absichtlich falsch mit Faktor 2: ${FALSCH_FAKTOR_2.text}`, async () => {
      const r = await antworte(FALSCH_FAKTOR_2.text);
      if (!r.neu.ergebnis) throw new Error("Keine Rückmeldung auf die falsche Antwort");
      if (!/Faktor/.test(r.neu.ergebnis)) befund(`Faktor-2-Fehler wird nicht als Faktorfehler erkannt: „${r.neu.ergebnis}“`);
      return [`Rückmeldung nach ${r.ms} ms: ${r.neu.ergebnis}`, sichtBefund(await sicht(), r.neu.titel)];
    });
    if (id === FEEDBACK_SCHRITT && !feedbackGeprueft) {
      feedbackGeprueft = true;
      await feedbackAusLektion({ schritt: id, eingabe: FALSCH_FAKTOR_2.text });
    }
    for (let h = 1; h <= 4; h++) {
      const vor = await lage();
      const hKnopf = page.locator(SEL.feld).locator(SEL.hinweis).first();
      if ((await hKnopf.count()) === 0) {
        if (h <= 3) befund(`Hinweis ${h}: kein H-Knopf mehr da`);
        break;
      }
      const s = await schritt(`${id}-hinweis-${h}`, `Hinweis ${h} öffnen (H-Knopf)`, async () => {
        const r = await handle(() => hKnopf.click(), vor, 3000);
        return [`Hinweise im Schritt: ${r.neu.hinweise} (vorher ${vor.hinweise}) nach ${r.ms} ms`, r.neu.zeile ? `Zeile: ${r.neu.zeile}` : "", `Lösung im Schritt: ${r.neu.loesung}`, sichtBefund(await sicht(), `Hinweis ${h}`)].filter(Boolean);
      });
      const nach = await lage();
      if (nach.hinweise === vor.hinweise) {
        s.notizen.push("Kein weiterer Hinweis.");
        break;
      }
    }
    await schritt(`${id}-weiss-nicht`, "„Weiß ich nicht“ drücken", async () => {
      const k = feldKnopf("Weiß ich nicht");
      if ((await k.count()) === 0) {
        befund("„Weiß ich nicht“ ist nach falscher Antwort und allen Hinweisen nicht mehr da.");
        return ["Kein „Weiß ich nicht“-Knopf"];
      }
      const vor = await lage();
      const r = await handle(() => k.click(), vor);
      const angebot = await page.locator(".feld-weissnicht").count();
      if (!angebot && !r.neu.loesung) befund("„Weiß ich nicht“ zeigt nichts Sichtbares: keine Lösung und kein Weg weiter.");
      await doppelteKnoepfe(`Schritt ${id} nach „Weiß ich nicht“`);
      bilanzErwartet.offen += 1;
      return [`Vorher: Weiter möglich ${vor.weiter}`, `Nach ${r.ms} ms: Lösung sichtbar ${r.neu.loesung}, Weiter möglich ${r.neu.weiter}, Ergebnis ${r.neu.ergebnis}`, `Knöpfe: ${r.neu.knoepfe.join(" | ")}`];
    });
    await weiterNach(id, "„Weiß ich nicht“");
    continue;
  }

  if (antwort === "esc") {
    await schritt(`${id}-esc`, "Esc (Später, straffrei)", async () => {
      if (l.textfeld) await textfeld().click();
      const r = await handle(() => page.keyboard.press("Escape"), await lage());
      const sidebar = await nav.isVisible();
      if (r.neu.schritt === id && r.neu.phase === "schritt") throw new Error("Esc überspringt den Schritt nicht");
      bilanzErwartet.offen += 1;
      return [`Nach Esc: Phase ${r.neu.phase}, Schritt ${r.neu.schritt} „${r.neu.titel}“ (${r.ms} ms)`, `Kopfzeile noch sichtbar: ${sidebar}`];
    });
    continue;
  }

  if (antwort && typeof antwort === "object" && Array.isArray(antwort.auswahl) && l.auswahlOffen) {
    await auswahlSchritt(id, antwort.auswahl);
    await weiterNach(id, "der Auswahlfrage");
    continue;
  }

  if (antwort && typeof antwort === "object" && Number.isInteger(antwort.wette) && l.wetteOffen) {
    await wettSchritt(id, antwort.wette);
    // A step may carry a bet and a question; the loop comes back for the question.
    if (!(await lage()).weiter) continue;
    await weiterNach(id, "der Wette");
    continue;
  }

  if (typeof antwort === "string" && l.textfeld) {
    await schritt(`${id}-antwort`, `Antwort „${antwort}“`, async () => {
      const r = await antworte(antwort);
      if (!r.neu.ergebnis?.startsWith("Stimmt")) {
        befund(`Schritt ${id}: richtige Antwort „${antwort}“ nicht akzeptiert: „${r.neu.ergebnis}“`);
        throw new Error(`Antwort nicht akzeptiert: ${r.neu.ergebnis}`);
      }
      if (r.neu.hinweise === 0) bilanzErwartet.allein += 1;
      return [`Rückmeldung nach ${r.ms} ms: ${r.neu.ergebnis}, Lösung danach sichtbar: ${r.neu.loesung}`, sichtBefund(await sicht(), id)];
    });
    if (id === FEEDBACK_SCHRITT && !feedbackGeprueft) {
      feedbackGeprueft = true;
      await feedbackAusLektion({ schritt: id, eingabe: antwort });
    }
    await weiterNach(id, "der richtigen Antwort");
    continue;
  }

  // A step without anything to answer (e.g. only the key statement): Esc moves on, no finding.
  if (!l.auswahl && !l.wette && !l.textfeld) {
    await schritt(`${id ?? "schritt"}-ohne-frage`, "Schritt ohne Frage: Esc führt weiter", async () => {
      const r = await handle(() => page.keyboard.press("Escape"), l);
      return [`Weiter bei ${r.neu.schritt}`];
    });
    continue;
  }

  // Unknown step, or a step whose kind does not match the pass file: say so, skip with Esc.
  await schritt(`${id ?? "schritt"}-unbekannt`, "Schritt ohne passende Antwort im Durchgang, mit Esc überspringen", async () => {
    const r = await handle(() => page.keyboard.press("Escape"), l);
    throw new Error(`Keine passende Antwort für ${id} (Auswahl ${l.auswahl}, Wette ${l.wette}, Textfeld ${l.textfeld}); übersprungen nach ${r.neu.schritt}`);
  });
}

await schritt("lektion-bilder", `Bilder der Lektion als img mit data:-URL geladen (mindestens ${BILDER_MIN})`, async () => {
  // Every step played so far stays in the column; the images load after the step shows.
  await bisWahr(page, () => ![...document.querySelectorAll(".spieler figure.abbildung")].some((f) => /lädt/.test(f.textContent ?? "") && !f.querySelector("img")), null, 6000).catch(() => {});
  const bilder = await page.evaluate(() =>
    [...document.querySelectorAll(".spieler figure.abbildung")].map((f) => {
      const img = f.querySelector("img.abbildung-bild, img");
      return {
        pfad: f.getAttribute("data-bild"),
        schritt: f.closest("article.schritt")?.dataset.schritt ?? "Einleitung",
        src: img ? img.src.slice(0, Math.max(0, img.src.indexOf(","))) || img.src.slice(0, 30) : null,
        breite: img?.naturalWidth ?? 0,
        fehlt: !!f.querySelector('[data-testid="bild-fehlt"], .abbildung-fehlt'),
      };
    }),
  );
  const verdeckt = await page.locator('.spieler [data-testid="bild-verdeckt"], .spieler .abbildung-verdeckt').count();
  const notizen = bilder.map((b) => `${b.schritt}: ${b.pfad} → ${b.fehlt ? "fehlt" : `${b.src ?? "kein img"}, ${b.breite} px breit`}`);
  if (verdeckt) notizen.push(`${verdeckt} Bild(er) in dieser Stufe verdeckt`);
  const kaputt = bilder.filter((b) => b.fehlt || !b.src?.startsWith("data:") || b.breite === 0);
  if (kaputt.length) throw new Error(`Nicht geladen: ${kaputt.map((b) => b.pfad).join(", ")}`);
  if (bilder.length < BILDER_MIN) throw new Error(`${bilder.length} Bilder statt mindestens ${BILDER_MIN}`);
  if (bilder.length === 0) notizen.push("Keine Bilder in dieser Lektion");
  return notizen;
});

if (!feedbackGeprueft) {
  await schritt("feedback-fehlt", `Feedback im Schritt ${FEEDBACK_SCHRITT}`, async () => {
    throw new Error(`Schritt ${FEEDBACK_SCHRITT} kam nicht vor, kein Feedback aus der laufenden Lektion gesendet`);
  });
}

await schritt("kernaussage", "Bei der Kernaussage angekommen", async () => {
  const l = await lage();
  if (l.phase !== "kernaussage") throw new Error(`Phase ${l.phase} statt Kernaussage`);
  const fokus = await page.evaluate(() => document.activeElement?.className);
  return [`Fokus liegt auf: ${fokus}`];
});

await schritt("lektion-ende", "Kernaussage schreiben, Strg+Enter: Lektion beendet mit Bilanz", async () => {
  const feld = textfeld();
  await feld.click();
  await feld.fill(KERNAUSSAGE);
  const r = await handle(() => page.keyboard.press("Control+Enter"), await lage());
  if (r.neu.phase !== "beendet") throw new Error(`Phase ${r.neu.phase} statt beendet`);
  const bilanz = einzeilig(await page.locator(SEL.ende).locator(".bilanz").innerText().catch(() => ""));
  return [`Beendet nach ${r.ms} ms`, `Bilanz: ${bilanz || "keine"}`, `Knöpfe: ${r.neu.knoepfe.join(" | ")}`];
});

await schritt("bilanz", "Bilanz am Ende passt zum gespielten Durchgang", async () => {
  const zahlen = await page.locator(SEL.ende).locator(".bilanz li b").allInnerTexts();
  if (zahlen.length !== 3) throw new Error(`Bilanz hat ${zahlen.length} Zahlen statt 3`);
  const [allein, mitHilfe, offen] = zahlen.map(Number);
  const e = bilanzErwartet;
  const notizen = [
    `Angezeigt: ${allein} allein, ${mitHilfe} mit Hinweis oder Lösung, ${offen} übersprungen oder offen`,
    `Erwartet: ${e.allein} allein (ohne Hinweis richtig), ${e.offen} offen (Esc und „Weiß ich nicht“), dazu ${e.wetten} Wetten`,
  ];
  const fehler = [];
  if (allein !== e.allein) {
    fehler.push(`allein ${allein} statt ${e.allein}`);
    if (allein < e.allein) {
      befund(
        `Bilanz: Ohne Hilfe gelöste Schritte zählen als „mit Hinweis oder Lösung“ (${allein} statt ${e.allein} allein). Eine richtige Antwort deckt die Lösung auf, und bilanz() in spieler-darstellung.ts wertet jede sichtbare Lösung als Hilfe.`,
      );
    }
  }
  if (offen !== e.offen) {
    fehler.push(`offen ${offen} statt ${e.offen}`);
    if (offen > e.offen && e.wetten > 0) {
      befund(`Bilanz: Eine abgegebene Wette zählt als „übersprungen oder offen“ (${offen} statt ${e.offen} offen bei ${e.wetten} Wette(n)), weil ein Wett-Schritt nie „gelöst“ ist.`);
    }
  }
  if (fehler.length) throw new Error(`Bilanz stimmt nicht: ${fehler.join(", ")}`);
  return notizen;
});

await schritt("zur-liste", "„Andere Lektion“ führt zurück zur Liste", async () => {
  await feldKnopf("Andere Lektion").click();
  await page.locator(SEL.lektionWaehlen).first().waitFor({ timeout: 4000 });
  const laeuft = await page.locator(".weiterlernen").count();
  if (laeuft) befund("Nach dem Ende steht die Lektion in der Liste noch als „Läuft gerade“.");
  return [`Liste wieder da, „Läuft gerade“: ${laeuft ? "ja" : "nein"}`];
});

// --- mock exam: tasks folded, clock with preset limit, hand in, self-correction, grade ------------

if (PROBE) {
  const probeDialog = page.getByRole("dialog", { name: "Probeprüfung" });
  let probeOffen = false;

  await schritt("probe-liste", `Fach „${PROBE.fach}“, Reiter „Prüfung“: Altprüfung suchen`, async () => {
    const karte = await zuDenFaechern(PROBE.fach);
    await karte.locator(SEL.fachOeffnen).first().click();
    await page.locator(SEL.fachAnsicht).first().waitFor({ timeout: 8000 });
    await page.getByRole("tablist", { name: "Reiter des Fachs" }).waitFor({ timeout: 4000 });
    await fachReiter("Prüfung").click();
    const panel = page.getByRole("tabpanel", { name: "Prüfung" });
    await panel.locator("li.pruefung").first().waitFor({ timeout: 4000 });
    const zeilen = (await panel.locator("li.pruefung .pruefung-titel").allInnerTexts()).map(einzeilig);
    return [`Altprüfungen: ${zeilen.join(" | ")}`];
  });

  await schritt("probe-start", "Probeprüfung starten: Limit vorbelegt, „Uhr starten“", async () => {
    const panel = page.getByRole("tabpanel", { name: "Prüfung" });
    const zeile = PROBE.pruefung ? panel.locator("li.pruefung").filter({ hasText: PROBE.pruefung }).first() : panel.locator("li.pruefung").first();
    await zeile.getByRole("button", { name: "Probeprüfung starten" }).click();
    await probeDialog.waitFor({ timeout: 4000 });
    probeOffen = true;
    const limit = (await probeDialog.locator(".limit input").first().inputValue()).trim();
    if (!/^[1-9]\d*$/.test(limit)) throw new Error(`Limit nicht vorbelegt: „${limit}“`);
    if (PROBE.limit !== undefined && limit !== String(PROBE.limit)) throw new Error(`Limit „${limit}“ statt ${PROBE.limit} (dauer der Prüfung)`);
    // Builds before 30. 10. call it "Starten".
    await probeDialog.getByRole("button", { name: /^(Uhr starten|Starten)$/ }).click();
    await bisWahr(page, () => /noch|Zeit um/.test(document.querySelector(".probe .rest")?.textContent ?? ""), null, 5000);
    const uhr = einzeilig(await probeDialog.locator(".rest").innerText());
    return [`Limit vorbelegt: ${limit} min`, `Uhr: ${uhr}`];
  });

  await schritt("probe-aufgaben", "Aufgabentexte aufklappbar, ohne Lösung", async () => {
    const texte = probeDialog.locator("details.probe-text");
    const n = await texte.count();
    if (n === 0) throw new Error("Keine aufklappbaren Aufgabentexte (Teilaufgaben ohne verknüpfte Altaufgabe?)");
    const erster = texte.first();
    if (await erster.evaluate((d) => d.open)) throw new Error("Aufgabentext ist schon offen, nicht zugeklappt");
    await erster.locator("summary").click();
    await bisWahr(page, () => document.querySelector(".probe details.probe-text")?.open === true, null, 2000);
    const inhalt = einzeilig(await erster.innerText());
    const summary = einzeilig(await erster.locator("summary").innerText());
    if (inhalt.length <= summary.length) throw new Error("Aufgeklappt, aber ohne Text");
    if (await probeDialog.locator(".korrektur-loesung").count()) befund("Probeprüfung: Beim Rechnen ist schon eine Lösung zu sehen.");
    const teile = (await probeDialog.locator("ol.probe-aufgaben > li .probe-teil-kopf").allInnerTexts()).map(einzeilig);
    return [`Teilaufgaben: ${teile.join(" | ")}`, `${n} aufklappbare Texte, erster: ${inhalt.slice(0, 120)}`];
  });

  await schritt("probe-abgabe", "Abgeben, Erwartung eintragen, Selbstkorrektur", async () => {
    await probeDialog.getByRole("button", { name: /^Abgeben/ }).click();
    const erwartungFeld = probeDialog.getByLabel("Wie viele Punkte erwartest du?");
    const korrektur = probeDialog.locator("li.korrektur-zeile").first();
    await bisWahr(page, () => !!document.querySelector(".probe li.korrektur-zeile, .probe .limit input"), null, 5000);
    const notizen = [];
    if (await erwartungFeld.count()) {
      const erwartung = String(PROBE.erwartung ?? 0);
      await erwartungFeld.fill(erwartung);
      await probeDialog.getByRole("button", { name: "Weiter zur Korrektur" }).click();
      notizen.push(`Erwartung: ${erwartung}`);
    }
    await korrektur.waitFor({ timeout: 5000 });
    const zeilen = probeDialog.locator("li.korrektur-zeile");
    const n = await zeilen.count();
    for (let i = 0; i < n; i++) {
      const z = zeilen.nth(i);
      const nr = einzeilig(await z.locator(".korrektur-nr .mono").first().innerText());
      const max = Number(einzeilig(await z.locator(".korrektur-punkte .gedaempft").innerText()).replace(/^von\s*/, "").replace(",", "."));
      const punkte = String(PROBE.punkte?.[nr] ?? max);
      const feld = z.getByLabel(`Punkte für Teilaufgabe ${nr}`);
      await feld.fill(punkte);
      await feld.press("Enter");
      await bisWahr(page, (i) => document.querySelectorAll(".probe li.korrektur-zeile")[i]?.querySelector(".korrektur-status")?.textContent.trim() === "gespeichert", i, 5000).catch(() => {});
      const status = einzeilig(await z.locator(".korrektur-status").innerText());
      if (status !== "gespeichert") throw new Error(`Teilaufgabe ${nr}: „${status}“ nach ${punkte} Punkten`);
      notizen.push(`Teilaufgabe ${nr}: ${punkte} von ${max}`);
    }
    return notizen;
  });

  await schritt("probe-note", "Auswertung mit Note sichtbar", async () => {
    const note = probeDialog.locator(".auswertung .note");
    await note.waitFor({ timeout: 5000 });
    const text = einzeilig(await note.innerText());
    const punkte = einzeilig(await probeDialog.locator(".auswertung p").first().innerText());
    if (PROBE.note !== undefined && !text.startsWith(`Note ${PROBE.note}`)) throw new Error(`„${text}“ statt Note ${PROBE.note}`);
    return [`Auswertung: ${punkte}`, `Note: ${text}`];
  });

  await schritt("probe-ende", "Esc verlässt die Probeprüfung, die Liste ist wieder da", async () => {
    if (!probeOffen) return ["Probeprüfung war nicht offen"];
    await page.keyboard.press("Escape");
    await probeDialog.waitFor({ state: "detached", timeout: 3000 });
    const fortsetzen = await page.getByRole("tabpanel", { name: "Prüfung" }).getByRole("button", { name: /fortsetzen/ }).count();
    if (fortsetzen) befund("Nach vollständiger Korrektur bietet die Liste noch „… fortsetzen“ an.");
    return [`„Fortsetzen“-Knöpfe danach: ${fortsetzen}`];
  });
}

await ende(lauf.schritte.every((s) => s.ok) ? 0 : 1);

// --- report -----------------------------------------------------------------------------------

async function ende(code) {
  lauf.ende = new Date().toISOString();
  lauf.ok = code === 0;
  lauf.feedbackGesendet = feedbackGesendet;
  fs.writeFileSync(path.join(HIER, "protokoll.json"), JSON.stringify(lauf, null, 2));
  fs.writeFileSync(path.join(HIER, "bericht.md"), bericht());
  console.log(`\n${lauf.schritte.filter((s) => s.ok).length}/${lauf.schritte.length} Schritte ok, ${lauf.konsole.length} Konsolen-Einträge. Bericht: bericht.md`);
  await browser.close().catch(() => {});
  process.exit(code);
}

function bericht() {
  const datei = path.join(HIER, "bericht.md");
  // Everything below this marker is written by hand and survives a new run.
  const MARKE = "<!-- manuell -->";
  const alt = fs.existsSync(datei) ? fs.readFileSync(datei, "utf8") : "";
  const manuell = alt.includes(MARKE) ? alt.slice(alt.indexOf(MARKE)) : `${MARKE}\n`;
  const z = [];
  z.push(`# UI-Test Lernplattform`, "");
  z.push(`Lauf: ${lauf.start} bis ${lauf.ende}  `);
  z.push(`Vault: \`${lauf.vault}\` (Kopie), Debug-Anschluss ${lauf.port}  `);
  z.push(`Durchgang: \`${lauf.durchgang}\` (${LEKTION}, Stufe ${STUFE})  `);
  z.push(`Ergebnis: **${lauf.ok ? "alle Schritte ok" : "Fehler"}**, ${lauf.schritte.filter((s) => s.ok).length}/${lauf.schritte.length} Schritte ok`, "");
  if (lauf.befunde.length) {
    z.push("## Automatische Befunde", "");
    for (const b of lauf.befunde) z.push(`- ${b}`);
    z.push("");
  }
  z.push("## Schritte", "");
  for (const s of lauf.schritte) {
    z.push(`### ${s.ok ? "ok" : "FEHLER"}: ${s.name} (${s.dauerMs} ms)`, "");
    z.push(`${s.beschreibung}. Bild: \`bilder/${s.bild}\``, "");
    if (s.fehler) z.push(`- **Fehler:** ${s.fehler}`);
    for (const n of s.notizen) z.push(`- ${n}`);
    for (const m of s.meldungen ?? []) z.push(`- App: ${m}`);
    for (const k of s.konsole ?? []) z.push(`- Konsole: \`${k.replace(/`/g, "'").slice(0, 300)}\``);
    z.push("");
  }
  z.push("## Konsole (alle Einträge)", "");
  if (lauf.konsole.length === 0) z.push("Keine Fehler oder Warnungen.");
  for (const k of lauf.konsole) z.push(`- ${k.zeit} ${k.art}: \`${k.text.replace(/`/g, "'").slice(0, 400)}\``);
  z.push("");
  if (lauf.feedbackDatei) {
    z.push(`## Feedback-Datei \`eingang/${lauf.feedbackDatei.datei}\``, "", "```", lauf.feedbackDatei.inhalt.trim(), "```", "");
  }
  return z.join("\n") + "\n" + manuell;
}
