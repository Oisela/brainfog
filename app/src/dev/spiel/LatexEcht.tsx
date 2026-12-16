import { type PointerEvent as ReactPointerEvent, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { BrettStand } from "../../../../typen/BrettStand";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { tauriBrettApi } from "../../brett/api";
import { Miniatur } from "../../brett/kacheln/Whiteboard";
import { tutorBrett } from "../../brett/seite";
import { explorerApi } from "../../explorer/api";
import { LatexArbeitsplatz, type LatexMarke, LatexQuelle } from "../../schreiben/latex/LatexArbeitsplatz";
import { PAKET } from "./kachel-arten";

// DEV: LaTeX over the real whiteboard, in two ways to compare (switch 1·2 on the PDF tile):
// 1. the workplace zooms out of the board's PDF tile and fills the board, the board's edge stays in
//    sight; "Zoom ran" takes the whole window;
// 2. the PDF tile stays a tile: "LaTeX öffnen" unfolds the source on its left, in the board's world.
// The PDF is always the app's own viewer. Source and PDF are the test package's sheet 1 in the test
// file vault; compiler, its messages and the coach's marks are fake.

type Lage = { variante: 1; von: DOMRect; stand: BrettStand | null } | { variante: 2 } | null;
let lage: Lage = null;
let variante: 1 | 2 = 1;
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};
const zu = () => ((lage = null), melde());

export const latexVariante = {
  get: () => variante,
  setze(v: 1 | 2) {
    variante = v;
    lage = null;
    melde();
  },
};

/** Lays its own small board (sheet 1 as an A4 PDF tile), waits for the tile and opens LaTeX on it: no other board needed first. */
export async function legeLatexBrett() {
  const { leeresBrett, legeRaster, paketDateien, A4 } = await import("./kachel-arten");
  const { id } = await leeresBrett("LaTeX (Dev)");
  const datei = await paketDateien();
  await legeRaster(id, 2, 2, { name: "Übungsblatt 1", farbe: "orange", wer: "ich", spalten: 1, kacheln: [{ el: { id: "", wer: "ich", art: "pdf", ziel: datei("blatt-1.pdf"), seite: 1, x: 0, y: 0, b: 0, h: 0 } as never, ...A4 }] });
  for (let i = 0; i < 50 && !document.querySelector(".brett .brett-pdf"); i++) await new Promise((r) => setTimeout(r, 100));
  await oeffneLatexEcht();
}

/** Opens LaTeX on the open whiteboard in the chosen way. */
export async function oeffneLatexEcht() {
  const brett = document.querySelector<HTMLElement>(".brett");
  const kachel = brett?.querySelector<HTMLElement>(".brett-pdf") ?? brett;
  if (!kachel) return;
  if (variante === 2) {
    lage = { variante: 2 };
    return melde();
  }
  const id = tutorBrett.zustand()?.brett;
  const stand = id ? await tauriBrettApi.lesen(id).catch(() => null) : null;
  lage = { variante: 1, von: kachel.getBoundingClientRect(), stand };
  melde();
}

type Projekt = { vault: string; tex: string; pdf: { pfad: string; kennung: string } };

async function ladeProjekt(): Promise<Projekt | null> {
  for (const v of await explorerApi.vaults()) {
    const dateien = (await explorerApi.baum(v.id).catch(() => null))?.dateien ?? [];
    const tex = dateien.find((d) => d.pfad === `${PAKET}/blatt-1.tex`);
    const pdf = dateien.find((d) => d.pfad === `${PAKET}/blatt-1.pdf`);
    if (tex && pdf) return { vault: v.id, tex: await explorerApi.textLesen(v.id, tex.kennung), pdf };
  }
  return null;
}

const MARKEN: LatexMarke[] = [
  { text: "gleichmäßig über ihr Volumen verteilt", hinweis: "Schreib-Coach: „homogen“ sagt dasselbe kürzer.", art: "grammatik" },
  { text: "Wo ist das Feld am größten?", hinweis: "Schreib-Coach: zwei Fragen in einem Punkt, lieber trennen.", art: "grammatik" },
];

/** The fake compiler: auto render on, one warning; compiling takes a moment. */
function useUebersetzer() {
  const [auto, setAuto] = useState(true);
  const [laeuft, setLaeuft] = useState(false);
  const status = laeuft ? "übersetzt gerade …" : "übersetzt vor 1 s · 1 Seite";
  const knoepfe = (
    <>
      <button type="button" aria-pressed={auto} title="Bei jeder Änderung neu übersetzen" onClick={() => setAuto((a) => !a)}>
        Auto-Rendern {auto ? "an" : "aus"}
      </button>
      <button
        type="button"
        disabled={laeuft}
        onClick={() => {
          setLaeuft(true);
          window.setTimeout(() => setLaeuft(false), 900);
        }}>
        Kompilieren
      </button>
    </>
  );
  const fehler = (
    <ul className="latex-fehler" aria-label="Meldungen des Übersetzers">
      <li data-art="warnung">Zeile 21: Overfull \hbox (3.2pt too wide)</li>
    </ul>
  );
  return { status, knoepfe, fehler };
}

export function LatexEcht() {
  const l = useSyncExternalStore(
    (h) => (hoerer.add(h), () => hoerer.delete(h)),
    () => lage,
  );
  const [projekt, setProjekt] = useState<Projekt | null>(null);
  useEffect(() => {
    if (l && !projekt) void ladeProjekt().then(setProjekt);
  }, [l, projekt]);
  // The PDF tile offers "LaTeX öffnen" and the switch 1·2; the tile comes and goes with the board.
  const [, neu] = useState(0);
  useEffect(() => {
    if (l) return;
    const mo = new MutationObserver(() => neu((x) => x + 1));
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [l]);
  const pdf = !l ? document.querySelector(".brett .brett-pdf") : null;
  if (pdf)
    return createPortal(
      <span className="latex-oeffnen" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => void oeffneLatexEcht()}>
          LaTeX öffnen
        </button>
        <span className="auswahl" role="group" aria-label="Weg: 1 über dem Board, 2 neben der Kachel">
          {([1, 2] as const).map((n) => (
            <button key={n} type="button" aria-pressed={variante === n} onClick={() => (latexVariante.setze(n), neu((x) => x + 1))}>
              {n}
            </button>
          ))}
        </span>
      </span>,
      pdf,
    );
  if (!l || !projekt) return null;
  return l.variante === 1 ? <Arbeitsplatz projekt={projekt} von={l.von} stand={l.stand} /> : <Aufgeklappt projekt={projekt} />;
}

function Viewer({ projekt }: { projekt: Projekt }) {
  return (
    <PdfFenster
      datei={projekt.pdf.pfad}
      seite={1}
      lesen={() => explorerApi.lesen(projekt.vault, projekt.pdf.kennung)}
      onFehler={(m) => console.warn("LaTeX-PDF:", m)}
      kennung={projekt.pdf.kennung}
      melden={false}
    />
  );
}

/** Way 1: over the board with its edge in sight; "Zoom ran" takes the whole window. */
function Arbeitsplatz({ projekt, von, stand }: { projekt: Projekt; von: DOMRect; stand: BrettStand | null }) {
  const [quelle, setQuelle] = useState(projekt.tex);
  const [ran, setRan] = useState(false);
  // Pushed aside by its head, so the board below shows; "Zoom ran" brings it back to the middle.
  const [weg, setWeg] = useState({ x: 0, y: 0 });
  const u = useUebersetzer();
  const schiebe = (e: ReactPointerEvent) => {
    const ziel = e.target as Element;
    if (!ziel.closest(".latex-platz-kopf") || ziel.closest("button")) return;
    const start = { x: e.clientX - weg.x, y: e.clientY - weg.y };
    const zieh = (m: PointerEvent) => setWeg({ x: m.clientX - start.x, y: m.clientY - start.y });
    const los = () => (window.removeEventListener("pointermove", zieh), window.removeEventListener("pointerup", los));
    window.addEventListener("pointermove", zieh);
    window.addEventListener("pointerup", los);
  };
  const brett = document.querySelector(".brett")?.getBoundingClientRect();
  if (!brett) return null;
  const rand = ran ? 0 : 48;
  const platz = ran ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } : brett;
  return createPortal(
    <div
      onPointerDown={schiebe}
      style={{ position: "fixed", left: platz.left + rand + weg.x, top: platz.top + rand + weg.y, width: platz.width - 2 * rand, height: platz.height - 2 * rand, zIndex: "var(--z-vollbild)" }}>
      <LatexArbeitsplatz
        titel="blatt-1.tex · Elektrostatik, Übungsblatt 1"
        quelle={quelle}
        aendern={setQuelle}
        vorschau={<Viewer projekt={projekt} />}
        status={u.status}
        von={von}
        zu={zu}
        whiteboard={stand ? <Miniatur stand={stand} /> : undefined}
        einstellungen={
          <>
            {u.knoepfe}
            <button type="button" aria-pressed={ran} onClick={() => (setRan((r) => !r), setWeg({ x: 0, y: 0 }))}>
              {ran ? "Zoom weg" : "Zoom ran"}
            </button>
          </>
        }
        fehler={u.fehler}
        marken={MARKEN}
      />
    </div>,
    document.body,
  );
}

/** Way 2: the source unfolds left of the PDF tile, in the board's world, so it pans and zooms with it. */
function Aufgeklappt({ projekt }: { projekt: Projekt }) {
  const [, setQuelle] = useState(projekt.tex);
  const u = useUebersetzer();
  const kachel = document.querySelector<HTMLElement>(".brett .brett-pdf");
  if (!kachel?.parentElement) return null;
  return createPortal(
    <div
      className="latex-platz latex-aufgeklappt"
      role="region"
      aria-label="LaTeX neben der PDF-Kachel"
      style={{ inset: "auto", left: kachel.offsetLeft - kachel.offsetWidth, top: kachel.offsetTop, width: kachel.offsetWidth, height: kachel.offsetHeight }}>
      <header className="latex-platz-kopf">
        <span className="latex-platz-titel">blatt-1.tex</span>
        <span className="latex-platz-status">{u.status}</span>
        {u.knoepfe}
        <button type="button" onClick={zu}>
          LaTeX zu
        </button>
      </header>
      <div className="latex-links">
        <LatexQuelle quelle={projekt.tex} aendern={setQuelle} marken={MARKEN} />
        {u.fehler}
      </div>
    </div>,
    kachel.parentElement,
  );
}
