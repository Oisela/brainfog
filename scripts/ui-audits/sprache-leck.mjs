// Modular in-page English-mode language-leak auditor (AT-03, Karte 3224).
// `pruefeSpracheLecks` runs INSIDE the page via `fn.toString()` in WebDriver `executeScript`,
// so it must not reference any symbol from this module's outer scope.

export const SPRACHE_GRUENDE = {
  umlaut: "Deutscher Umlaut oder ß in englischer Oberfläche",
  lexikon: "Deutsches UI-Wort in englischer Oberfläche",
  format: "Deutsches Tastatur-, Datums- oder Zeitformat in englischer Oberfläche",
  platzhalter_roh: "Unersetzter Platzhalter, undefined oder NaN",
};

export const SPRACHE_AUSSCHLUSS_SELEKTOREN = [
  ".testvault-streifen",
  ".katex",
  "math",
  "code",
  "pre",
  ".md-inhalt",
  ".pdf-seite",
  ".baum-name",
];

export const SPRACHE_EIGENNAMEN = [
  "Brainfog",
  "Hans",
  "Cortex",
  "KaTeX",
  "LaTeX",
  "Overleaf",
  "Whisper",
  "ElevenLabs",
  "FSRS",
  "Pomodoro",
  "Deutsch",
];

const LEXIKON_RE =
  /\b(?:Einstellungen|Speichern|Abbrechen|Schlie(?:ß|ss)en|Lektionen?|Themen|F(?:ä|ae)cher|Heute|Weiterlernen|Lernpfad(?:e)?|Pr(?:ü|ue)fung(?:en)?|Wiederholen|Aufgaben?|Hinweise?|L(?:ö|oe)sung(?:en)?|Notizen|Suche|Suchen|L(?:ö|oe)schen|Bearbeiten|Erstellen|(?:Ö|Oe)ffnen|Zur(?:ü|ue)ck|Weiter|Fertig|Fehler|Laden|Sprache|Darstellung|Dunkel|Karten|Bilanz|Verlauf|Hilfe|Sitzung(?:en)?|Antwort(?:en)?|Fragen?|Stufen?|Fortschritt|Tagen?|Minuten|Stunden|Woche(?:n)?|Monat(?:e)?|Jahr(?:e)?|Unbenannt|Ordner|Dateien?|Exportieren|Importieren|Neu|Alle|Keine?|W(?:ä|ae)hlen|Best(?:ä|ae)tigen|Anwenden|Tastatur|K(?:ü|ue)rzel|Schrift|Gr(?:ö|oe)(?:ß|ss)e|Abstand|Breite|Dichte)\b/i;

const FORMAT_RE =
  /(?:\bStrg\s*\+|\bUmschalt\s*\+|\b\d{2}\.\d{2}\.\d{4}\b|\bin\s+\d+\s+Tagen?\b|\bvor\s+\d+\s+(?:Min(?:uten|\.)?|Sek(?:unden|\.)?|Std\.?|Stunden?|Tagen?)\b)/;

const PLATZHALTER_ROH_RE = /(?:\{[a-zA-Z0-9_]+\}|\bundefined\b|\bNaN\b)/;

const UMLAUT_RE = /[äöüÄÖÜß]/;

const EIGENNAMEN_RE = new RegExp(`\\b(?:${SPRACHE_EIGENNAMEN.join("|")})\\b`, "g");

/** Pure text classifier returning all matching leak classes for a single UI string. */
export function pruefeTextAufLeck(rohtext) {
  if (!rohtext || typeof rohtext !== "string") return [];
  const bereinigt = rohtext.replace(EIGENNAMEN_RE, " ").replace(/\s+/g, " ").trim();
  if (!bereinigt) return [];

  const treffer = [];
  const pl = bereinigt.match(PLATZHALTER_ROH_RE);
  if (pl) treffer.push({ klasse: "platzhalter_roh", treffer: pl[0] });

  const fmt = bereinigt.match(FORMAT_RE);
  if (fmt) treffer.push({ klasse: "format", treffer: fmt[0] });

  const uml = bereinigt.match(UMLAUT_RE);
  if (uml) treffer.push({ klasse: "umlaut", treffer: uml[0] });

  const lex = bereinigt.match(LEXIKON_RE);
  if (lex) treffer.push({ klasse: "lexikon", treffer: lex[0] });

  return treffer;
}

/**
 * Self-contained in-page English-mode language-leak audit.
 * Active only when `document.documentElement.lang === "en"` (or `"en-*"`).
 * Safe to serialize via `pruefeSpracheLecks.toString()`.
 */
export function pruefeSpracheLecks() {
  const lang = ((document.documentElement && document.documentElement.lang) || "").trim().toLowerCase();
  if (lang !== "en" && !lang.startsWith("en-")) return [];

  const befunde = [];
  const ausschluss = ".testvault-streifen, .katex, math, code, pre, .md-inhalt, .pdf-seite, .baum-name";
  const eigennamenRe = /\b(?:Brainfog|Hans|Cortex|KaTeX|LaTeX|Overleaf|Whisper|ElevenLabs|FSRS|Pomodoro|Deutsch)\b/g;
  const lexikonRe =
    /\b(?:Einstellungen|Speichern|Abbrechen|Schlie(?:ß|ss)en|Lektionen?|Themen|F(?:ä|ae)cher|Heute|Weiterlernen|Lernpfad(?:e)?|Pr(?:ü|ue)fung(?:en)?|Wiederholen|Aufgaben?|Hinweise?|L(?:ö|oe)sung(?:en)?|Notizen|Suche|Suchen|L(?:ö|oe)schen|Bearbeiten|Erstellen|(?:Ö|Oe)ffnen|Zur(?:ü|ue)ck|Weiter|Fertig|Fehler|Laden|Sprache|Darstellung|Dunkel|Karten|Bilanz|Verlauf|Hilfe|Sitzung(?:en)?|Antwort(?:en)?|Fragen?|Stufen?|Fortschritt|Tagen?|Minuten|Stunden|Woche(?:n)?|Monat(?:e)?|Jahr(?:e)?|Unbenannt|Ordner|Dateien?|Exportieren|Importieren|Neu|Alle|Keine?|W(?:ä|ae)hlen|Best(?:ä|ae)tigen|Anwenden|Tastatur|K(?:ü|ue)rzel|Schrift|Gr(?:ö|oe)(?:ß|ss)e|Abstand|Breite|Dichte)\b/i;
  const formatRe =
    /(?:\bStrg\s*\+|\bUmschalt\s*\+|\b\d{2}\.\d{2}\.\d{4}\b|\bin\s+\d+\s+Tagen?\b|\bvor\s+\d+\s+(?:Min(?:uten|\.)?|Sek(?:unden|\.)?|Std\.?|Stunden?|Tagen?)\b)/;
  const platzhalterRe = /(?:\{[a-zA-Z0-9_]+\}|\bundefined\b|\bNaN\b)/;
  const umlautRe = /[äöüÄÖÜß]/;

  const klassifiziere = (rohtext) => {
    if (!rohtext || typeof rohtext !== "string") return [];
    const bereinigt = rohtext.replace(eigennamenRe, " ").replace(/\s+/g, " ").trim();
    if (!bereinigt) return [];
    const out = [];
    const pl = bereinigt.match(platzhalterRe);
    if (pl) out.push({ klasse: "platzhalter_roh", treffer: pl[0] });
    const fmt = bereinigt.match(formatRe);
    if (fmt) out.push({ klasse: "format", treffer: fmt[0] });
    const uml = bereinigt.match(umlautRe);
    if (uml) out.push({ klasse: "umlaut", treffer: uml[0] });
    const lex = bereinigt.match(lexikonRe);
    if (lex) out.push({ klasse: "lexikon", treffer: lex[0] });
    return out;
  };

  const name = (e) => {
    const tag = e.tagName.toLowerCase();
    const id = e.id ? "#" + e.id : "";
    const cls = e.classList && e.classList.length ? "." + [...e.classList].join(".") : "";
    const tid = e.dataset && e.dataset.testid ? `[data-testid="${e.dataset.testid}"]` : "";
    return tag + id + cls + tid;
  };

  const istVersteckt = (e, erlaubeSrOnly) => {
    const s = getComputedStyle(e);
    if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) === 0) return true;
    if (!erlaubeSrOnly) {
      const r = e.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return true;
    }
    for (let p = e.parentElement; p; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.display === "none" || ps.visibility === "hidden" || parseFloat(ps.opacity) === 0) return true;
    }
    return false;
  };

  const pruefeQuelle = (e, quelle, wert) => {
    const funde = klassifiziere(wert);
    for (const f of funde) {
      befunde.push({
        grund: f.klasse,
        element: name(e),
        quelle,
        text: wert.replace(/\s+/g, " ").trim().slice(0, 60),
        detail: `${quelle}: „${f.treffer}“`,
      });
    }
  };

  const alle = [...(document.body ? document.body.querySelectorAll("*") : [])];
  for (const e of alle) {
    const tag = e.tagName.toUpperCase();
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "META", "LINK", "SVG"].includes(tag)) continue;
    if (e.closest && (e.closest(ausschluss) || e.closest("svg") || e.closest('[aria-hidden="true"], [inert]'))) continue;

    const rolle = e.getAttribute("role");
    const istLiveRegion = rolle === "alert" || rolle === "status";
    if (istVersteckt(e, istLiveRegion)) continue;

    // 1. Direct text nodes
    const eigenerText = [...(e.childNodes || [])]
      .filter((n) => n.nodeType === 3 && (n.textContent || "").trim())
      .map((n) => n.textContent.trim())
      .join(" ");
    if (eigenerText) pruefeQuelle(e, istLiveRegion ? `role="${rolle}"` : "text", eigenerText);

    // 2. UI attributes
    for (const attr of ["placeholder", "aria-label", "title"]) {
      const val = e.getAttribute(attr);
      if (val && val.trim()) pruefeQuelle(e, attr, val);
    }
  }

  return befunde;
}

/** Deliberately broken English-mode fixture: covers all 4 classes plus excluded containers and proper names. */
export const KAPUTT_SPRACHE = `
<div class="sprache-fixture">
  <button class="sp-umlaut">Übersicht</button>
  <button class="sp-lexikon">Einstellungen</button>
  <span class="sp-format-shortcut">Press Strg+K to search</span>
  <span class="sp-format-datum">Due on 29.12.2026</span>
  <span class="sp-format-relativ">Review in 3 Tagen</span>
  <span class="sp-format-vor">Saved vor 5 Min</span>
  <p class="sp-platzhalter-roh">You have {count} items left</p>
  <p class="sp-nan">Score: NaN</p>
  <input class="sp-attr-placeholder" placeholder="Suchen">
  <button class="sp-attr-aria" aria-label="Speichern">Save</button>
  <div class="sp-alert" role="alert">Fehler: undefined</div>

  <button class="sp-erlaubt-en">Settings</button>
  <span class="sp-erlaubt-namen">Brainfog with Hans, Cortex, KaTeX, LaTeX, Overleaf, Whisper, ElevenLabs, FSRS, Pomodoro</span>
  <option class="sp-erlaubt-sprache">Deutsch</option>
  <div class="testvault-streifen">Prüf-Vault: Einstellungen 29.12.2026</div>
  <div class="katex">Änderung {x}</div>
  <div class="md-inhalt">Übung zur Prüfung am 29.12.2026</div>
  <div class="pdf-seite">Lösung in 3 Tagen</div>
  <span class="baum-name">Prüfungsvorbereitung</span>
  <code>const x = undefined; // Übersicht</code>
</div>
`;
