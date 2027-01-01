import { useEffect, useRef, useState, type PointerEvent } from "react";
import { freigebenCanvas } from "../bild/speicher";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./liveblick.css";

type Papier = "blanko" | "karo" | "liniert";
interface Strich {
  farbe: string;
  radierer: boolean;
  punkte: [number, number][];
}

function papiereFuer(sprache: AppSprache): { art: Papier; name: string }[] {
  return [
    { art: "blanko", name: uebersetze(sprache, "Blanko", "Blank") },
    { art: "karo", name: uebersetze(sprache, "Karo", "Grid") },
    { art: "liniert", name: uebersetze(sprache, "Liniert", "Lined") },
  ];
}
// `druck`: the light-theme value, for the frame the core diffs against a white page; in the
// dark theme the tokens are light and would vanish there.
const FARBEN_BASIS = [
  { token: "--ink", de: "Tinte", en: "Ink", druck: "#1a1d23" },
  { token: "--x1", de: "Blau", en: "Blue", druck: "#3d5a80" },
  { token: "--bad", de: "Rot", en: "Red", druck: "#a3402f" },
  { token: "--accent", de: "Grün", en: "Green", druck: "#4a5d4e" },
] as const;
const DRUCK = Object.fromEntries(FARBEN_BASIS.map((f) => [f.token, f.druck]));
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
  const [sprache] = useAppSprache();
  const flaeche = useRef<HTMLCanvasElement>(null);
  const [striche, setStriche] = useState<Strich[]>([]);
  const [papier, setPapier] = useState<Papier>("blanko");
  const [farbe, setFarbe] = useState<string>(FARBEN_BASIS[0].token);
  const [radierer, setRadierer] = useState(false);
  const aktiv = useRef<Strich | null>(null);
  const melden = useRef(false);

  function zeichnen(alle: Strich[], c = flaeche.current, druck = false) {
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, BREITE, HOEHE);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of alle) {
      // The eraser cuts holes, so the paper pattern behind the canvas shows through again.
      ctx.globalCompositeOperation = s.radierer ? "destination-out" : "source-over";
      ctx.strokeStyle = druck ? DRUCK[s.farbe] : token(c, s.farbe);
      ctx.lineWidth = s.radierer ? 24 : 3;
      ctx.beginPath();
      s.punkte.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      // A single tap (an i-dot) needs a segment, else the round cap draws nothing.
      if (s.punkte.length === 1) ctx.lineTo(...s.punkte[0]);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  // The frame leaves the grid out and is a white page with light-theme ink whatever the theme:
  // the core diffs the first look against plain white. Ink is drawn on its own layer first, so
  // the eraser cuts holes in the ink and not in the white.
  function bild(): string {
    const leinwand = () => Object.assign(document.createElement("canvas"), { width: BREITE, height: HOEHE });
    const tinte = leinwand();
    const ziel = leinwand();
    try {
      zeichnen(striche, tinte, true);
      const ctx = ziel.getContext("2d");
      if (!ctx) return flaeche.current?.toDataURL?.("image/png") ?? "";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, BREITE, HOEHE);
      ctx.drawImage(tinte, 0, 0);
      return ziel.toDataURL("image/png");
    } finally {
      freigebenCanvas(tinte);
      freigebenCanvas(ziel);
    }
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
    <section className="schreibblatt" aria-label={uebersetze(sprache, "Schreibblatt", "Writing pad")}>
      <div className="schreibblatt-werkzeuge">
        <div className="auswahl" role="group" aria-label={uebersetze(sprache, "Papier", "Paper")}>
          {papiereFuer(sprache).map((p) => (
            <button key={p.art} type="button" aria-pressed={papier === p.art} onClick={() => setPapier(p.art)}>
              {p.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label={uebersetze(sprache, "Stift", "Pen")}
          aria-pressed={!radierer}
          onClick={() => setRadierer(false)}
        >
          <SymbolBild name="stift" />
        </button>
        <div className="schreibblatt-farben" role="group" aria-label={uebersetze(sprache, "Farbe", "Color")}>
          {FARBEN_BASIS.map((f) => (
            <button
              key={f.token}
              type="button"
              aria-label={uebersetze(sprache, f.de, f.en)}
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
        <button
          type="button"
          aria-label={uebersetze(sprache, "Radierer", "Eraser")}
          aria-pressed={radierer}
          onClick={() => setRadierer(true)}
        >
          <SymbolBild name="radierer" />
        </button>
        <button
          type="button"
          aria-label={uebersetze(sprache, "Rückgängig", "Undo")}
          disabled={striche.length === 0}
          onClick={() => aendern(striche.slice(0, -1))}
        >
          <SymbolBild name="zurueck" />
        </button>
        <button type="button" disabled={striche.length === 0} onClick={() => aendern([])}>
          <SymbolBild name="plus" /> {uebersetze(sprache, "Neue Seite", "New page")}
        </button>
        {onExport && (
          <button type="button" onClick={() => onExport(bild())}>
            {uebersetze(sprache, "Als Bild speichern", "Save as image")}
          </button>
        )}
      </div>
      <div className="schreibblatt-papier" data-papier={papier}>
        <canvas
          ref={flaeche}
          width={BREITE}
          height={HOEHE}
          aria-label={uebersetze(sprache, "Zeichenfläche", "Drawing canvas")}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            aktiv.current = { farbe, radierer, punkte: [punkt(e)] };
          }}
          onPointerMove={(e) => {
            if (!aktiv.current) return;
            aktiv.current.punkte.push(punkt(e));
            zeichnen([...striche, aktiv.current]);
          }}
          onPointerCancel={() => {
            // Palm rejection or focus loss mid-stroke: drop the stroke, else the next move continues it.
            aktiv.current = null;
            zeichnen(striche);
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
