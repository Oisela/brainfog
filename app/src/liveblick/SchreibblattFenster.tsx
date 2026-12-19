import { useEffect, useRef, useState, type PointerEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
import "./liveblick.css";

type Papier = "blanko" | "karo" | "liniert";
interface Strich {
  farbe: string;
  radierer: boolean;
  punkte: [number, number][];
}

const PAPIERE: { art: Papier; name: string }[] = [
  { art: "blanko", name: "Blanko" },
  { art: "karo", name: "Karo" },
  { art: "liniert", name: "Liniert" },
];
const FARBEN = [
  { token: "--ink", name: "Tinte" },
  { token: "--x1", name: "Blau" },
  { token: "--bad", name: "Rot" },
  { token: "--accent", name: "Grün" },
];
// A4 portrait at a size the core never has to scale much (it caps at 1568 px).
const BREITE = 1000;
const HOEHE = 1414;

interface Props {
  /** Every finished stroke hands the page over as a PNG data URL (white page, ink only). */
  onFrame: (pngUrl: string) => void;
  /** „Als Bild speichern“: the caller saves the PNG data URL. */
  onExport?: (pngUrl: string) => void;
}

const token = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim();

/** The slim Brainfog writing sheet: pen, four colours, eraser, undo, new page, hand-over as a frame. */
export function SchreibblattFenster({ onFrame, onExport }: Props) {
  const flaeche = useRef<HTMLCanvasElement>(null);
  const [striche, setStriche] = useState<Strich[]>([]);
  const [papier, setPapier] = useState<Papier>("blanko");
  const [farbe, setFarbe] = useState(FARBEN[0].token);
  const [radierer, setRadierer] = useState(false);
  const aktiv = useRef<Strich | null>(null);
  const melden = useRef(false);

  function zeichnen(alle: Strich[]) {
    const c = flaeche.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, BREITE, HOEHE);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of alle) {
      // The eraser cuts holes, so the paper pattern behind the canvas shows through again.
      ctx.globalCompositeOperation = s.radierer ? "destination-out" : "source-over";
      ctx.strokeStyle = token(c, s.farbe);
      ctx.lineWidth = s.radierer ? 24 : 3;
      ctx.beginPath();
      s.punkte.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  // The frame leaves the grid out: the core diffs against a plain page.
  function bild(): string {
    const c = flaeche.current!;
    const ziel = document.createElement("canvas");
    ziel.width = BREITE;
    ziel.height = HOEHE;
    const ctx = ziel.getContext("2d");
    if (!ctx) return c.toDataURL?.("image/png") ?? "";
    ctx.fillStyle = token(c, "--sheet");
    ctx.fillRect(0, 0, BREITE, HOEHE);
    ctx.drawImage(c, 0, 0);
    return ziel.toDataURL("image/png");
  }

  useEffect(() => {
    zeichnen(striche);
    if (melden.current) {
      melden.current = false;
      onFrame(bild());
    }
  }, [striche]);

  function punkt(e: PointerEvent<HTMLCanvasElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * BREITE) / (r.width || BREITE), ((e.clientY - r.top) * HOEHE) / (r.height || HOEHE)];
  }

  function aendern(neu: Strich[]) {
    melden.current = true;
    setStriche(neu);
  }

  return (
    <section className="schreibblatt" aria-label="Schreibblatt">
      <div className="schreibblatt-werkzeuge">
        <div className="auswahl" role="group" aria-label="Papier">
          {PAPIERE.map((p) => (
            <button key={p.art} type="button" aria-pressed={papier === p.art} onClick={() => setPapier(p.art)}>
              {p.name}
            </button>
          ))}
        </div>
        <button type="button" aria-label="Stift" aria-pressed={!radierer} onClick={() => setRadierer(false)}>
          <SymbolBild name="stift" />
        </button>
        <div className="schreibblatt-farben" role="group" aria-label="Farbe">
          {FARBEN.map((f) => (
            <button
              key={f.token}
              type="button"
              aria-label={f.name}
              aria-pressed={!radierer && farbe === f.token}
              onClick={() => {
                setFarbe(f.token);
                setRadierer(false);
              }}
            >
              <span className="schreibblatt-tupfen" style={{ background: `var(${f.token})` }} />
            </button>
          ))}
        </div>
        <button type="button" aria-label="Radierer" aria-pressed={radierer} onClick={() => setRadierer(true)}>
          <SymbolBild name="radierer" />
        </button>
        <button type="button" aria-label="Rückgängig" disabled={striche.length === 0} onClick={() => aendern(striche.slice(0, -1))}>
          <SymbolBild name="zurueck" />
        </button>
        <button type="button" disabled={striche.length === 0} onClick={() => aendern([])}>
          <SymbolBild name="plus" /> Neue Seite
        </button>
        {onExport && (
          <button type="button" onClick={() => onExport(bild())}>
            Als Bild speichern
          </button>
        )}
      </div>
      <div className="schreibblatt-papier" data-papier={papier}>
        <canvas
          ref={flaeche}
          width={BREITE}
          height={HOEHE}
          aria-label="Zeichenfläche"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            aktiv.current = { farbe, radierer, punkte: [punkt(e)] };
          }}
          onPointerMove={(e) => {
            if (!aktiv.current) return;
            aktiv.current.punkte.push(punkt(e));
            zeichnen([...striche, aktiv.current]);
          }}
          onPointerUp={() => {
            if (!aktiv.current) return;
            const s = aktiv.current;
            aktiv.current = null;
            aendern([...striche, s]);
          }}
        />
      </div>
    </section>
  );
}
