import { invoke } from "@tauri-apps/api/core";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { Dialog } from "../../design/Dialog";
import { loesungsblattAufdecken, loesungsblattLesen, loesungsblattNaechsteStufe, loesungsblattNotiz, loesungsblattNotizAendern, tauriBrettApi } from "../api";
import { gesetzt, innen } from "../formel/umformung";
import { OrtMarke } from "../loesungsort";
import { BrettKontext, Text } from "../karten";
import { Steckplatz } from "../../design/steckplatz";
import { pdfLeiste } from "../pdf-leiste";
import "./loesungsblatt.css";

// The core exposes this tile in the board state, although its generated TypeScript union skips it.
export interface LoesungsblattEl {
  art: "loesungsblatt";
  id: string;
  ziel: string;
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
export type BlattZeile = Inhalt & {
  id: string;
  herkunft: string;
  skript?: Skript;
  vorher?: unknown[];
  /** LZ1: a line of the prepared solution and its layer; `verdeckt` shows a bar until uncovered. */
  schicht?: "ansatz" | "zwischen" | "ergebnis";
  verdeckt?: boolean;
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
  de: { gegeben: "Gegeben", gesucht: "Gesucht", geaendert: "geändert", skript: "Stelle im Skriptum zeigen", verdeckt: "verdeckt" },
  en: { gegeben: "Given", gesucht: "Wanted", geaendert: "changed", skript: "Show the place in the script", verdeckt: "covered" },
};
const SCHICHT = { ansatz: "Ansatz", zwischen: "Zwischenschritt", ergebnis: "Ergebnis" } as const;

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

/** One formula `$…$` set by KaTeX with nothing trusted; one that does not set shows as a hint, never as source. */
function Formel({ quelle }: { quelle: string }) {
  const tex = innen(quelle.trim());
  const html = tex === null ? null : gesetzt("\\displaystyle " + tex, "keins");
  if (html === null) return <span className="brett-formel-kaputt">Diese Formel lässt sich nicht setzen.</span>;
  return <span className="lb-tex" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The text KaTeX shows for a symbol, to find it again in the set formulas. */
function symbolText(zeichen: string): string | null {
  const tex = innen(zeichen.trim());
  const html = tex === null ? null : gesetzt(tex, "keins");
  if (html === null) return null;
  const d = document.createElement("div");
  d.innerHTML = html;
  return d.querySelector(".katex-html")?.textContent?.trim() || null;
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
  for (const zeile of wurzel.querySelectorAll<HTMLElement>(".lb-scroll")) {
    const formel = zeile.firstElementChild as HTMLElement | null;
    if (!formel) continue;
    formel.style.fontSize = "";
    zeile.classList.remove("lb-zu-breit");
    const frei = zeile.clientWidth;
    // The formula's own box, not `scrollWidth`: a brace label may stick out a pixel or two anyway.
    const breit = formel.getBoundingClientRect().width / (zeile.getBoundingClientRect().width / frei || 1);
    // A little below the exact ratio: KaTeX's widths do not scale quite linearly.
    if (!(frei > 0 && breit > frei + 0.5)) continue;
    const faktor = Math.floor((frei / breit) * 98) / 100;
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
export function LoesungsblattKachel({ el, style }: { el: LoesungsblattEl; style: CSSProperties }) {
  const [lage, setLage] = useState<Lage>({ art: "laedt" });
  const [pdf, setPdf] = useState<{ datei: string; seite: number } | null>(null);
  const [pdfFehler, setPdfFehler] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState<{ art: "laeuft" } | { art: "da"; pfad: string } | null>(null);
  const flaeche = useRef<HTMLDivElement>(null);
  const [deckt, setDeckt] = useState(false);
  const [stufe, setStufe] = useState<string[] | null>(null);
  const brett = useContext(BrettKontext)?.id ?? null;

  useEffect(() => {
    let nr = 0;
    let aus: (() => void) | undefined;
    let weg = false;
    const laden = () => {
      const meins = ++nr;
      loesungsblattLesen(el.ziel).then(
        (blatt) => meins === nr && setLage({ art: "da", blatt }),
        // A read that fails once the sheet stood (sync, lock) keeps it: the app shows nothing wrong (0.8.21, A2a).
        (e) => meins === nr && setLage((alt) => (alt.art === "da" ? alt : { art: "fehlt", grund: String(e) })),
      );
    };
    laden();
    tauriBrettApi.beiVerlauf(laden).then(
      (stop) => (weg ? stop() : (aus = stop)),
      () => {},
    );
    return () => {
      nr++;
      weg = true;
      aus?.();
    };
  }, [el.ziel]);

  const blatt = lage.art === "da" ? lage.blatt : null;

  // LZ1: which stage the next click opens, asked of the core whenever the sheet changes.
  const verdeckt = !!blatt && naechsteVerdeckte(blatt) !== null;
  useEffect(() => {
    if (!blatt || !verdeckt) return setStufe(null);
    let weg = false;
    loesungsblattNaechsteStufe(blatt.id).then(
      (ids) => !weg && setStufe(ids),
      () => {},
    );
    return () => {
      weg = true;
    };
  }, [blatt, verdeckt]);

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
  }, [blatt]);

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
      const { seitenAlsJpeg } = await import("./loesungsblatt-pdf");
      const seiten = await seitenAlsJpeg(blatt);
      const pfad = await invoke<string>("loesungsblatt_pdf_speichern", { id: blatt.id, seiten, blatt: pdfLeiste.zustand().pdf?.kennung ?? null });
      setGespeichert({ art: "da", pfad });
    } catch (e) {
      setGespeichert(null);
      setPdfFehler(String(e));
    }
  };

  const oeffne = async (skript: Skript) => {
    setPdfFehler(null);
    try {
      const datei = await invoke<string>("brett_ausschnitt_pdf", { quelle: skript.quelle });
      if (pdfLeiste.da()) pdfLeiste.zeige(datei, skript.seite, "ich");
      else setPdf({ datei, seite: skript.seite });
    } catch (e) {
      setPdfFehler(String(e));
    }
  };

  if (!blatt) {
    return (
      <div className="brett-el brett-loesungsblatt" data-id={el.id} style={style} role="group" aria-label="Lösungsblatt">
        <p className="gedaempft">{lage.art === "fehlt" ? lage.grund : "Lösungsblatt wird geladen …"}</p>
      </div>
    );
  }

  const naechste = naechsteVerdeckte(blatt, stufe);
  return (
    <div
      ref={flaeche}
      className="brett-el brett-loesungsblatt"
      data-id={el.id}
      // The sheet grows with its lines (7. 12.): the board's height is the least, never a cut.
      style={{ ...style, height: "auto", minHeight: style.height }}
      role="group"
      aria-label={`Lösungsblatt: ${blatt.titel}`}
    >
      <button
        type="button"
        className="lb-pdf"
        title="Als PDF (A4) neben das Übungsblatt speichern"
        disabled={gespeichert?.art === "laeuft"}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => void speichere()}
      >
        {gespeichert?.art === "laeuft" ? "PDF …" : "↓ PDF"}
      </button>
      <BlattInhalt
        blatt={blatt}
        oeffne={oeffne}
        notiz={{
          neu: (zeile, text) => loesungsblattNotiz(blatt.id, zeile, text).then((b) => setLage({ art: "da", blatt: b })),
          aendern: (notiz, text) => loesungsblattNotizAendern(blatt.id, notiz, text).then((b) => setLage({ art: "da", blatt: b })),
        }}
      />
      {/* UK1: the exercise's buttons (Hilfe, Theorie) sit on the solution itself. */}
      <div className="lb-uebung" onPointerDown={(e) => e.stopPropagation()}>
        <OrtMarke art="fuss" brett={brett} />
        <Steckplatz platz="loesung" brett={brett} verdeckt={false} />
        {naechste && (
          // LZ1: the whole solution lies covered; one click opens the next stage and counts as help.
          <button
            type="button"
            className="lb-aufdecken"
            disabled={deckt}
            title="Deckt die nächste Stufe der Lösung auf. Zählt als Hilfe."
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              setDeckt(true);
              setPdfFehler(null);
              loesungsblattAufdecken(blatt.id)
                .then(
                  (b) => setLage({ art: "da", blatt: b }),
                  (e) => setPdfFehler(String(e)),
                )
                .finally(() => setDeckt(false));
            }}
          >
            {deckt ? "…" : `Nächste Stufe aufdecken (${SCHICHT[naechste.schicht ?? "zwischen"]})`}
          </button>
        )}
      </div>
      {gespeichert?.art === "da" && <p className="lb-gespeichert">Gespeichert: {gespeichert.pfad}</p>}
      {pdfFehler && <p className="fehler">{pdfFehler}</p>}
      {pdf && (
        <Dialog className="dialog brett-ausschnitt-pdf" label={`PDF ${pdf.datei}`} onSchliessen={() => setPdf(null)} portal>
          <button type="button" onClick={() => setPdf(null)}>
            Schließen
          </button>
          <PdfFenster datei={pdf.datei} seite={pdf.seite} sprung={{ seite: pdf.seite, nr: 1 }} onFehler={setPdfFehler} />
        </Dialog>
      )}
    </div>
  );
}

/** The sheet's content without its frame: what the tile shows, also laid out alone in the layout test. */
/**
 * NO9: the sections grouped by task, in order; a section without a task stays with the one
 * before it (or the first). One group means one column, as before.
 */
export function spalten<T extends { aufgabe?: string }>(abschnitte: T[]): T[][] {
  const gruppen: T[][] = [];
  for (const a of abschnitte) {
    const letzte = gruppen[gruppen.length - 1];
    if (letzte && (a.aufgabe === undefined || letzte[0].aufgabe === a.aufgabe)) letzte.push(a);
    else gruppen.push([a]);
  }
  return gruppen;
}

export function BlattInhalt({
  blatt,
  oeffne,
  notiz,
  druck,
}: {
  blatt: Loesungsblatt;
  oeffne: (s: Skript) => void;
  notiz?: NotizSchreiben;
  druck?: boolean;
}) {
  const w = UEBERSCHRIFT[blatt.sprache] ?? UEBERSCHRIFT.de;
  const anZeile = (liste: Notiz[] | undefined, zeile: string) => (liste ?? []).filter((n) => n.anker.zeile === zeile);
  // The note being written: at a line, new or one of his.
  const [schreibt, setSchreibt] = useState<{ zeile: string; alt?: Notiz } | null>(null);
  const gruppen = spalten(blatt.abschnitte);
  const abschnitt = (a: Abschnitt) => (
      <section key={a.id} className="lb-abschnitt" data-art={a.art}>
        <h3 className="lb-ueberschrift">{a.art === "schritt" ? <Text text={a.titel ?? ""} /> : w[a.art]}</h3>
        {a.zeilen.map((z) =>
          z.verdeckt ? (
            // LZ1: a covered line is a bar, its content never in the page; the PDF leaves it out.
            druck ? null : <div key={z.id} className="lb-zeile lb-verdeckt" data-zeile={z.id} data-schicht={z.schicht} aria-label={w.verdeckt} title={w.verdeckt} />
          ) : (
          <div key={z.id} className="lb-zeile" data-art={z.art} data-zeile={z.id}>
            <div className="lb-haupt">
              <ZeilenInhalt z={z} skriptLabel={w.skript} oeffne={oeffne} />
            </div>
            {/* The margin on the right, as on paper (3. 12.): the mark and the comments. */}
            <div className="lb-rand">
              {!!z.vorher?.length && <span className="lb-geaendert">{w.geaendert}</span>}
              {anZeile(blatt.notizen, z.id).map((n) =>
                notiz && schreibt?.alt?.id === n.id ? (
                  <NotizFeld key={n.id} start={n.text} speichern={(t) => notiz.aendern(n.id, t || null)} ende={() => setSchreibt(null)} />
                ) : notiz ? (
                  <button key={n.id} type="button" className="lb-notiz lb-notiz-knopf" title="Notiz ändern" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSchreibt({ zeile: z.id, alt: n })}>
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
              <button type="button" className="lb-notiz-neu" aria-label="Notiz an diese Zeile" title="Notiz an diese Zeile (LaTeX in $…$)" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSchreibt({ zeile: z.id })}>
                +
              </button>
            )}
          </div>
          ),
        )}
      </section>
  );
  return (
    <>
      <h2 className="lb-titel">
        <Text text={blatt.titel} />
      </h2>
      {!druck && gruppen.length > 1 ? (
        // NO9: one column per task, side by side, as the exercise's columns on the board.
        <div className="lb-spalten">
          {gruppen.map((g) => (
            <div key={g[0].id} className="lb-spalte" data-aufgabe={g[0].aufgabe}>
              {g.map(abschnitt)}
            </div>
          ))}
        </div>
      ) : (
        blatt.abschnitte.map(abschnitt)
      )}
    </>
  );
}

/**
 * His note being written (0.8.21, A2b, test point 10): Enter keeps it, Shift+Enter a new line,
 * Escape leaves it as it was. A formula in `$…$` shows set below while he types.
 */
function NotizFeld({ start, speichern, ende }: { start: string; speichern: (text: string) => Promise<void>; ende: () => void }) {
  const [text, setText] = useState(start);
  const [fehler, setFehler] = useState<string | null>(null);
  const fertig = () => speichern(text.trim()).then(ende, (e) => setFehler(String(e)));
  return (
    <span className="lb-notiz-feld" onPointerDown={(e) => e.stopPropagation()}>
      <textarea
        autoFocus
        rows={2}
        value={text}
        aria-label="Notiz, LaTeX in $…$"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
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

function ZeilenInhalt({ z, skriptLabel, oeffne }: { z: BlattZeile; skriptLabel: string; oeffne: (s: Skript) => void }) {
  if (z.art === "satz") {
    return (
      <p className="lb-satz">
        <Text text={z.text} />
      </p>
    );
  }
  const punkt = z.skript && (
    <button
      type="button"
      className="lb-punkt"
      aria-label={skriptLabel}
      title={`${z.skript.quelle.split("/").pop()}, S. ${z.skript.seite}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => oeffne(z.skript!)}
    />
  );
  if (z.art === "kette") {
    return (
      <div className="lb-formel lb-kette">
        {z.formeln.map((f, i) => (
          <div key={i} className="lb-glied">
            {i > 0 && <span className="lb-pfeil">⇒</span>}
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
