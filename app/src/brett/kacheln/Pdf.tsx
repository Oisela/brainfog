import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import type { Datei } from "../../../../typen/Datei";
import type { Farbe } from "../../../../typen/Farbe";
import { PdfFenster, type PdfSprung } from "../../ansichten/PdfFenster";
import { pdfCacheUngueltig } from "../../ansichten/pdf-laden";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { explorerApi } from "../../explorer/api";
import { oeffneInDateien } from "../../explorer/oeffnen";
import { useNavigation } from "../../layout/navigation";
import { latexApi } from "../../schreiben/latex/api";
import { kachelDatei, kachelDateiBekannt, vaultTexDateien } from "../flaeche";
import { AufklappKontext, KamSkalaKontext } from "../stand";
import "../karten-k2.css";
import "../../schreiben/latex/latex.css";
import "./pdf.css";

const LatexArbeitsflaeche = lazy(() =>
  import("../../schreiben/latex/LatexArbeitsflaeche").then((m) => ({ default: m.LatexArbeitsflaeche })),
);

/** Board element `pdf` (0.8.9, G1): a whole PDF of a Datei-Vault, referenced by its fixed file ID. */
export interface PdfEl {
  id: string;
  art: "pdf";
  ziel: string;
  x: number;
  y: number;
  b: number;
  h: number;
  /** NO9: the page it opens at (the script beside an exercise); without, page 1. */
  seite?: number;
  /** NA1: the paragraph on that page the tutor means; the tile frames it. */
  markiere?: string;
  farbe?: Farbe;
}

type FehltArt = "datei" | "kommtNoch" | "gesperrt" | "pdf";

type Lage =
  | { art: "laedt" }
  | { art: "da"; vault: string; datei: Datei }
  | { art: "fehlt"; fehltArt: FehltArt; grund?: string; name?: string };

const stopp = (e: SyntheticEvent) => e.stopPropagation();
const basename = (pfad: string) => pfad.split("/").at(-1) ?? pfad;

/** The `.tex` source of a PDF: the file of the same name beside it. */
export function findeTexZuPdf(dateien: Datei[], pdfPfad: string): Datei | null {
  const tex = pdfPfad.replace(/\.pdf$/i, ".tex").toLowerCase();
  return dateien.find((d) => d.da && d.pfad.toLowerCase() === tex) ?? null;
}

/**
 * Tile `pdf` (0.8.9, A3; docs/nachbau/obsidian-canvas.md, Teil 3): a whole PDF in the app's
 * existing `PdfFenster`, not a picture. Inactive by default so the mouse wheel pans the board;
 * clicking into the tile activates it so the wheel scrolls the PDF until a click outside or Esc.
 */
export function PdfKachel({ el, style }: { el: PdfEl; style: CSSProperties }) {
  const [sprache] = useAppSprache();
  const { geheZu } = useNavigation();
  const kamSkala = useContext(KamSkalaKontext);
  const klappe = useContext(AufklappKontext);
  const [lage, setLage] = useState<Lage>(() => {
    const bekannt = kachelDateiBekannt(el.ziel);
    return bekannt?.[1].da ? { art: "da", vault: bekannt[0], datei: bekannt[1] } : { art: "laedt" };
  });
  const [texQuelle, setTexQuelle] = useState<{ vault: string; vaultPfad: string | null; datei: Datei } | null>(null);
  const [variante, setVariante] = useState<1 | 2>(1);
  const [latexOffen, setLatexOffen] = useState(false);
  const [ran, setRan] = useState(false);
  const [weg, setWeg] = useState({ x: 0, y: 0 });
  const [neuladen, setNeuladen] = useState(0);
  const [exportFehler, setExportFehler] = useState<string | null>(null);
  const [vorschauHaupt, setVorschauHaupt] = useState<{ haupt: string | null } | null>(null);
  const [aktiv, setAktiv] = useState(false);
  const aktivRef = useRef(aktiv);
  aktivRef.current = aktiv;
  const wurzel = useRef<HTMLDivElement>(null);
  const aufgeklappt = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let aktuell = true;
    const bekannt = kachelDateiBekannt(el.ziel);
    setLage((alt) =>
      bekannt?.[1].da
        ? alt.art === "da" && alt.vault === bekannt[0] && alt.datei.kennung === bekannt[1].kennung && alt.datei.pfad === bekannt[1].pfad
          ? alt
          : { art: "da", vault: bekannt[0], datei: bekannt[1] }
        : { art: "laedt" },
    );
    setTexQuelle(null);
    setLatexOffen(false);
    setVorschauHaupt(null);
    setExportFehler(null);
    (async () => {
      const gefunden = await kachelDatei(el.ziel);
      if (!aktuell) return;
      if (!gefunden) {
        setLage({ art: "fehlt", fehltArt: "datei", grund: el.ziel });
        return;
      }
      const [vault, d] = gefunden;
      if (!d.da) {
        setLage({ art: "fehlt", fehltArt: "kommtNoch", name: basename(d.pfad) });
      } else {
        setLage((alt) =>
          alt.art === "da" && alt.vault === vault && alt.datei.kennung === d.kennung && alt.datei.pfad === d.pfad
            ? alt
            : { art: "da", vault, datei: d },
        );
        vaultTexDateien(vault)
          .then(async (dateien) => {
            if (!aktuell) return;
            const tex = findeTexZuPdf(dateien, d.pfad);
            if (!tex) {
              setTexQuelle(null);
              return;
            }
            const vaults = await explorerApi.vaults().catch(() => []);
            if (!aktuell) return;
            setTexQuelle({ vault, vaultPfad: vaults.find((v) => v.id === vault)?.pfad ?? null, datei: tex });
          })
          .catch(() => {
            if (aktuell) setTexQuelle(null);
          });
      }
    })().catch((e) => {
      if (!aktuell) return;
      const grund = String(e);
      setLage({ art: "fehlt", fehltArt: grund.includes("zurückgehalten") ? "gesperrt" : "pdf", grund });
    });
    return () => {
      aktuell = false;
    };
  }, [el.ziel]);

  // Native wheel listener on the tile: React's synthetic onWheel sits above `.brett-raum`'s native
  // wheel listener, so only a native listener here can keep the wheel in the PDF when active.
  useEffect(() => {
    const n = wurzel.current;
    if (!n) return;
    const beimRad = (e: WheelEvent) => {
      if (aktivRef.current) e.stopPropagation();
    };
    n.addEventListener("wheel", beimRad);
    return () => n.removeEventListener("wheel", beimRad);
  }, []);

  useEffect(() => {
    if (!aktiv) return;
    const weg = (e: globalThis.PointerEvent) => {
      if (!wurzel.current?.contains(e.target as Node)) setAktiv(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setAktiv(false);
    };
    document.addEventListener("pointerdown", weg, true);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", weg, true);
      document.removeEventListener("keydown", esc);
    };
  }, [aktiv]);

  /** Back to the board: the last green build becomes the tile's PDF; without one nothing is written. */
  const schliesseLatex = () => {
    setLatexOffen(false);
    setRan(false);
    setWeg({ x: 0, y: 0 });
    if (!vorschauHaupt || !texQuelle || lage.art !== "da") return;
    const { haupt } = vorschauHaupt;
    // Built from another main file: that is not this PDF's content.
    if (haupt && !`/${texQuelle.datei.pfad}`.endsWith(`/${haupt.replace(/^\.\//, "")}`)) return zurVaultPdf();
    latexApi.exportieren(texPfad, haupt, `${texQuelle.vaultPfad}/${lage.datei.pfad}`).then(exportiert, (f) => {
      setExportFehler(String(f));
      zurVaultPdf();
    });
  };
  const schliesseRef = useRef(schliesseLatex);
  schliesseRef.current = schliesseLatex;

  useEffect(() => {
    if (!latexOffen) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "Escape" || document.activeElement?.closest(".cm-editor")) return;
      e.stopPropagation();
      schliesseRef.current();
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [latexOffen]);

  useEffect(() => {
    if (!latexOffen || variante !== 2) return;
    klappe(el.id, true);
    return () => klappe(el.id, false);
  }, [latexOffen, variante, el.id, klappe]);

  // React events of a portal bubble through the React tree: without this the board takes them in both modes.
  const vomBrettFern = {
    onClick: stopp,
    onDoubleClick: stopp,
    onContextMenu: stopp,
    onKeyDown: (e: ReactKeyboardEvent) => {
      e.stopPropagation();
      // Stopped here, it never reaches the document listener above.
      if (e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).closest(".cm-editor")) schliesseLatex();
    },
  };

  useEffect(() => {
    const n = aufgeklappt.current;
    if (!latexOffen || variante !== 2 || !n) return;
    const beimRad = (e: WheelEvent) => e.stopPropagation();
    n.addEventListener("wheel", beimRad);
    return () => n.removeEventListener("wheel", beimRad);
  }, [latexOffen, variante]);

  const schiebe = (e: ReactPointerEvent) => {
    e.stopPropagation();
    const ziel = e.target as Element;
    if (!ziel.closest(".latex-flaeche-kopf") || ziel.closest("button, select, input, label") || ran) return;
    const start = { x: e.clientX - weg.x, y: e.clientY - weg.y };
    const zieh = (m: PointerEvent) => setWeg({ x: m.clientX - start.x, y: m.clientY - start.y });
    const los = () => {
      window.removeEventListener("pointermove", zieh);
      window.removeEventListener("pointerup", los);
      window.removeEventListener("pointercancel", los);
    };
    window.addEventListener("pointermove", zieh);
    window.addEventListener("pointerup", los);
    window.addEventListener("pointercancel", los);
  };

  // A new page or paragraph is a new jump, so the frame is searched and drawn again (NA1).
  const nr = useRef(0);
  const sprung = useMemo<PdfSprung | null>(
    () => (el.markiere ? { seite: el.seite ?? 1, nr: ++nr.current, markiere: { text: el.markiere } } : null),
    [el.seite, el.markiere],
  );
  const name = lage.art === "da" ? basename(lage.datei.pfad) : lage.art === "fehlt" ? lage.name : undefined;
  const vault = lage.art === "da" ? lage.vault : "";
  const kennung = lage.art === "da" ? lage.datei.kennung : "";
  const texPfad = texQuelle?.vaultPfad ? `${texQuelle.vaultPfad}/${texQuelle.datei.pfad}` : "";
  const zeigeVorschau = Boolean(vorschauHaupt && texPfad);
  const lesen = useCallback(() => explorerApi.lesen(vault, kennung), [vault, kennung]);
  const vorschauLesen = useCallback(() => latexApi.pdfLesen(texPfad, vorschauHaupt?.haupt ?? null), [texPfad, vorschauHaupt?.haupt]);
  function zurVaultPdf() {
    setVorschauHaupt(null);
    setNeuladen((n) => n + 1);
  }
  const exportiert = useCallback(() => {
    if (texQuelle) void latexApi.einlesen(texQuelle.vault).catch(() => {});
    if (vault && kennung) pdfCacheUngueltig(`datei:${vault}:${kennung}`);
    zurVaultPdf();
  }, [texQuelle, vault, kennung]);
  const vorschauAktualisieren = useCallback((haupt: string | null) => {
    setVorschauHaupt({ haupt });
    setNeuladen((n) => n + 1);
  }, []);
  const onFehler = useCallback(
    (grund: string) =>
      setLage({
        art: "fehlt",
        fehltArt: grund.includes("zurückgehalten") ? "gesperrt" : "pdf",
        grund,
        name,
      }),
    [name],
  );
  const dateiOeffnenLabel = name ? uebersetze(sprache, `Datei öffnen: ${name}`, `Open file: ${name}`) : "";
  const fehltTitel =
    lage.art === "fehlt"
      ? {
          datei: uebersetze(sprache, "Datei fehlt", "File missing"),
          kommtNoch: uebersetze(sprache, "Kommt noch", "Coming soon"),
          gesperrt: uebersetze(sprache, "PDF gesperrt", "PDF locked"),
          pdf: uebersetze(sprache, "PDF fehlt", "PDF missing"),
        }[lage.fehltArt]
      : "";
  const fehltGrund =
    lage.art === "fehlt"
      ? lage.fehltArt === "kommtNoch"
        ? uebersetze(
            sprache,
            "Drive hat diese Datei auf diesem Gerät noch nicht gebracht.",
            "Drive has not synced this file to this device yet.",
          )
        : (lage.grund ?? "")
      : "";

  return (
    <>
      {/* Beside the tile like A1's names (KachelLeiste `dateiname`), so the tile cannot clip it; the
          name comes only after the lookup, which `dateiname` cannot wait for. */}
      {name &&
        (lage.art === "da" ? (
          <button
            type="button"
            className="kachel-datei kachel-datei-knopf"
            data-fuer={el.id}
            style={{ left: style.left, top: style.top }}
            aria-label={dateiOeffnenLabel}
            title={dateiOeffnenLabel}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              oeffneInDateien(vault, kennung);
              geheZu("dateien");
            }}
          >
            {name}
          </button>
        ) : (
          <span className="kachel-datei" data-fuer={el.id} style={{ left: style.left, top: style.top }}>
            {name}
          </span>
        ))}
      <div
        ref={wurzel}
        className={`brett-el brett-pdf${aktiv ? " aktiv" : ""}`}
        data-id={el.id}
        aria-busy={lage.art === "laedt" || undefined}
        style={style}
        role="region"
        aria-label={name ? `PDF: ${name}` : uebersetze(sprache, "PDF-Kachel", "PDF tile")}
        onPointerDown={(e) => {
          if (aktiv && !e.shiftKey) {
            e.stopPropagation();
            return;
          }
          if (e.button !== 0) return;
          const { pointerId, clientX, clientY } = e;
          // The board captures the pointer on this press (BrettFlaeche `runter`), so the release goes
          // to `.brett-raum`, never to the tile; it still bubbles up to the document.
          const los = (u: globalThis.PointerEvent) => {
            if (u.pointerId !== pointerId) return;
            document.removeEventListener("pointerup", los);
            document.removeEventListener("pointercancel", los);
            if (u.type === "pointerup" && Math.hypot(u.clientX - clientX, u.clientY - clientY) < 4) setAktiv(true);
          };
          document.addEventListener("pointerup", los);
          document.addEventListener("pointercancel", los);
        }}
      >
        {texQuelle && !latexOffen && (
          <span
            className="latex-oeffnen"
            data-fuer={el.id}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              title={uebersetze(
                sprache,
                `LaTeX-Quelle öffnen: ${basename(texQuelle.datei.pfad)}`,
                `Open LaTeX source: ${basename(texQuelle.datei.pfad)}`,
              )}
              aria-label={uebersetze(
                sprache,
                `LaTeX öffnen: ${basename(texQuelle.datei.pfad)}`,
                `Open LaTeX: ${basename(texQuelle.datei.pfad)}`,
              )}
              onClick={(e) => {
                e.stopPropagation();
                if (texQuelle.vaultPfad) {
                  setExportFehler(null);
                  setLatexOffen(true);
                } else {
                  oeffneInDateien(texQuelle.vault, texQuelle.datei.kennung);
                  geheZu("dateien");
                }
              }}
            >
              {uebersetze(sprache, "LaTeX öffnen", "Open LaTeX")}
            </button>
            <span
              className="auswahl"
              role="group"
              aria-label={uebersetze(
                sprache,
                "Weg: 1 über dem Board, 2 neben der Kachel",
                "Mode: 1 over the board, 2 beside the tile",
              )}
            >
              {([1, 2] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={variante === n}
                  title={
                    n === 1
                      ? uebersetze(sprache, "LaTeX über dem Whiteboard öffnen", "Open LaTeX over the whiteboard")
                      : uebersetze(sprache, "LaTeX direkt neben der PDF-Kachel öffnen", "Open LaTeX beside the PDF tile")
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    setVariante(n);
                  }}
                >
                  {n}
                </button>
              ))}
            </span>
          </span>
        )}
        {exportFehler && (
          <p className="fehler brett-pdf-hinweis" role="alert">
            {uebersetze(sprache, "PDF nicht aktualisiert: ", "PDF not updated: ")}
            {exportFehler}
          </p>
        )}
        <div className="brett-pdf-inhalt">
          {lage.art === "da" && (
            <PdfFenster
              key={lage.datei.kennung}
              neuladen={neuladen}
              datei={lage.datei.pfad}
              seite={el.seite ?? 1}
              sprung={sprung}
              lesen={zeigeVorschau ? vorschauLesen : lesen}
              meta={zeigeVorschau ? undefined : () => explorerApi.meta(vault, kennung)}
              cacheSchluessel={zeigeVorschau ? undefined : `datei:${vault}:${kennung}`}
              // As in Dateien (8. 12.): marker, pen and notes work on the tile too and land in the same file.
              schreiben={zeigeVorschau ? undefined : (_d, daten, stand) => explorerApi.pdfSchreiben(vault, kennung, daten, stand)}
              notizenLesen={zeigeVorschau ? undefined : () => explorerApi.pdfNotizen(vault, kennung)}
              notizSetzen={zeigeVorschau ? undefined : (_d, s, x, y, t) => explorerApi.pdfNotizSetzen(vault, kennung, s, x, y, t)}
              kennung={lage.datei.kennung}
              cortex={lage.datei.cortex ?? undefined}
              melden={false}
              aussenSkala={kamSkala}
              onFehler={onFehler}
            />
          )}
          {lage.art === "laedt" && (
            <p className="gedaempft brett-pdf-hinweis">{uebersetze(sprache, "PDF wird geladen …", "Loading PDF …")}</p>
          )}
          {lage.art === "fehlt" && (
            <div className="brett-ausschnitt-ersatz">
              <span className="etikett">{fehltTitel}</span>
              <span className="mono gedaempft">{fehltGrund}</span>
            </div>
          )}
        </div>
      </div>
      {latexOffen &&
        texQuelle?.vaultPfad &&
        (variante === 1
          ? createPortal(
              <div
                className="latex-huelle"
                role="region"
                aria-label={uebersetze(
                  sprache,
                  `LaTeX über dem Board: ${basename(texQuelle.datei.pfad)}`,
                  `LaTeX over the board: ${basename(texQuelle.datei.pfad)}`,
                )}
                onPointerDown={schiebe}
                {...vomBrettFern}
                style={{
                  position: "absolute",
                  left: (ran ? 0 : 28) + weg.x,
                  top: (ran ? 0 : 28) + weg.y,
                  width: `calc(100% - ${ran ? 0 : 56}px)`,
                  height: `calc(100% - ${ran ? 0 : 56}px)`,
                  zIndex: "var(--z-vollbild)",
                }}
              >
                <Suspense fallback={null}>
                  <LatexArbeitsflaeche
                    key={texQuelle.datei.kennung}
                    pfad={`${texQuelle.vaultPfad}/${texQuelle.datei.pfad}`}
                    speichern={(vorher, text) => explorerApi.textSchreiben(texQuelle.vault, texQuelle.datei.kennung, vorher, text)}
                    text={{ id: texQuelle.datei.kennung, dateiVault: texQuelle.vault, titel: basename(texQuelle.datei.pfad) }}
                    onDateienNeu={exportiert}
                    onPdfNeu={vorschauAktualisieren}
                    kopfAktionen={
                      <>
                        <button
                          type="button"
                          aria-pressed={ran}
                          title={
                            ran
                              ? uebersetze(sprache, "LaTeX-Ansicht wieder verkleinern", "Shrink LaTeX view again")
                              : uebersetze(sprache, "LaTeX-Ansicht vergrößern", "Zoom into LaTeX view")
                          }
                          onClick={() => {
                            setRan((r) => !r);
                            setWeg({ x: 0, y: 0 });
                          }}
                        >
                          {ran ? uebersetze(sprache, "Kleiner", "Smaller") : uebersetze(sprache, "Zoom ran", "Zoom in")}
                        </button>
                        <button
                          type="button"
                          title={uebersetze(sprache, "LaTeX-Ansicht schließen und zurück zum Whiteboard", "Close LaTeX view and return to the whiteboard")}
                          onClick={schliesseLatex}
                        >
                          {uebersetze(sprache, "Aufs Board", "To board")}
                        </button>
                      </>
                    }
                  />
                </Suspense>
              </div>,
              document.querySelector<HTMLElement>(".hauptbereich") ?? document.body,
            )
          : wurzel.current?.parentElement
            ? createPortal(
                <div
                  ref={aufgeklappt}
                  className="latex-platz latex-aufgeklappt"
                  role="region"
                  aria-label={uebersetze(sprache, "LaTeX neben der PDF-Kachel", "LaTeX beside the PDF tile")}
                  onPointerDown={stopp}
                  {...vomBrettFern}
                  style={{
                    inset: "auto",
                    left: (Number(style.left) || wurzel.current.offsetLeft || 0) - (Number(style.width) || wurzel.current.offsetWidth || 0),
                    top: Number(style.top) || wurzel.current.offsetTop || 0,
                    width: Number(style.width) || wurzel.current.offsetWidth || 0,
                    height: Number(style.height) || wurzel.current.offsetHeight || 0,
                  }}
                >
                  <Suspense fallback={null}>
                    <LatexArbeitsflaeche
                      key={texQuelle.datei.kennung}
                      pfad={`${texQuelle.vaultPfad}/${texQuelle.datei.pfad}`}
                      speichern={(vorher, text) => explorerApi.textSchreiben(texQuelle.vault, texQuelle.datei.kennung, vorher, text)}
                      text={{ id: texQuelle.datei.kennung, dateiVault: texQuelle.vault, titel: basename(texQuelle.datei.pfad) }}
                      onDateienNeu={exportiert}
                      onPdfNeu={vorschauAktualisieren}
                      startAnsicht="editor"
                      kopfAktionen={
                        <button
                          type="button"
                          title={uebersetze(sprache, "LaTeX-Editor neben der PDF-Kachel schließen", "Close LaTeX editor beside the PDF tile")}
                          onClick={schliesseLatex}
                        >
                          {uebersetze(sprache, "LaTeX zu", "Close LaTeX")}
                        </button>
                      }
                    />
                  </Suspense>
                </div>,
                wurzel.current.parentElement,
              )
            : null)}
    </>
  );
}
