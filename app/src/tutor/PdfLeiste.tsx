import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PdfFenster, type PdfAusschnitt, type PdfFrageStelle } from "../ansichten/PdfFenster";
import { dateiNeuZuordnen, whiteboardsListe } from "../brett/api";
import { PDF_ABWURF, pdfLeiste, zeigeBlockQuelle, type PdfAbwurf } from "../brett/pdf-leiste";
import { SymbolBild } from "../design/SymbolBild";
import { obersterDialog } from "../design/Dialog";
import { istTextfeld } from "../layout/tastatur";
import { useZiehBreite } from "../layout/ziehbreite";
import { fragZurStelle, istNotiz, lektionAusStelle, oeffneBegleitBoard, type BegleitDatei } from "./begleit";
import type { SuchDatei } from "./DateiBaum";
import { PdfNotiz, PdfSuche, type PdfSucheApi } from "./PdfSuche";
import type { Quelle } from "../../../typen/Quelle";

/**
 * The PDF or Markdown note beside the whiteboard (0.6, A8; 0.7, I3): the only thing pinned on the
 * page "Tutor". Closed it is a small tab at the edge; open it is a fixed sidebar, right or left,
 * with the PDF the tutor showed, a cut-out tile led to, or a PDF or note he chose. With a
 * whiteboard open (`brett`) a framed place in a PDF goes over to it as a tile.
 */
export function PdfLeiste({ brett, api }: { brett: string | null; api?: PdfSucheApi }) {
  const z = useSyncExternalStore(pdfLeiste.abonniere, pdfLeiste.zustand);
  const [fehler, setFehler] = useState<string | null>(null);
  const { waehlen, fehlt } = z;
  const md = z.notiz ?? null;
  const links = z.rand !== "rechts";
  const linksRef = useRef(links);
  linksRef.current = links;
  // He drags the inner edge: the board, the bars and Hans' bar follow through `--wb-pdf`.
  const { breite, griff } = useZiehBreite({
    key: "lern.wbPdfBreite",
    standard: Math.round(Math.min(520, Math.max(260, window.innerWidth * 0.27))),
    min: 260,
    max: 1600,
    schritt: 20,
    grenze: () => window.innerWidth * 0.7,
    // Docked on the left the handle is on the right edge: the drag turns around.
    // shortcut: the arrow keys on the handle stay mirrored then; give useZiehBreite a side if that bothers.
    proPx: () => (linksRef.current ? -1 : 1),
  });
  useEffect(() => {
    const wurzel = document.documentElement;
    wurzel.style.setProperty("--wb-pdf", `${breite}px`);
    return () => void wurzel.style.removeProperty("--wb-pdf");
  }, [breite]);
  // The cortex of the whiteboard beside it, for what he draws into the PDF (`wb_pdf_gezeichnet`).
  const [brettCortex, setBrettCortex] = useState<string>();
  const wbRef = api?.whiteboards ?? whiteboardsListe;
  useEffect(() => {
    setBrettCortex(undefined);
    if (!brett) return;
    let aus = false;
    wbRef().then(
      (l) => aus || setBrettCortex(l.find((w) => w.id === brett)?.cortex),
      () => {},
    );
    return () => {
      aus = true;
    };
  }, [brett]);
  useEffect(() => {
    pdfLeiste.melde(true);
    return () => pdfLeiste.melde(false);
  }, []);
  useEffect(() => {
    setFehler(null);
  }, [z.pdf?.datei, z.pdf?.nr, z.notiz?.nr]);
  // #1898, #2202 & Alessio 16. 12.: Escape inside "Anderes PDF" returns to the still-open PDF first;
  // only a second Escape (outside the picker) closes the PDF sidebar.
  const waehlenRef = useRef(waehlen);
  waehlenRef.current = waehlen;
  const hatOffenesRef = useRef(Boolean(z.pdf || z.notiz || fehlt));
  hatOffenesRef.current = Boolean(z.pdf || z.notiz || fehlt);
  useEffect(() => {
    if (!z.offen) return;
    const esc = (e: KeyboardEvent) => {
      const inPdfSucheOderKopf = e.target instanceof Element && Boolean(e.target.closest(".wb-pdf-liste, .wb-pdf .pdf-leiste"));
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        document.fullscreenElement ||
        obersterDialog() ||
        document.querySelector(".wb-pdf-blatt:not([hidden]) .pdf-pin-hinweis") ||
        (istTextfeld(e.target) && !inPdfSucheOderKopf)
      ) {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (waehlenRef.current && hatOffenesRef.current) {
        pdfLeiste.schliessePicker();
        return;
      }
      pdfLeiste.schliesse();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [z.offen]);

  // Closed it is nothing: the folder beside the plus in the head opens it (Uebersicht.tsx).
  if (!z.offen) return null;
  const pdf = z.pdf;

  function waehle(eintrag: SuchDatei) {
    const d = eintrag.datei;
    setFehler(null);
    if (fehlt) return void ordneZu(fehlt.quelle, eintrag);
    const notiz = istNotiz(d.pfad) ? eintrag : undefined;
    if (notiz) pdfLeiste.zeigeNotiz(notiz);
    else pdfLeiste.zeige(d.pfad, 1, "ich", undefined, { kennung: d.kennung, cortex: d.cortex ?? undefined });
    // On the empty page the file brings its own board; beside a board it only lies next to it.
    if (!brett) void board({ pfad: d.pfad, kennung: d.kennung, cortex: d.cortex, notiz });
  }

  async function ordneZu(quelle: Quelle, eintrag: SuchDatei) {
    try {
      await dateiNeuZuordnen(quelle.datei ?? quelle.pdf ?? "", eintrag.datei.kennung);
      await zeigeBlockQuelle(quelle, true);
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function board(d: BegleitDatei) {
    try {
      await oeffneBegleitBoard(d);
    } catch (e) {
      setFehler(String(e));
    }
  }

  function stelleAn(was: "frage" | "lektion", stelle: PdfFrageStelle, zusatz?: string) {
    if (was === "frage") void fragZurStelle(stelle, zusatz);
    else lektionAusStelle(stelle);
  }

  function lege(stelle: PdfAusschnitt, punkt: { x: number; y: number } | null) {
    if (!pdf) return;
    // Let go over the board: there. Clicked or by keyboard: in the middle of it. Anywhere else: nothing.
    const raum = punkt ? document.elementFromPoint(punkt.x, punkt.y)?.closest(".brett-raum") : document.querySelector(".tutor-whiteboard .brett-raum");
    if (!raum) return;
    const r = raum.getBoundingClientRect();
    const detail: PdfAbwurf = {
      ...stelle,
      quelle: pdf.datei,
      x: punkt?.x ?? r.left + r.width / 2,
      y: punkt?.y ?? r.top + r.height / 2,
      gelegt: (kachel) => pdfLeiste.gezogen(stelle.seite, kachel),
    };
    raum.dispatchEvent(new CustomEvent(PDF_ABWURF, { detail }));
  }

  const zeigeSuche = waehlen || (!pdf && !md && !fehlt);
  const zeigeMd = !waehlen && !fehlt && Boolean(md);
  const zeigePdf = Boolean(pdf) && !waehlen && !fehlt && !md;
  const offen = md ? md.datei.pfad : pdf?.datei;
  const name = fehlt ? fehlt.name || "Datei fehlt" : offen ? offen.split("/").pop()! : "PDF";
  const seitenwechsel = z.rand === "rechts" ? "Nach links" : "Nach rechts";
  // The sidebar's own switches; "Anderes PDF" is clearly labeled and sits prominently at the left of the PDF bar.
  const knoepfe = (
    <>
      {(pdf || md) && !fehlt && (
        <>
          <button
            type="button"
            className="wb-pdf-wechseln"
            aria-label="Anderes PDF"
            title={`Anderes PDF (offen: ${name})`}
            aria-pressed={waehlen}
            onClick={waehlen ? pdfLeiste.schliessePicker : pdfLeiste.oeffnePicker}
          >
            <SymbolBild name="ordner" />
            <span className="wb-pdf-wechseln-text">Anderes PDF</span>
          </button>
          <button
            type="button"
            className="wb-pdf-wechseln"
            aria-label="PDF-Board öffnen"
            title={`Begleit-Board für ${name} öffnen (alle Erklärungen zu dieser Datei)`}
            onClick={() =>
              void board(
                md
                  ? { pfad: md.datei.pfad, kennung: md.datei.kennung, cortex: md.datei.cortex, notiz: md }
                  : { pfad: pdf!.datei, kennung: pdf!.kennung, cortex: pdf!.cortex, seite: pdf!.seite },
              )
            }
          >
            <SymbolBild name="uebersicht" />
            <span className="wb-pdf-wechseln-text">Board</span>
          </button>
        </>
      )}
      <button type="button" aria-label={seitenwechsel} title={`${seitenwechsel}: Seitenleiste auf die andere Seite stellen`} onClick={pdfLeiste.wechsle}>
        <SymbolBild name="seitenwechsel" />
      </button>
      <button type="button" aria-label="Schließen" title="Schließen (bleibt als Knopf oben rechts)" onClick={pdfLeiste.schliesse}>
        <SymbolBild name="schliessen" />
      </button>
    </>
  );

  return (
    <aside className="wb-pdf" data-ruhig="" aria-label={md ? `Notiz ${name}` : pdf ? `PDF ${name}` : "PDF"}>
      <div className="wb-pdf-ziehgriff" aria-label="Breite anpassen" title="Ziehen, Doppelklick: wie vorher" {...griff} />
      {/* With the PDF on screen its name is the tooltip of "Anderes PDF". */}
      {!zeigePdf && (
        <header className="wb-pdf-kopf">
          <span className="wb-pdf-name" title={offen}>
            {name}
          </span>
          {knoepfe}
        </header>
      )}
      {(fehler ?? z.fehler) && (
        <p className="fehler" role="alert">
          {fehler ?? z.fehler}
        </p>
      )}
      {/* Hidden, not unmounted: what he drew into the PDF and the page he was at stay while he looks at the list or a note. */}
      {pdf && (
        <div className="wb-pdf-blatt" hidden={!zeigePdf}>
          <PdfFenster
            key={pdf.datei}
            datei={pdf.datei}
            kennung={pdf.kennung}
            cortex={brettCortex ?? pdf.cortex}
            brett={brett ?? undefined}
            seite={pdf.seite}
            sprung={pdf.nr ? { seite: pdf.seite, nr: pdf.nr, markiere: pdf.markiere } : null}
            onFehler={setFehler}
            onAusschnitt={brett ? lege : undefined}
            onStelle={stelleAn}
            merkeOrt={`leiste:${pdf.datei}`}
            kopf={zeigePdf && knoepfe}
          />
        </div>
      )}
      {zeigeMd && md && (
        <div className="wb-pdf-md">
          <PdfNotiz vault={md.vault} datei={md.datei} abschnitt={md.abschnitt} textLesen={api?.textLesen} />
        </div>
      )}
      {fehlt && !waehlen && (
        <div className="wb-pdf-fehlt" role="status">
          <p>
            <strong>{fehlt.name || "Die Datei"}</strong> liegt nicht mehr dort, wo die Formel sie nennt.
          </p>
          <p className="gedaempft">Umbenannt oder verschoben? Zeig einmal auf die neue Datei. Alle Formeln daraus finden dann wieder hin.</p>
          <button type="button" className="mit-symbol" title="Fehlende Datei im Vault neu zuordnen" onClick={pdfLeiste.oeffnePicker}>
            <SymbolBild name="ordner" /> Datei neu zuordnen
          </button>
        </div>
      )}
      {zeigeSuche && (
        <div className="wb-pdf-liste">
          <PdfSuche
            brett={brett}
            gleich={!pdf && !md && !fehlt}
            onWaehle={waehle}
            vaults={api?.vaults}
            baum={api?.baum}
            whiteboards={api?.whiteboards}
          />
        </div>
      )}
    </aside>
  );
}
