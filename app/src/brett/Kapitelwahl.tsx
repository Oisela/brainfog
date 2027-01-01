import { useEffect, useRef, useState } from "react";
import { pdfLesen, pdfMeta } from "../api";
import * as pdfLadenMod from "../ansichten/pdf-laden";
import { ladePdf, type PdfDokument } from "../ansichten/pdf-laden";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lektionApi } from "./lektion";
import type { LektionGliederung } from "../../../typen/LektionGliederung";
import type { LektionKapitel } from "../../../typen/LektionKapitel";

export type Seiten = { von: number; bis: number };

/** What is ticked under one PDF. Kept by the window, so it survives Weiter/Zurück and search. */
export type KapitelWahl = { haken: number[]; titel: string[]; von: string; bis: string; bereiche: Seiten[] };

export const KEINE_WAHL: KapitelWahl = { haken: [], titel: [], von: "", bis: "", bereiche: [] };

/** Indices of the entries below `i`: those after it until one of its level or above. */
function unter(k: LektionKapitel[], i: number): number[] {
  const out: number[] = [];
  for (let j = i + 1; j < k.length && k[j].ebene > k[i].ebene; j++) out.push(j);
  return out;
}

/** Direct parent index of `i`, or null for a top-level entry. */
function elter(k: LektionKapitel[], i: number): number | null {
  for (let a = i - 1; a >= 0; a--) {
    if (k[a].ebene < k[i].ebene) return a;
  }
  return null;
}

/** Direct children of `i` in the flat outline. */
function kinder(k: LektionKapitel[], i: number): number[] {
  const out: number[] = [];
  for (let j = i + 1; j < k.length && k[j].ebene > k[i].ebene; j++) {
    if (elter(k, j) === i) out.push(j);
  }
  return out;
}

/**
 * Toggle chapter `i` on or off while keeping `haken` minimal: turning on promotes parents once
 * all direct children are ticked; turning off splits any ticked ancestor so siblings stay selected.
 */
export function schalteKapitel(
  k: LektionKapitel[],
  haken: ReadonlySet<number>,
  i: number,
  an: boolean,
): Set<number> {
  const h = new Set(haken);
  if (an) {
    h.add(i);
    for (const c of unter(k, i)) h.delete(c);
    for (let p = elter(k, i); p !== null; p = elter(k, p)) {
      const ks = kinder(k, p);
      if (ks.length > 0 && ks.every((c) => h.has(c))) {
        for (const c of ks) h.delete(c);
        h.add(p);
      } else {
        break;
      }
    }
    return h;
  }
  if (h.has(i)) {
    h.delete(i);
    for (const c of unter(k, i)) h.delete(c);
    return h;
  }
  const pfad: number[] = [i];
  for (let p = elter(k, i); p !== null; p = elter(k, p)) {
    pfad.push(p);
    if (h.has(p)) {
      h.delete(p);
      for (let s = pfad.length - 1; s > 0; s--) {
        const oben = pfad[s];
        const weg = pfad[s - 1];
        for (const c of kinder(k, oben)) {
          if (c !== weg) h.add(c);
        }
      }
      break;
    }
  }
  return h;
}

function gewaehlteKapitel(k: LektionKapitel[], haken: ReadonlySet<number>): LektionKapitel[] {
  const drin = new Set([...haken].flatMap((i) => unter(k, i)));
  return [...haken]
    .filter((i) => !drin.has(i) && k[i])
    .sort((a, b) => a - b)
    .map((i) => k[i]);
}

/**
 * The ranges to send: each ticked chapter not inside a ticked one, then the typed pages. Pure,
 * so the window's summary and the test see the same as the core.
 */
export function bereicheAus(
  k: LektionKapitel[],
  haken: ReadonlySet<number>,
  von: string,
  bis: string,
  seiten: number,
): Seiten[] {
  const out = gewaehlteKapitel(k, haken).map(({ von, bis }) => ({ von, bis }));
  const a = Number(von);
  const b = bis.trim() ? Number(bis) : a;
  if (Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= 1 && a <= seiten && b <= seiten) {
    out.push({ von: Math.min(a, b), bis: Math.max(a, b) });
  }
  return out;
}

export const spanne = (s: Seiten) => (s.von === s.bis ? `${s.von}` : `${s.von}–${s.bis}`);

const RAHMEN_KAPITEL = new Set([
  "vorwort", "inhaltsverzeichnis", "inhalt", "literaturverzeichnis", "literatur",
  "stichwortverzeichnis", "sachverzeichnis", "index", "register", "abbildungsverzeichnis",
  "tabellenverzeichnis", "formelverzeichnis", "symbolverzeichnis", "abkürzungsverzeichnis",
  "glossar", "danksagung", "impressum", "titelseite", "deckblatt", "anhang",
  "cover", "title", "preface", "foreword", "contents", "table of contents",
  "bibliography", "references", "glossary", "acknowledgments", "acknowledgements",
  "list of figures", "list of tables", "colophon", "appendix",
]);

const KAPITEL_NUMMER_RE =
  /^(?:\d+(?:\.\d+)*[.:)]?(?:\s|$)|[IVXLCDM]+\.\s|(?:kapitel|chapter|teil|part|abschnitt|section|anhang|appendix)\s+(?:\d+(?:\.\d+)*|[IVXLCDM]+|[A-Z])[.:]?(?:\s|$))/i;

const ZIFFERN_START_RE =
  /^(?:(?:kapitel|chapter|teil|part|abschnitt|section)\s+)?(\d+(?:\.\d+)*)[.:)]?(?:\s|$)/i;

/**
 * VB1: fallback for cached outlines whose PDF bookmarks have only titles without numbers.
 * Mirrors the core's hierarchy numbering and leaves already-numbered titles untouched.
 */
export function kapitelMitNummern(kapitel: LektionKapitel[]): LektionKapitel[] {
  const zaehler: number[] = [];
  return kapitel.map((x) => {
    const tiefe = Math.max(1, x.ebene);
    const t = x.titel.trim();
    if (KAPITEL_NUMMER_RE.test(t)) {
      const m = ZIFFERN_START_RE.exec(t);
      if (m) {
        zaehler.length = 0;
        zaehler.push(...m[1].split(".").map(Number));
      }
      return x;
    }
    const norm = t.replace(/\s+/g, " ").toLowerCase();
    if (tiefe === 1 && RAHMEN_KAPITEL.has(norm)) return x;
    if (tiefe > 1 && zaehler.length === 0) return x;
    while (zaehler.length < tiefe) zaehler.push(0);
    zaehler.length = tiefe;
    zaehler[tiefe - 1] += 1;
    return { ...x, titel: `${zaehler.join(".")} ${t}` };
  });
}

function optionalOeffneGecacht(): typeof pdfLadenMod.oeffnePdfGecacht | undefined {
  try {
    const fn = (pdfLadenMod as Record<string, unknown>).oeffnePdfGecacht;
    return typeof fn === "function" ? (fn as typeof pdfLadenMod.oeffnePdfGecacht) : undefined;
  } catch {
    return undefined;
  }
}

async function oeffnePdf(quelle: string): Promise<PdfDokument> {
  const oeffneGecacht = optionalOeffneGecacht();
  if (oeffneGecacht) {
    try {
      const res = await oeffneGecacht({
        schluessel: `pdf:${quelle}`,
        meta: () => pdfMeta(quelle),
        lesen: () => pdfLesen(quelle),
      });
      return res.dokument;
    } catch {
      // Fall back to direct read if meta validation fails or a test mock omits pdf_meta.
    }
  }
  return ladePdf(await pdfLesen(quelle));
}

const VORSCHAU_KLEIN = 220;
const VORSCHAU_GROSS = 720;
const VORSCHAU_ZOOM_MIN = 50;
const VORSCHAU_ZOOM_MAX = 250;
const VORSCHAU_ZOOM_SCHRITT = 25;
const VORSCHAU_ZOOM_STANDARD = 100;
const klemmeZoom = (z: number) => Math.min(VORSCHAU_ZOOM_MAX, Math.max(VORSCHAU_ZOOM_MIN, z));

function ZoomSteuerung({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  const [sprache] = useAppSprache();
  return (
    <span className="lektion-vorschau-zoom" role="group" aria-label={uebersetze(sprache, "Vorschau-Zoom", "Preview zoom")}>
      <button
        type="button"
        aria-label={uebersetze(sprache, "Vorschau verkleinern", "Zoom out preview")}
        disabled={zoom <= VORSCHAU_ZOOM_MIN}
        onClick={() => onZoom(klemmeZoom(zoom - VORSCHAU_ZOOM_SCHRITT))}
      >
        −
      </button>
      <button
        type="button"
        className="lektion-vorschau-zoom-wert"
        aria-label={uebersetze(sprache, "Zoom zurücksetzen auf 100 %", "Reset zoom to 100%")}
        onClick={() => onZoom(VORSCHAU_ZOOM_STANDARD)}
      >
        {zoom} %
      </button>
      <button
        type="button"
        aria-label={uebersetze(sprache, "Vorschau heranzoomen", "Zoom in preview")}
        disabled={zoom >= VORSCHAU_ZOOM_MAX}
        onClick={() => onZoom(klemmeZoom(zoom + VORSCHAU_ZOOM_SCHRITT))}
      >
        +
      </button>
    </span>
  );
}

/**
 * QE1 / UI2017 / #2582: one page of the PDF, small, to see what the ticked pages hold; it starts
 * on the first ticked page, ‹ › flip, − / % / + zoom, and it can be enlarged in a dialog to read
 * formulas clearly. Opened once per PDF (via LRU document cache) and released when the step goes.
 */
export function Vorschau({
  quelle,
  seiten,
  ab,
  breite = VORSCHAU_KLEIN,
  oeffnen = oeffnePdf,
  onFehler,
}: {
  quelle: string;
  seiten: number;
  ab: number;
  breite?: number;
  oeffnen?: (quelle: string) => Promise<PdfDokument>;
  onFehler?: () => void;
}) {
  const [sprache] = useAppSprache();
  const [seite, setSeite] = useState(ab);
  const [gesamt, setGesamt] = useState(seiten);
  const [zoom, setZoom] = useState(VORSCHAU_ZOOM_STANDARD);
  const [gross, setGross] = useState(false);
  const [grossZoom, setGrossZoom] = useState(VORSCHAU_ZOOM_STANDARD);
  const [fehlt, setFehlt] = useState(false);
  const leinwand = useRef<HTMLCanvasElement>(null);
  const grossLeinwand = useRef<HTMLCanvasElement>(null);
  const dok = useRef<Promise<PdfDokument> | null>(null);
  useEffect(() => setSeite(ab), [ab]);
  useEffect(() => setGesamt(seiten), [seiten, quelle]);
  useEffect(() => {
    setFehlt(false);
    setZoom(VORSCHAU_ZOOM_STANDARD);
    setGrossZoom(VORSCHAU_ZOOM_STANDARD);
    return () => {
      dok.current?.then(
        (d) => d.schliesse(),
        () => {},
      );
      dok.current = null;
    };
  }, [quelle]);
  useEffect(() => {
    let aus = false;
    const ziel = gross ? grossLeinwand.current : leinwand.current;
    const zielBreite = Math.round(((gross ? VORSCHAU_GROSS : breite) * (gross ? grossZoom : zoom)) / 100);
    dok.current ??= oeffnen(quelle);
    dok.current
      .then((d) => {
        if (aus) return undefined;
        if (d.seiten > 0) setGesamt(d.seiten);
        return ziel ? d.zeichne(seite, ziel, zielBreite) : undefined;
      })
      // No preview is no reason to stop: the pages can still be ticked.
      .catch(() => {
        if (aus) return;
        setFehlt(true);
        onFehler?.();
      });
    return () => {
      aus = true;
    };
  }, [quelle, seite, gross, breite, zoom, grossZoom]);
  if (fehlt) return null;
  const seiteLabel =
    gesamt > 0
      ? uebersetze(sprache, `Seite ${seite} von ${gesamt}`, `Page ${seite} of ${gesamt}`)
      : uebersetze(sprache, `Seite ${seite}`, `Page ${seite}`);
  return (
    <figure className="lektion-vorschau">
      <div className="lektion-vorschau-rahmen" data-gezoomt={zoom !== VORSCHAU_ZOOM_STANDARD ? "" : undefined}>
        <button
          type="button"
          className="lektion-vorschau-bild"
          aria-label={uebersetze(sprache, `Vorschau Seite ${seite} vergrößern`, `Enlarge preview page ${seite}`)}
          onClick={() => setGross(true)}
        >
          <canvas ref={leinwand} aria-label={uebersetze(sprache, `Vorschau Seite ${seite}`, `Preview page ${seite}`)} />
        </button>
      </div>
      <figcaption>
        <span className="lektion-vorschau-nav">
          <button type="button" aria-label={uebersetze(sprache, "Seite zurück", "Previous page")} disabled={seite <= 1} onClick={() => setSeite(seite - 1)}>
            ‹
          </button>
          <span>{seiteLabel}</span>
          <button type="button" aria-label={uebersetze(sprache, "Seite vor", "Next page")} disabled={gesamt <= 0 || seite >= gesamt} onClick={() => setSeite(seite + 1)}>
            ›
          </button>
        </span>
        <ZoomSteuerung zoom={zoom} onZoom={setZoom} />
        <button type="button" aria-label={uebersetze(sprache, "Vorschau vergrößern", "Enlarge preview")} onClick={() => setGross(true)}>
          ⤢
        </button>
      </figcaption>
      {gross && (
        <Dialog
          portal
          className="lektion-vorschau-dialog"
          label={uebersetze(sprache, `Vorschau ${seiteLabel}`, `Preview ${seiteLabel}`)}
          onSchliessen={() => setGross(false)}
        >
          <div className="lektion-vorschau-kopf">
            <div className="lektion-vorschau-nav">
              <button type="button" aria-label={uebersetze(sprache, "Seite zurück", "Previous page")} disabled={seite <= 1} onClick={() => setSeite(seite - 1)}>
                ‹
              </button>
              <span>{seiteLabel}</span>
              <button type="button" aria-label={uebersetze(sprache, "Seite vor", "Next page")} disabled={gesamt <= 0 || seite >= gesamt} onClick={() => setSeite(seite + 1)}>
                ›
              </button>
            </div>
            <ZoomSteuerung zoom={grossZoom} onZoom={setGrossZoom} />
            <button type="button" aria-label={uebersetze(sprache, "Vorschau schließen", "Close preview")} onClick={() => setGross(false)}>
              {uebersetze(sprache, "Schließen", "Close")}
            </button>
          </div>
          <div className="lektion-vorschau-flaeche" data-gezoomt={grossZoom !== VORSCHAU_ZOOM_STANDARD ? "" : undefined}>
            <canvas ref={grossLeinwand} aria-label={uebersetze(sprache, `Vergrößerte Vorschau Seite ${seite}`, `Enlarged preview page ${seite}`)} />
          </div>
        </Dialog>
      )}
    </figure>
  );
}

const HERKUNFT = {
  lesezeichen: ["", ""],
  inhaltsverzeichnis: [
    "Kapitel aus dem Inhaltsverzeichnis erkannt. Stimmen die Seiten? Die Vorschau zeigt es.",
    "Chapters detected from the table of contents. Check the preview to confirm page numbers.",
  ],
  modell: [
    "Kapitel vom Modell aus den ersten Seiten erkannt. Stimmen die Seiten? Die Vorschau zeigt es.",
    "Chapters detected by the model from the first pages. Check the preview to confirm page numbers.",
  ],
  keine: [
    "Keine Kapitel gefunden. Wähl die Seiten mit der Vorschau.",
    "No chapters found. Pick pages using the preview.",
  ],
} as const;

/**
 * On „Seiten“ under each chosen PDF (#1337, QE1): its chapters to tick, or pages from … to …. Nothing
 * ticked means the whole file, as before. The core sends only these pages to the tutor.
 */
export function Kapitelwahl({
  datei,
  wahl = KEINE_WAHL,
  onWahl,
  laden = lektionApi.gliederung,
  erkennen = lektionApi.gliederungErkennen,
  oeffnen,
}: {
  datei: string;
  wahl?: KapitelWahl;
  onWahl: (w: KapitelWahl) => void;
  laden?: (datei: string) => Promise<LektionGliederung | null>;
  erkennen?: (datei: string) => Promise<LektionGliederung>;
  oeffnen?: (quelle: string) => Promise<PdfDokument>;
}) {
  const [sprache] = useAppSprache();
  const [g, setG] = useState<LektionGliederung | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");
  const [offen, setOffen] = useState<Set<number>>(() => new Set());
  const haken = new Set(wahl.haken);
  const { von, bis } = wahl;
  useEffect(() => {
    let aus = false;
    setOffen(new Set());
    laden(datei).then(
      (x) => aus || setG(x),
      () => {},
    );
    return () => {
      aus = true;
    };
  }, [datei]);
  const k = g ? kapitelMitNummern(g.kapitel) : [];
  const melde = (h: Set<number>, v: string, b: string) =>
    g && onWahl({
      haken: [...h],
      titel: gewaehlteKapitel(k, h).map((abschnitt) => abschnitt.titel),
      von: v,
      bis: b,
      bereiche: bereicheAus(k, h, v, b, g.seiten),
    });
  if (!g || g.seiten === 0) return null;
  const drin = new Set([...haken].flatMap((i) => unter(k, i)));
  // Keep any parent open if the user expanded it or already ticked a child inside.
  const istOffen = (i: number) => offen.has(i) || unter(k, i).some((c) => haken.has(c));
  const sichtbar = (i: number) => {
    let ebene = k[i].ebene;
    for (let a = i - 1; a >= 0; a--) {
      if (k[a].ebene < ebene) {
        if (!istOffen(a)) return false;
        ebene = k[a].ebene;
      }
    }
    return true;
  };
  const klappe = (i: number) =>
    setOffen((alt) => {
      const neu = new Set(alt);
      if (neu.has(i)) neu.delete(i);
      else neu.add(i);
      return neu;
    });
  const id = `kapitel-${datei}`;
  const herkunftText = uebersetze(sprache, HERKUNFT[g.herkunft][0], HERKUNFT[g.herkunft][1]);
  return (
    <div className="lektion-kapitelwahl">
      <p className="lektion-titel" id={id}>
        {k.length
          ? uebersetze(sprache, "Nur diese Kapitel (leer = ganzes Skript)", "Only these chapters (empty = full document)")
          : uebersetze(sprache, "Nur diese Seiten (leer = alle)", "Only these pages (empty = all)")}
      </p>
      {herkunftText && <p className="gedaempft">{herkunftText}</p>}
      {g.herkunft === "keine" && (
        <p>
          <button
            type="button"
            disabled={laeuft}
            onClick={() => {
              setLaeuft(true);
              setFehler("");
              erkennen(datei).then(
                (x) => setG(x),
                (e) => setFehler(String(e)),
              ).finally(() => setLaeuft(false));
            }}
          >
            {laeuft
              ? uebersetze(sprache, "Das Modell liest die ersten Seiten …", "Model is reading the first pages …")
              : uebersetze(sprache, "Gliederung vom Modell erkennen lassen", "Detect outline with AI")}
          </button>{" "}
          <small className="gedaempft">
            {uebersetze(sprache, "Ein kleiner KI-Aufruf auf die ersten 15 Seiten.", "A small AI call on the first 15 pages.")}
          </small>
        </p>
      )}
      {fehler && <p role="alert">{fehler}</p>}
      <div className="lektion-kapitel-rumpf">
        <div className="lektion-kapitel-links">
          {k.length > 0 && (
            <ul className="lektion-kapitel" aria-labelledby={id}>
              {k.map((x, i) => {
                if (!sichtbar(i)) return null;
                const hatKinder = i + 1 < k.length && k[i + 1].ebene > x.ebene;
                const auf = hatKinder && istOffen(i);
                const voll = haken.has(i) || drin.has(i);
                const teil = !voll && unter(k, i).some((c) => haken.has(c));
                return (
                  <li key={i} className="lektion-kapitel-zeile" style={{ paddingLeft: `${(x.ebene - 1) * 1.1}rem` }}>
                    {hatKinder ? (
                      <button
                        type="button"
                        className="lektion-kapitel-klapp"
                        aria-expanded={auf}
                        aria-label={
                          auf
                            ? uebersetze(sprache, `${x.titel} zuklappen`, `Collapse ${x.titel}`)
                            : uebersetze(sprache, `${x.titel} aufklappen`, `Expand ${x.titel}`)
                        }
                        onClick={() => klappe(i)}
                      >
                        {auf ? "▾" : "▸"}
                      </button>
                    ) : (
                      <span className="lektion-kapitel-platz" aria-hidden="true" />
                    )}
                    <label
                      className={
                        voll
                          ? "lektion-quelle gewaehlt"
                          : teil
                            ? "lektion-quelle teilgewaehlt"
                            : "lektion-quelle"
                      }
                    >
                      <input
                        type="checkbox"
                        ref={(el) => {
                          if (el) el.indeterminate = teil;
                        }}
                        checked={voll}
                        onChange={(e) => melde(schalteKapitel(k, haken, i, e.target.checked), von, bis)}
                      />
                      <span>{x.titel}</span>
                      <small>{uebersetze(sprache, `S. ${spanne(x)}`, `p. ${spanne(x)}`)}</small>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="lektion-seiten">
            <span>{k.length ? uebersetze(sprache, "oder Seiten", "or pages") : uebersetze(sprache, "Seiten", "Pages")}</span>
            <input
              type="number"
              min={1}
              max={g.seiten}
              aria-label={uebersetze(sprache, "Seite von", "From page")}
              placeholder={uebersetze(sprache, "von", "from")}
              value={von}
              onChange={(e) => melde(haken, e.target.value, bis)}
            />
            <span>{uebersetze(sprache, "bis", "to")}</span>
            <input
              type="number"
              min={1}
              max={g.seiten}
              aria-label={uebersetze(sprache, "Seite bis", "To page")}
              placeholder={uebersetze(sprache, "bis", "to")}
              value={bis}
              onChange={(e) => melde(haken, von, e.target.value)}
            />
            <small>{uebersetze(sprache, `von ${g.seiten}`, `of ${g.seiten}`)}</small>
          </div>
        </div>
        <div className="lektion-kapitel-rechts">
          <Vorschau quelle={g.quelle} seiten={g.seiten} ab={wahl.bereiche[0]?.von ?? 1} oeffnen={oeffnen} />
        </div>
      </div>
    </div>
  );
}
