import { type PointerEvent as ReactPointerEvent, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { BrettStand } from "../../../../typen/BrettStand";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { tauriBrettApi } from "../../brett/api";
import { Miniatur } from "../../brett/kacheln/Whiteboard";
import { tutorBrett } from "../../brett/seite";
import { explorerApi } from "../../explorer/api";
import { Markdown } from "../../markdown/Markdown";
import { LatexArbeitsplatz, type LatexMarke, type LatexProjektDatei, LatexQuelle } from "../../schreiben/latex/LatexArbeitsplatz";
import { PAKET } from "./kachel-arten";

// DEV: Overleaf-style LaTeX workplace over the real whiteboard, in two ways to compare (switch 1·2 on the PDF tile):
// 1. Overleaf workplace (project files & folders + CodeMirror editor with `\` autocompletion + real PDF viewer);
// 2. Source unfolded directly left of the PDF tile in the board's world.
// Always opens cleanly with a full multi-file project fallback even if the test vault lacks `blatt-1.tex`.

type Lage = { variante: 1; von: DOMRect | null; stand: BrettStand | null } | { variante: 2 } | null;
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

const BEISPIEL_DATEIEN: readonly LatexProjektDatei[] = [
  {
    pfad: "main.tex",
    inhalt: `\\documentclass[11pt,a4paper]{article}
\\usepackage[utf8]{inputenc}
\\usepackage{amsmath,amssymb}

\\title{Elektrostatik -- Übungsblatt 1}
\\author{Alessio}
\\begin{document}
\\maketitle

\\section{Homogen geladene Vollkugel}
Eine Kugel vom Radius $R$ trägt die Ladung $Q$, gleichmäßig über ihr Volumen verteilt.
\\input{kapitel/01-gauss}
\\input{kapitel/02-vollkugel}

\\end{document}
`,
  },
  {
    pfad: "kapitel/01-gauss.tex",
    inhalt: `% Gaußsches Gesetz (Hauptskript T3, S. 42)
\\subsection{Ansatz über Symmetrie}
Wir wählen eine konzentrische Kugelfläche mit Radius $r$:
\\begin{align}
  \\oint_{\\partial V} \\vec{E} \\cdot \\mathrm{d}\\vec{A} &= \\frac{Q_{\\text{ein}}}{\\varepsilon_0} \\\\
  E(r) \\cdot 4\\pi r^2 &= \\frac{Q_{\\text{ein}}}{\\varepsilon_0}
\\end{align}
Wo ist das Feld am größten? Und wie verhält sich $\\varphi(r)$ am Rand?
`,
  },
  {
    pfad: "kapitel/02-vollkugel.tex",
    inhalt: `\\subsection{Feld im Inneren ($r < R$)}
Im Inneren wächst die eingeschlossene Ladung mit dem Volumen:
\\begin{equation}
  Q_{\\text{ein}} = Q \\frac{r^3}{R^3}
  \\quad \\Rightarrow \\quad
  E(r) = \\frac{Q\\,r}{4\\pi\\varepsilon_0 R^3}
\\end{equation}
`,
  },
  {
    pfad: "anhang/formeln.bib",
    inhalt: `@book{jackson,
  author = {J. D. Jackson},
  title  = {Klassische Elektrodynamik},
  year   = {2014}
}
`,
  },
];

/** Lays its own small board (sheet 1 as an A4 PDF tile), waits for the tile and opens LaTeX on it. */
export async function legeLatexBrett() {
  const { leeresBrett, legeRaster, paketDateien, A4 } = await import("./kachel-arten");
  const { id } = await leeresBrett("LaTeX (Dev)");
  const datei = await paketDateien();
  const pdfId = datei("blatt-1.pdf");
  if (pdfId) {
    await legeRaster(id, 2, 2, {
      name: "Übungsblatt 1",
      farbe: "orange",
      wer: "ich",
      spalten: 1,
      kacheln: [{ el: { id: "", wer: "ich", art: "pdf", ziel: pdfId, seite: 1, x: 0, y: 0, b: 0, h: 0 } as never, ...A4 }],
    });
    for (let i = 0; i < 20 && !document.querySelector(".brett .brett-pdf"); i++) await new Promise((r) => setTimeout(r, 80));
  }
  await oeffneLatexEcht();
}

/** Opens LaTeX on the open whiteboard in the chosen way (never silently fails!). */
export async function oeffneLatexEcht() {
  const brett = document.querySelector<HTMLElement>(".brett");
  const kachel = brett?.querySelector<HTMLElement>(".brett-pdf") ?? brett;
  if (variante === 2 && kachel?.classList.contains("brett-pdf")) {
    lage = { variante: 2 };
    return melde();
  }
  const id = tutorBrett.zustand()?.brett;
  const stand = id ? await tauriBrettApi.lesen(id).catch(() => null) : null;
  lage = { variante: 1, von: kachel ? kachel.getBoundingClientRect() : null, stand };
  melde();
}

type Projekt = {
  vault?: string;
  dateien: LatexProjektDatei[];
  pdf?: { pfad: string; kennung: string };
};

async function ladeProjekt(): Promise<Projekt> {
  try {
    for (const v of await explorerApi.vaults()) {
      const dateien = (await explorerApi.baum(v.id).catch(() => null))?.dateien ?? [];
      const tex = dateien.find((d) => d.pfad === `${PAKET}/blatt-1.tex`) ?? dateien.find((d) => /\.tex$/i.test(d.pfad));
      const pdf = dateien.find((d) => d.pfad === `${PAKET}/blatt-1.pdf`) ?? dateien.find((d) => /\.pdf$/i.test(d.pfad));
      if (tex || pdf) {
        const texText = tex ? await explorerApi.textLesen(v.id, tex.kennung).catch(() => null) : null;
        const projektDateien: LatexProjektDatei[] = texText
          ? [{ pfad: tex!.pfad.split("/").pop()!, inhalt: texText }, ...BEISPIEL_DATEIEN.slice(1)]
          : [...BEISPIEL_DATEIEN];
        return { vault: v.id, dateien: projektDateien, pdf: pdf ? { pfad: pdf.pfad, kennung: pdf.kennung } : undefined };
      }
    }
  } catch {
    // Fallback below works even outside Tauri or without a PDF in the active vault.
  }
  return { dateien: [...BEISPIEL_DATEIEN] };
}

const MARKEN: LatexMarke[] = [
  { text: "gleichmäßig über ihr Volumen verteilt", hinweis: "Schreib-Coach: „homogen“ sagt dasselbe kürzer.", art: "grammatik" },
  { text: "Wo ist das Feld am größten?", hinweis: "Schreib-Coach: zwei Fragen in einem Punkt, lieber trennen.", art: "grammatik" },
];

/** The compiler bar: auto render on, one warning + "Fehler an Tutor senden". */
function useUebersetzer() {
  const [auto, setAuto] = useState(true);
  const [laeuft, setLaeuft] = useState(false);
  const [gesendet, setGesendet] = useState(false);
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
          window.setTimeout(() => setLaeuft(false), 700);
        }}>
        Kompilieren
      </button>
    </>
  );
  const fehler = (
    <ul className="latex-fehler" aria-label="Meldungen des Übersetzers">
      <li data-art="warnung">
        <span>Zeile 21: Overfull \hbox (3.2pt too wide)</span>
        <button type="button" className="latex-fehler-btn" onClick={() => setGesendet(true)}>
          {gesendet ? "An Tutor gesendet ✓" : "Fehler an Tutor senden"}
        </button>
      </li>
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
  // The PDF tile offers "LaTeX öffnen" and the switch 1·2; ONLY re-render when the target DOM node actually changes (prevents MutationObserver storms!).
  const [pdf, setPdf] = useState<Element | null>(null);
  const [, neu] = useState(0);
  useEffect(() => {
    if (l) {
      setPdf(null);
      return;
    }
    let t = 0;
    const pruefe = () => {
      const gefunden = document.querySelector(".brett .brett-pdf");
      setPdf((alt) => (alt === gefunden ? alt : gefunden));
    };
    pruefe();
    const mo = new MutationObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(pruefe, 120);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      window.clearTimeout(t);
      mo.disconnect();
    };
  }, [l]);
  if (!l && pdf && pdf.isConnected)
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

function Viewer({ projekt, quelle }: { projekt: Projekt; quelle: string }) {
  if (projekt.vault && projekt.pdf) {
    return (
      <PdfFenster
        datei={projekt.pdf.pfad}
        seite={1}
        lesen={() => explorerApi.lesen(projekt.vault!, projekt.pdf!.kennung)}
        onFehler={(m) => console.warn("LaTeX-PDF:", m)}
        kennung={projekt.pdf.kennung}
        melden={false}
      />
    );
  }
  return (
    <div className="latex-a4-vorschau">
      <div className="latex-a4-seite">
        <h3>Elektrostatik — Übungsblatt 1 (PDF-Vorschau)</h3>
        <Markdown text={"**1. Homogen geladene Vollkugel**\n\n$$\\oint_{\\partial V} \\vec E \\cdot \\mathrm{d}\\vec A = \\frac{Q_{\\text{ein}}}{\\varepsilon_0}$$\n\n$$E(r) = \\frac{Q\\,r}{4\\pi\\varepsilon_0 R^3} \\quad (r < R)$$"} />
        <p className="gedaempft klein">Quelltext-Länge: {quelle.length} Zeichen · SyncTeX aktiv</p>
      </div>
    </div>
  );
}

/** Way 1: Overleaf-style workplace with files/folders + CodeMirror autocompletion + PDF viewer. */
function Arbeitsplatz({ projekt, von, stand }: { projekt: Projekt; von: DOMRect | null; stand: BrettStand | null }) {
  const [dateien, setDateien] = useState<LatexProjektDatei[]>(projekt.dateien);
  const [aktiveDatei, setAktiveDatei] = useState<string>(projekt.dateien[0]?.pfad ?? "main.tex");
  const [ran, setRan] = useState(false);
  const [weg, setWeg] = useState({ x: 0, y: 0 });
  const u = useUebersetzer();
  const aktuell = dateien.find((d) => d.pfad === aktiveDatei) ?? dateien[0];

  const aendereDatei = (text: string) => {
    setDateien((alt) => alt.map((d) => (d.pfad === aktuell.pfad ? { ...d, inhalt: text } : d)));
  };
  const neueDatei = (pfad: string) => {
    const sauber = /\.(tex|bib|sty)$/i.test(pfad) ? pfad : `${pfad}.tex`;
    if (dateien.some((d) => d.pfad === sauber)) {
      setAktiveDatei(sauber);
      return;
    }
    setDateien((alt) => [...alt, { pfad: sauber, inhalt: `% ${sauber}\n\\subsection{Neuer Abschnitt}\n\n` }]);
    setAktiveDatei(sauber);
  };

  const schiebe = (e: ReactPointerEvent) => {
    const ziel = e.target as Element;
    if (!ziel.closest(".latex-platz-kopf") || ziel.closest("button") || ran) return;
    const start = { x: e.clientX - weg.x, y: e.clientY - weg.y };
    const zieh = (m: PointerEvent) => setWeg({ x: m.clientX - start.x, y: m.clientY - start.y });
    const los = () => (window.removeEventListener("pointermove", zieh), window.removeEventListener("pointerup", los));
    window.addEventListener("pointermove", zieh);
    window.addEventListener("pointerup", los);
  };

  const zielContainer = document.querySelector<HTMLElement>(".hauptbereich") ?? document.body;
  const rand = ran ? 0 : 28;
  return createPortal(
    <div
      onPointerDown={schiebe}
      className="latex-huelle"
      style={{
        position: "absolute",
        left: rand + weg.x,
        top: rand + weg.y,
        width: `calc(100% - ${2 * rand}px)`,
        height: `calc(100% - ${2 * rand}px)`,
        zIndex: "var(--z-vollbild)",
      }}
    >
      <LatexArbeitsplatz
        titel={`${aktuell.pfad} · Elektrostatik`}
        quelle={aktuell.inhalt}
        aendern={aendereDatei}
        dateien={dateien}
        aktiveDatei={aktuell.pfad}
        onDateiWaehlen={setAktiveDatei}
        onDateiNeu={neueDatei}
        vorschau={<Viewer projekt={projekt} quelle={aktuell.inhalt} />}
        status={u.status}
        von={von}
        zu={zu}
        whiteboard={stand ? <Miniatur stand={stand} /> : undefined}
        einstellungen={
          <>
            {u.knoepfe}
            <button type="button" aria-pressed={ran} onClick={() => (setRan((r) => !r), setWeg({ x: 0, y: 0 }))}>
              {ran ? "Kleiner" : "Vollbild"}
            </button>
          </>
        }
        fehler={u.fehler}
        marken={MARKEN}
      />
    </div>,
    zielContainer,
  );
}

/** Way 2: the source unfolds left of the PDF tile, in the board's world, so it pans and zooms with it. */
function Aufgeklappt({ projekt }: { projekt: Projekt }) {
  const [quelle, setQuelle] = useState(projekt.dateien[0]?.inhalt ?? "");
  const u = useUebersetzer();
  const kachel = document.querySelector<HTMLElement>(".brett .brett-pdf");
  if (!kachel?.parentElement) return null;
  return createPortal(
    <div
      className="latex-platz latex-aufgeklappt"
      role="region"
      aria-label="LaTeX neben der PDF-Kachel"
      onPointerDown={(e) => e.stopPropagation()}
      style={{ inset: "auto", left: kachel.offsetLeft - kachel.offsetWidth, top: kachel.offsetTop, width: kachel.offsetWidth, height: kachel.offsetHeight }}
    >
      <header className="latex-platz-kopf">
        <span className="latex-platz-titel">{projekt.dateien[0]?.pfad ?? "blatt-1.tex"}</span>
        <span className="latex-platz-status">{u.status}</span>
        {u.knoepfe}
        <button type="button" onClick={zu}>
          LaTeX zu
        </button>
      </header>
      <div className="latex-links">
        <LatexQuelle quelle={quelle} aendern={setQuelle} marken={MARKEN} />
        {u.fehler}
      </div>
    </div>,
    kachel.parentElement,
  );
}
