import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { freigebenCanvas } from "../bild/speicher";
import {
  abonniereHandballen,
  extractWorldPoints,
  handballenStand,
  isStylusEraser,
  meldeStiftEnde,
  meldeStiftErkannt,
  meldeStiftKontakt,
  nurStiftTooltip,
  pressureWidth,
  setzeNurStift,
  shouldIgnoreDrawingPointer,
  type StiftPunkt,
} from "../brett/stift/eingabe";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./liveblick.css";

type Papier = "blanko" | "karo" | "liniert";
interface Strich {
  farbe: string;
  radierer: boolean;
  zeigerArt: string;
  punkte: StiftPunkt[];
}

interface AktiverStrich {
  zeiger: number;
  zeigerArt: string;
  temporaerRadierer: boolean;
  strich: Strich;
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
const STIFT_BREITE = 3;
const RADIERER_BREITE = 24;

interface Props {
  /** Every finished stroke hands the page over as a PNG data URL (white page, ink only). */
  onFrame: (pngUrl: string) => void;
  /** „Als Bild speichern“: the caller saves the PNG data URL. */
  onExport?: (pngUrl: string) => void;
}

const token = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim();

function koordinate(r: DOMRect, cx: number, cy: number): [number, number] {
  return [((cx - r.left) * BREITE) / (r.width || BREITE), ((cy - r.top) * HOEHE) / (r.height || HOEHE)];
}

/** The slim Brainfog writing sheet: pen, four colours, eraser, undo, new page, hand-over as a frame. */
export function SchreibblattFenster({ onFrame, onExport }: Props) {
  const [sprache] = useAppSprache();
  const handballen = useSyncExternalStore(abonniereHandballen, handballenStand, handballenStand);
  const flaeche = useRef<HTMLCanvasElement>(null);
  const [striche, setStriche] = useState<Strich[]>([]);
  const [papier, setPapier] = useState<Papier>("blanko");
  const [farbe, setFarbe] = useState<string>(FARBEN_BASIS[0].token);
  const [radierer, setRadierer] = useState(false);
  const [tempRadierer, setTempRadierer] = useState(false);
  const aktiv = useRef<AktiverStrich | null>(null);
  const stiftKontakt = useRef(false);
  const melden = useRef(false);
  const effektiverRadierer = radierer || tempRadierer;

  useEffect(
    () => () => {
      if (stiftKontakt.current) {
        stiftKontakt.current = false;
        meldeStiftEnde();
      }
    },
    [],
  );

  function zeichnen(alle: Strich[], c = flaeche.current, druck = false) {
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, BREITE, HOEHE);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of alle) {
      if (s.punkte.length === 0) continue;
      // The eraser cuts holes, so the paper pattern behind the canvas shows through again.
      ctx.globalCompositeOperation = s.radierer ? "destination-out" : "source-over";
      ctx.strokeStyle = druck ? DRUCK[s.farbe] : token(c, s.farbe);
      const mitDruck = !s.radierer && s.zeigerArt === "pen" && s.punkte.some((p) => p.pressure !== 0.5);
      if (mitDruck && s.punkte.length > 1) {
        for (let i = 1; i < s.punkte.length; i++) {
          const a = s.punkte[i - 1];
          const b = s.punkte[i];
          ctx.lineWidth = pressureWidth((a.pressure + b.pressure) / 2, "pen", STIFT_BREITE);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        continue;
      }
      ctx.lineWidth = s.radierer
        ? RADIERER_BREITE
        : mitDruck
          ? pressureWidth(s.punkte[0].pressure, "pen", STIFT_BREITE)
          : STIFT_BREITE;
      ctx.beginPath();
      s.punkte.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      // A single tap (an i-dot) needs a segment, else the round cap draws nothing.
      if (s.punkte.length === 1) ctx.lineTo(s.punkte[0].x, s.punkte[0].y);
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

  function aendern(neu: Strich[]) {
    melden.current = true;
    setStriche(neu);
  }

  function beimRunter(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "pen") {
      stiftKontakt.current = true;
      meldeStiftKontakt();
      // A palm often lands before the pen: drop its stroke so it neither blocks the pen nor gets committed.
      if (aktiv.current?.zeigerArt === "touch") {
        aktiv.current = null;
        zeichnen(striche);
      }
    }
    if (shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) {
      e.preventDefault();
      return;
    }
    const tempRadier = isStylusEraser(e);
    if (!tempRadier && e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const box = e.currentTarget.getBoundingClientRect();
    const punkte = extractWorldPoints(e.nativeEvent ?? e, (cx, cy) => koordinate(box, cx, cy));
    aktiv.current = {
      zeiger: e.pointerId,
      zeigerArt: e.pointerType || "mouse",
      temporaerRadierer: tempRadier,
      strich: { farbe, radierer: radierer || tempRadier, zeigerArt: e.pointerType || "mouse", punkte },
    };
    if (tempRadier) setTempRadierer(true);
  }

  function beimBewegen(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "pen") {
      if ((e.buttons ?? 0) !== 0) {
        stiftKontakt.current = true;
        meldeStiftKontakt();
      } else {
        if (stiftKontakt.current) {
          stiftKontakt.current = false;
          meldeStiftEnde();
        }
        meldeStiftErkannt();
      }
    }
    if (shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) {
      e.preventDefault();
      return;
    }
    if (!aktiv.current || aktiv.current.zeiger !== e.pointerId) {
      if (e.pointerType === "pen") setTempRadierer(isStylusEraser(e));
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    const punkte = extractWorldPoints(e.nativeEvent ?? e, (cx, cy) => koordinate(box, cx, cy));
    aktiv.current.strich.punkte.push(...punkte);
    zeichnen([...striche, aktiv.current.strich]);
  }

  function beimAbbruch(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "pen") {
      stiftKontakt.current = false;
      meldeStiftEnde();
    }
    if (aktiv.current && aktiv.current.zeiger === e.pointerId) {
      // Palm rejection or focus loss mid-stroke: drop the stroke, else the next move continues it.
      if (aktiv.current.temporaerRadierer) setTempRadierer(false);
      aktiv.current = null;
      zeichnen(striche);
    }
  }

  function beimLos(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "pen") {
      stiftKontakt.current = false;
      meldeStiftEnde();
    }
    if (shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) {
      e.preventDefault();
      if (aktiv.current?.zeiger === e.pointerId) {
        aktiv.current = null;
        zeichnen(striche);
      }
      return;
    }
    if (!aktiv.current || aktiv.current.zeiger !== e.pointerId) return;
    const { strich: s, temporaerRadierer } = aktiv.current;
    aktiv.current = null;
    if (temporaerRadierer) setTempRadierer(false);
    aendern([...striche, s]);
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
          aria-pressed={!effektiverRadierer}
          onClick={() => {
            setTempRadierer(false);
            setRadierer(false);
          }}
        >
          <SymbolBild name="stift" />
        </button>
        <div className="schreibblatt-farben" role="group" aria-label={uebersetze(sprache, "Farbe", "Color")}>
          {FARBEN_BASIS.map((f) => (
            <button
              key={f.token}
              type="button"
              aria-label={uebersetze(sprache, f.de, f.en)}
              aria-pressed={!effektiverRadierer && farbe === f.token}
              onClick={() => {
                setFarbe(f.token);
                setTempRadierer(false);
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
          aria-pressed={effektiverRadierer}
          onClick={() => {
            setTempRadierer(false);
            setRadierer(true);
          }}
        >
          <SymbolBild name="radierer" />
        </button>
        <button
          type="button"
          aria-pressed={handballen.nurStift}
          title={nurStiftTooltip(handballen, sprache)}
          onClick={() => setzeNurStift(!handballen.nurStift)}
        >
          {uebersetze(sprache, "Nur Stift", "Stylus only")}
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
          style={{ touchAction: "none" }}
          aria-label={uebersetze(sprache, "Zeichenfläche", "Drawing canvas")}
          onContextMenu={(e) => {
            if (tempRadierer || aktiv.current?.temporaerRadierer) e.preventDefault();
          }}
          onPointerDown={beimRunter}
          onPointerMove={beimBewegen}
          onPointerCancel={beimAbbruch}
          onPointerUp={beimLos}
        />
      </div>
    </section>
  );
}
