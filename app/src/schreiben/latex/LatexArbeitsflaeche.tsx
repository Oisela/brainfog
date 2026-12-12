import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Hilfe } from "../../design/Hilfe";
import { Schalter } from "../../design/Schalter";
import { SymbolBild } from "../../design/SymbolBild";
import type { SchreibMarke } from "../api";
import { CoachZeile } from "../CoachZeile";
import { KLASSE } from "../reparatur";
import "../schreiben.css";
import { LatexKonsole } from "./LatexKonsole";
import "./latex.css";
import type {
  LatexArbeitsflaecheProps,
  LatexFehler,
  LatexGliederungPunkt,
  LatexLayout,
  LatexPdfBlock,
} from "./typen";

const ZOOM_STUFEN = [75, 90, 100, 115, 130, 150] as const;

const COACH_KLASSE_ZU_CSS: Record<string, string> = {
  falsch: "schreib-falsch",
  zeichen: "schreib-zeichen",
  grammatik: "schreib-grammatik",
  anmerkung: "schreib-anmerkung",
};

interface ZeilenInfo {
  nummer: number;
  text: string;
  start: number;
  ende: number;
}

/** Splits source text into 1-indexed lines with exact UTF-16 offsets. */
function zerlegeZeilen(text: string): ZeilenInfo[] {
  const teile = text.split("\n");
  const ergebnis: ZeilenInfo[] = [];
  let pos = 0;
  for (let i = 0; i < teile.length; i++) {
    const t = teile[i];
    ergebnis.push({
      nummer: i + 1,
      text: t,
      start: pos,
      ende: pos + t.length,
    });
    pos += t.length + 1;
  }
  return ergebnis;
}

/** Renders a plain syntax segment (commands, inline math, comments) without innerHTML. */
function renderLatexSyntax(segment: string, schluesselBasis: string): ReactNode[] {
  if (!segment) return [];
  const knoten: ReactNode[] = [];
  const muster = /(%[^\n]*)|(\$[^$\n]*\$)|(\\[a-zA-Z@]+)|([{}[\]])/g;
  let letzter = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = muster.exec(segment)) !== null) {
    if (m.index > letzter) {
      knoten.push(segment.slice(letzter, m.index));
    }
    const treffer = m[0];
    let klasse = "latex-tok-befehl";
    if (m[1]) klasse = "latex-tok-kommentar";
    else if (m[2]) klasse = "latex-tok-mathe";
    else if (m[4]) klasse = "latex-tok-klammer";

    knoten.push(
      <span key={`${schluesselBasis}-${idx++}`} className={klasse}>
        {treffer}
      </span>,
    );
    letzter = m.index + treffer.length;
  }
  if (letzter < segment.length) {
    knoten.push(segment.slice(letzter));
  }
  return knoten;
}

/** Renders one LaTeX line combining syntax tokens and Schreib-Coach prose marks. */
function renderEditorZeile(
  zeile: ZeilenInfo,
  marken: SchreibMarke[],
  coachAn: boolean,
  aktiveMarke: SchreibMarke | null,
): ReactNode {
  if (!zeile.text) return "\u00a0";

  const zeilenMarken = coachAn
    ? marken
        .filter((m) => m.end > zeile.start && m.start < zeile.ende)
        .sort((a, b) => a.start - b.start)
    : [];

  if (zeilenMarken.length === 0) {
    return renderLatexSyntax(zeile.text, `z${zeile.nummer}`);
  }

  const teile: ReactNode[] = [];
  let cursor = zeile.start;
  let idx = 0;

  for (const m of zeilenMarken) {
    const von = Math.max(m.start, zeile.start);
    const bis = Math.min(m.end, zeile.ende);
    if (von > cursor) {
      teile.push(...renderLatexSyntax(zeile.text.slice(cursor - zeile.start, von - zeile.start), `z${zeile.nummer}-p${idx++}`));
    }
    if (bis > von) {
      const cssArt = COACH_KLASSE_ZU_CSS[KLASSE[m.art]] ?? "schreib-falsch";
      const istAktiv = aktiveMarke && aktiveMarke.start === m.start && aktiveMarke.end === m.end;
      teile.push(
        <mark
          key={`z${zeile.nummer}-m${idx++}`}
          className={istAktiv ? `latex-coach-marke ${cssArt} aktiv` : `latex-coach-marke ${cssArt}`}
        >
          {zeile.text.slice(von - zeile.start, bis - zeile.start)}
        </mark>,
      );
    }
    cursor = Math.max(cursor, bis);
  }

  if (cursor < zeile.ende) {
    teile.push(...renderLatexSyntax(zeile.text.slice(cursor - zeile.start), `z${zeile.nummer}-rest`));
  }
  return teile;
}

function berechneZeileAusOffset(text: string, offset: number): number {
  let zeile = 1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i++) {
    if (text.charCodeAt(i) === 10) zeile++;
  }
  return zeile;
}

function offsetFuerZeile(text: string, zielZeile: number): number {
  if (zielZeile <= 1) return 0;
  let zeile = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      zeile++;
      if (zeile === zielZeile) return i + 1;
    }
  }
  return text.length;
}

/**
 * Overleaf-style three-column LaTeX workspace with integrated Schreib-Coach line,
 * collapsible file/outline sidebar, SyncTeX forward/backward jumps, and error console.
 */
export function LatexArbeitsflaeche({
  projekt,
  dateien,
  aktiveDatei,
  onDateiWaehlen,
  onHauptdateiAendern,
  onBildHinzufuegen,
  gliederung,
  aktiverText,
  onTextAendern,
  pdfBytes = null,
  pdfVorschauSeiten = [],
  kompilierStand,
  compilerFehlt = false,
  fehlerListe,
  rohLog = "",
  autoBuild,
  onAutoBuildWechsel,
  coachProps,
  onKompilieren,
  onVorwaertsSprung,
  onRueckwaertsSprung,
  onExportPdf,
  onFehlerAnTutor,
  onNeuesProjekt,
  onTectonicInstallieren,
  onSystemTexKonfigurieren,
  onZitatEinfuegen,
  hervorgehobeneZeile = null,
  hervorgehobenerPdfBlockId = null,
  statusHinweis = null,
}: LatexArbeitsflaecheProps) {
  const [seitenleisteOffen, setSeitenleisteOffen] = useState(true);
  const [layout, setLayout] = useState<LatexLayout>("split");
  const [konsoleOffen, setKonsoleOffen] = useState(false);
  const [aktiveFehlerId, setAktiveFehlerId] = useState<string | null>(null);
  const [cursorZeile, setCursorZeile] = useState(1);
  const [zoomIndex, setZoomIndex] = useState(2); // 100 %
  const [aktuelleSeite, setAktuelleSeite] = useState(1);

  const editorRef = useRef<HTMLTextAreaElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const pdfScrollRef = useRef<HTMLDivElement>(null);

  const zeilen = useMemo(() => zerlegeZeilen(aktiverText), [aktiverText]);
  const texDateien = useMemo(() => dateien.filter((d) => d.art === "tex"), [dateien]);
  const fehlerAnzahl = useMemo(
    () => fehlerListe.filter((f) => f.schwere === "fehler").length,
    [fehlerListe],
  );
  const warnAnzahl = useMemo(
    () => fehlerListe.filter((f) => f.schwere === "warnung").length,
    [fehlerListe],
  );
  const fehlerZeilenMap = useMemo(() => {
    const map = new Map<number, LatexFehler>();
    for (const f of fehlerListe) {
      if (f.datei === aktiveDatei && !map.has(f.zeile)) {
        map.set(f.zeile, f);
      }
    }
    return map;
  }, [fehlerListe, aktiveDatei]);

  // Open console automatically when compilation fails due to syntax errors.
  useEffect(() => {
    if (kompilierStand === "fehler" && fehlerAnzahl > 0 && !compilerFehlt) {
      setKonsoleOffen(true);
    }
  }, [kompilierStand, fehlerAnzahl, compilerFehlt]);

  // Scroll editor smoothly when a target line is highlighted (e.g. reverse SyncTeX or console jump).
  useEffect(() => {
    if (!hervorgehobeneZeile || !editorScrollRef.current) return;
    setCursorZeile(hervorgehobeneZeile);
    const zielEl = editorScrollRef.current.querySelector<HTMLElement>(
      `[data-zeile="${hervorgehobeneZeile}"]`,
    );
    zielEl?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [hervorgehobeneZeile]);

  // Scroll PDF smoothly when a block is highlighted via forward SyncTeX.
  useEffect(() => {
    if (!hervorgehobenerPdfBlockId || !pdfScrollRef.current) return;
    const seiteMitBlock = pdfVorschauSeiten.find((s) =>
      s.bloecke.some((b) => b.id === hervorgehobenerPdfBlockId),
    );
    if (seiteMitBlock) {
      setAktuelleSeite(seiteMitBlock.nummer);
    }
    const zielEl = pdfScrollRef.current.querySelector<HTMLElement>(
      `[data-pdf-block="${hervorgehobenerPdfBlockId}"]`,
    );
    zielEl?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [hervorgehobenerPdfBlockId, pdfVorschauSeiten]);

  // Keep page counter in bounds when preview pages change.
  const seitenGesamt = Math.max(1, pdfVorschauSeiten.length);
  useEffect(() => {
    if (aktuelleSeite > seitenGesamt) {
      setAktuelleSeite(seitenGesamt);
    }
  }, [aktuelleSeite, seitenGesamt]);

  // D12 Empty State: no LaTeX project open yet.
  if (!projekt) {
    return (
      <section className="latex-leer" aria-label="LaTeX-Arbeitsfläche leer" data-testid="latex-leer">
        <div className="karte latex-leer-karte stapel">
          <div className="latex-leer-kopf">
            <SymbolBild name="notizen" groesse={22} />
            <h2>Noch keine LaTeX-Projekte</h2>
          </div>
          <p className="gedaempft">
            Lege ein LaTeX-Projekt aus einer Vorlage an oder öffne eine vorhandene{" "}
            <code className="mono">.tex</code>-Datei im Explorer. Der Schreib-Coach prüft
            automatisch nur den Fließtext und blendet LaTeX-Befehle sowie Formeln aus.
          </p>
          {onNeuesProjekt && (
            <div className="zeile-knoepfe">
              <button
                type="button"
                className="primaer mit-symbol"
                onClick={onNeuesProjekt}
                data-testid="latex-leer-neu"
              >
                <SymbolBild name="plus" groesse={16} />
                Neues LaTeX-Projekt
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  const coachAn = coachProps.stufe !== "aus";
  const alleMarken = coachProps.marken?.marken ?? [];
  const aktiveMarke =
    coachAn &&
    coachProps.aktiveMarkeIndex != null &&
    coachProps.aktiveMarkeIndex >= 0 &&
    coachProps.aktiveMarkeIndex < alleMarken.length
      ? alleMarken[coachProps.aktiveMarkeIndex]
      : null;

  const zoomProzent = ZOOM_STUFEN[zoomIndex];
  const hatPdf = pdfVorschauSeiten.length > 0 || (pdfBytes !== null && pdfBytes.byteLength > 0);

  function springeZuEditorZeile(datei: string, zeile: number) {
    if (datei !== aktiveDatei) {
      onDateiWaehlen(datei);
    }
    setCursorZeile(zeile);
    if (layout === "pdf") {
      setLayout("split");
    }
    requestAnimationFrame(() => {
      const ta = editorRef.current;
      if (!ta) return;
      const pos = offsetFuerZeile(aktiverText, zeile);
      ta.focus();
      ta.setSelectionRange(pos, pos);
      const zielEl = editorScrollRef.current?.querySelector<HTMLElement>(`[data-zeile="${zeile}"]`);
      zielEl?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }

  function handleGliederungKlick(punkt: LatexGliederungPunkt) {
    springeZuEditorZeile(punkt.datei, punkt.zeile);
    setAktuelleSeite(punkt.seite);
    onVorwaertsSprung(punkt.zeile);
  }

  function handleFehlerSprung(fehler: LatexFehler) {
    setAktiveFehlerId(fehler.id);
    springeZuEditorZeile(fehler.datei, fehler.zeile);
  }

  function handleTastatur(e: KeyboardEvent<HTMLElement>) {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    if (e.key.toLowerCase() === "s" || e.key === "Enter") {
      e.preventDefault();
      if (!compilerFehlt && kompilierStand !== "laeuft") {
        onKompilieren();
      }
    } else if (e.key.toLowerCase() === "j") {
      e.preventDefault();
      onVorwaertsSprung(cursorZeile);
    }
  }

  function handlePdfBlockKlick(block: LatexPdfBlock, direkt: boolean) {
    if (!direkt) return;
    onRueckwaertsSprung(block.datei, block.zeileVon);
    springeZuEditorZeile(block.datei, block.zeileVon);
  }

  function statusElement(): ReactNode {
    if (compilerFehlt) {
      return <span className="status status-fehler">Kein Compiler</span>;
    }
    if (kompilierStand === "laeuft") {
      return (
        <span className="latex-status-laeuft" role="status">
          <span className="dreht" aria-hidden="true" />
          <span>Kompiliert {projekt?.hauptdatei} …</span>
        </span>
      );
    }
    if (kompilierStand === "fehler") {
      return (
        <span className="status status-fehler" role="status">
          {fehlerAnzahl > 0 ? `${fehlerAnzahl} Fehler` : "Kompilierfehler"}
        </span>
      );
    }
    if (kompilierStand === "ok") {
      const zeit = projekt?.dauerSek != null ? ` · ${projekt.dauerSek.toFixed(1).replace(".", ",")} s` : "";
      return (
        <span className="status status-geloest" role="status">
          OK{zeit}
        </span>
      );
    }
    return <span className="status status-offen">Bereit</span>;
  }

  const zeigeEditor = layout === "editor" || layout === "split";
  const zeigePdf = layout === "pdf" || layout === "split";

  return (
    <div
      className="latex-flaeche"
      onKeyDown={handleTastatur}
      data-testid="latex-arbeitsflaeche"
    >
      {/* Top toolbar: single compact row that wraps gracefully on narrow viewports */}
      <header className="latex-kopf" aria-label="LaTeX-Werkzeugleiste">
        <div className="latex-kopf-gruppe">
          <button
            type="button"
            className="symbol-knopf"
            aria-label={seitenleisteOffen ? "Dateien und Gliederung ausblenden" : "Dateien und Gliederung einblenden"}
            aria-pressed={seitenleisteOffen}
            onClick={() => setSeitenleisteOffen((o) => !o)}
          >
            <SymbolBild name={seitenleisteOffen ? "leiste-zu" : "leiste-auf"} groesse={18} />
          </button>

          <div className="latex-projekt-titel">
            <span className="latex-projekt-name">{projekt.name}</span>
            {texDateien.length > 1 && onHauptdateiAendern ? (
              <label className="latex-hauptdatei-wahl">
                <span className="unsichtbar">Hauptdatei wählen</span>
                <select
                  aria-label="Hauptdatei"
                  value={projekt.hauptdatei}
                  onChange={(e) => onHauptdateiAendern(e.target.value)}
                >
                  {texDateien.map((d) => (
                    <option key={d.pfad} value={d.pfad}>
                      Hauptdatei: {d.pfad}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="chip mono">{projekt.hauptdatei}</span>
            )}
          </div>
        </div>

        <div className="latex-kopf-gruppe">
          <button
            type="button"
            className={compilerFehlt ? "mit-symbol" : "primaer mit-symbol"}
            disabled={compilerFehlt || kompilierStand === "laeuft"}
            onClick={onKompilieren}
            data-testid="latex-kompilieren"
          >
            {kompilierStand === "laeuft" ? (
              <span className="dreht" aria-hidden="true" />
            ) : (
              <SymbolBild name="weiter" groesse={15} />
            )}
            <span>Kompilieren</span>
            <kbd>Strg+S</kbd>
          </button>

          <div className="latex-autobuild">
            <Schalter an={autoBuild} onWechsel={onAutoBuildWechsel} disabled={compilerFehlt}>
              Auto-Build
            </Schalter>
            <Hilfe
              name="Auto-Build"
              text="Kompiliert beim Speichern (Strg+S) und automatisch nach 1,5 Sekunden Tipp-Pause."
            />
          </div>

          {statusElement()}
        </div>

        <div className="latex-kopf-gruppe latex-kopf-rechts">
          <div className="auswahl" role="group" aria-label="Layout wählen">
            {(
              [
                ["editor", "Editor"],
                ["split", "Split"],
                ["pdf", "PDF"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={layout === id}
                onClick={() => setLayout(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="mit-symbol"
            disabled={!hatPdf || compilerFehlt}
            onClick={() => onVorwaertsSprung(cursorZeile)}
            data-testid="latex-vorwaerts-sprung"
          >
            <SymbolBild name="ziel" groesse={15} />
            <span>→ PDF</span>
            <kbd>Strg+J</kbd>
          </button>

          <button
            type="button"
            aria-expanded={konsoleOffen}
            className={fehlerAnzahl > 0 ? "latex-konsole-knopf hat-fehler" : "latex-konsole-knopf"}
            onClick={() => setKonsoleOffen((o) => !o)}
            data-testid="latex-konsole-knopf"
          >
            {fehlerAnzahl > 0 || warnAnzahl > 0
              ? `${fehlerAnzahl} Fehler · ${warnAnzahl} ${warnAnzahl === 1 ? "Warnung" : "Warnungen"}`
              : "Konsole (0)"}
          </button>

          <button
            type="button"
            className="mit-symbol"
            disabled={!hatPdf || compilerFehlt}
            onClick={onExportPdf}
            data-testid="latex-pdf-export"
          >
            <SymbolBild name="oeffnen" groesse={15} />
            <span>PDF exportieren</span>
          </button>
        </div>
      </header>

      {statusHinweis && (
        <div className="latex-hinweis-streifen klein" role="status" data-testid="latex-status-hinweis">
          <span>{statusHinweis}</span>
        </div>
      )}

      {/* Main three-column workspace */}
      <div className="latex-koerper">
        {seitenleisteOffen && (
          <aside className="latex-seitenleiste" aria-label="Projektdateien und Gliederung">
            <div className="latex-seiten-block">
              <div className="latex-seiten-kopf">
                <span className="etikett">Dateien</span>
                {onBildHinzufuegen && (
                  <button
                    type="button"
                    className="symbol-knopf"
                    aria-label="Bild oder Datei zum Projekt hinzufügen"
                    onClick={onBildHinzufuegen}
                  >
                    <SymbolBild name="plus" groesse={16} />
                  </button>
                )}
              </div>
              <ul className="liste-schlicht latex-datei-liste">
                {dateien.map((datei) => {
                  const aktiv = datei.pfad === aktiveDatei;
                  const symbol =
                    datei.art === "bild" ? "ordner" : datei.art === "bib" ? "buch" : "notizen";
                  return (
                    <li key={datei.pfad}>
                      <button
                        type="button"
                        className="liste-weich latex-datei-zeile"
                        aria-current={aktiv ? "true" : undefined}
                        onClick={() => onDateiWaehlen(datei.pfad)}
                      >
                        <SymbolBild name={symbol} groesse={15} />
                        <span className="latex-datei-name">{datei.pfad}</span>
                        {datei.pfad === projekt.hauptdatei && (
                          <span className="chip">Haupt</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="latex-seiten-block latex-gliederung-block">
              <div className="latex-seiten-kopf">
                <span className="etikett">Gliederung</span>
                <SymbolBild name="inhalt" groesse={15} />
              </div>
              {gliederung.length === 0 ? (
                <p className="klein gedaempft latex-gliederung-leer">
                  Noch keine <code className="mono">\section</code>-Einträge.
                </p>
              ) : (
                <ul className="liste-schlicht latex-gliederung-liste">
                  {gliederung.map((punkt) => (
                    <li key={punkt.id}>
                      <button
                        type="button"
                        className={`liste-weich latex-gliederung-zeile ebene-${punkt.ebene}`}
                        onClick={() => handleGliederungKlick(punkt)}
                      >
                        <span className="latex-gliederung-titel">{punkt.titel}</span>
                        <span className="klein gedaempft">S. {punkt.seite}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        )}

        <div className={`latex-mitte-rechts layout-${layout}`}>
          {zeigeEditor && (
            <section className="latex-editor-spalte" aria-label="LaTeX-Editor">
              <div className="latex-spalten-kopf">
                <div className="zeile">
                  <span className="mono latex-aktiver-pfad">{aktiveDatei}</span>
                  <span className="klein gedaempft">Zeile {cursorZeile}</span>
                </div>
                <div className="zeile-knoepfe">
                  {onZitatEinfuegen && (
                    <button
                      type="button"
                      className="verweis"
                      onClick={onZitatEinfuegen}
                    >
                      + \cite einfügen
                    </button>
                  )}
                  <span className="chip">
                    {coachAn
                      ? "Coach: Fließtext aktiv · Befehle & Formeln ausgeblendet"
                      : "Coach pausiert"}
                  </span>
                </div>
              </div>

              {aktiveMarke && (
                <div className="latex-coach-banner" role="status" data-testid="latex-coach-banner">
                  <div className="zeile">
                    <span className="status status-fehler">Schreib-Coach</span>
                    <span className="klein">
                      {aktiveMarke.frage || `Markiertes Wort „${aktiveMarke.word}“ im Fließtext`}
                    </span>
                  </div>
                  <div className="zeile-knoepfe">
                    {aktiveMarke.right && coachProps.onMarkeKorrigieren && coachProps.aktiveMarkeIndex != null && (
                      <button
                        type="button"
                        onClick={() => coachProps.onMarkeKorrigieren?.(coachProps.aktiveMarkeIndex!)}
                      >
                        Mit „{aktiveMarke.right}“ ersetzen
                      </button>
                    )}
                    {coachProps.onWortStimmt && (
                      <button type="button" onClick={coachProps.onWortStimmt}>
                        Das Wort stimmt
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="latex-editor-scroll" ref={editorScrollRef}>
                <div className="latex-editor-gitter">
                  <div className="latex-zeilennummern" aria-hidden="true">
                    {zeilen.map((z) => {
                      const hatFehler = fehlerZeilenMap.has(z.nummer);
                      const hervorgehoben = hervorgehobeneZeile === z.nummer;
                      const aktiv = cursorZeile === z.nummer;
                      return (
                        <button
                          key={z.nummer}
                          type="button"
                          tabIndex={-1}
                          data-zeile={z.nummer}
                          className={[
                            "latex-zeilennr",
                            hatFehler ? "fehler" : "",
                            hervorgehoben ? "sprung" : "",
                            aktiv ? "aktiv" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => springeZuEditorZeile(aktiveDatei, z.nummer)}
                        >
                          {hatFehler && <span className="latex-fehler-punkt" />}
                          <span>{z.nummer}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="latex-code-stapel">
                    <div className="latex-code-hintergrund mono" aria-hidden="true">
                      {zeilen.map((z) => {
                        const hatFehler = fehlerZeilenMap.has(z.nummer);
                        const hervorgehoben = hervorgehobeneZeile === z.nummer;
                        return (
                          <div
                            key={z.nummer}
                            className={[
                              "latex-code-zeile",
                              hatFehler ? "fehler" : "",
                              hervorgehoben ? "sprung" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                          >
                            {renderEditorZeile(z, alleMarken, coachAn, aktiveMarke)}
                          </div>
                        );
                      })}
                    </div>

                    <textarea
                      ref={editorRef}
                      className="latex-code-eingabe mono"
                      aria-label={`LaTeX-Quelltext von ${aktiveDatei}`}
                      value={aktiverText}
                      spellCheck={false}
                      wrap="off"
                      rows={Math.max(18, zeilen.length + 2)}
                      onChange={(e) => {
                        onTextAendern(e.target.value);
                        setCursorZeile(berechneZeileAusOffset(e.target.value, e.target.selectionStart));
                      }}
                      onClick={(e) =>
                        setCursorZeile(
                          berechneZeileAusOffset(e.currentTarget.value, e.currentTarget.selectionStart),
                        )
                      }
                      onKeyUp={(e) =>
                        setCursorZeile(
                          berechneZeileAusOffset(e.currentTarget.value, e.currentTarget.selectionStart),
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            </section>
          )}

          {zeigePdf && (
            <section className="latex-pdf-spalte" aria-label="Live-PDF-Vorschau">
              <div className="latex-spalten-kopf">
                <div className="zeile-knoepfe">
                  <button
                    type="button"
                    className="symbol-knopf"
                    aria-label="Vorherige PDF-Seite"
                    disabled={aktuelleSeite <= 1 || !hatPdf}
                    onClick={() => setAktuelleSeite((s) => Math.max(1, s - 1))}
                  >
                    ‹
                  </button>
                  <span className="klein">
                    Seite {aktuelleSeite} / {seitenGesamt}
                  </span>
                  <button
                    type="button"
                    className="symbol-knopf"
                    aria-label="Nächste PDF-Seite"
                    disabled={aktuelleSeite >= seitenGesamt || !hatPdf}
                    onClick={() => setAktuelleSeite((s) => Math.min(seitenGesamt, s + 1))}
                  >
                    ›
                  </button>
                </div>

                <div className="zeile-knoepfe">
                  <button
                    type="button"
                    className="symbol-knopf"
                    aria-label="PDF verkleinern"
                    disabled={zoomIndex <= 0 || !hatPdf}
                    onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}
                  >
                    −
                  </button>
                  <span className="klein">{zoomProzent} %</span>
                  <button
                    type="button"
                    className="symbol-knopf"
                    aria-label="PDF vergrößern"
                    disabled={zoomIndex >= ZOOM_STUFEN.length - 1 || !hatPdf}
                    onClick={() => setZoomIndex((i) => Math.min(ZOOM_STUFEN.length - 1, i + 1))}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    className="verweis"
                    disabled={!hatPdf}
                    onClick={() => setZoomIndex(2)}
                  >
                    100 %
                  </button>
                </div>
              </div>

              {/* D12 Loading banner: previous PDF stays visible underneath */}
              {kompilierStand === "laeuft" && !compilerFehlt && (
                <div className="latex-pdf-banner laeuft" role="status" data-testid="latex-pdf-laden">
                  <span className="dreht" aria-hidden="true" />
                  <span>
                    Kompiliert <code className="mono">{projekt.hauptdatei}</code> … Vorheriges PDF bleibt lesbar.
                  </span>
                </div>
              )}

              {/* Syntax error banner: previous valid PDF stays visible with clear outdated note */}
              {kompilierStand === "fehler" && !compilerFehlt && (
                <div className="latex-pdf-banner veraltet" role="alert" data-testid="latex-pdf-veraltet">
                  <span className="status status-hilfe">Stand veraltet</span>
                  <span className="klein">
                    Letzte gültige PDF-Fassung — Kompilieren wegen {fehlerAnzahl || 1}{" "}
                    {fehlerAnzahl === 1 ? "Syntaxfehler" : "Syntaxfehlern"} abgebrochen.
                  </span>
                  <button
                    type="button"
                    className="verweis"
                    onClick={() => setKonsoleOffen(true)}
                  >
                    Fehler anzeigen
                  </button>
                </div>
              )}

              <div className="latex-pdf-scroll" ref={pdfScrollRef}>
                {compilerFehlt ? (
                  <div className="karte latex-compiler-fehlt stapel" role="alert" data-testid="latex-kein-compiler">
                    <h3>Kein LaTeX-Compiler gefunden</h3>
                    <p className="gedaempft">
                      Zum Übersetzen von <code className="mono">{projekt.hauptdatei}</code> in ein
                      PDF wird ein lokaler Compiler benötigt. Empfohlen ist <strong>Tectonic</strong>{" "}
                      (lädt fehlende Pakete automatisch). Alternativ kann eine vorhandene
                      System-TeX-Installation genutzt werden.
                    </p>
                    <div className="zeile-knoepfe">
                      {onTectonicInstallieren && (
                        <button
                          type="button"
                          className="primaer mit-symbol"
                          onClick={onTectonicInstallieren}
                          data-testid="latex-tectonic-laden"
                        >
                          <SymbolBild name="daten" groesse={16} />
                          Tectonic herunterladen
                        </button>
                      )}
                      {onSystemTexKonfigurieren && (
                        <button
                          type="button"
                          className="mit-symbol"
                          onClick={onSystemTexKonfigurieren}
                        >
                          <SymbolBild name="einstellungen" groesse={16} />
                          System-TeX konfigurieren
                        </button>
                      )}
                    </div>
                  </div>
                ) : !hatPdf ? (
                  <div className="karte latex-pdf-leer stapel">
                    <h3>Noch kein PDF erstellt</h3>
                    <p className="klein gedaempft">
                      Drücke <kbd>Strg+S</kbd> oder klicke auf „Kompilieren“, um die erste Vorschau zu erzeugen.
                    </p>
                  </div>
                ) : (
                  <div
                    className="latex-pdf-seiten"
                    data-zoom={zoomProzent}
                  >
                    {pdfVorschauSeiten.map((seite) => (
                      <article
                        key={seite.nummer}
                        className={
                          seite.nummer === aktuelleSeite
                            ? "latex-pdf-blatt aktiv"
                            : "latex-pdf-blatt"
                        }
                        aria-label={`PDF-Vorschau Seite ${seite.nummer}`}
                      >
                        <div className="latex-pdf-blatt-inhalt">
                          {seite.bloecke.map((block) => {
                            const hervorgehoben = hervorgehobenerPdfBlockId === block.id;
                            return (
                              <div
                                key={block.id}
                                data-pdf-block={block.id}
                                className={
                                  hervorgehoben
                                    ? `latex-pdf-block art-${block.art} hervorgehoben`
                                    : `latex-pdf-block art-${block.art}`
                                }
                                onDoubleClick={() => handlePdfBlockKlick(block, true)}
                                onClick={(e) => handlePdfBlockKlick(block, e.ctrlKey || e.metaKey)}
                              >
                                <div className="latex-pdf-block-koerper">
                                  {block.art === "titel" && (
                                    <header className="latex-pdf-titel">
                                      <h2>{block.text}</h2>
                                      {block.untertitel && (
                                        <p className="klein gedaempft">{block.untertitel}</p>
                                      )}
                                    </header>
                                  )}
                                  {block.art === "ueberschrift" && <h3>{block.text}</h3>}
                                  {block.art === "absatz" && <p>{block.text}</p>}
                                  {block.art === "formel" && (
                                    <div className="latex-pdf-formel">
                                      <span className="latex-pdf-formel-text">{block.text}</span>
                                      {block.untertitel && (
                                        <span className="klein gedaempft">{block.untertitel}</span>
                                      )}
                                    </div>
                                  )}
                                  {block.art === "tabelle" && block.tabellenZeilen && (
                                    <div className="latex-pdf-tabelle-huelle">
                                      {block.untertitel && (
                                        <p className="klein gedaempft">{block.untertitel}</p>
                                      )}
                                      <table className="tabelle">
                                        <thead>
                                          <tr>
                                            {block.tabellenZeilen[0]?.map((kopf, i) => (
                                              <th key={i}>{kopf}</th>
                                            ))}
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {block.tabellenZeilen.slice(1).map((reihe, rIdx) => (
                                            <tr key={rIdx}>
                                              {reihe.map((zelle, zIdx) => (
                                                <td key={zIdx}>{zelle}</td>
                                              ))}
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  )}
                                  {block.art === "literatur" && (
                                    <p className="klein">{block.text}</p>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  className="latex-pdf-ruecksprung"
                                  aria-label={`Rückwärts-Sprung zu ${block.datei} Zeile ${block.zeileVon}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePdfBlockKlick(block, true);
                                  }}
                                >
                                  ← Code (Z. {block.zeileVon})
                                </button>
                              </div>
                            );
                          })}
                        </div>
                        <footer className="latex-pdf-fuss klein gedaempft">
                          <span>Doppelklick auf einen Block springt zur LaTeX-Zeile</span>
                          <span>{seite.nummer}</span>
                        </footer>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Collapsible right Coach margin (Auftrag or Üben), matching MdDatei */}
        {(coachProps.rand === "auftrag" || coachProps.rand === "ueben") && (
          <aside className="schreiben-rand latex-coach-rand" aria-label={coachProps.rand === "auftrag" ? "Auftrag" : "Üben"}>
            <div className="schreiben-rand-inhalt">
              <div className="latex-seiten-kopf">
                <h3>{coachProps.rand === "auftrag" ? (coachProps.auftragTitel ?? "Auftrag") : "Üben"}</h3>
                {coachProps.onRand && (
                  <button
                    type="button"
                    className="symbol-knopf"
                    aria-label="Rand schließen"
                    onClick={() => coachProps.onRand?.(coachProps.rand === "auftrag" ? "auftrag" : "ueben")}
                  >
                    <SymbolBild name="schliessen" groesse={16} />
                  </button>
                )}
              </div>

              {coachProps.rand === "auftrag" ? (
                <div className="stapel">
                  {coachProps.verlangt && (
                    <p className="klein gedaempft">Umfang: {coachProps.verlangt} (ohne Befehle & Literatur)</p>
                  )}
                  {(coachProps.auftragPunkte ?? []).map((p) => (
                    <div key={p.id} className="auftrag-punkt">
                      <span className={p.erledigt ? "status status-geloest" : "status status-offen"}>
                        <span className="unsichtbar">{p.erledigt ? "Erledigt" : "Offen"}</span>
                      </span>
                      <div>
                        <p className="klein">{p.text}</p>
                        {p.hinweis && <small>{p.hinweis}</small>}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="stapel">
                  <p className="klein gedaempft">
                    Wörter aus dem Fließtext, die der Schreib-Coach beim Schreiben bemerkt hat:
                  </p>
                  {(coachProps.uebenWoerter ?? []).length === 0 ? (
                    <p className="klein gedaempft">Keine offenen Übungswörter.</p>
                  ) : (
                    <ul className="liste-schlicht">
                      {(coachProps.uebenWoerter ?? []).map((w) => (
                        <li key={w.wort} className="liste-zeile">
                          <div className="zeile">
                            <strong className="ueben-wort">{w.richtig}</strong>
                            <span className="chip">{w.anzahl}× verwechselt</span>
                          </div>
                          <span className="klein gedaempft">Getippt: {w.wort}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Collapsible compiler log & error console */}
      <LatexKonsole
        fehlerListe={fehlerListe}
        rohLog={rohLog}
        offen={konsoleOffen}
        aktiveFehlerId={aktiveFehlerId}
        onSchliessen={() => setKonsoleOffen(false)}
        onZeileSpringen={handleFehlerSprung}
        onFehlerAnTutor={onFehlerAnTutor}
      />

      {/* Always-present shared Schreib-Coach line */}
      <CoachZeile
        stufe={coachProps.stufe}
        onStufe={coachProps.onStufe}
        zaehlung={coachProps.zaehlung}
        marken={coachProps.marken}
        ki={coachProps.ki}
        rand={coachProps.rand}
        onRand={coachProps.onRand}
        verlangt={coachProps.verlangt}
        uebenAnzahl={coachProps.uebenAnzahl}
        ueber={coachProps.ueber}
        onUeberdenken={coachProps.onUeberdenken}
        wort={coachProps.wort}
        wortFehler={coachProps.wortFehler}
        onWortStimmt={coachProps.onWortStimmt}
        onSpringe={coachProps.onSpringe}
      />
    </div>
  );
}
