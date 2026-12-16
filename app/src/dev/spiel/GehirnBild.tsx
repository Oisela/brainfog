import { useEffect, useRef, useState } from "react";

// DEV: three quiet pictures of the brain for "Gehirn (neu)", switchable 1·2·3 (Alessio 16. 12.: the
// workshop's 3D model is too kitschy). Regions are the cortexes (subjects) in their subject colour as a
// small accent; brightness says how much he can. Only the app's tokens, no glow, no particles.
// shortcut: subjects, amounts and links are fake; the real ones come from gehirnAnsicht (faecher, lernstand).

export type Cortex = { id: string; n: string; farbe: string; stoff: number; kann: number; region: "stirn" | "scheitel" | "schlaefe" | "hinten" | "klein" };
export const CORTEXE: Cortex[] = [
  { id: "el", n: "Elektrostatik", farbe: "var(--x1)", stoff: 0.8, kann: 0.6, region: "stirn" },
  { id: "op", n: "Optik", farbe: "var(--x3)", stoff: 0.5, kann: 0.4, region: "hinten" },
  { id: "qo", n: "Quantenoptik", farbe: "var(--x5)", stoff: 0.6, kann: 0.2, region: "scheitel" },
  { id: "an", n: "Analysis III", farbe: "var(--x2)", stoff: 0.7, kann: 0.5, region: "schlaefe" },
  { id: "me", n: "Mechanik", farbe: "var(--x4)", stoff: 0.4, kann: 0.9, region: "klein" },
];
const VERBINDUNGEN: [string, string][] = [["el", "op"], ["el", "an"], ["op", "qo"], ["qo", "an"], ["me", "el"]];

type Wahl = (id: string) => void;

export function GehirnBild({ onWahl }: { onWahl: Wahl }) {
  const [v, setV] = useState<1 | 2 | 3>(2);
  return (
    <div className="gb">
      <span className="auswahl" role="group" aria-label="Darstellung des Gehirns">
        {(
          [
            [1, "Schlicht 3D"],
            [2, "Flach"],
            [3, "Netz"],
          ] as const
        ).map(([n, name]) => (
          <button key={n} type="button" aria-pressed={v === n} onClick={() => setV(n)}>
            {n} {name}
          </button>
        ))}
      </span>
      {v === 1 ? <Schlicht onWahl={onWahl} /> : v === 2 ? <Flach onWahl={onWahl} /> : <Netz onWahl={onWahl} />}
      <p className="gedaempft klein">Kräftiger = kannst du besser · Klick auf einen Cortex öffnet seine Übersicht</p>
    </div>
  );
}

/* 2 · flat: a side view as a plain outline, the regions as flat areas inside it. */
const UMRISS = "M60 150 C40 100 70 45 140 35 C200 20 270 25 320 55 C370 85 385 140 360 175 C345 200 310 205 290 200 C280 225 250 240 215 232 C190 250 150 248 130 225 C95 228 68 200 60 150 Z";
const KLEIN = "M290 200 C300 225 290 250 260 255 C235 258 222 245 230 232";
const FLAECHEN: Record<Cortex["region"], { d: string; x: number; y: number }> = {
  stirn: { d: "M60 150 C40 100 70 45 140 35 L165 32 L175 140 L62 160 Z", x: 105, y: 105 },
  scheitel: { d: "M165 32 C220 20 270 28 300 45 L265 125 L175 140 Z", x: 225, y: 80 },
  hinten: { d: "M300 45 C360 80 385 140 360 175 C345 200 310 205 290 200 L265 125 Z", x: 320, y: 140 },
  schlaefe: { d: "M62 160 L175 140 L265 125 L290 200 C280 225 250 240 215 232 C190 250 150 248 130 225 C95 228 68 200 62 160 Z", x: 185, y: 195 },
  klein: { d: "M232 236 C250 238 275 222 290 205 C302 228 290 252 262 256 C240 258 226 248 232 236 Z", x: 262, y: 270 },
};

function Flach({ onWahl }: { onWahl: Wahl }) {
  return (
    <svg className="gb-bild" viewBox="20 10 400 270" role="img" aria-label="Gehirn von der Seite, Regionen = Cortexe">
      <defs>
        <clipPath id="gb-umriss">
          <path d={UMRISS} />
          <path d="M232 236 C250 238 275 222 290 205 C302 228 290 252 262 256 C240 258 226 248 232 236 Z" />
        </clipPath>
      </defs>
      <g clipPath="url(#gb-umriss)">
        {CORTEXE.map((c) => (
          <path key={c.id} d={FLAECHEN[c.region].d} className="gb-flaeche" style={{ fill: c.farbe, fillOpacity: 0.12 + 0.4 * c.kann }} onClick={() => onWahl(c.id)}>
            <title>{c.n}</title>
          </path>
        ))}
      </g>
      <path d={UMRISS} className="gb-linie" />
      <path d={KLEIN} className="gb-linie" />
      {CORTEXE.map((c) => (
        <text key={c.id} x={FLAECHEN[c.region].x} y={FLAECHEN[c.region].y} className="gb-name" onClick={() => onWahl(c.id)}>
          {c.n}
        </text>
      ))}
    </svg>
  );
}

/* 3 · net: no brain picture, the cortexes as calm nodes; size = amount of material, strength = can. */
const ORT: Record<string, [number, number]> = { el: [130, 90], op: [300, 80], qo: [330, 200], an: [180, 210], me: [60, 180] };
function Netz({ onWahl }: { onWahl: Wahl }) {
  const nach = Object.fromEntries(CORTEXE.map((c) => [c.id, c]));
  return (
    <svg className="gb-bild" viewBox="0 20 400 240" role="img" aria-label="Cortexe als Netz">
      {VERBINDUNGEN.map(([a, b]) => (
        <line key={a + b} x1={ORT[a][0]} y1={ORT[a][1]} x2={ORT[b][0]} y2={ORT[b][1]} className="gb-linie gb-kante" />
      ))}
      {CORTEXE.map((c) => (
        <g key={c.id} className="gb-knoten" onClick={() => onWahl(c.id)}>
          <circle cx={ORT[c.id][0]} cy={ORT[c.id][1]} r={14 + 22 * c.stoff} style={{ fill: c.farbe, fillOpacity: 0.12 + 0.45 * c.kann, stroke: c.farbe }} />
          <text x={ORT[c.id][0]} y={ORT[c.id][1] + 4} className="gb-name" textAnchor="middle">
            {nach[c.id].n}
          </text>
        </g>
      ))}
    </svg>
  );
}

/* 1 · plain 3D: the same idea as a thin wire model, turning slowly, grey lines, the subject colour only as a dot. */
const LAGE: Record<Cortex["region"], [number, number, number]> = { stirn: [0.8, 0.3, 0.4], scheitel: [0, 0.85, 0.2], hinten: [-0.85, 0.2, 0.3], schlaefe: [0.2, -0.35, 0.85], klein: [-0.6, -0.65, 0.2] };

function Schlicht({ onWahl }: { onWahl: Wahl }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const punkte = useRef<{ id: string; x: number; y: number }[]>([]);
  useEffect(() => {
    const c = ref.current!;
    const g = c.getContext("2d");
    if (!g) return;
    const stil = getComputedStyle(c);
    const linie = stil.getPropertyValue("--rule").trim() || "gray";
    const tinte = stil.getPropertyValue("--muted").trim() || "gray";
    const farbe = (v: string) => stil.getPropertyValue(v.slice(4, -1)).trim();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0.6;
    let lauf = 0;
    const zeichne = () => {
      const B = c.width, H = c.height, s = Math.min(B, H) * 0.36;
      g.clearRect(0, 0, B, H);
      const p = (x: number, y: number, z: number): [number, number, number] => {
        const xr = x * Math.cos(w) - z * Math.sin(w), zr = x * Math.sin(w) + z * Math.cos(w);
        // Longer than high and flatter at the bottom: a brain's proportions, not a globe's.
        return [B / 2 + xr * s * 1.45, H / 2 - (y < 0 ? y * 0.6 : y) * s * 0.85, zr];
      };
      g.lineWidth = 1;
      // Rings of latitude and longitude of a flattened ellipsoid: the brain's shape, nothing more.
      for (let i = -3; i <= 3; i++) {
        g.beginPath();
        for (let t = 0; t <= 64; t++) {
          const a = (t / 64) * 2 * Math.PI, r = Math.cos((i / 4) * (Math.PI / 2)) * (1 + 0.05 * Math.sin(5 * a));
          const [X, Y] = p(r * Math.cos(a), Math.sin((i / 4) * (Math.PI / 2)), r * Math.sin(a) * 0.8);
          t ? g.lineTo(X, Y) : g.moveTo(X, Y);
        }
        g.strokeStyle = linie;
        g.stroke();
      }
      for (let k = 0; k < 8; k++) {
        g.beginPath();
        for (let t = 0; t <= 48; t++) {
          const b = (t / 48) * Math.PI - Math.PI / 2, a = (k / 8) * Math.PI;
          const [X, Y] = p(Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a) * 0.8);
          t ? g.lineTo(X, Y) : g.moveTo(X, Y);
        }
        g.stroke();
      }
      punkte.current = [];
      g.font = `${Math.round(s / 8)}px sans-serif`;
      for (const cx of CORTEXE) {
        const [X, Y, Z] = p(...LAGE[cx.region]);
        const vorne = Z > -0.2;
        g.globalAlpha = vorne ? 0.35 + 0.65 * cx.kann : 0.2;
        g.fillStyle = farbe(cx.farbe);
        g.beginPath();
        g.arc(X, Y, 4 + 6 * cx.stoff, 0, 2 * Math.PI);
        g.fill();
        g.globalAlpha = 1;
        if (vorne) {
          g.fillStyle = tinte;
          g.fillText(cx.n, X + 10, Y + 4);
        }
        punkte.current.push({ id: cx.id, x: X, y: Y });
      }
      if (!still) {
        w += 0.002;
        lauf = requestAnimationFrame(zeichne);
      }
    };
    zeichne();
    return () => cancelAnimationFrame(lauf);
  }, []);
  return (
    <canvas
      ref={ref}
      className="gb-bild"
      width={760}
      height={420}
      aria-label="Gehirn als ruhiges Drahtmodell"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * 760, y = ((e.clientY - r.top) / r.height) * 420;
        const nah = punkte.current.find((q) => Math.hypot(q.x - x, q.y - y) < 18);
        if (nah) onWahl(nah.id);
      }}
    />
  );
}
