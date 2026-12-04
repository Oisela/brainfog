/**
 * Hand-drawn botanical tree that grows across the break (`fortschritt`: 0 → 1) and drops its ripe
 * fruit onto the ground right before the break ends (4. 12.).
 */

function glatt(p: number, von: number, bis: number): number {
  const t = Math.max(0, Math.min(1, (p - von) / (bis - von)));
  return t * t * (3 - 2 * t);
}

interface Ast {
  d: string;
  von: number;
  bis: number;
  dicke: number;
}

const AESTE: readonly Ast[] = [
  // Root flares
  { d: "M 118 186 C 110 190, 100 193, 91 195", von: 0.02, bis: 0.18, dicke: 2.2 },
  { d: "M 123 187 C 131 191, 141 193, 150 195", von: 0.04, bis: 0.2, dicke: 2.1 },
  // Trunk + fine bark line
  { d: "M 120 192 C 118 168, 114 146, 119 122 C 123 102, 121 86, 118 70", von: 0.0, bis: 0.42, dicke: 4.4 },
  { d: "M 123 191 C 122 170, 120 152, 123 130", von: 0.08, bis: 0.36, dicke: 1.5 },
  // Lower-left branch + twig
  { d: "M 118 138 C 101 131, 83 121, 66 105", von: 0.22, bis: 0.48, dicke: 2.7 },
  { d: "M 92 126 C 84 114, 80 102, 76 90", von: 0.36, bis: 0.56, dicke: 1.7 },
  // Lower-right fruiting branch + twig
  { d: "M 121 130 C 139 124, 157 116, 175 107", von: 0.25, bis: 0.52, dicke: 2.8 },
  { d: "M 149 119 C 156 108, 162 97, 167 88", von: 0.4, bis: 0.58, dicke: 1.6 },
  // Mid branches
  { d: "M 120 110 C 103 98, 91 84, 80 67", von: 0.31, bis: 0.56, dicke: 2.3 },
  { d: "M 121 102 C 138 92, 149 79, 160 63", von: 0.35, bis: 0.6, dicke: 2.3 },
  // Crown twigs
  { d: "M 119 84 C 109 70, 103 57, 96 45", von: 0.41, bis: 0.64, dicke: 1.8 },
  { d: "M 119 78 C 128 65, 135 53, 142 41", von: 0.43, bis: 0.66, dicke: 1.8 },
  { d: "M 118 70 C 118 58, 120 48, 120 35", von: 0.45, bis: 0.68, dicke: 1.7 },
];

interface Blatt {
  x: number;
  y: number;
  winkel: number;
  groesse: number;
  von: number;
}

const BLAETTER: readonly Blatt[] = [
  { x: 66, y: 105, winkel: -145, groesse: 1.05, von: 0.46 },
  { x: 78, y: 114, winkel: 165, groesse: 0.85, von: 0.49 },
  { x: 76, y: 90, winkel: -115, groesse: 0.95, von: 0.52 },
  { x: 80, y: 67, winkel: -135, groesse: 1.1, von: 0.54 },
  { x: 93, y: 80, winkel: -165, groesse: 0.85, von: 0.56 },
  { x: 96, y: 45, winkel: -118, groesse: 1.0, von: 0.59 },
  { x: 108, y: 58, winkel: -148, groesse: 0.85, von: 0.61 },
  { x: 120, y: 35, winkel: -90, groesse: 1.12, von: 0.63 },
  { x: 132, y: 52, winkel: -62, groesse: 0.9, von: 0.65 },
  { x: 142, y: 41, winkel: -55, groesse: 1.02, von: 0.67 },
  { x: 160, y: 63, winkel: -38, groesse: 1.08, von: 0.69 },
  { x: 147, y: 76, winkel: -15, groesse: 0.85, von: 0.71 },
  { x: 167, y: 88, winkel: -45, groesse: 0.95, von: 0.73 },
  { x: 175, y: 107, winkel: -18, groesse: 1.05, von: 0.75 },
  { x: 150, y: 105, winkel: -68, groesse: 0.82, von: 0.77 },
];

export function PausenBaum({ fortschritt }: { fortschritt: number }) {
  // Keep a small sprout visible right from second 0 so the canvas feels alive immediately.
  const p = Math.max(0.06, Math.min(1, fortschritt));
  const fruchtReife = glatt(fortschritt, 0.7, 0.92);
  const fallRoh = Math.max(0, Math.min(1, (fortschritt - 0.92) / 0.08));

  // Gravity fall with a soft bounce when landing on the ground (y: 116 -> 186, dy = 70).
  let fallY = 0;
  if (fallRoh > 0) {
    if (fallRoh < 0.78) {
      const t = fallRoh / 0.78;
      fallY = t * t * 70;
    } else {
      const b = (fallRoh - 0.78) / 0.22;
      fallY = 70 - Math.sin(b * Math.PI) * 7;
    }
  }
  const fallX = fallRoh * 4;
  const fallDreh = fallRoh * 22;
  const gelandet = fallRoh >= 0.78;

  return (
    <svg
      className="pause-baum"
      data-testid="pause-baum"
      data-fortschritt={Math.round(fortschritt * 100)}
      data-gefallen={gelandet ? "ja" : "nein"}
      viewBox="0 0 240 220"
      role="img"
      aria-label={`Wachsender Baum, ${Math.round(fortschritt * 100)} Prozent der Pause`}
    >
      {/* Calm hand-drawn earth arc */}
      <path className="baum-erde" d="M 34 196 Q 120 186 206 196" />
      <path className="baum-gras" d="M 86 193 Q 83 186 80 184 M 154 193 Q 157 187 161 185" />

      {/* Trunk and branches drawing organically via pathLength=100 */}
      {AESTE.map((ast, i) => {
        const t = glatt(p, ast.von, ast.bis);
        return (
          <path
            key={i}
            className="baum-ast"
            d={ast.d}
            pathLength={100}
            strokeWidth={ast.dicke}
            strokeDasharray={100}
            strokeDashoffset={100 * (1 - t)}
            style={{ opacity: t > 0.01 ? 1 : 0 }}
          />
        );
      })}

      {/* Botanical sketched leaves unfurling along the canopy */}
      {BLAETTER.map((b, i) => {
        const s = glatt(p, b.von, b.von + 0.14) * b.groesse;
        return (
          <g
            key={i}
            className="baum-blatt"
            transform={`translate(${b.x} ${b.y}) rotate(${b.winkel}) scale(${s.toFixed(3)})`}
            style={{ opacity: s > 0.01 ? 1 : 0 }}
          >
            <path d="M 0 0 Q 9 -9 20 0 Q 9 9 0 0 Z" />
            <path className="baum-ader" d="M 2 0 Q 10 -1 17 0" />
          </g>
        );
      })}

      {/* Soft landing shadow once the fruit touches the earth */}
      {gelandet && <ellipse className="baum-schatten" cx={162 + fallX} cy={195} rx={11} ry={2.8} />}

      {/* Ripe fruit growing on the right branch, detaching and falling in the final stretch */}
      {fruchtReife > 0.01 && (
        <g
          className="baum-frucht"
          transform={`translate(${(162 + fallX).toFixed(1)} ${(116 + fallY).toFixed(1)}) rotate(${fallDreh.toFixed(1)}) scale(${fruchtReife.toFixed(3)})`}
        >
          <path className="baum-frucht-stiel" d="M 0 -7 Q 1.5 -12 4 -13" />
          <path
            className="baum-frucht-koerper"
            d="M 0 -7 C 6 -8, 10 -3, 9.5 3.5 C 9 9.5, 4 11.5, 0 10.5 C -4 11.5, -9 9.5, -9.5 3.5 C -10 -3, -6 -8, 0 -7 Z"
          />
          <path className="baum-frucht-glanz" d="M -4.2 -2.2 C -5.4 0.5, -5.2 3.2, -3.6 5" />
        </g>
      )}
    </svg>
  );
}
