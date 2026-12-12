/**
 * Organic botanical plant that grows smoothly across the break (`fortschritt`: 0 -> 1):
 * minimalist ceramic pot -> tender sprout -> curving stem & side shoots -> layered veined leaves
 * -> unfolding blossom at the crown, with one petal gently drifting down near the end.
 */

function glatt(p: number, von: number, bis: number): number {
  const t = Math.max(0, Math.min(1, (p - von) / (bis - von)));
  return t * t * (3 - 2 * t);
}

interface Trieb {
  d: string;
  von: number;
  bis: number;
  dicke: number;
}

const TRIEBE: readonly Trieb[] = [
  // Main graceful S-curved stem growing from the soil to the crown
  { d: "M 120 176 C 120 156, 114 138, 119 116 C 124 94, 121 74, 119 52", von: 0.0, bis: 0.62, dicke: 3.4 },
  // Left lower & upper botanical shoots
  { d: "M 118 148 C 102 142, 88 134, 74 122", von: 0.16, bis: 0.44, dicke: 2.3 },
  { d: "M 118 112 C 102 103, 90 92, 78 78", von: 0.34, bis: 0.62, dicke: 2.0 },
  // Right lower & upper botanical shoots
  { d: "M 120 140 C 136 134, 152 125, 166 112", von: 0.22, bis: 0.50, dicke: 2.3 },
  { d: "M 121 100 C 136 92, 148 81, 158 68", von: 0.40, bis: 0.68, dicke: 2.0 },
  // Fine top twin tendrils flanking the blossom
  { d: "M 119 78 C 110 68, 104 60, 99 52", von: 0.52, bis: 0.76, dicke: 1.5 },
  { d: "M 120 74 C 129 65, 136 58, 142 50", von: 0.55, bis: 0.78, dicke: 1.5 },
];

interface Blatt {
  x: number;
  y: number;
  winkel: number;
  groesse: number;
  von: number;
  ton: "hell" | "tief";
}

const BLAETTER: readonly Blatt[] = [
  // Two cotyledon leaves right at the start so the seedling feels alive from second 0
  { x: 118, y: 162, winkel: -148, groesse: 0.72, von: 0.02, ton: "hell" },
  { x: 121, y: 160, winkel: -32, groesse: 0.72, von: 0.04, ton: "hell" },
  // Lower left & right lush leaves
  { x: 96, y: 136, winkel: -156, groesse: 1.05, von: 0.22, ton: "tief" },
  { x: 74, y: 122, winkel: -136, groesse: 1.18, von: 0.30, ton: "hell" },
  { x: 142, y: 129, winkel: -22, groesse: 1.05, von: 0.28, ton: "tief" },
  { x: 166, y: 112, winkel: -42, groesse: 1.18, von: 0.36, ton: "hell" },
  // Mid stem foliage
  { x: 100, y: 102, winkel: -150, groesse: 0.98, von: 0.42, ton: "tief" },
  { x: 78, y: 78, winkel: -124, groesse: 1.12, von: 0.48, ton: "hell" },
  { x: 138, y: 92, winkel: -28, groesse: 0.98, von: 0.46, ton: "tief" },
  { x: 158, y: 68, winkel: -54, groesse: 1.12, von: 0.54, ton: "hell" },
  // Upper crown leaves framing the flower
  { x: 99, y: 52, winkel: -116, groesse: 0.9, von: 0.62, ton: "hell" },
  { x: 142, y: 50, winkel: -62, groesse: 0.9, von: 0.66, ton: "hell" },
  { x: 112, y: 72, winkel: -135, groesse: 0.82, von: 0.58, ton: "tief" },
  { x: 127, y: 70, winkel: -45, groesse: 0.82, von: 0.60, ton: "tief" },
];

const BLUETEN_WINKEL = [0, 60, 120, 180, 240, 300] as const;

export function PausenBaum({ fortschritt }: { fortschritt: number }) {
  // Visible sprout right from second 0 so the break immediately shows living growth.
  const p = Math.max(0.08, Math.min(1, fortschritt));
  const knospe = glatt(fortschritt, 0.58, 0.82);
  const bluete = glatt(fortschritt, 0.72, 0.94);
  const fallRoh = Math.max(0, Math.min(1, (fortschritt - 0.9) / 0.1));
  const gelandet = fallRoh >= 0.78;

  // One gentle petal drifting down beside the pot near the end of the break.
  const blattX = Math.sin(fallRoh * Math.PI * 1.5) * 14 + fallRoh * 38;
  const blattY = fallRoh * fallRoh * 148;
  const blattDreh = fallRoh * 140;

  return (
    <svg
      className="pause-baum"
      data-testid="pause-baum"
      data-fortschritt={Math.round(fortschritt * 100)}
      data-gefallen={gelandet ? "ja" : "nein"}
      viewBox="0 0 240 236"
      role="img"
      aria-label={`Wachsende Pflanze, ${Math.round(fortschritt * 100)} Prozent der Pause`}
    >
      {/* Subtle ground shadow under the ceramic pot */}
      <ellipse className="pflanze-schatten" cx="120" cy="218" rx="46" ry="5" />

      {/* Minimalist ceramic pot + soil mound */}
      <g className="pflanze-topf-gruppe">
        <ellipse className="pflanze-erde" cx="120" cy="178" rx="34" ry="7" />
        <path className="pflanze-topf" d="M 86 178 L 94 214 Q 120 220 146 214 L 154 178 Z" />
        <rect className="pflanze-topf-rand" x="82" y="172" width="76" height="9" rx="4" />
      </g>

      {/* Growing plant body with gentle organic sway */}
      <g className="pflanze-wiegt">
        {/* Main stem & shoots drawing smoothly via pathLength=100 */}
        {TRIEBE.map((t, i) => {
          const k = glatt(p, t.von, t.bis);
          return (
            <path
              key={i}
              className="pflanze-stiel"
              d={t.d}
              pathLength={100}
              strokeWidth={t.dicke}
              strokeDasharray={100}
              strokeDashoffset={100 * (1 - k)}
              style={{ opacity: k > 0.01 ? 1 : 0 }}
            />
          );
        })}

        {/* Layered botanical leaves with veins unfurling along the stems */}
        {BLAETTER.map((b, i) => {
          const s = glatt(p, b.von, b.von + 0.16) * b.groesse;
          return (
            <g
              key={i}
              className={`pflanze-blatt pflanze-blatt-${b.ton}`}
              transform={`translate(${b.x} ${b.y}) rotate(${b.winkel}) scale(${s.toFixed(3)})`}
              style={{ opacity: s > 0.01 ? 1 : 0 }}
            >
              <path d="M 0 0 C 7 -11, 20 -11, 28 0 C 20 11, 7 11, 0 0 Z" />
              <path className="pflanze-ader" d="M 2 0 Q 14 -1 24 0" />
            </g>
          );
        })}

        {/* Crown blossom: bud swells then 6 warm petals open smoothly */}
        {knospe > 0.01 && (
          <g className="pflanze-bluete" transform={`translate(119 48) scale(${knospe.toFixed(3)})`}>
            {BLUETEN_WINKEL.map((w) => (
              <path
                key={w}
                className="pflanze-bluetenblatt"
                d="M 0 0 C -6 -9, -5 -21, 0 -24 C 5 -21, 6 -9, 0 0 Z"
                transform={`rotate(${w}) scale(${(0.35 + bluete * 0.65).toFixed(3)})`}
              />
            ))}
            <circle className="pflanze-mitte" cx="0" cy="0" r={(4 + bluete * 2.5).toFixed(1)} />
          </g>
        )}
      </g>

      {/* Gentle drifting petal near the end of the break */}
      {fallRoh > 0.01 && (
        <g
          className="pflanze-fallblatt"
          transform={`translate(${(124 + blattX).toFixed(1)} ${(56 + blattY).toFixed(1)}) rotate(${blattDreh.toFixed(1)})`}
        >
          <path d="M 0 0 C -4 -5, -3 -11, 0 -13 C 3 -11, 4 -5, 0 0 Z" />
        </g>
      )}
    </svg>
  );
}
