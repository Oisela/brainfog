import { invoke } from "@tauri-apps/api/core";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from "react";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { Dialog } from "../../design/Dialog";
import { usePdfAusschnitt } from "../AusschnittKarte";
import { loesungsblattAufdecken, loesungsblattLesen, loesungsblattNaechsteStufe, loesungsblattNotiz, loesungsblattNotizAendern, tauriBrettApi, uebungSkriptumSpalte } from "../api";
import { gesetzt, innen } from "../formel/umformung";
import { BLATT_ZEIGEN, EINHEIT } from "../geometrie";
import { aktuelleAufgabeNr, plan } from "../lektion";
import { RECHENWEG_VERGLEICHEN, uebungLaeuft } from "../uebung";
import { uebungLiveBlick } from "../../liveblick/uebungBruecke";
import { sendeAnTutor } from "../../tutor/anfrage";
import { OrtMarke } from "../loesungsort";
import { BrettKontext, Text } from "../karten";
import { KamSkalaKontext } from "../stand";
import { Steckplatz } from "../../design/steckplatz";
import { lies, schreib } from "../../einstellungen/speicher";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { pdfLeiste } from "../pdf-leiste";
import { splitAnsicht } from "../splitAnsicht";
import { unterbrettAnsicht } from "../unterbrettAnsicht";
import {
  SchreibLeinwand,
  abonniereHandballen,
  LIVEBLICK_EXPORT_SKALA,
  exportiereSeiteAlsDataUrl,
  exportiereSeitenAlsBilder,
  flusheSchreibblaetterFuerBlatt,
  handballenStand,
  hatSchreibblattInhalt,
  istImHandballenCooldown,
  ladeSchreibblatt,
  ladeSchreibblattAusVault,
  meldeStiftEnde,
  meldeStiftKontakt,
  nurStiftTooltip,
  setzeNurStift,
  type HandballenStand,
} from "../stift";
import type { Bereich } from "../../../../typen/PdfBereich";
import type { AusblendStufe } from "../../../../typen/AusblendStufe";

export type { AusblendStufe };
import "./loesungsblatt.css";

export interface AufgabeAusschnitt {
  quelle: string;
  seite: number;
  bereich: Bereich;
}

// The core exposes this tile in the board state, although its generated TypeScript union skips it.
export interface LoesungsblattEl {
  art: "loesungsblatt";
  id: string;
  ziel: string;
  /** NO9c: task number this tile shows when the sheet holds several tasks. */
  aufgabe?: string;
  /** NO9c: task heading shown at the top of the tile. */
  titel?: string;
  /** NO9c: task statement shown on top of the sheet (fallback when no PDF cut-out is drawn). */
  angabe?: string;
  /** NO9c: PDF cut-outs of the task statement shown directly on top of the sheet. */
  ausschnitte?: AufgabeAusschnitt[];
  x: number;
  y: number;
  b: number;
  h: number;
  farbe?: unknown;
}

// The sheet as `lern_core::loesungsblatt` serializes it (docs/format/loesungsblatt.md).
type Inhalt =
  | { art: "satz"; text: string }
  | { art: "formel"; formel: string; nr?: string }
  | { art: "kette"; formeln: string[] }
  | { art: "ergebnis"; formel: string; stufe: "schluss" | "zwischen" };
type Skript = { quelle: string; seite: number };
export type PruefSiegel =
  | { status: "geprueft_richtig" }
  | { status: "geprueft_falsch"; grund: string }
  | { status: "ungeprueft"; grund: string };
export type BlattZeile = Inhalt & {
  id: string;
  herkunft: string;
  skript?: Skript;
  vorher?: unknown[];
  /** LZ1: a line of the prepared solution and its layer; `verdeckt` shows a bar until uncovered. */
  schicht?: "ansatz" | "zwischen" | "ergebnis";
  verdeckt?: boolean;
  /** FL1-UI: optional deterministic verification seal on checked calculation lines. */
  pruef_siegel?: PruefSiegel;
};
type Abschnitt = { id: string; art: "gegeben" | "gesucht" | "schritt"; aufgabe?: string; teil?: string; titel?: string; zeilen: BlattZeile[] };
type Notiz = { id: string; anker: { zeile: string; ausschnitt?: string }; text: string };
type Symbol = { zeichen: string; bedeutung: string; einheit?: string };
export interface Loesungsblatt {
  id: string;
  titel: string;
  sprache: "de" | "en";
  fassung: number;
  abschnitte: Abschnitt[];
  notizen?: Notiz[];
  hinweise?: Notiz[];
  symbole?: Symbol[];
}

const UEBERSCHRIFT = {
  de: {
    gegeben: "Gegeben",
    gesucht: "Gesucht",
    geaendert: "geändert",
    skript: "Stelle im Skriptum zeigen",
    verdeckt: "verdeckt",
    aufdecken: "Klick zum Aufdecken",
    siegelRichtig: "geprüft",
    siegelRichtigHinweis: "Deterministisch geprüfter Rechenschritt.",
    siegelFalsch: "Widerspruch",
    siegelFalschHinweis: "Deterministische Prüfung meldet einen Widerspruch",
  },
  en: {
    gegeben: "Given",
    gesucht: "Wanted",
    geaendert: "changed",
    skript: "Show the place in the script",
    verdeckt: "covered",
    aufdecken: "Click to uncover",
    siegelRichtig: "checked",
    siegelRichtigHinweis: "Deterministically checked calculation step.",
    siegelFalsch: "mismatch",
    siegelFalschHinweis: "Deterministic check found a mismatch",
  },
};
const SCHICHT = {
  ansatz: { de: "Ansatz", en: "Setup" },
  zwischen: { de: "Zwischenschritt", en: "Intermediate step" },
  ergebnis: { de: "Ergebnis", en: "Result" },
} as const;

export const AUSBLEND_STUFE_LABEL: Record<AusblendStufe, { de: string; en: string }> = {
  voll_beispiel: { de: "Vollständiges Beispiel", en: "Full example" },
  letzter_schritt_fehlt: { de: "Letzter Schritt verdeckt", en: "Last step covered" },
  letzte_zwei_fehlen: { de: "Letzte 2 Schritte verdeckt", en: "Last 2 steps covered" },
  freie_aufgabe: { de: "Freie Aufgabe", en: "Free task" },
};

export type LoesungStil = "standard" | "kompakt" | "ausfuehrlich";
export const LOESUNG_STIL_KEY = "lern.loesungsblatt.stil";
const LOESUNG_STILE: readonly { id: LoesungStil; de: string; en: string; tipDe: string; tipEn: string }[] = [
  {
    id: "standard",
    de: "Standard",
    en: "Standard",
    tipDe: "Standard-Ansicht: ausgewogene Abstände mit Formeln und Randnotizen",
    tipEn: "Standard view: balanced spacing with formulas and margin notes",
  },
  {
    id: "kompakt",
    de: "Kompakt",
    en: "Compact",
    tipDe: "Kompakt-Ansicht: enge Abstände mit nummerierten Rechenzeilen",
    tipEn: "Compact view: tight spacing with numbered calculation lines",
  },
  {
    id: "ausfuehrlich",
    de: "Ausführlich",
    en: "Detailed",
    tipDe: "Ausführliche Ansicht: mehr Abstand und klar getrennte Rechenschritte",
    tipEn: "Detailed view: generous spacing and clearly separated calculation steps",
  },
];
const stilHoerer = new Set<() => void>();

export function leseLoesungStil(): LoesungStil {
  const wert = lies(LOESUNG_STIL_KEY);
  return wert === "kompakt" || wert === "ausfuehrlich" ? wert : "standard";
}

function setzeLoesungStil(stil: LoesungStil): void {
  schreib(LOESUNG_STIL_KEY, stil);
  for (const fn of stilHoerer) fn();
}

function abonniereLoesungStil(fn: () => void): () => void {
  stilHoerer.add(fn);
  return () => void stilHoerer.delete(fn);
}

const useLoesungStil = (): LoesungStil =>
  useSyncExternalStore(abonniereLoesungStil, leseLoesungStil, leseLoesungStil);

const useHandballen = (): HandballenStand =>
  useSyncExternalStore(abonniereHandballen, handballenStand, handballenStand);

/**
 * The line the button names (LZ1): the first of the stage the core would uncover next (`stufe`,
 * of the part the exercise is at), else the first covered line of the sheet; `null` when all are open.
 */
export function naechsteVerdeckte(blatt: Loesungsblatt, stufe?: string[] | null): BlattZeile | null {
  const zeilen = blatt.abschnitte.flatMap((a) => a.zeilen);
  return zeilen.find((z) => z.verdeckt && z.id === stufe?.[0]) ?? zeilen.find((z) => z.verdeckt) ?? null;
}

/** Writing his notes (0.8.21, A2b): a new one at a line, or his own changed (`null` takes it away). */
export interface NotizSchreiben {
  neu: (zeile: string, text: string) => Promise<void>;
  aendern: (notiz: string, text: string | null) => Promise<void>;
}

type Lage = { art: "laedt" } | { art: "da"; blatt: Loesungsblatt } | { art: "fehlt"; grund: string };

const LAEDT: Lage = { art: "laedt" };

interface BlattEintrag {
  lage: Lage;
  hoerer: Set<() => void>;
  gen: number;
  laedt: boolean;
  nachladen: boolean;
}

const blattSpeicher = {
  eintraege: new Map<string, BlattEintrag>(),
  weg: null as (() => void) | null,
  wartend: false,
  refCount: 0,
};

function blattUnveraendert(alt: Loesungsblatt, neu: Loesungsblatt): boolean {
  return alt === neu || JSON.stringify(alt) === JSON.stringify(neu);
}

function blattUebernehmen(ziel: string, blatt: Loesungsblatt, erzwingen = false): void {
  const eintrag = blattSpeicher.eintraege.get(ziel);
  if (!eintrag) return;
  if (erzwingen) {
    eintrag.gen++;
    eintrag.laedt = false;
    eintrag.nachladen = false;
  }
  const alt = eintrag.lage;
  if (
    !erzwingen &&
    alt.art === "da" &&
    alt.blatt.id === blatt.id &&
    (blatt.fassung < alt.blatt.fassung ||
      (blatt.fassung === alt.blatt.fassung && blattUnveraendert(alt.blatt, blatt)))
  ) {
    return;
  }
  eintrag.lage = { art: "da", blatt };
  for (const fn of eintrag.hoerer) fn();
}

function ladeBlattEintrag(ziel: string, eintrag: BlattEintrag): void {
  if (eintrag.laedt) {
    eintrag.nachladen = true;
    return;
  }
  eintrag.laedt = true;
  eintrag.nachladen = false;
  const gen = ++eintrag.gen;
  loesungsblattLesen(ziel).then(
    (blatt) => {
      if (eintrag.gen !== gen) return;
      eintrag.laedt = false;
      blattUebernehmen(ziel, blatt, false);
      if (eintrag.nachladen && eintrag.hoerer.size > 0) {
        eintrag.nachladen = false;
        ladeBlattEintrag(ziel, eintrag);
      }
    },
    (e) => {
      if (eintrag.gen !== gen) return;
      eintrag.laedt = false;
      // A read that fails once the sheet stood (sync, lock) keeps it: the app shows nothing wrong (0.8.21, A2a).
      if (eintrag.lage.art !== "da") {
        const grund = String(e);
        if (eintrag.lage.art !== "fehlt" || eintrag.lage.grund !== grund) {
          eintrag.lage = { art: "fehlt", grund };
          for (const fn of eintrag.hoerer) fn();
        }
      }
      if (eintrag.nachladen && eintrag.hoerer.size > 0) {
        eintrag.nachladen = false;
        ladeBlattEintrag(ziel, eintrag);
      }
    },
  );
}

function abonniereBlatt(ziel: string, fn: () => void): () => void {
  blattSpeicher.refCount++;
  if (!blattSpeicher.weg && !blattSpeicher.wartend) {
    blattSpeicher.wartend = true;
    tauriBrettApi
      .beiVerlauf(() => {
        for (const [z, e] of blattSpeicher.eintraege) ladeBlattEintrag(z, e);
      })
      .then(
        (stop) => {
          blattSpeicher.wartend = false;
          if (blattSpeicher.refCount > 0) blattSpeicher.weg = stop;
          else stop();
        },
        () => {
          blattSpeicher.wartend = false;
        },
      );
  }
  let eintrag = blattSpeicher.eintraege.get(ziel);
  const neu = !eintrag;
  if (!eintrag) {
    eintrag = { lage: LAEDT, hoerer: new Set(), gen: 0, laedt: false, nachladen: false };
    blattSpeicher.eintraege.set(ziel, eintrag);
  }
  eintrag.hoerer.add(fn);
  if (neu) ladeBlattEintrag(ziel, eintrag);
  return () => {
    eintrag.hoerer.delete(fn);
    if (eintrag.hoerer.size === 0) {
      eintrag.gen++;
      blattSpeicher.eintraege.delete(ziel);
    }
    blattSpeicher.refCount--;
    if (blattSpeicher.refCount === 0) {
      blattSpeicher.weg?.();
      blattSpeicher.weg = null;
    }
  };
}

function useLoesungsblatt(ziel: string): Lage {
  const abonniere = useCallback((fn: () => void) => abonniereBlatt(ziel, fn), [ziel]);
  const stand = useCallback(() => blattSpeicher.eintraege.get(ziel)?.lage ?? LAEDT, [ziel]);
  return useSyncExternalStore(abonniere, stand, stand);
}

/** One formula `$…$` set by KaTeX with nothing trusted; one that does not set shows as a hint, never as source. */
function Formel({ quelle }: { quelle: string }) {
  const [sprache] = useAppSprache();
  const tex = innen(quelle.trim());
  const html = tex === null ? null : gesetzt("\\displaystyle " + tex, "keins");
  if (html === null) {
    return (
      <span className="brett-formel-kaputt">
        {uebersetze(sprache, "Diese Formel lässt sich nicht setzen.", "This formula cannot be rendered.")}
      </span>
    );
  }
  return <span className="lb-tex" dangerouslySetInnerHTML={{ __html: html }} />;
}

const SYMBOL_TEXT_MAX = 256;
const symbolTextCache = new Map<string, string | null>();

/** The text KaTeX shows for a symbol, to find it again in the set formulas. */
function symbolText(zeichen: string): string | null {
  const schluessel = zeichen.trim();
  const bekannt = symbolTextCache.get(schluessel);
  if (bekannt !== undefined) return bekannt;
  const tex = innen(schluessel);
  const html = tex === null ? null : gesetzt(tex, "keins");
  let ergebnis: string | null = null;
  if (html !== null) {
    const d = document.createElement("div");
    d.innerHTML = html;
    ergebnis = d.querySelector(".katex-html")?.textContent?.trim() || null;
  }
  if (symbolTextCache.size >= SYMBOL_TEXT_MAX) {
    const aeltester = symbolTextCache.keys().next().value;
    if (aeltester !== undefined) symbolTextCache.delete(aeltester);
  }
  symbolTextCache.set(schluessel, ergebnis);
  return ergebnis;
}

/**
 * Shrinks every formula wider than its line to the line's width (test 17): on the board the wheel
 * and a drag move the board, so a scrolling line would hide the rest of a long formula for good.
 * Self-contained (no closure), so the layout test runs the same code in the browser.
 */
export function passeFormelnAn(wurzel: HTMLElement): void {
  // Below half its size a formula is no longer readable: then the line scrolls instead, and the
  // board leaves wheel and drag over it to the line (`BrettFlaeche`, `.lb-zu-breit`).
  const KLEINSTE = 0.5;
  const paare: { zeile: HTMLElement; formel: HTMLElement }[] = [];
  // Phase 1 (Reset): clear previous scaling before any layout read.
  for (const zeile of wurzel.querySelectorAll<HTMLElement>(".lb-scroll")) {
    const formel = zeile.firstElementChild as HTMLElement | null;
    if (!formel) continue;
    formel.style.fontSize = "";
    zeile.classList.remove("lb-zu-breit");
    paare.push({ zeile, formel });
  }
  // Phase 2 (Measure): read all line and formula widths in a single layout pass.
  const anpassungen: { zeile: HTMLElement; formel: HTMLElement; faktor: number }[] = [];
  for (const { zeile, formel } of paare) {
    const frei = zeile.clientWidth;
    // The formula's own box, not `scrollWidth`: a brace label may stick out a pixel or two anyway.
    const breit = formel.getBoundingClientRect().width / (zeile.getBoundingClientRect().width / frei || 1);
    // A little below the exact ratio: KaTeX's widths do not scale quite linearly.
    if (!(frei > 0 && breit > frei + 0.5)) continue;
    const faktor = Math.floor((frei / breit) * 98) / 100;
    anpassungen.push({ zeile, formel, faktor });
  }
  // Phase 3 (Write): apply font sizes and overflow markers without interleaving reads.
  for (const { zeile, formel, faktor } of anpassungen) {
    formel.style.fontSize = `${Math.max(faktor, KLEINSTE)}em`;
    if (faktor < KLEINSTE) zeile.classList.add("lb-zu-breit");
  }
}

/**
 * Tile `loesungsblatt` (0.8.21, A1): the solution sheet as one column of short lines. The content
 * comes as data from the core, this only lays it out: headings green, sentences blue, formulas black,
 * results red (final double, intermediate single), his notes orange, the tutor's hints green. It
 * grows at the bottom only; a replaced line keeps its place and shows „geändert“. Reloaded whenever
 * the board's events grow, since every change of a line is logged there (`wb_blatt_geaendert`).
 */
export function LoesungsblattKachel({
  el,
  style,
  imSplit = false,
}: {
  el: LoesungsblattEl;
  style: CSSProperties;
  /** Rendered inside the right column of the two-column split view (Karte 3506). */
  imSplit?: boolean;
}) {
  const [sprache] = useAppSprache();
  const lage = useLoesungsblatt(el.ziel);
  const [pdf, setPdf] = useState<{ datei: string; seite: number } | null>(null);
  const [pdfFehler, setPdfFehler] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState<{ art: "laeuft" } | { art: "da"; pfad: string } | null>(null);
  const flaeche = useRef<HTMLDivElement>(null);
  // A4 like the PDF beside it: the sheet is as many whole pages (1 : √2 of its width) as its lines need.
  const [seite, setSeite] = useState<{ hoehe: number; zahl: number } | null>(null);
  const [deckt, setDeckt] = useState(false);
  const [stufe, setStufe] = useState<string[] | null>(null);
  const [schreibOffen, setSchreibOffen] = useState(false);
  const [korrekturHinweis, setKorrekturHinweis] = useState<string | null>(null);
  const schreibAutoGeprueft = useRef<string | null>(null);
  const schreibManuell = useRef(false);
  const schreibFlushRef = useRef<(() => void) | null>(null);
  const blattStiftKontaktRef = useRef(false);
  const stil = useLoesungStil();
  const handballen = useHandballen();
  const brett = useContext(BrettKontext)?.id ?? null;
  const kamZoom = useContext(KamSkalaKontext);
  const planStand = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const unterbrett = useSyncExternalStore(unterbrettAnsicht.abonniere, unterbrettAnsicht.zustand);
  const unterbrettZielBrett = brett ?? el.ziel;
  const imUnterbrett = unterbrett.brettId === unterbrettZielBrett && unterbrett.aufgabeId === el.id;
  const aktuellNr = aktuelleAufgabeNr(planStand);
  const istAktuell = !el.aufgabe || !aktuellNr || el.aufgabe === aktuellNr;

  const uebernehme = (blatt: Loesungsblatt, erzwingen = false) => blattUebernehmen(el.ziel, blatt, erzwingen);

  const blatt = lage.art === "da" ? lage.blatt : null;
  const schreibBlattId = blatt ? (el.aufgabe ? `${blatt.id}::${el.aufgabe}` : blatt.id) : null;
  const planSchreibort = planStand?.schreibort;
  const schreibAutoKey = schreibBlattId ? `${schreibBlattId}:${planSchreibort ?? ""}` : null;
  useEffect(() => {
    if (!schreibBlattId || !schreibAutoKey || schreibManuell.current || schreibAutoGeprueft.current === schreibAutoKey) return;
    const ort = planSchreibort ?? (lies("uebung.schreibort") === "papier" ? "papier" : "app");
    if (ort === "app" || hatSchreibblattInhalt(ladeSchreibblatt(schreibBlattId))) {
      schreibAutoGeprueft.current = schreibAutoKey;
      setSchreibOffen(true);
      return;
    }
    setSchreibOffen(false);
    let abgebrochen = false;
    void ladeSchreibblattAusVault(schreibBlattId).then((daten) => {
      if (abgebrochen) return;
      schreibAutoGeprueft.current = schreibAutoKey;
      if (!schreibManuell.current && hatSchreibblattInhalt(daten)) {
        setSchreibOffen(true);
      }
    });
    return () => {
      abgebrochen = true;
    };
  }, [schreibBlattId, schreibAutoKey, planSchreibort]);
  useEffect(() => {
    schreibManuell.current = false;
  }, [schreibBlattId]);
  useEffect(() => {
    if (imSplit || !schreibOffen) return;
    const beende = (e?: globalThis.PointerEvent) => {
      if (!blattStiftKontaktRef.current) return;
      if (e && e.pointerType !== "pen") return;
      blattStiftKontaktRef.current = false;
      meldeStiftEnde();
    };
    const beimBlur = () => beende();
    window.addEventListener("pointerup", beende);
    window.addEventListener("pointercancel", beende);
    window.addEventListener("blur", beimBlur);
    return () => {
      window.removeEventListener("pointerup", beende);
      window.removeEventListener("pointercancel", beende);
      window.removeEventListener("blur", beimBlur);
      beende();
    };
  }, [imSplit, schreibOffen]);
  const anzeige = blatt
    ? el.aufgabe
      ? {
          ...blatt,
          titel: el.titel ?? uebersetze(sprache, `Aufgabe ${el.aufgabe}`, `Task ${el.aufgabe}`),
          abschnitte: abschnitteFuerAufgabe(blatt.abschnitte, el.aufgabe),
        }
      : el.titel
        ? { ...blatt, titel: el.titel }
        : blatt
    : null;

  // LZ1/NO9c: which stage the next click opens for this task's tile, asked of the core whenever the sheet changes.
  const verdeckt = !!anzeige && naechsteVerdeckte(anzeige) !== null;
  useEffect(() => {
    if (!blatt || !verdeckt) return setStufe(null);
    let weg = false;
    loesungsblattNaechsteStufe(blatt.id, el.aufgabe).then(
      (ids) => !weg && setStufe(ids),
      () => {},
    );
    return () => {
      weg = true;
    };
  }, [blatt, verdeckt, el.aufgabe]);

  // Refocus the uncovered/updated solution sheet so the camera does not stay on an older side tile (#1715).
  const sichtbareZeilen = anzeige
    ? anzeige.abschnitte.flatMap((a) => a.zeilen).filter((z) => !z.verdeckt).map((z) => `${z.id}:${z.vorher?.length ?? 0}`).join("|")
    : null;
  const vorherSichtbar = useRef<string | null>(null);
  useEffect(() => {
    vorherSichtbar.current = null;
  }, [el.ziel]);
  useEffect(() => {
    if (sichtbareZeilen === null) return;
    if (vorherSichtbar.current !== null && vorherSichtbar.current !== sichtbareZeilen) {
      document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN, { detail: el.id }));
    }
    vorherSichtbar.current = sichtbareZeilen;
  }, [sichtbareZeilen, el.id]);

  // Measure A4 page count whenever sheet content or extra blocks change; ResizeObserver handles width/child resizes.
  useLayoutEffect(() => {
    const wurzel = flaeche.current;
    if (!wurzel || !blatt || typeof ResizeObserver === "undefined") return;
    const miss = () => {
      const hoehe = Math.round(wurzel.offsetWidth * Math.SQRT2);
      if (!hoehe) return;
      const inhalt = [...wurzel.children].reduce((h, c) => Math.max(h, (c as HTMLElement).offsetTop + (c as HTMLElement).offsetHeight), 0);
      const zahl = Math.max(1, Math.ceil(inhalt / hoehe));
      setSeite((alt) => (alt?.hoehe === hoehe && alt.zahl === zahl ? alt : { hoehe, zahl }));
    };
    const ro = new ResizeObserver(miss);
    ro.observe(wurzel);
    for (const c of wurzel.children) ro.observe(c);
    miss();
    return () => ro.disconnect();
  }, [blatt, el.aufgabe, el.angabe, el.ausschnitte?.length, gespeichert?.art, pdfFehler, stil, schreibOffen]);

  // Again when the tile changes its width and once the fonts are there.
  useLayoutEffect(() => {
    const wurzel = flaeche.current;
    if (!wurzel || !blatt) return;
    const passe = () => passeFormelnAn(wurzel);
    passe();
    void document.fonts?.ready.then(passe);
    if (typeof ResizeObserver === "undefined") return;
    let breite = wurzel.clientWidth;
    const beob = new ResizeObserver(() => {
      if (wurzel.clientWidth !== breite) {
        breite = wurzel.clientWidth;
        passe();
      }
    });
    beob.observe(wurzel);
    return () => beob.disconnect();
  }, [blatt, stil]);

  // Symbols explain themselves on hover (their title): found in the set formulas by the text KaTeX shows for them.
  useEffect(() => {
    const wurzel = flaeche.current;
    if (!wurzel || !blatt?.symbole?.length) return;
    const nachText = new Map<string, Symbol>();
    for (const s of blatt.symbole) {
      const t = symbolText(s.zeichen);
      if (t) nachText.set(t, s);
    }
    for (const m of wurzel.querySelectorAll<HTMLElement>(".katex-html .mord")) {
      const s = nachText.get(m.textContent?.trim() ?? "");
      if (!s || m.parentElement?.closest("[data-symbol]")) continue;
      m.dataset.symbol = "";
      m.title = s.einheit ? `${s.bedeutung} [${s.einheit}]` : s.bedeutung;
    }
  }, [blatt]);

  // „Als PDF speichern“ (0.8.21, A1b): the pages laid out here, the PDF beside the exercise sheet.
  const speichere = async () => {
    if (!blatt) return;
    setPdfFehler(null);
    setGespeichert({ art: "laeuft" });
    try {
      schreibFlushRef.current?.();
      flusheSchreibblaetterFuerBlatt(blatt.id);
      const { seitenAlsJpeg } = await import("./loesungsblatt-pdf");
      const loesungSeiten = await seitenAlsJpeg(blatt, stil, sprache);
      const schreibDaten = await Promise.all(
        schreibBlattIdsFuerExport(blatt, schreibBlattId).map((id) => ladeSchreibblattAusVault(id)),
      );
      const schreibSeiten = schreibDaten.flatMap((daten) =>
        exportiereSeitenAlsBilder(daten, {
          format: "jpeg",
          ohnePrefix: true,
          nurMitStrichen: true,
        }),
      );
      const seiten = [...loesungSeiten, ...schreibSeiten];
      const pfad = await invoke<string>("loesungsblatt_pdf_speichern", { id: blatt.id, seiten, blatt: pdfLeiste.zustand().pdf?.kennung ?? null });
      setGespeichert({ art: "da", pfad });
    } catch (e) {
      setGespeichert(null);
      setPdfFehler(
        e instanceof Error && e.message
          ? e.message
          : typeof e === "string" && e.trim()
            ? e
            : uebersetze(sprache, "PDF-Export fehlgeschlagen.", "PDF export failed."),
      );
    }
  };

  const oeffne = async (skript: Skript) => {
    setPdfFehler(null);
    try {
      const datei = await invoke<string>("brett_ausschnitt_pdf", { quelle: skript.quelle });
      // NO9c: open the script PDF as its own column on the whiteboard instead of in the right sidebar.
      if (brett && (await uebungSkriptumSpalte(brett, datei, skript.seite).catch(() => false))) return;
      if (pdfLeiste.da()) pdfLeiste.zeige(datei, skript.seite, "ich");
      else setPdf({ datei, seite: skript.seite });
    } catch (e) {
      setPdfFehler(String(e));
    }
  };

  if (!blatt || !anzeige) {
    return (
      <div
        className={`brett-el brett-loesungsblatt${imSplit ? " im-split" : ""}`}
        data-id={el.id}
        aria-busy={lage.art !== "fehlt" || undefined}
        style={style}
        role="group"
        aria-label={uebersetze(sprache, "Lösungsblatt", "Solution sheet")}
      >
        <p className="gedaempft">
          {lage.art === "fehlt" ? lage.grund : uebersetze(sprache, "Lösungsblatt wird geladen …", "Loading solution sheet …")}
        </p>
      </div>
    );
  }

  const naechste = naechsteVerdeckte(anzeige, stufe);
  const aufdecken = () => {
    if (deckt) return;
    setDeckt(true);
    setPdfFehler(null);
    loesungsblattAufdecken(blatt.id, el.aufgabe)
      .then(
        (b) => uebernehme(b, true),
        (e) => setPdfFehler(String(e)),
      )
      .finally(() => setDeckt(false));
  };
  const schuetzeVorHandballen = (e: PointerEvent<HTMLDivElement>) => {
    if (imSplit || !schreibOffen) return;
    if (e.pointerType === "pen") {
      if (e.type === "pointerup" || e.type === "pointercancel") {
        blattStiftKontaktRef.current = false;
        meldeStiftEnde();
      } else if (e.type === "pointerdown" || (e.buttons ?? 0) !== 0) {
        blattStiftKontaktRef.current = true;
        meldeStiftKontakt();
      } else if (blattStiftKontaktRef.current) {
        blattStiftKontaktRef.current = false;
        meldeStiftEnde();
      }
      return;
    }
    if (e.pointerType === "touch" && (handballenStand().nurStift || istImHandballenCooldown())) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const beimBlattVerlassen = (e: PointerEvent<HTMLDivElement>) => {
    if (imSplit || !schreibOffen || e.pointerType !== "pen" || !blattStiftKontaktRef.current) return;
    blattStiftKontaktRef.current = false;
    meldeStiftEnde();
  };
  return (
    <div
      ref={flaeche}
      className={`brett-el brett-loesungsblatt${imSplit ? " im-split" : ""}`}
      data-id={el.id}
      data-aufgabe={el.aufgabe}
      data-loesung-stil={stil}
      data-stift-aktiv={!imSplit && schreibOffen ? "true" : undefined}
      // The sheet grows with its lines (7. 12.), by whole A4 pages (16. 12.), never a cut.
      style={
        imSplit
          ? style
          : {
              ...style,
              height: seite ? seite.hoehe * seite.zahl : "auto",
              minHeight: seite ? undefined : style.height,
              ["--a4-seite" as string]: seite ? `${seite.hoehe}px` : undefined,
            }
      }
      data-seiten={imSplit ? undefined : seite?.zahl}
      role="group"
      aria-label={uebersetze(sprache, `Lösungsblatt: ${anzeige.titel}`, `Solution sheet: ${anzeige.titel}`)}
      onPointerDown={schuetzeVorHandballen}
      onPointerMove={schuetzeVorHandballen}
      onPointerUp={schuetzeVorHandballen}
      onPointerCancel={schuetzeVorHandballen}
      onPointerLeave={beimBlattVerlassen}
    >
      <div
        className="lb-kopf"
        role="toolbar"
        aria-label={uebersetze(sprache, "Kachel-Menü", "Tile menu")}
        data-testid="lb-kachel-menue"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="auswahl lb-stilwahl" role="group" aria-label={uebersetze(sprache, "Stil des Lösungsblatts", "Solution sheet style")}>
          {LOESUNG_STILE.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={stil === opt.id}
              title={sprache === "en" ? opt.tipEn : opt.tipDe}
              onClick={() => setzeLoesungStil(opt.id)}
            >
              {sprache === "en" ? opt.en : opt.de}
            </button>
          ))}
        </div>
        {!imSplit && schreibOffen && (
          <button
            type="button"
            className="lb-nur-stift"
            aria-pressed={handballen.nurStift}
            title={nurStiftTooltip(handballen, sprache)}
            onClick={() => setzeNurStift(!handballen.nurStift)}
          >
            {uebersetze(sprache, "Handballenschutz", "Palm rejection")}
          </button>
        )}
        {!imSplit && (
          <button
            type="button"
            className="lb-schreibblatt-knopf"
            aria-pressed={schreibOffen}
            title={
              schreibOffen
                ? uebersetze(
                    sprache,
                    "Handschrift-Blatt ausblenden (mit Stift darauf rechnen)",
                    "Hide handwriting pad (write calculations with a stylus)",
                  )
                : uebersetze(
                    sprache,
                    "Handschrift-Blatt einblenden (mit Stift darauf rechnen)",
                    "Show handwriting pad (write calculations with a stylus)",
                  )
            }
            onClick={() => {
              schreibManuell.current = true;
              setSchreibOffen((an) => !an);
            }}
          >
            {uebersetze(sprache, "Handschrift-Blatt", "Handwriting pad")}
          </button>
        )}
        {!imSplit && (
          <button
            type="button"
            className="lb-unterbrett-knopf"
            data-testid="lb-unterbrett-knopf"
            aria-pressed={imUnterbrett}
            title={
              imUnterbrett
                ? uebersetze(
                    sprache,
                    "Zurück zum Hauptbrett (alle Aufgaben & Theorie anzeigen)",
                    "Back to main board (show all tasks & theory)",
                  )
                : uebersetze(
                    sprache,
                    "Aufgaben-Unter-Whiteboard öffnen (fokussierte Ansicht nur für diese Aufgabe)",
                    "Open task sub-whiteboard (focused view for this task only)",
                  )
            }
            onClick={() =>
              imUnterbrett
                ? unterbrettAnsicht.schliesse()
                : unterbrettAnsicht.oeffne(unterbrettZielBrett, el.id)
            }
          >
            {imUnterbrett
              ? uebersetze(sprache, "Hauptbrett", "Main board")
              : uebersetze(sprache, "Unterbrett", "Sub-board")}
          </button>
        )}
        {!imSplit && (
          <button
            type="button"
            className="lb-split-knopf"
            data-testid="lb-split-knopf"
            title={uebersetze(
              sprache,
              "Im 2-Spalten-Modus öffnen: links Aufgabe & angepinnte Theorie, rechts Schreib- oder Lösungsblatt",
              "Open in two-column split view: task & pinned theory on the left, scratchpad or solution sheet on the right",
            )}
            onClick={() => splitAnsicht.oeffne(schreibOffen ? "schreibblatt" : "loesungsblatt")}
          >
            {uebersetze(sprache, "2 Spalten", "Split")}
          </button>
        )}
        <button
          type="button"
          className="lb-pdf"
          title={uebersetze(sprache, "Als PDF (A4) neben das Übungsblatt speichern", "Save as A4 PDF beside the exercise sheet")}
          disabled={gespeichert?.art === "laeuft"}
          onClick={() => void speichere()}
        >
          {gespeichert?.art === "laeuft" ? "PDF …" : "↓ PDF"}
        </button>
      </div>
      {(el.angabe || el.ausschnitte?.length) && (
        <div className="lb-angabe">
          <h2 className="lb-titel">
            <Text text={anzeige.titel} />
          </h2>
          {el.ausschnitte?.length ? (
            el.ausschnitte.map((a, i) => (
              <AufgabeAusschnittBild key={`${a.quelle}:${a.seite}:${i}`} ausschnitt={a} breite={Math.max(120, el.b * EINHEIT - 48)} ersatz={i === 0 ? el.angabe : undefined} />
            ))
          ) : (
            el.angabe && (
              <div className="lb-angabe-text">
                {bereinigeAngabeText(el.angabe)
                  .split("\n")
                  .map((z, i) => (
                    <p key={i}>
                      <Text text={z} />
                    </p>
                  ))}
              </div>
            )
          )}
        </div>
      )}
      <BlattInhalt
        blatt={anzeige}
        ohneTitel={!!(el.angabe || el.ausschnitte?.length)}
        oeffne={oeffne}
        onAufdecken={aufdecken}
        notiz={{
          neu: (zeile, text) => loesungsblattNotiz(blatt.id, zeile, text).then((b) => uebernehme(b, true)),
          aendern: (notiz, text) => loesungsblattNotizAendern(blatt.id, notiz, text).then((b) => uebernehme(b, true)),
        }}
      />
      {!imSplit && schreibOffen && schreibBlattId && (
        <SchreibLeinwand
          blattId={schreibBlattId}
          titel={anzeige.titel}
          brettId={brett}
          aufgabe={el.aufgabe ?? aktuellNr}
          zoom={kamZoom}
          flushRef={schreibFlushRef}
        />
      )}
      {/* UK1: the exercise's buttons (Hilfe, Theorie) sit on the active task's solution sheet. */}
      <div className="lb-uebung" onPointerDown={(e) => e.stopPropagation()}>
        {istAktuell && <OrtMarke art="fuss" brett={brett} />}
        {istAktuell && <Steckplatz platz="loesung" brett={brett} verdeckt={false} />}
        {istAktuell && schreibOffen && schreibBlattId && brett && uebungLaeuft(brett) && (
          <button
            type="button"
            className="lb-korrigieren"
            data-testid="lb-korrigieren"
            title={uebersetze(
              sprache,
              "Speichert das Schreibblatt, schickt den Snapshot in den Live-Blick und bittet den Tutor um einen Rechenweg-Vergleich",
              "Saves the scratchpad, sends the snapshot to Live View, and asks the tutor to compare your work",
            )}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              setKorrekturHinweis(null);
              // Flush pending strokes before reading the sheet snapshot for Live-Blick / tutor check.
              schreibFlushRef.current?.();
              flusheSchreibblaetterFuerBlatt(blatt.id);
              const startePruefung = async () => {
                const daten = await ladeSchreibblattAusVault(schreibBlattId);
                const hatStriche = daten.seiten.some((s) => s.striche.length > 0);
                const zeilenIds = new Set(anzeige.abschnitte.flatMap((a) => a.zeilen).filter((z) => !z.verdeckt).map((z) => z.id));
                const hatNotiz = (anzeige.notizen ?? []).some((n) => zeilenIds.has(n.anker.zeile) && n.text.trim().length > 0);
                if (!hatStriche && !hatNotiz) {
                  setKorrekturHinweis(
                    uebersetze(
                      sprache,
                      "Schreib oder skizziere erst deinen Rechenweg aufs Blatt, bevor du korrigieren lässt.",
                      "Write or sketch your solution on the sheet first before asking for a check.",
                    ),
                  );
                  return;
                }
                const aktiv = uebungLiveBlick.aktivesBlatt() === schreibBlattId;
                // If the active page is blank, fall back to the last written page so the tutor does not get an empty sheet.
                let seiteIndex = daten.aktiveSeite;
                if (!daten.seiten[seiteIndex]?.striche.length) {
                  for (let i = daten.seiten.length - 1; i >= 0; i -= 1) {
                    if (daten.seiten[i].striche.length > 0) {
                      seiteIndex = i;
                      break;
                    }
                  }
                }
                const seite = daten.seiten[seiteIndex];
                if (seite && (aktiv || hatSchreibblattInhalt(daten))) {
                  const bild = exportiereSeiteAlsDataUrl(seite, daten.raster, { format: "png", skala: LIVEBLICK_EXPORT_SKALA });
                  if (aktiv) {
                    // The writing pause has not passed yet: without this the tutor would check the page before the last strokes.
                    await uebungLiveBlick.sendeBlattFrame(schreibBlattId, bild);
                  } else {
                    const gestartet = await uebungLiveBlick
                      .starteBlatt(
                        schreibBlattId,
                        { brett, aufgabe: el.aufgabe ?? aktuellNr ?? null, titel: anzeige.titel, seite: seiteIndex + 1 },
                        bild,
                      )
                      .catch(() => false);
                    if (!gestartet) {
                      setKorrekturHinweis(
                        uebersetze(
                          sprache,
                          "Das Schreibblatt konnte nicht an den Live-Blick übergeben werden.",
                          "Could not send the scratchpad to Live View.",
                        ),
                      );
                    }
                  }
                }
                const gesendet = sendeAnTutor({ aktion: "weiter", text: RECHENWEG_VERGLEICHEN });
                if (!gesendet) {
                  setKorrekturHinweis(
                    uebersetze(sprache, "Der Tutor ist hier gerade nicht da.", "The tutor is not available here right now."),
                  );
                }
              };
              startePruefung().catch(() =>
                setKorrekturHinweis(
                  uebersetze(
                    sprache,
                    "Das Schreibblatt konnte nicht als Bild geschickt werden.",
                    "Could not send the scratchpad as an image.",
                  ),
                ),
              );
            }}
          >
            {uebersetze(sprache, "Korrigieren", "Check work")}
          </button>
        )}
        {naechste && (
          // LZ1/NO9c: one uncover button per task sheet tile, right below its own lines.
          <button
            type="button"
            className="lb-aufdecken"
            disabled={deckt}
            title={uebersetze(
              sprache,
              "Deckt die nächste Stufe der Lösung auf. Zählt als Hilfe.",
              "Uncovers the next step of the solution. Counts as help.",
            )}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={aufdecken}
          >
            {deckt
              ? "…"
              : uebersetze(
                  sprache,
                  `Nächste Stufe aufdecken (${SCHICHT[naechste.schicht ?? "zwischen"].de})`,
                  `Uncover next step (${SCHICHT[naechste.schicht ?? "zwischen"].en})`,
                )}
          </button>
        )}
      </div>
      {gespeichert?.art === "da" && (
        <p className="lb-gespeichert">
          {uebersetze(sprache, "Gespeichert: ", "Saved: ")}
          {gespeichert.pfad}
        </p>
      )}
      {korrekturHinweis && (
        <p className="gedaempft" role="status">
          {korrekturHinweis}
        </p>
      )}
      {pdfFehler && <p className="fehler">{pdfFehler}</p>}
      {pdf && (
        <Dialog className="dialog brett-ausschnitt-pdf" label={`PDF ${pdf.datei}`} onSchliessen={() => setPdf(null)} portal>
          <button
            type="button"
            title={uebersetze(sprache, "PDF-Vorschau schließen", "Close PDF preview")}
            onClick={() => setPdf(null)}
          >
            {uebersetze(sprache, "Schließen", "Close")}
          </button>
          <PdfFenster datei={pdf.datei} seite={pdf.seite} sprung={{ seite: pdf.seite, nr: 1 }} onFehler={setPdfFehler} />
        </Dialog>
      )}
    </div>
  );
}

const STEUERZEICHEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

/** Removes raw ASCII control characters (except `\t`, `\n`, `\r`) before rendering task text. */
export function bereinigeAngabeText(text: string): string {
  return text.replace(STEUERZEICHEN, "");
}

/** Renders one PDF cut-out of the task statement directly on top of its solution sheet tile (NO9c). */
function AufgabeAusschnittBild({ ausschnitt, breite, ersatz }: { ausschnitt: AufgabeAusschnitt; breite: number; ersatz?: string }) {
  const { lage, leinwand } = usePdfAusschnitt(ausschnitt.quelle, ausschnitt.seite, ausschnitt.bereich, breite);

  return (
    <div className="lb-angabe-bild">
      <canvas ref={leinwand} hidden={lage.art !== "da"} />
      {lage.art === "fehlt" && ersatz && (
        <div className="lb-angabe-text">
          {bereinigeAngabeText(ersatz)
            .split("\n")
            .map((z, i) => (
              <p key={i}>
                <Text text={z} />
              </p>
            ))}
        </div>
      )}
    </div>
  );
}

/**
 * Collects all writing-sheet IDs belonging to `blatt` in stable task order so multi-task PDF
 * exports include written pages from every task tile (and the base sheet ID when present).
 */
export function schreibBlattIdsFuerExport(
  blatt: Pick<Loesungsblatt, "id" | "abschnitte">,
  aktuellId?: string | null,
): string[] {
  const ids = new Set<string>([blatt.id]);
  for (const a of blatt.abschnitte) {
    if (a.aufgabe) ids.add(`${blatt.id}::${a.aufgabe}`);
  }
  if (aktuellId) ids.add(aktuellId);
  return [...ids];
}

/**
 * NO9c: only the sections belonging to task `aufgabe`, in order; a section without `aufgabe` stays
 * with the task before it.
 */
export function abschnitteFuerAufgabe<T extends { aufgabe?: string }>(abschnitte: T[], aufgabe: string): T[] {
  let an = false;
  const out: T[] = [];
  for (const a of abschnitte) {
    if (a.aufgabe !== undefined) an = a.aufgabe === aufgabe;
    if (an) out.push(a);
  }
  return out;
}

export function BlattInhalt({
  blatt,
  oeffne,
  onAufdecken,
  notiz,
  druck,
  ohneTitel,
  ausblendStufe,
}: {
  blatt: Loesungsblatt;
  oeffne: (s: Skript) => void;
  onAufdecken?: (zeile: BlattZeile) => void;
  notiz?: NotizSchreiben;
  druck?: boolean;
  ohneTitel?: boolean;
  ausblendStufe?: AusblendStufe;
}) {
  const [sprache] = useAppSprache();
  const w = UEBERSCHRIFT[blatt.sprache] ?? UEBERSCHRIFT.de;
  const anZeile = (liste: Notiz[] | undefined, zeile: string) => (liste ?? []).filter((n) => n.anker.zeile === zeile);
  // The note being written: at a line, new or one of his.
  const [schreibt, setSchreibt] = useState<{ zeile: string; alt?: Notiz } | null>(null);
  const sichtbare = druck ? blatt.abschnitte.filter((a) => a.zeilen.some((z) => !z.verdeckt)) : blatt.abschnitte;
  let letzterTeil: string | undefined;
  const abschnitt = (a: Abschnitt) => {
    const ueberschriftText = a.art === "schritt" ? a.titel ?? "" : w[a.art];
    const teilRoh = a.teil?.trim();
    const teilSchluessel = teilRoh ? `${a.aufgabe ?? ""}\0${teilRoh}` : undefined;
    let teilMarker: string | null = null;
    if (teilRoh && teilSchluessel !== letzterTeil) {
      letzterTeil = teilSchluessel;
      const kandidat = teilRoh.endsWith(")") ? teilRoh : `${teilRoh})`;
      if (!ueberschriftText.trim().toLowerCase().startsWith(kandidat.toLowerCase())) {
        teilMarker = kandidat;
      }
    }
    return (
      <section key={a.id} className="lb-abschnitt" data-art={a.art}>
        <h3 className="lb-ueberschrift">
          {teilMarker && <span className="lb-teil">{teilMarker} </span>}
          {a.art === "schritt" ? <Text text={a.titel ?? ""} /> : w[a.art]}
        </h3>
        {a.zeilen.map((z) =>
          z.verdeckt ? (
            // LZ1/#2009/#2000: a covered line is a bar, its content never in the page; clicking it uncovers directly,
            // while a script dot stays visible and clickable beside the bar so the learner can look it up first.
            druck ? null : (
              <VerdeckteZeile
                key={z.id}
                z={z}
                aufdeckenLabel={w.aufdecken}
                verdecktLabel={w.verdeckt}
                skriptLabel={w.skript}
                seiteKurz={uebersetze(sprache, "S.", "p.")}
                oeffne={oeffne}
                onAufdecken={onAufdecken}
              />
            )
          ) : (
          <div key={z.id} className="lb-zeile" data-art={z.art} data-zeile={z.id} data-schicht={z.schicht}>
            <div className="lb-haupt">
              <ZeilenInhalt z={z} skriptLabel={w.skript} seiteKurz={uebersetze(sprache, "S.", "p.")} oeffne={oeffne} />
            </div>
            {/* The margin on the right, as on paper (3. 12.): the mark and comments (script link is the dot, #1984). */}
            <div className="lb-rand">
              {!!z.vorher?.length && <span className="lb-geaendert">{w.geaendert}</span>}
              <PruefSiegelMarke siegel={z.pruef_siegel} w={w} />
              {anZeile(blatt.notizen, z.id).map((n) =>
                notiz && schreibt?.alt?.id === n.id ? (
                  <NotizFeld key={n.id} start={n.text} speichern={(t) => notiz.aendern(n.id, t || null)} ende={() => setSchreibt(null)} />
                ) : notiz ? (
                  <button
                    key={n.id}
                    type="button"
                    className="lb-notiz lb-notiz-knopf"
                    title={uebersetze(sprache, "Notiz ändern", "Edit note")}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => setSchreibt({ zeile: z.id, alt: n })}
                  >
                    <Text text={n.text} />
                  </button>
                ) : (
                  <p key={n.id} className="lb-notiz">
                    <Text text={n.text} />
                  </p>
                ),
              )}
              {anZeile(blatt.hinweise, z.id).map((n) => (
                <p key={n.id} className="lb-hinweis">
                  <Text text={n.text} />
                </p>
              ))}
              {notiz && schreibt?.zeile === z.id && !schreibt.alt && (
                <NotizFeld start="" speichern={(t) => (t ? notiz.neu(z.id, t) : Promise.resolve())} ende={() => setSchreibt(null)} />
              )}
            </div>
            {/* Out of the flow: on hover or focus only, so the sheet's layout stays as it is. */}
            {notiz && !schreibt && (
              <button
                type="button"
                className="lb-notiz-neu"
                aria-label={uebersetze(sprache, "Notiz an diese Zeile", "Add note to this line")}
                title={uebersetze(sprache, "Notiz an diese Zeile (LaTeX in $…$)", "Add note to this line (LaTeX in $…$)")}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setSchreibt({ zeile: z.id })}
              >
                +
              </button>
            )}
          </div>
          ),
        )}
      </section>
    );
  };
  return (
    <>
      {!ohneTitel && (
        <h2 className="lb-titel">
          <Text text={blatt.titel} />
        </h2>
      )}
      {ausblendStufe && ausblendStufe !== "freie_aufgabe" && !druck && (
        <p className="lb-ausblend-stufe" data-stufe={ausblendStufe}>
          {AUSBLEND_STUFE_LABEL[ausblendStufe][blatt.sprache] ?? AUSBLEND_STUFE_LABEL[ausblendStufe].de}
        </p>
      )}
      {sichtbare.map(abschnitt)}
    </>
  );
}

/**
 * His note being written (0.8.21, A2b, test point 10): Enter keeps it, Shift+Enter a new line,
 * Escape leaves it as it was. A formula in `$…$` shows set below while he types.
 */
function NotizFeld({ start, speichern, ende }: { start: string; speichern: (text: string) => Promise<void>; ende: () => void }) {
  const [sprache] = useAppSprache();
  const [text, setText] = useState(start);
  const [fehler, setFehler] = useState<string | null>(null);
  const speichert = useRef(false);
  const fertig = () => {
    if (speichert.current) return;
    speichert.current = true;
    setFehler(null);
    void speichern(text.trim()).then(
      ende,
      (e) => {
        speichert.current = false;
        setFehler(String(e));
      },
    );
  };
  return (
    <span className="lb-notiz-feld" onPointerDown={(e) => e.stopPropagation()}>
      <textarea
        autoFocus
        rows={2}
        value={text}
        aria-label={uebersetze(sprache, "Notiz, LaTeX in $…$", "Note, LaTeX in $…$")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
            if (e.key === "Escape") {
              e.stopPropagation();
              e.nativeEvent.stopPropagation();
            }
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopPropagation();
            ende();
          } else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void fertig();
          }
        }}
      />
      {text.includes("$") && (
        <span className="lb-notiz">
          <Text text={text} />
        </span>
      )}
      {fehler && <span className="fehler">{fehler}</span>}
    </span>
  );
}

const LEIT_RELATION = /^(?:[=≈≠≤≥<>⇒⇔→]|\\(?:Rightarrow|Leftarrow|Leftrightarrow|implies|iff|Longrightarrow|Longleftarrow|Longleftrightarrow|to|rightarrow|approx|simeq|equiv|leq|le|geq|ge|neq|ne|propto)\b)/;

/** True when a chain link already starts with `=`, `⇒` or another relation, avoiding duplicate `⇒ =` (#1904). */
function beginntMitBeziehung(quelle: string): boolean {
  const roh = (innen(quelle.trim()) ?? quelle.trim()).replace(/^(?:\\[,;:!]|\\quad|\\qquad|\s)+/, "");
  return LEIT_RELATION.test(roh);
}

function PruefSiegelMarke({ siegel, w }: { siegel?: PruefSiegel; w: (typeof UEBERSCHRIFT)["de"] }) {
  if (!siegel || siegel.status === "ungeprueft") return null;
  if (siegel.status === "geprueft_richtig") {
    return (
      <span
        className="lb-pruef-siegel richtig"
        title={w.siegelRichtigHinweis}
        aria-label={w.siegelRichtigHinweis}
      >
        <span aria-hidden="true">✓</span> {w.siegelRichtig}
      </span>
    );
  }
  const hinweis = siegel.grund.trim()
    ? `${w.siegelFalschHinweis}: ${siegel.grund.trim()}`
    : `${w.siegelFalschHinweis}.`;
  return (
    <span className="lb-pruef-siegel falsch" title={hinweis} aria-label={hinweis}>
      <span aria-hidden="true">!</span> {w.siegelFalsch}
    </span>
  );
}

function SkriptPunkt({
  skript,
  skriptLabel,
  seiteKurz,
  oeffne,
}: {
  skript: Skript;
  skriptLabel: string;
  seiteKurz: string;
  oeffne: (s: Skript) => void;
}) {
  return (
    <button
      type="button"
      className="lb-punkt"
      aria-label={`${skriptLabel}: ${skript.quelle}, ${seiteKurz} ${skript.seite}`}
      title={`${skript.quelle}, ${seiteKurz} ${skript.seite}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        oeffne(skript);
      }}
    />
  );
}

function VerdeckteZeile({
  z,
  aufdeckenLabel,
  verdecktLabel,
  skriptLabel,
  seiteKurz,
  oeffne,
  onAufdecken,
}: {
  z: BlattZeile;
  aufdeckenLabel: string;
  verdecktLabel: string;
  skriptLabel: string;
  seiteKurz: string;
  oeffne: (s: Skript) => void;
  onAufdecken?: (zeile: BlattZeile) => void;
}) {
  const balken = onAufdecken ? (
    <button
      type="button"
      className={z.skript ? "lb-verdeckt" : "lb-zeile lb-verdeckt"}
      data-zeile={z.skript ? undefined : z.id}
      data-schicht={z.schicht}
      aria-label={aufdeckenLabel}
      title={aufdeckenLabel}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onAufdecken(z);
      }}
    />
  ) : (
    <div
      className={z.skript ? "lb-verdeckt" : "lb-zeile lb-verdeckt"}
      data-zeile={z.skript ? undefined : z.id}
      data-schicht={z.schicht}
      aria-label={verdecktLabel}
      title={verdecktLabel}
    />
  );
  if (!z.skript) return balken;
  return (
    <div className="lb-zeile lb-verdeckt-zeile" data-zeile={z.id} data-schicht={z.schicht}>
      {balken}
      <SkriptPunkt skript={z.skript} skriptLabel={skriptLabel} seiteKurz={seiteKurz} oeffne={oeffne} />
    </div>
  );
}

function ZeilenInhalt({
  z,
  skriptLabel,
  seiteKurz,
  oeffne,
}: {
  z: BlattZeile;
  skriptLabel: string;
  seiteKurz: string;
  oeffne: (s: Skript) => void;
}) {
  if (z.art === "satz") {
    return (
      <p className="lb-satz">
        <Text text={z.text} />
      </p>
    );
  }
  const punkt = z.skript && <SkriptPunkt skript={z.skript} skriptLabel={skriptLabel} seiteKurz={seiteKurz} oeffne={oeffne} />;
  if (z.art === "kette") {
    return (
      <div className="lb-formel lb-kette">
        {z.formeln.map((f, i) => (
          <div key={i} className="lb-glied">
            {i > 0 && !beginntMitBeziehung(f) && <span className="lb-pfeil">⇒</span>}
            <span className="lb-scroll">
              <Formel quelle={f} />
            </span>
          </div>
        ))}
        {punkt}
      </div>
    );
  }
  return (
    <div className="lb-formel">
      <span className="lb-scroll">
        <span className={z.art === "ergebnis" ? `lb-ergebnis lb-${z.stufe}` : undefined}>
          <Formel quelle={z.formel} />
        </span>
      </span>
      {punkt}
      {z.art === "formel" && z.nr && <span className="lb-nr">({z.nr})</span>}
    </div>
  );
}
