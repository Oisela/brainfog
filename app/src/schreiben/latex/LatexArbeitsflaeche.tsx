import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { EditorView, tooltips } from "@codemirror/view";
import { PdfFenster, type PdfSprung } from "../../ansichten/PdfFenster";
import { notizOeffnen, offenesSchreiben } from "../../ansichten/notiz-offen";
import { notizSpeicher, type NotizSpeicher } from "../../ansichten/notiz-speicher";
import { SymbolBild } from "../../design/SymbolBild";
import { leseAppSprache, pl, uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { legeVor, oeffneTutorLeiste } from "../../tutor/anfrage";
import { CoachZeile } from "../CoachZeile";
import { useSchreibRand, type SchreibText } from "../useSchreibRand";
import { latexApi, latexEinstellung, type KompilierErgebnis, type LatexApi, type LatexProjekt, type LogMeldung, type PlotAusfuehrungErgebnis, type PlotSpec } from "./api";
import { fuegeInEditorEin, LatexQuelle } from "./LatexArbeitsplatz";
import { PlotDialog } from "./PlotDialog";
import {
  bewertePlotSiegel,
  gesamtPlotStatus,
  hatWerteTex,
  istPlotVeraltet,
  leseWerteMakros,
  parsePlotSpec,
  plotNameAusSpec,
  plotSpecsAus,
  projektBasisOrdner,
  projektDateiPfad,
  pruefsiegelKurztext,
  rohdateienAus,
  siegelLabel,
  type PlotEintragStatus,
  type WerteMakro,
} from "./plotDaten";
import { LatexKonsole } from "./LatexKonsole";
import {
  DEFAULT_LAYOUT,
  istStandardLayout,
  klemme,
  LAYOUT_GRENZEN,
  liesLatexLayout,
  loescheLatexLayout,
  panelNamenFuer,
  schreibLatexLayout,
  tauschePanels,
  verschiebePanel,
  type LatexLayout,
  type LatexPanelId,
} from "./panelLayout";
import "../schreiben.css";
import "./latex.css";

/** Typing pause before the automatic build. */
export const AUTO_MS = 1500;
/** Container width below which Split and the outline collapse so the editor stays usable. */
export const SCHMAL_BREITE = 800;
/** Custom MIME type so CodeMirror never inserts a dragged panel ID as plain text. */
const PANEL_MIME = "application/x-latex-panel";
/** A build shorter than this shows no loading line. */
const LADE_MS = 200;
// shortcut: a page not drawn yet counts as A4; other formats jump a little off until it is drawn.
const A4_PT = { b: 595.28, h: 841.89 };

type Stand = "bereit" | "laeuft" | "ok" | "fehler";
type Ansicht = "editor" | "split" | "pdf";

interface Props {
  /** The `.tex` file (absolute path); the core finds its project and main file. */
  pfad: string;
  /** Writes the editor's text into the opened file; `vorher` is the text last read or written. */
  speichern: (vorher: string, text: string) => Promise<void>;
  /** The text for the coach's assignment (the file's fixed ID); without one only marks and count. */
  text?: SchreibText;
  /** A file appeared in the project folder (the exported PDF): the tree reads it in. */
  onDateienNeu?: () => void;
  /** A build produced a fresh preview PDF (so an editor-only board tile can refresh). */
  onPdfNeu?: (hauptdatei: string | null) => void;
  /** Initial pane layout (`"split"` by default; `"editor"` when unfolded beside a PDF tile). */
  startAnsicht?: Ansicht;
  /** Optional controls (e.g. "Zoom ran", "Aufs Board", "LaTeX zu") appended to the head. */
  kopfAktionen?: ReactNode;
  latex?: LatexApi;
}

const ohnePunkt = (d: string) => d.replace(/^\.\//, "");
const stamm = (d: string) => d.replace(/^.*\//, "").replace(/\.tex$/i, "");
const pdfPt = (blatt: Element | null | undefined) => {
  const r = blatt?.getBoundingClientRect();
  if (!blatt || !r?.width) return A4_PT;
  const s = skala(blatt as HTMLElement);
  return { b: r.width / s, h: r.height / s };
};
// pdf.js draws a page at `--scale-factor` CSS pixels per PDF point.
const skala = (blatt: HTMLElement) => Number(blatt.style.getPropertyValue("--scale-factor")) || blatt.getBoundingClientRect().width / A4_PT.b || 1;

function badgeText(stand: Stand, e: KompilierErgebnis | null, dirty = false, sprache: AppSprache = leseAppSprache()) {
  if (stand === "laeuft") return uebersetze(sprache, "Kompiliert …", "Compiling …");
  if (stand === "fehler") {
    return e?.fehler_anzahl
      ? `${e.fehler_anzahl} ${pl(sprache, e.fehler_anzahl, "Fehler", "Fehler", "error", "errors")}`
      : uebersetze(sprache, "Fehler", "Error");
  }
  if (dirty) return uebersetze(sprache, "Änderungen offen", "Unsaved changes");
  if (stand === "ok" && e) {
    const sek = (e.dauer_ms / 1000).toFixed(1);
    return `OK · ${sprache === "en" ? sek : sek.replace(".", ",")} s`;
  }
  return uebersetze(sprache, "Bereit", "Ready");
}

function useSchmal(ref: RefObject<HTMLElement | null>, bereit: boolean) {
  const abfrage = () => (typeof window.matchMedia === "function" ? window.matchMedia(`(max-width: ${SCHMAL_BREITE}px)`) : null);
  const [schmal, setSchmal] = useState(() => Boolean(abfrage()?.matches));
  useEffect(() => {
    const el = ref.current;
    if (el && typeof ResizeObserver === "function") {
      const aktualisiere = (breite: number) => {
        // Unlaid-out containers (e.g. happy-dom, hidden tabs) report 0: fall back to viewport media query.
        if (breite > 0) setSchmal(breite < SCHMAL_BREITE);
        else setSchmal(Boolean(abfrage()?.matches));
      };
      aktualisiere(el.getBoundingClientRect().width);
      const obs = new ResizeObserver((entries) => {
        const b = entries[0]?.contentRect.width ?? el.getBoundingClientRect().width;
        aktualisiere(b);
      });
      obs.observe(el);
      return () => obs.disconnect();
    }
    const mq = abfrage();
    if (!mq) return;
    const h = () => setSchmal(mq.matches);
    h();
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, [ref, bereit]);
  return schmal;
}

/**
 * The LaTeX workspace of Dateien (0.9, L3): source and live PDF side by side, auto build after a
 * pause, SyncTeX both ways, the compiler's console and the writing coach on the prose only.
 */
export function LatexArbeitsflaeche({ pfad, speichern, text, onDateienNeu, onPdfNeu, startAnsicht, kopfAktionen, latex = latexApi }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const panelNamen = panelNamenFuer(sprache);
  const [layout, setLayout] = useState<LatexLayout>(() => liesLatexLayout());
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const [projekt, setProjekt] = useState<LatexProjekt | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [haupt, setHaupt] = useState<string | null>(null);
  const [stand, setStand] = useState<Stand>("bereit");
  const [ergebnis, setErgebnis] = useState<KompilierErgebnis | null>(null);
  const [langsam, setLangsam] = useState(false);
  const [pdfNr, setPdfNr] = useState(0);
  const [sprung, setSprung] = useState<PdfSprung | null>(null);
  const [konsole, setKonsole] = useState(false);
  const [gliederungWahl, setGliederungWahl] = useState<boolean | null>(null);
  const [ansicht, setAnsicht] = useState<Ansicht>(() => {
    if (startAnsicht !== undefined) return startAnsicht;
    const min = layout.minimiert;
    if (min.includes("editor")) return "pdf";
    if (min.includes("pdf")) return "editor";
    return "split";
  });
  const [ziehePanel, setZiehePanel] = useState<LatexPanelId | null>(null);
  const [dropZiel, setDropZiel] = useState<LatexPanelId | null>(null);
  const ziehePanelRef = useRef<LatexPanelId | null>(null);
  const ziehenRef = useRef<{
    art: "gliederung" | "split" | "konsole";
    startPos: number;
    startWert: number;
    richtung: 1 | -1;
    rahmenMass: number;
  } | null>(null);
  const [auto, setAuto] = useState(latexEinstellung.auto);
  const [dirty, setDirty] = useState(false);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [speicherFehler, setSpeicherFehler] = useState<string | null>(null);
  const [seitenTab, setSeitenTab] = useState<"gliederung" | "daten">("gliederung");
  const [plotStatusMap, setPlotStatusMap] = useState<Record<string, PlotEintragStatus>>({});
  const [plotLaeuft, setPlotLaeuft] = useState<Record<string, boolean>>({});
  const [alleRechnen, setAlleRechnen] = useState(false);
  const [werteMakros, setWerteMakros] = useState<WerteMakro[]>([]);
  const [plotDialogZiel, setPlotDialogZiel] = useState<{ rohdatei: string; specPfad?: string; initialSpec?: PlotSpec | null } | null>(null);
  const wurzel = useRef<HTMLDivElement>(null);
  const teileRef = useRef<HTMLDivElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);
  const schmal = useSchmal(wurzel, Boolean(projekt));
  const gliederung = gliederungWahl ?? (!schmal && !layout.gliederungMinimiert);
  const flaeche = useRef<HTMLDivElement>(null);
  const textRef = useRef("");
  const hauptRef = useRef<string | null>(null);
  hauptRef.current = haupt;
  const speicher = useRef<NotizSpeicher | null>(null);
  const lauf = useRef(0);
  const autoUhr = useRef(0);
  const pfadRef = useRef(pfad);
  pfadRef.current = pfad;
  const montiert = useRef(true);
  const speichernScheitert = useRef(false);
  const { coach, randTeil, zeile: randZeile } = useSchreibRand(text ?? { id: pfad, titel: stamm(pfad) }, undefined, true);
  // Mount autocomplete & coach tooltips on document.body so `.latex-flaeche-teile { overflow: hidden }` never clips them.
  const editorErweiterungen = useMemo(
    () => (typeof document === "undefined" ? coach.erweiterungen : [tooltips({ parent: document.body }), ...coach.erweiterungen]),
    [coach.erweiterungen],
  );

  const rohdateien = useMemo(() => rohdateienAus(projekt?.dateien ?? []), [projekt?.dateien]);
  const plotSpecs = useMemo(() => plotSpecsAus(projekt?.dateien ?? []), [projekt?.dateien]);
  const plotEintraege = useMemo<PlotEintragStatus[]>(
    () =>
      plotSpecs.map(
        (specPfad) =>
          plotStatusMap[specPfad] ?? {
            specPfad,
            name: plotNameAusSpec(specPfad),
            stand: "veraltet",
            provenance: null,
            fehlerText: null,
          },
      ),
    [plotSpecs, plotStatusMap],
  );
  const gesamtSiegel = useMemo(() => gesamtPlotStatus(plotEintraege), [plotEintraege]);

  const basisOrdner = projekt ? projektBasisOrdner(pfad, projekt.aktive_datei, projekt.projekt_ordner) : "";

  const ladeWerteMakros = (ordner: string, dateien: readonly string[]) => {
    if (!hatWerteTex(dateien)) {
      setWerteMakros([]);
      return;
    }
    const quelle = latex.plotDateiLesen
      ? latex.plotDateiLesen(ordner, "generiert/werte.tex")
      : latex.laden(projektDateiPfad(ordner, "generiert/werte.tex")).then((w) => w.inhalt);
    quelle.then(
      (inhalt) => {
        if (montiert.current) setWerteMakros(leseWerteMakros(inhalt));
      },
      () => {},
    );
  };

  useEffect(() => {
    if (!projekt) return;
    let aktiv = true;
    ladeWerteMakros(basisOrdner, projekt.dateien);
    if (plotSpecs.length === 0) {
      setPlotStatusMap({});
      return;
    }
    if (!latex.plotProvenanceLesen) return;
    Promise.all(
      plotSpecs.map(async (specPfad): Promise<PlotEintragStatus> => {
        const name = plotNameAusSpec(specPfad);
        const specText = latex.plotDateiLesen
          ? await latex.plotDateiLesen(basisOrdner, specPfad).catch(() => null)
          : null;
        const spec = parsePlotSpec(specText);
        try {
          const prov = await latex.plotProvenanceLesen!(basisOrdner, name);
          const rohText =
            spec?.rohdatei && latex.plotDateiLesen
              ? await latex.plotDateiLesen(basisOrdner, spec.rohdatei).catch(() => null)
              : null;
          const veraltet = await istPlotVeraltet(prov, specText, rohText);
          const fehlerText = prov.fehler[0] ?? null;
          return {
            specPfad,
            name,
            stand: bewertePlotSiegel(prov, veraltet, fehlerText),
            provenance: prov,
            fehlerText,
            spec,
          };
        } catch (err) {
          const msg = String(err);
          const fehlt = /nicht gefunden|not found|no such file|os error 2/i.test(msg);
          return {
            specPfad,
            name,
            stand: fehlt ? "veraltet" : "fehler",
            provenance: null,
            fehlerText: fehlt ? null : msg,
            spec,
          };
        }
      }),
    ).then((liste) => {
      if (!aktiv) return;
      const neu: Record<string, PlotEintragStatus> = {};
      for (const e of liste) neu[e.specPfad] = e;
      setPlotStatusMap(neu);
    });
    return () => {
      aktiv = false;
    };
  }, [basisOrdner, projekt?.dateien.join("|")]);

  async function rechnePlot(specPfad: string) {
    if (!projekt || !latex.plotAusfuehren) return;
    const name = plotNameAusSpec(specPfad);
    setPlotLaeuft((alt) => ({ ...alt, [specPfad]: true }));
    try {
      const erg = await latex.plotAusfuehren(basisOrdner, specPfad);
      if (!montiert.current) return;
      const fehlerText = !erg.ok ? erg.provenance.fehler[0] || erg.stderr.trim() || tr("Rechenfehler", "Compute error") : null;
      setPlotStatusMap((alt) => ({
        ...alt,
        [specPfad]: {
          specPfad,
          name,
          stand: bewertePlotSiegel(erg.provenance, false, fehlerText),
          provenance: erg.provenance,
          fehlerText,
          spec: alt[specPfad]?.spec ?? null,
        },
      }));
      ladeWerteMakros(basisOrdner, [...projekt.dateien, "generiert/werte.tex"]);
      onDateienNeu?.();
    } catch (err) {
      if (!montiert.current) return;
      const msg = String(err);
      setPlotStatusMap((alt) => ({
        ...alt,
        [specPfad]: { specPfad, name, stand: "fehler", provenance: null, fehlerText: msg, spec: alt[specPfad]?.spec ?? null },
      }));
    } finally {
      if (montiert.current) setPlotLaeuft((alt) => ({ ...alt, [specPfad]: false }));
    }
  }

  async function rechneAllePlots() {
    if (plotSpecs.length === 0 || alleRechnen) return;
    setAlleRechnen(true);
    try {
      for (const s of plotSpecs) {
        await rechnePlot(s);
      }
    } finally {
      if (montiert.current) setAlleRechnen(false);
    }
  }

  function uebernehmePlotErgebnis(specPfad: string, erg: PlotAusfuehrungErgebnis, spec: PlotSpec) {
    if (!projekt) return;
    const name = plotNameAusSpec(specPfad);
    const fehlerText = !erg.ok ? erg.provenance.fehler[0] || erg.stderr.trim() || tr("Rechenfehler", "Compute error") : null;
    setPlotStatusMap((alt) => ({
      ...alt,
      [specPfad]: {
        specPfad,
        name,
        stand: bewertePlotSiegel(erg.provenance, false, fehlerText),
        provenance: erg.provenance,
        fehlerText,
        spec,
      },
    }));
    ladeWerteMakros(basisOrdner, [...projekt.dateien, "generiert/werte.tex"]);
    onDateienNeu?.();
  }

  async function oeffnePlotDialog(e: PlotEintragStatus) {
    let spec = e.spec ?? null;
    if (!spec && latex.plotDateiLesen && projekt) {
      const raw = await latex.plotDateiLesen(basisOrdner, e.specPfad).catch(() => null);
      spec = parsePlotSpec(raw);
    }
    const zielRohdatei = spec?.rohdatei || rohdateien[0];
    if (!zielRohdatei) return;
    setPlotDialogZiel({ rohdatei: zielRohdatei, specPfad: e.specPfad, initialSpec: spec });
  }

  function fuegePlotBlockEin(block: string) {
    const v = view();
    if (!v) return;
    if (ansicht === "pdf") waehleAnsicht(schmal ? "editor" : "split");
    fuegeInEditorEin(v, block);
  }

  useEffect(() => {
    montiert.current = true;
    return () => {
      montiert.current = false;
      document.documentElement.classList.remove("zieht");
    };
  }, []);

  function aktualisiereLayout(aendern: (alt: LatexLayout) => LatexLayout, merken = true) {
    setLayout((alt) => {
      const neu = aendern(alt);
      layoutRef.current = neu;
      if (merken) {
        if (istStandardLayout(neu)) loescheLatexLayout();
        else schreibLatexLayout(neu);
      }
      return neu;
    });
  }

  function waehleAnsicht(neu: Ansicht) {
    setAnsicht(neu);
    if (startAnsicht === undefined && !schmal) {
      const minimiert: LatexPanelId[] = neu === "editor" ? ["pdf"] : neu === "pdf" ? ["editor"] : [];
      aktualisiereLayout((alt) => ({ ...alt, minimiert }));
    }
  }

  function layoutZuruecksetzen() {
    loescheLatexLayout();
    const frisch = { ...DEFAULT_LAYOUT, reihenfolge: [...DEFAULT_LAYOUT.reihenfolge], minimiert: [] };
    layoutRef.current = frisch;
    setLayout(frisch);
    setGliederungWahl(null);
    setAnsicht(startAnsicht ?? "split");
  }

  useEffect(() => {
    let aktiv = true;
    let schliesse = () => {};
    const schluessel = `latex:${pfad}`;
    let bekannt = "";
    offenesSchreiben(schluessel)
      .then(() => (aktiv ? latex.laden(pfad) : null))
      .then(
        (p) => {
          if (!aktiv || !p) return;
          bekannt = textRef.current = p.inhalt;
          speichernScheitert.current = false;
          const meinSpeicher = notizSpeicher(
            async (neu) => {
              await speichern(bekannt, neu);
              bekannt = neu;
            },
            {
              anfang: p.inhalt,
              onZustand: (z, f) => {
                if (!aktiv) return;
                speichernScheitert.current = z === "fehler";
                setSpeicherFehler(
                  z === "fehler"
                    ? (f ?? uebersetze(leseAppSprache(), "Speichern fehlgeschlagen.", "Saving failed."))
                    : null,
                );
              },
            },
          );
          speicher.current = meinSpeicher;
          // Closing the window tears nothing down: registered, the last words are still written.
          schliesse = notizOeffnen(schluessel, meinSpeicher);
          hauptRef.current = p.hauptdatei;
          setHaupt(p.hauptdatei);
          setProjekt(p);
          setLadeFehler(null);
          setSpeicherFehler(null);
          setStand("bereit");
          setLangsam(false);
          setErgebnis(null);
          setSprung(null);
          setDirty(false);
          // An earlier build shows at once; without one it builds once now.
          if (p.pdf_pfad) setPdfNr((n) => n + 1);
          else {
            setPdfNr(0);
            void kompiliere();
          }
        },
        (e) => aktiv && setLadeFehler(String(e)),
      );
    return () => {
      aktiv = false;
      lauf.current++;
      clearTimeout(autoUhr.current);
      speicher.current = null;
      // Leaving the file must not lose what was typed during the pause.
      schliesse();
    };
  }, [pfad]);

  async function kompiliere() {
    const nr = ++lauf.current;
    const meinPfad = pfad;
    const aktuell = () => montiert.current && nr === lauf.current && pfadRef.current === meinPfad;
    const gebaut = textRef.current;
    clearTimeout(autoUhr.current);
    setStand("laeuft");
    const uhr = window.setTimeout(() => {
      if (aktuell()) setLangsam(true);
    }, LADE_MS);
    try {
      await speicher.current?.sofort();
      if (!aktuell()) return;
      // `sofort` reports a failed write only through `onZustand`: never build the old file on disk.
      if (speichernScheitert.current) {
        setStand("fehler");
        setErgebnis(null);
        setKonsole(true);
        return;
      }
      const e = await latex.kompilieren(meinPfad, hauptRef.current);
      if (!aktuell()) return;
      setErgebnis(e);
      setStand(e.ok ? "ok" : "fehler");
      if (e.ok && textRef.current === gebaut) setDirty(false);
      if (e.pdf_pfad && !e.pdf_veraltet) {
        setPdfNr((n) => n + 1);
        // The new PDF opens at its top, not at the last Strg+J place.
        setSprung(null);
        onPdfNeu?.(hauptRef.current);
      }
      if (!e.ok && e.status !== "kein_compiler" && e.status !== "abgebrochen") setKonsole(true);
      // Outline and file list as saved now; the editor keeps its own text.
      latex.laden(meinPfad).then(
        (p) => {
          if (aktuell()) setProjekt(p);
        },
        () => {},
      );
    } catch (f) {
      if (!aktuell()) return;
      setStand("fehler");
      setErgebnis(null);
      setHinweis(String(f));
      setKonsole(true);
    } finally {
      clearTimeout(uhr);
      if (aktuell()) setLangsam(false);
    }
  }
  const kompiliereRef = useRef(kompiliere);
  kompiliereRef.current = kompiliere;

  function aendern(neu: string) {
    textRef.current = neu;
    setDirty(true);
    speicher.current?.aendern(neu);
    clearTimeout(autoUhr.current);
    if (auto) autoUhr.current = window.setTimeout(() => void kompiliereRef.current(), AUTO_MS);
  }

  const view = () => {
    const cm = wurzel.current?.querySelector<HTMLElement>(".cm-editor");
    return cm ? EditorView.findFromDOM(cm) : null;
  };

  /** Goes to `zeile` of `datei` in the editor; another file of the project only gets named. */
  function springeZu(datei: string | null, zeile: number) {
    // shortcut: a place in another file of the project is named, not opened; open it in the tree.
    if (datei && projekt && ohnePunkt(datei) !== projekt.aktive_datei) {
      setHinweis(
        tr(
          `Die Stelle liegt in ${ohnePunkt(datei)}, Zeile ${zeile}.`,
          `The location is in ${ohnePunkt(datei)}, line ${zeile}.`,
        ),
      );
      return;
    }
    const v = view();
    if (!v) return;
    if (ansicht === "pdf") waehleAnsicht(schmal ? "editor" : "split");
    const line = v.state.doc.line(Math.max(1, Math.min(zeile, v.state.doc.lines)));
    v.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    v.focus();
  }

  async function vorwaerts() {
    const v = view();
    if (!v || !projekt) return;
    const meinPfad = pfad;
    const zeile = v.state.doc.lineAt(v.state.selection.main.head).number;
    try {
      const s = await latex.vorwaerts(meinPfad, hauptRef.current, projekt.aktive_datei, zeile);
      if (!montiert.current || pfadRef.current !== meinPfad) return;
      if (!s) {
        return setHinweis(
          tr(
            "Zu dieser Zeile gibt es im PDF keine Stelle (erst kompilieren).",
            "No matching location in the PDF for this line (compile first).",
          ),
        );
      }
      const p = pdfPt(flaeche.current?.querySelector(`.pdf-blatt[data-seite="${s.seite}"]`));
      setSprung({ seite: s.seite, nr: Date.now(), markiere: { bereich: { x: s.x / p.b, y: s.y / p.h, b: s.w / p.b, h: s.h / p.h } } });
      if (ansicht === "editor") waehleAnsicht(schmal ? "pdf" : "split");
    } catch (f) {
      if (montiert.current && pfadRef.current === meinPfad) setHinweis(String(f));
    }
  }

  async function rueckwaertsStelle(stelle: { seite: number; x: number; y: number }) {
    const meinPfad = pfad;
    try {
      const q = await latex.rueckwaerts(meinPfad, hauptRef.current, stelle.seite, stelle.x, stelle.y);
      if (!montiert.current || pfadRef.current !== meinPfad) return;
      if (q) springeZu(q.datei, q.zeile);
      else {
        setHinweis(
          tr(
            "Zu dieser Stelle im PDF gibt es keine Zeile im Quelltext.",
            "No matching source line for this location in the PDF.",
          ),
        );
      }
    } catch (f) {
      if (montiert.current && pfadRef.current === meinPfad) setHinweis(String(f));
    }
  }

  function frageTutor(m: LogMeldung) {
    const datei = m.datei ? ohnePunkt(m.datei) : (projekt?.aktive_datei ?? "main.tex");
    // Lines of the open file only help when the error is in it.
    const hier = !m.datei || datei === projekt?.aktive_datei;
    const z = m.zeile;
    const stelle = z !== null ? tr(`, Zeile ${z}`, `, line ${z}`) : "";
    const von = z !== null ? Math.max(0, z - 6) : 0;
    const ausschnitt =
      hier && z !== null
        ? textRef.current
            .split("\n")
            .slice(von, z + 4)
            .map((t, i) => `${von + i + 1}: ${t}`)
            .join("\n")
        : "";
    // Only into the tutor's field: he sends it himself, and nothing in the text changes.
    oeffneTutorLeiste();
    legeVor(
      tr(
        `Mein LaTeX kompiliert nicht. Fehler in ${datei}${stelle}: ${m.text}\n\n${ausschnitt ? `Ausschnitt aus ${datei}:\n${ausschnitt}\n\n` : ""}Was bedeutet der Fehler, und wie behebe ich ihn selbst?`,
        `My LaTeX does not compile. Error in ${datei}${stelle}: ${m.text}\n\n${ausschnitt ? `Excerpt from ${datei}:\n${ausschnitt}\n\n` : ""}What does this error mean, and how can I fix it myself?`,
      ),
    );
  }

  async function exportiere() {
    if (!projekt) return;
    const meinPfad = pfad;
    // From the path as opened, not the core's canonical folder (`\\?\C:\…` on Windows takes no `/`).
    const ordner = meinPfad.endsWith(projekt.aktive_datei) ? meinPfad.slice(0, -projekt.aktive_datei.length - 1) : projekt.projekt_ordner;
    const ziel = `${ordner}/${stamm(hauptRef.current ?? projekt.hauptdatei)}.pdf`;
    try {
      const r = await latex.exportieren(meinPfad, hauptRef.current, ziel);
      if (!montiert.current || pfadRef.current !== meinPfad) return;
      setHinweis(`${tr("PDF gespeichert:", "PDF saved:")} ${r.pfad.replace(/^.*\//, "")}`);
      onDateienNeu?.();
    } catch (f) {
      if (montiert.current && pfadRef.current === meinPfad) setHinweis(String(f));
    }
  }

  function taste(e: KeyboardEvent) {
    // Bubbling, after the editor: the coach's own Strg+Enter („Das Wort stimmt“) wins.
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === "enter" || (k === "s" && auto)) void kompiliere();
    else if (k === "s") void speicher.current?.sofort();
    else if (k === "j") void vorwaerts();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  if (ladeFehler) {
    return (
      <div className="explorer-leer" role="alert">
        <p className="fehler">
          {tr("Das LaTeX-Projekt lässt sich nicht öffnen:", "Could not open LaTeX project:")} {ladeFehler}
        </p>
      </div>
    );
  }
  if (!projekt) return null;

  const zeige: Ansicht = schmal && ansicht === "split" ? "editor" : ansicht;
  const texDateien = projekt.dateien.filter((d) => /\.tex$/i.test(d));
  const keinCompiler = ergebnis?.status === "kein_compiler";
  const kompilierFehlerFallback = tr(
    "Kompilieren fehlgeschlagen. Prüfe das Compiler-Log.",
    "Compilation failed. Check the compiler log.",
  );
  const konsoleMeldungen: LogMeldung[] =
    stand === "fehler" &&
    !keinCompiler &&
    ergebnis?.status !== "abgebrochen" &&
    !ergebnis?.meldungen.some((m) => m.schwere === "fehler")
      ? [
          ...(ergebnis?.meldungen ?? []),
          {
            schwere: "fehler",
            datei: null,
            zeile: null,
            text: speicherFehler
              ? `${tr("Nicht gespeichert:", "Not saved:")} ${speicherFehler}`
              : ergebnis
                ? (ergebnis.hinweis ?? kompilierFehlerFallback)
                : (hinweis ?? kompilierFehlerFallback),
          },
        ]
      : (ergebnis?.meldungen ?? []);
  const ansichten: [Ansicht, string][] = schmal
    ? [
        ["editor", "Editor"],
        ["pdf", "PDF"],
      ]
    : [
        ["editor", "Editor"],
        ["split", "Split"],
        ["pdf", "PDF"],
      ];

  return (
    <div className="latex-flaeche" ref={wurzel} onKeyDown={taste} role="region" aria-label={`LaTeX ${projekt.aktive_datei}`}>
      <header className="latex-flaeche-kopf">
        <div className="latex-kopf-gruppe latex-kopf-ident">
          <span className="latex-kopf-titel" aria-label={projekt.aktive_datei}>
            {projekt.aktive_datei}
          </span>
          <span className="status latex-stand" data-testid="latex-stand" data-stand={stand} data-dirty={dirty || undefined}>
            {badgeText(stand, ergebnis, dirty, sprache)}
          </span>
          {(rohdateien.length > 0 || plotSpecs.length > 0) && (
            <span className="latex-plot-kopf-status" data-testid="latex-plot-gesamt" data-siegel={gesamtSiegel ?? "veraltet"}>
              <span className="status latex-plot-siegel" data-siegel={gesamtSiegel ?? "veraltet"}>
                {gesamtSiegel
                  ? siegelLabel(gesamtSiegel, sprache)
                  : `${rohdateien.length} ${pl(sprache, rohdateien.length, "Messdatei", "Messdateien", "data file", "data files")}`}
              </span>
              {plotSpecs.length > 0 && (
                <button
                  type="button"
                  className="latex-plot-alle-btn"
                  disabled={alleRechnen}
                  onClick={() => void rechneAllePlots()}
                >
                  {alleRechnen ? tr("Rechnet …", "Computing …") : tr("Alle neu rechnen", "Recompute all")}
                </button>
              )}
            </span>
          )}
        </div>
        <div className="latex-kopf-gruppe" role="group" aria-label={tr("Kompilieren", "Compile")}>
          <button
            type="button"
            className="primaer"
            title={tr("Strg+Enter", "Ctrl+Enter")}
            data-dirty={dirty || undefined}
            onClick={() => void kompiliere()}
            disabled={stand === "laeuft"}
          >
            {tr("Kompilieren", "Compile")}
            {dirty && stand !== "laeuft" && (
              <span className="latex-dirty-punkt" aria-label={tr("Änderungen nicht gebaut", "Unbuilt changes")} />
            )}
          </button>
          <button
            type="button"
            aria-pressed={auto}
            aria-label={tr(`Auto-Kompilieren ${auto ? "an" : "aus"}`, `Auto-compile ${auto ? "on" : "off"}`)}
            title={tr(
              "Auto-Kompilieren: nach einer Tipp-Pause und mit Strg+S neu bauen",
              "Auto-compile: rebuild after a typing pause and on Ctrl+S",
            )}
            onClick={() => {
              if (auto) clearTimeout(autoUhr.current);
              latexEinstellung.merkeAuto(!auto);
              setAuto(!auto);
            }}
          >
            Auto
          </button>
        </div>
        <div className="latex-kopf-gruppe" role="group" aria-label={tr("Ansicht und Navigation", "View and navigation")}>
          <span className="auswahl" role="group" aria-label={tr("Ansicht", "View")}>
            {ansichten.map(([a, name]) => (
              <button key={a} type="button" aria-pressed={zeige === a} onClick={() => waehleAnsicht(a)}>
                {name}
              </button>
            ))}
          </span>
          <button type="button" title={tr("Strg+J", "Ctrl+J")} onClick={() => void vorwaerts()}>
            → PDF
          </button>
          <button
            type="button"
            aria-pressed={gliederung}
            onClick={() => {
              const neu = !gliederung;
              setGliederungWahl(neu);
              if (!schmal) aktualisiereLayout((alt) => ({ ...alt, gliederungMinimiert: !neu }));
            }}
          >
            {tr("Gliederung", "Outline")}
          </button>
        </div>
        <div className="latex-kopf-gruppe latex-kopf-neben">
          <label className="latex-kopf-haupt">
            <span>{tr("Hauptdatei", "Main file")}</span>
            <select
              aria-label={tr("Hauptdatei", "Main file")}
              value={haupt ?? ""}
              onChange={(e) => {
                setHaupt(e.target.value);
                // The viewer reads the new main file's PDF; old result and jump belonged to the old one.
                setErgebnis(null);
                setSprung(null);
                setPdfNr((n) => n + 1);
              }}
            >
              {texDateien.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => void exportiere()} disabled={pdfNr === 0}>
            {tr("PDF exportieren", "Export PDF")}
          </button>
          {!istStandardLayout(layout) && (
            <button type="button" onClick={layoutZuruecksetzen}>
              {tr("Layout zurücksetzen", "Reset layout")}
            </button>
          )}
          {kopfAktionen}
        </div>
      </header>
      {(hinweis || speicherFehler) && (
        <p className="latex-hinweis klein" role="status">
          {speicherFehler ? `${tr("Nicht gespeichert:", "Not saved:")} ${speicherFehler}` : hinweis}
          <button type="button" className="verweis" onClick={() => (setHinweis(null), setSpeicherFehler(null))}>
            {tr("Schließen", "Close")}
          </button>
        </p>
      )}
      {(() => {
        const panelSichtbar = (id: LatexPanelId) => (id === "gliederung" ? gliederung : id === "editor" ? zeige !== "pdf" : zeige !== "editor");
        const sichtbar = layout.reihenfolge.filter(panelSichtbar);
        const reihenIndex = (id: LatexPanelId) => layout.reihenfolge.indexOf(id);
        const konsoleMaxPx = () => {
          const h = linksRef.current?.getBoundingClientRect().height ?? 0;
          return h > 0 ? Math.max(LAYOUT_GRENZEN.konsoleMin, Math.min(LAYOUT_GRENZEN.konsoleMax, Math.floor(h * 0.5))) : LAYOUT_GRENZEN.konsoleMax;
        };
        const gliederungMaxPx = () => {
          const w = teileRef.current?.getBoundingClientRect().width ?? 0;
          return w > 0 ? Math.max(LAYOUT_GRENZEN.gliederungMin, Math.min(LAYOUT_GRENZEN.gliederungMax, Math.floor(w * 0.4))) : LAYOUT_GRENZEN.gliederungMax;
        };
        const editorSolo = zeige === "editor";
        const pdfSolo = zeige === "pdf";

        function setzePanelGroesse(art: "gliederung" | "split" | "konsole", roh: number, merken: boolean) {
          aktualisiereLayout((alt) => {
            if (art === "gliederung") return { ...alt, gliederungBreite: Math.round(klemme(roh, LAYOUT_GRENZEN.gliederungMin, gliederungMaxPx())) };
            if (art === "split") return { ...alt, splitProzent: Math.round(klemme(roh, LAYOUT_GRENZEN.splitMin, LAYOUT_GRENZEN.splitMax)) };
            return { ...alt, konsoleHoehe: Math.round(klemme(roh, LAYOUT_GRENZEN.konsoleMin, konsoleMaxPx())) };
          }, merken);
        }

        function starteZiehen(art: "gliederung" | "split" | "konsole", e: ReactPointerEvent<HTMLElement>, richtung: 1 | -1) {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const l = layoutRef.current;
          const rahmenMass =
            art === "split"
              ? Math.max(1, (teileRef.current?.getBoundingClientRect().width ?? 0) - (gliederung ? l.gliederungBreite : 0))
              : 1;
          const startWert =
            art === "gliederung"
              ? l.gliederungBreite
              : art === "split"
                ? l.splitProzent
                : (l.konsoleHoehe ?? Math.round(linksRef.current?.querySelector(".latex-konsole")?.getBoundingClientRect().height || LAYOUT_GRENZEN.konsoleStandard));
          ziehenRef.current = { art, startPos: art === "konsole" ? e.clientY : e.clientX, startWert, richtung, rahmenMass };
          document.documentElement.classList.add("zieht");
        }

        function bewegeZiehen(e: ReactPointerEvent<HTMLElement>) {
          const z = ziehenRef.current;
          if (!z) return;
          const delta = ((z.art === "konsole" ? e.clientY : e.clientX) - z.startPos) * z.richtung;
          const neu = z.art === "split" ? z.startWert + (delta / z.rahmenMass) * 100 : z.startWert + delta;
          setzePanelGroesse(z.art, neu, false);
        }

        function beendeZiehen(e: ReactPointerEvent<HTMLElement>, merken: boolean) {
          if (!ziehenRef.current) return;
          e.currentTarget.releasePointerCapture?.(e.pointerId);
          ziehenRef.current = null;
          document.documentElement.classList.remove("zieht");
          if (merken) aktualisiereLayout((alt) => alt, true);
        }

        function minimieren(id: LatexPanelId) {
          if (id === "gliederung") {
            setGliederungWahl(false);
            if (!schmal) aktualisiereLayout((alt) => ({ ...alt, gliederungMinimiert: true }));
          } else if (id === "editor" && !pdfSolo) {
            waehleAnsicht("pdf");
          } else if (id === "pdf" && !editorSolo) {
            waehleAnsicht("editor");
          }
        }

        function wiederherstellen(id: LatexPanelId) {
          if (id === "gliederung") {
            setGliederungWahl(true);
            aktualisiereLayout((alt) => ({ ...alt, gliederungMinimiert: false }));
          } else {
            waehleAnsicht("split");
          }
        }

        function verschiebe(id: LatexPanelId, richtung: -1 | 1) {
          aktualisiereLayout((alt) => ({ ...alt, reihenfolge: verschiebePanel(alt.reihenfolge, id, richtung, sichtbar) }));
        }

        const dragProps = (id: LatexPanelId) => ({
          onDragOver: (e: DragEvent) => {
            if (!ziehePanelRef.current || ziehePanelRef.current === id) return;
            e.preventDefault();
            if (dropZiel !== id) setDropZiel(id);
          },
          onDragLeave: (e: DragEvent) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            if (dropZiel === id) setDropZiel(null);
          },
          onDrop: (e: DragEvent) => {
            const quelle = ziehePanelRef.current;
            if (!quelle || quelle === id) return;
            e.preventDefault();
            ziehePanelRef.current = null;
            setZiehePanel(null);
            setDropZiel(null);
            aktualisiereLayout((alt) => ({ ...alt, reihenfolge: tauschePanels(alt.reihenfolge, quelle, id) }));
          },
          "data-drop-ziel": dropZiel === id || undefined,
        });

        const panelKopf = (id: LatexPanelId, titel: string, sperreMinimieren = false) => {
          const idx = sichtbar.indexOf(id);
          const kannLinks = !schmal && idx > 0;
          const kannRechts = !schmal && idx >= 0 && idx < sichtbar.length - 1;
          return (
            <div
              className="latex-panel-kopf"
              data-panel-ziehen={id}
              draggable={!schmal}
              onDragStart={(e) => {
                if (schmal) return;
                ziehePanelRef.current = id;
                setZiehePanel(id);
                if (e.dataTransfer) {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData(PANEL_MIME, id);
                }
              }}
              onDragEnd={() => {
                ziehePanelRef.current = null;
                setZiehePanel(null);
                setDropZiel(null);
              }}
            >
              <span className="latex-panel-titel">
                {!schmal && <SymbolBild name="griff" groesse={14} />}
                <span>{titel}</span>
              </span>
              <span className="latex-panel-aktionen">
                {!schmal && (
                  <>
                    <button
                      type="button"
                      className="latex-panel-btn"
                      aria-label={tr(`${panelNamen[id]} nach links verschieben`, `Move ${panelNamen[id]} left`)}
                      disabled={!kannLinks}
                      draggable={false}
                      onClick={() => verschiebe(id, -1)}
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      className="latex-panel-btn"
                      aria-label={tr(`${panelNamen[id]} nach rechts verschieben`, `Move ${panelNamen[id]} right`)}
                      disabled={!kannRechts}
                      draggable={false}
                      onClick={() => verschiebe(id, 1)}
                    >
                      →
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="latex-panel-btn"
                  aria-label={tr(`${panelNamen[id]} minimieren`, `Minimize ${panelNamen[id]}`)}
                  disabled={sperreMinimieren}
                  draggable={false}
                  onClick={() => minimieren(id)}
                >
                  −
                </button>
              </span>
            </div>
          );
        };

        const minimiertLeiste = (id: LatexPanelId, kurz: string) => (
          <button
            key={`leiste-${id}`}
            type="button"
            className="latex-panel-leiste"
            data-panel={id}
            style={{ order: reihenIndex(id) * 2 }}
            aria-label={tr(`${panelNamen[id]} wiederherstellen`, `Restore ${panelNamen[id]}`)}
            onClick={() => wiederherstellen(id)}
          >
            <span aria-hidden="true">+</span>
            <span>{kurz}</span>
          </button>
        );

        const trenner = !schmal
          ? sichtbar.slice(0, -1).map((linksId, i) => {
              const rechtsId = sichtbar[i + 1];
              const ordnung = reihenIndex(linksId) * 2 + 1;
              if (linksId === "gliederung" || rechtsId === "gliederung") {
                const richtung: 1 | -1 = linksId === "gliederung" ? 1 : -1;
                return (
                  <div
                    key={`trenner-${linksId}-${rechtsId}`}
                    className="latex-trenner-senkrecht"
                    style={{ order: ordnung }}
                    role="separator"
                    tabIndex={0}
                    aria-orientation="vertical"
                    aria-label={tr("Breite der Gliederung ändern", "Resize outline width")}
                    aria-valuenow={layout.gliederungBreite}
                    aria-valuemin={LAYOUT_GRENZEN.gliederungMin}
                    aria-valuemax={LAYOUT_GRENZEN.gliederungMax}
                    onPointerDown={(e) => starteZiehen("gliederung", e, richtung)}
                    onPointerMove={bewegeZiehen}
                    onPointerUp={(e) => beendeZiehen(e, true)}
                    onPointerCancel={(e) => beendeZiehen(e, false)}
                    onDoubleClick={() => setzePanelGroesse("gliederung", LAYOUT_GRENZEN.gliederungStandard, true)}
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                      e.preventDefault();
                      const schritt = (e.key === "ArrowRight" ? 16 : -16) * richtung;
                      setzePanelGroesse("gliederung", layoutRef.current.gliederungBreite + schritt, true);
                    }}
                  />
                );
              }
              const richtung: 1 | -1 = linksId === "editor" ? 1 : -1;
              return (
                <div
                  key={`trenner-${linksId}-${rechtsId}`}
                  className="latex-trenner-senkrecht"
                  style={{ order: ordnung }}
                  role="separator"
                  tabIndex={0}
                  aria-orientation="vertical"
                  aria-label={tr("Verhältnis zwischen Editor und PDF ändern", "Resize editor and PDF split")}
                  aria-valuenow={layout.splitProzent}
                  aria-valuemin={LAYOUT_GRENZEN.splitMin}
                  aria-valuemax={LAYOUT_GRENZEN.splitMax}
                  onPointerDown={(e) => starteZiehen("split", e, richtung)}
                  onPointerMove={bewegeZiehen}
                  onPointerUp={(e) => beendeZiehen(e, true)}
                  onPointerCancel={(e) => beendeZiehen(e, false)}
                  onDoubleClick={() => setzePanelGroesse("split", LAYOUT_GRENZEN.splitStandard, true)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    const schritt = (e.key === "ArrowRight" ? 2 : -2) * richtung;
                    setzePanelGroesse("split", layoutRef.current.splitProzent + schritt, true);
                  }}
                />
              );
            })
          : null;

        const beideOffen = !schmal && zeige === "split";
        return (
          <div className="latex-flaeche-teile" ref={teileRef} data-ansicht={zeige} data-zieht-panel={ziehePanel ?? undefined}>
            {!schmal && !gliederung && layout.gliederungMinimiert && minimiertLeiste("gliederung", tr("Gliederung", "Outline"))}
            {!schmal && zeige === "pdf" && minimiertLeiste("editor", ".tex")}
            {!schmal && zeige === "editor" && minimiertLeiste("pdf", "PDF")}
            {gliederung && (
              <aside
                className="latex-gliederung"
                aria-label={tr("Gliederung", "Outline")}
                style={{ order: reihenIndex("gliederung") * 2, width: schmal ? undefined : `${layout.gliederungBreite}px` }}
                {...dragProps("gliederung")}
              >
                {panelKopf("gliederung", tr("Gliederung", "Outline"))}
                <div className="latex-seiten-tabs">
                  <span className="auswahl latex-seiten-auswahl" role="tablist" aria-label={tr("Seitenfach", "Sidebar")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={seitenTab === "gliederung"}
                      onClick={() => setSeitenTab("gliederung")}
                    >
                      {tr("Gliederung", "Outline")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={seitenTab === "daten"}
                      onClick={() => setSeitenTab("daten")}
                    >
                      {tr("Daten", "Data")}
                    </button>
                  </span>
                </div>
                <div className="latex-gliederung-inhalt">
                  {seitenTab === "gliederung" ? (
                    projekt.gliederung.length === 0 ? (
                      <p className="gedaempft klein">{tr("Keine Abschnitte.", "No sections.")}</p>
                    ) : (
                      <ul>
                        {projekt.gliederung.map((g) => (
                          <li key={`${g.zeile}-${g.titel}`} className={g.ebene > 1 ? "sub" : undefined}>
                            <button type="button" className="latex-baum-datei" onClick={() => springeZu(null, g.zeile)}>
                              {g.titel} <span className="gedaempft">{tr("Z.", "L.")}{g.zeile}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )
                  ) : (
                    <div className="latex-daten-fach" data-testid="latex-daten-fach">
                      <section className="latex-daten-gruppe">
                        <strong className="klein gedaempft">{tr("Rohdateien", "Raw data")}</strong>
                        {rohdateien.length === 0 ? (
                          <p className="gedaempft klein">{tr("Keine Messdateien in daten/.", "No data files in daten/.")}</p>
                        ) : (
                          <ul>
                            {rohdateien.map((datei) => (
                              <li key={datei} className="latex-daten-zeile">
                                <span className="latex-daten-name" aria-label={datei}>
                                  {datei.replace(/^daten\//i, "")}
                                </span>
                                <button
                                  type="button"
                                  className="latex-daten-btn"
                                  onClick={() => setPlotDialogZiel({ rohdatei: datei })}
                                >
                                  {tr("Plot", "Plot")}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                      <section className="latex-daten-gruppe">
                        <strong className="klein gedaempft">{tr("Plots & Prüfsiegel", "Plots & seals")}</strong>
                        {plotEintraege.length === 0 ? (
                          <p className="gedaempft klein">{tr("Noch keine Plots in plots/.", "No plots in plots/ yet.")}</p>
                        ) : (
                          <ul>
                            {plotEintraege.map((e) => (
                              <li key={e.specPfad} className="latex-plot-karte" data-testid={`plot-eintrag-${e.name}`}>
                                <div className="latex-plot-karte-kopf">
                                  <span className="latex-daten-name" aria-label={e.specPfad}>
                                    {e.name}
                                  </span>
                                  <span className="status latex-plot-siegel" data-siegel={e.stand}>
                                    {siegelLabel(e.stand, sprache)}
                                  </span>
                                </div>
                                {e.provenance && e.stand === "ok" && (
                                  <p className="klein gedaempft latex-plot-detail">
                                    {pruefsiegelKurztext(e.provenance, sprache)}
                                  </p>
                                )}
                                {e.stand === "fehler" && e.fehlerText && (
                                  <p className="klein fehler latex-plot-detail">{e.fehlerText}</p>
                                )}
                                <div className="latex-plot-karte-aktionen">
                                  <button
                                    type="button"
                                    className="latex-daten-btn"
                                    disabled={Boolean(plotLaeuft[e.specPfad])}
                                    onClick={() => void rechnePlot(e.specPfad)}
                                  >
                                    {plotLaeuft[e.specPfad]
                                      ? tr("Rechnet …", "Computing …")
                                      : tr("Neu rechnen", "Recompute")}
                                  </button>
                                  {(Boolean(e.spec?.rohdatei) || rohdateien.length > 0) && (
                                    <button
                                      type="button"
                                      className="latex-daten-btn"
                                      onClick={() => void oeffnePlotDialog(e)}
                                    >
                                      {tr("Öffnen", "Open")}
                                    </button>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    </div>
                  )}
                </div>
              </aside>
            )}
            <div
              className="latex-links"
              ref={linksRef}
              hidden={zeige === "pdf"}
              style={{ order: reihenIndex("editor") * 2, flex: beideOffen ? `${layout.splitProzent} 1 0` : "1 1 0" }}
              {...dragProps("editor")}
            >
              {panelKopf("editor", panelNamen.editor, editorSolo)}
              <LatexQuelle key={pfad} quelle={projekt.inhalt} aendern={aendern} erweiterungen={editorErweiterungen} makros={werteMakros} />
              {konsole && (
                <div
                  className="latex-trenner-waagrecht"
                  role="separator"
                  tabIndex={0}
                  aria-orientation="horizontal"
                  aria-label={tr("Höhe der Konsole ändern", "Resize console height")}
                  aria-valuenow={layout.konsoleHoehe ?? LAYOUT_GRENZEN.konsoleStandard}
                  aria-valuemin={LAYOUT_GRENZEN.konsoleMin}
                  aria-valuemax={LAYOUT_GRENZEN.konsoleMax}
                  onPointerDown={(e) => starteZiehen("konsole", e, -1)}
                  onPointerMove={bewegeZiehen}
                  onPointerUp={(e) => beendeZiehen(e, true)}
                  onPointerCancel={(e) => beendeZiehen(e, false)}
                  onDoubleClick={() => aktualisiereLayout((alt) => ({ ...alt, konsoleHoehe: null }))}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                    e.preventDefault();
                    const aktuell = layoutRef.current.konsoleHoehe ?? LAYOUT_GRENZEN.konsoleStandard;
                    setzePanelGroesse("konsole", aktuell + (e.key === "ArrowUp" ? 16 : -16), true);
                  }}
                />
              )}
              <LatexKonsole
                meldungen={konsoleMeldungen}
                offen={konsole}
                hoehe={layout.konsoleHoehe}
                onUmschalten={() => setKonsole(!konsole)}
                onSpringe={(m) => m.zeile !== null && springeZu(m.datei, m.zeile)}
                onTutor={frageTutor}
                rohLog={ergebnis?.roh_log}
              />
            </div>
            <div
              className="latex-vorschau mit-viewer"
              ref={flaeche}
              hidden={zeige === "editor"}
              style={{ order: reihenIndex("pdf") * 2, flex: beideOffen ? `${100 - layout.splitProzent} 1 0` : "1 1 0" }}
              {...dragProps("pdf")}
            >
              {panelKopf("pdf", "PDF", pdfSolo)}
              <div className="latex-vorschau-inhalt">
                {keinCompiler ? (
                  <div className="latex-kein-compiler" role="alert">
                    <p>
                      <strong>{tr("Kein LaTeX-Compiler gefunden.", "No LaTeX compiler found.")}</strong>
                    </p>
                    <p className="klein">
                      {tr(
                        "Installiere Tectonic (empfohlen, lädt fehlende Pakete selbst) oder ein System-TeX mit latexmk/pdflatex und kompiliere dann erneut.",
                        "Install Tectonic (recommended, downloads missing packages automatically) or a system TeX with latexmk/pdflatex, then compile again.",
                      )}
                    </p>
                    {ergebnis?.hinweis && <p className="klein gedaempft">{ergebnis.hinweis}</p>}
                    <button type="button" onClick={() => void kompiliere()}>
                      {tr("Erneut prüfen", "Check again")}
                    </button>
                  </div>
                ) : pdfNr > 0 ? (
                  <PdfFenster
                    key={pdfNr}
                    datei={`${projekt.projekt_ordner}/${stamm(haupt ?? projekt.hauptdatei)}.pdf`}
                    seite={1}
                    sprung={sprung}
                    lesen={() => latex.pdfLesen(pfad, hauptRef.current)}
                    onSynctexKlick={(stelle) => void rueckwaertsStelle(stelle)}
                    onFehler={setHinweis}
                    melden={false}
                  />
                ) : (
                  <p className="gedaempft explorer-leer">
                    {stand === "laeuft" ? "" : tr("Noch kein PDF. Strg+Enter kompiliert.", "No PDF yet. Press Ctrl+Enter to compile.")}
                  </p>
                )}
                {stand === "laeuft" && langsam && (
                  <p className="latex-laedt klein">{tr(`Kompiliert ${haupt} …`, `Compiling ${haupt} …`)}</p>
                )}
                {stand !== "laeuft" && ergebnis?.pdf_veraltet && (
                  <p className="latex-laedt klein">{tr("Stand veraltet", "Outdated preview")}</p>
                )}
              </div>
            </div>
            {trenner}
          </div>
        );
      })()}
      <div className="latex-coach">
        {randTeil}
        {/* No „Überdenken“: it would send the raw source (preamble, environments) to the AI and could move LaTeX lines. */}
        <CoachZeile {...coach.zeile} {...randZeile} />
      </div>
      {plotDialogZiel && (
        <PlotDialog
          projektOrdner={basisOrdner}
          rohdatei={plotDialogZiel.rohdatei}
          specPfad={plotDialogZiel.specPfad}
          initialSpec={plotDialogZiel.initialSpec ?? null}
          initialProvenance={plotDialogZiel.specPfad ? (plotStatusMap[plotDialogZiel.specPfad]?.provenance ?? null) : null}
          latex={latex}
          onErgebnis={(specPfad, erg, spec) => uebernehmePlotErgebnis(specPfad, erg, spec)}
          onEinfuegen={fuegePlotBlockEin}
          onSchliessen={() => setPlotDialogZiel(null)}
        />
      )}
    </div>
  );
}
