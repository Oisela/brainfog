import { invoke } from "@tauri-apps/api/core";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Datei } from "../../../../typen/Datei";
import type { Farbe } from "../../../../typen/Farbe";
import { PdfFenster, type PdfSprung } from "../../ansichten/PdfFenster";
import { explorerApi } from "../../explorer/api";
import { oeffneInDateien } from "../../explorer/oeffnen";
import { useNavigation } from "../../layout/navigation";
import { KamSkalaKontext } from "../stand";
import "../karten-k2.css";
import "../../schreiben/latex/latex.css";
import "./pdf.css";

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

type Lage =
  | { art: "laedt" }
  | { art: "da"; vault: string; datei: Datei }
  | { art: "fehlt"; titel: string; grund: string; name?: string };

const basename = (pfad: string) => pfad.split("/").at(-1) ?? pfad;

/** Finds a sibling `.tex` source for a PDF (`<stem>.tex` first, else `main.tex` inside a subfolder). */
export function findeTexZuPdf(dateien: Datei[], pdfPfad: string): Datei | null {
  const slash = pdfPfad.lastIndexOf("/");
  const ordner = slash >= 0 ? pdfPfad.slice(0, slash + 1) : "";
  const stamm = pdfPfad.replace(/\.pdf$/i, "");
  return (
    dateien.find((d) => d.da && d.pfad.toLowerCase() === `${stamm}.tex`.toLowerCase()) ??
    (ordner ? dateien.find((d) => d.da && d.pfad.toLowerCase() === `${ordner}main.tex`.toLowerCase()) : undefined) ??
    null
  );
}

/**
 * Tile `pdf` (0.8.9, A3; docs/nachbau/obsidian-canvas.md, Teil 3): a whole PDF in the app's
 * existing `PdfFenster`, not a picture. Inactive by default so the mouse wheel pans the board;
 * clicking into the tile activates it so the wheel scrolls the PDF until a click outside or Esc.
 */
export function PdfKachel({ el, style }: { el: PdfEl; style: CSSProperties }) {
  const { geheZu } = useNavigation();
  const kamSkala = useContext(KamSkalaKontext);
  const [lage, setLage] = useState<Lage>({ art: "laedt" });
  const [texQuelle, setTexQuelle] = useState<{ vault: string; datei: Datei } | null>(null);
  const [aktiv, setAktiv] = useState(false);
  const aktivRef = useRef(aktiv);
  aktivRef.current = aktiv;
  const wurzel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let aktuell = true;
    setLage({ art: "laedt" });
    setTexQuelle(null);
    (async () => {
      const gefunden = await invoke<[string, Datei] | null>("brett_kachel_datei", { ziel: el.ziel });
      if (!aktuell) return;
      if (!gefunden) {
        setLage({ art: "fehlt", titel: "Datei fehlt", grund: el.ziel });
        return;
      }
      const [vault, d] = gefunden;
      if (!d.da) {
        setLage({ art: "fehlt", titel: "Kommt noch", grund: "Drive hat diese Datei auf diesem Gerät noch nicht gebracht.", name: basename(d.pfad) });
      } else {
        setLage({ art: "da", vault, datei: d });
        explorerApi
          .baum(vault)
          .then((baum) => {
            if (!aktuell) return;
            const tex = findeTexZuPdf(baum.dateien, d.pfad);
            setTexQuelle(tex ? { vault, datei: tex } : null);
          })
          .catch(() => {
            if (aktuell) setTexQuelle(null);
          });
      }
    })().catch((e) => {
      if (!aktuell) return;
      const grund = String(e);
      setLage({ art: "fehlt", titel: grund.includes("zurückgehalten") ? "PDF gesperrt" : "PDF fehlt", grund });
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

  // A new page or paragraph is a new jump, so the frame is searched and drawn again (NA1).
  const nr = useRef(0);
  const sprung = useMemo<PdfSprung | null>(
    () => (el.markiere ? { seite: el.seite ?? 1, nr: ++nr.current, markiere: { text: el.markiere } } : null),
    [el.seite, el.markiere],
  );
  const name = lage.art === "da" ? basename(lage.datei.pfad) : lage.art === "fehlt" ? lage.name : undefined;
  const vault = lage.art === "da" ? lage.vault : "";
  const kennung = lage.art === "da" ? lage.datei.kennung : "";
  const lesen = useCallback(() => explorerApi.lesen(vault, kennung), [vault, kennung]);
  const onFehler = useCallback(
    (grund: string) =>
      setLage({
        art: "fehlt",
        titel: grund.includes("zurückgehalten") ? "PDF gesperrt" : "PDF fehlt",
        grund,
        name,
      }),
    [name],
  );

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
            aria-label={`Datei öffnen: ${name}`}
            title={`Datei öffnen: ${name}`}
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
        aria-label={name ? `PDF: ${name}` : "PDF-Kachel"}
        onPointerDown={(e) => {
          if (aktiv) {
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
        {texQuelle && (
          <span
            className="latex-oeffnen"
            data-fuer={el.id}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label={`LaTeX öffnen: ${basename(texQuelle.datei.pfad)}`}
              onClick={(e) => {
                e.stopPropagation();
                oeffneInDateien(texQuelle.vault, texQuelle.datei.kennung);
                geheZu("dateien");
              }}
            >
              LaTeX öffnen
            </button>
          </span>
        )}
        <div className="brett-pdf-inhalt">
          {lage.art === "da" && (
            <PdfFenster
              key={lage.datei.kennung}
              datei={lage.datei.pfad}
              seite={el.seite ?? 1}
              sprung={sprung}
              lesen={lesen}
              meta={() => explorerApi.meta(vault, kennung)}
              cacheSchluessel={`datei:${vault}:${kennung}`}
              // As in Dateien (8. 12.): marker, pen and notes work on the tile too and land in the same file.
              schreiben={(_d, daten, stand) => explorerApi.pdfSchreiben(vault, kennung, daten, stand)}
              notizenLesen={() => explorerApi.pdfNotizen(vault, kennung)}
              notizSetzen={(_d, s, x, y, t) => explorerApi.pdfNotizSetzen(vault, kennung, s, x, y, t)}
              kennung={lage.datei.kennung}
              cortex={lage.datei.cortex ?? undefined}
              melden={false}
              aussenSkala={kamSkala}
              onFehler={onFehler}
            />
          )}
          {lage.art === "laedt" && <p className="gedaempft brett-pdf-hinweis">PDF wird geladen …</p>}
          {lage.art === "fehlt" && (
            <div className="brett-ausschnitt-ersatz">
              <span className="etikett">{lage.titel}</span>
              <span className="mono gedaempft">{lage.grund}</span>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
