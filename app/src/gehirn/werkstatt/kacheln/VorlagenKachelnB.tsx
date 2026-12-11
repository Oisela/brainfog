import type React from "react";
import { useEffect, useState } from "react";
import type { BrettRechenzeile } from "../../../../../typen/BrettRechenzeile";
import { FORMEL_DAUER, Rechenzeile } from "../../../brett/formel/Rechenzeile";
import { Text } from "../../../brett/karten";
import type { KachelKontext } from "./VorlagenKachelnA";
import { topfKnoten, topfPsi, topfZustand, topfZustandUnendlich } from "./topf";
import { mitIndex } from "./tief";
import { de, deTex } from "./zahl";

/**
 * Interactive Group-B template tiles (8 templates + Round-2/3 variants).
 * Uses Brainfog's KaTeX <Text /> and real <Rechenzeile /> formula engine.
 */
export function renderVorlagenKachelB(
  key: string,
  variante: "A" | "B",
  parameter?: number,
  kontext?: KachelKontext,
): React.ReactNode | null {
  switch (key) {
    case "komplexe-ebene":
      return <KomplexeEbeneKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "strahlengang":
      return <StrahlengangKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "geometrie-schnitt":
      return <GeometrieSchnittKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "herleitung-fluss":
      return <HerleitungFlussKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "vergleich-zwei-faelle":
      return <VergleichZweiFaelleKachel variante={variante} parameter={parameter} />;
    case "prozess-system":
      return <ProzessSystemKachel variante={variante} parameter={parameter} />;
    case "potential-niveaus":
      return <PotentialNiveausKachel variante={variante} parameter={parameter} />;
    case "matrix-abbildung":
      return <MatrixAbbildungKachel variante={variante} parameter={parameter} />;
    default:
      return null;
  }
}

interface KachelProps {
  variante: "A" | "B";
  parameter?: number;
  kontext?: KachelKontext;
}

function clampParam(parameter: number | undefined, min: number, max: number, fallback: number): number {
  if (parameter === undefined || Number.isNaN(parameter)) return fallback;
  const norm = Math.max(0, Math.min(100, parameter)) / 100;
  return min + norm * (max - min);
}

function stoppEvent(e: React.SyntheticEvent) {
  e.stopPropagation();
}

function pfeilPolygon(x1: number, y1: number, x2: number, y2: number, len = 6): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const px = -uy;
  const py = ux;
  const bx = x2 - ux * len;
  const by = y2 - uy * len;
  const w = len * 0.45;
  return `${x2.toFixed(1)},${y2.toFixed(1)} ${(bx + px * w).toFixed(1)},${(by + py * w).toFixed(1)} ${(bx - px * w).toFixed(1)},${(by - py * w).toFixed(1)}`;
}

/* ── 1. komplexe-ebene ───────────────────────────────────────────────────── */

function KomplexeEbeneKachel({ variante, parameter }: KachelProps) {
  const [radius, setRadius] = useState<number>(() => Number(clampParam(parameter, 0.45, 1.75, 1.25).toFixed(2)));

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Halbkreis-Kontur (Entwurf A)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 128" role="img" aria-label="Unbeschriftete komplexe Ebene mit Halbkreis">
          <rect x="4" y="4" width="332" height="120" rx="6" fill="var(--sheet)" />
          <line x1="20" y1="86" x2="320" y2="86" stroke="var(--rule-stark)" strokeWidth="1" />
          <line x1="170" y1="12" x2="170" y2="116" stroke="var(--rule-stark)" strokeWidth="1" />
          <path d="M 106 86 A 64 64 0 0 1 234 86 Z" fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="4 3" />
          <path d="M 166 52 l 8 8 m 0 -8 l -8 8" stroke="var(--ink)" strokeWidth="1.6" />
          <path d="M 166 102 l 8 8 m 0 -8 l -8 8" stroke="var(--ink)" strokeWidth="1.6" />
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$\oint_{\Gamma_R} f(z)\,dz = 2\pi i \sum \operatorname{Res}(f, z_k) \quad (\text{ohne Innen/Außen-Markierung})$" />
        </div>
      </div>
    );
  }

  // f(z) = 1 / ((z - 0.7i)(z + 0.8i)) -> z1 = +0.7i (upper), z2 = -0.8i (lower, always outside)
  const z1In = radius > 0.72;
  const z2In = false;

  const cx = 128;
  const cy = 104;
  const scale = 50;
  const rPx = radius * scale;
  const z1x = cx;
  const z1y = cy - 0.7 * scale;
  const z2x = cx;
  const z2y = cy + 0.8 * scale;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text
            text={
              z1In
                ? "$\\oint_{\\Gamma_R} f(z)\\,dz = 2\\pi i\\,\\operatorname{Res}(z_1) = \\frac{4\\pi}{3}$"
                : "$\\oint_{\\Gamma_R} f(z)\\,dz = 0\\;(\\text{kein Pol innen})$"
            }
          />
        </strong>
        <span className={`cw-pille ${z1In ? "cw-pille-ok" : "cw-pille-neutral"}`}>
          {z1In ? "1 Pol innen" : "0 Pole innen"}
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Halbkreis-Konturintegral mit Polstelle innen und außen">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        {/* Achsen */}
        <line x1="16" y1={cy} x2="236" y2={cy} stroke="var(--rule-stark)" strokeWidth="1.1" />
        <line x1={cx} y1="10" x2={cx} y2="156" stroke="var(--rule-stark)" strokeWidth="1.1" />
        <text x="206" y={cy - 5} fontSize="8.8" fill="var(--muted)">Re</text>
        <text x={cx + 5} y="19" fontSize="8.8" fill="var(--muted)">Im</text>

        {/* Halbkreis-Kontur [-R, R] U Gamma_R */}
        <path
          d={`M ${(cx - rPx).toFixed(1)} ${cy} A ${rPx.toFixed(1)} ${rPx.toFixed(1)} 0 0 1 ${(cx + rPx).toFixed(1)} ${cy} Z`}
          fill="var(--accent-soft)"
          fillOpacity="0.55"
          stroke="var(--accent)"
          strokeWidth="2.1"
        />
        {/* Gegen-Uhrzeiger-Pfeile auf reeller Achse (nach rechts) und Bogen (nach links) */}
        <polygon points={pfeilPolygon(cx - 12, cy, cx + 10, cy, 5.5)} fill="var(--accent)" />
        <polygon points={pfeilPolygon(cx + 10, cy - rPx, cx - 10, cy - rPx, 5.5)} fill="var(--accent)" />
        <text x={cx - rPx - 2} y={cy + 13} textAnchor="middle" fontSize="8.5" fill="var(--accent)">−R</text>
        <text x={cx + rPx + 2} y={cy + 13} textAnchor="middle" fontSize="8.5" fill="var(--accent)">+R</text>

        {/* Pol z1 = +0.7i */}
        <path
          d={`M ${z1x - 4} ${z1y - 4} L ${z1x + 4} ${z1y + 4} M ${z1x + 4} ${z1y - 4} L ${z1x - 4} ${z1y + 4}`}
          stroke={z1In ? "var(--ok)" : "var(--muted)"}
          strokeWidth="2.3"
        />
        <text x={z1x + 8} y={z1y + 3} fontSize="9" fontWeight="600" fill={z1In ? "var(--ok)" : "var(--muted)"}>
          z₁=0,7i {z1In ? "(innen)" : "(außen)"}
        </text>

        {/* Pol z2 = -0.8i (untere Halbebene, immer außen) */}
        <path
          d={`M ${z2x - 4} ${z2y - 4} L ${z2x + 4} ${z2y + 4} M ${z2x + 4} ${z2y - 4} L ${z2x - 4} ${z2y + 4}`}
          stroke="var(--bad)"
          strokeWidth="2.1"
        />
        <text x={z2x + 8} y={z2y + 3} fontSize="9" fontWeight="600" fill="var(--bad)">
          z₂=−0,8i (außen)
        </text>

        {/* The function itself: without it the poles and the value 4π/3 come from nowhere. */}
        <text x="14" y="155" fontSize="8.6" fontWeight="600" fill="var(--ink)">f(z) = 1/((z−z₁)(z−z₂))</text>

        {/* Live-Statuskarte rechts */}
        <rect x="234" y="12" width="98" height="140" rx="6" fill="var(--paper)" stroke="var(--rule)" />
        <text x="242" y="26" fontSize="8.8" fontWeight="600" fill="var(--ink)">Radius R = {de(radius, 2)}</text>
        <text x="242" y="42" fontSize="8.5" fill={z1In ? "var(--ok)" : "var(--muted)"}>
          z₁ (+0,7i): {z1In ? "innen ✓" : "außen"}
        </text>
        <text x="242" y="56" fontSize="8.5" fill="var(--bad)">
          z₂ (−0,8i): {z2In ? "innen" : "außen ✗"}
        </text>
        <text x="242" y="74" fontSize="8.2" fill="var(--ink)">Res(z₁) = 1/(z₁−z₂)</text>
        <text x="242" y="87" fontSize="8.2" fill="var(--ink)">= 1/(1,5i) = −2i/3</text>
        <text x="242" y="104" fontSize="8.4" fontWeight="600" fill="var(--accent)">
          {z1In ? "2πi·Res(z₁) = 4π/3" : "Σ Res = 0"}
        </text>
        <line x1="242" y1="112" x2="324" y2="112" stroke="var(--rule)" strokeWidth="1" />
        <text x="242" y="126" fontSize="8" fill="var(--muted)">R sehr groß: Bogen gibt 0</text>
        <text x="242" y="140" fontSize="8" fill="var(--muted)">⇒ ∫ℝ f(x) dx = 4π/3</text>
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <label className="cw-feld">
          <span className="cw-klein">
            <strong>Halbkreisradius <Text text="$R$" />:</strong> {de(radius, 2)} (Pol <Text text="$z_1=0{,}7i$" /> innen ab <Text text="$R > 0{,}7$" />)
          </span>
          <input
            type="range"
            min={0.45}
            max={1.75}
            step={0.05}
            value={radius}
            onClick={stoppEvent}
            onPointerDown={stoppEvent}
            onChange={(e) => setRadius(Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  );
}

/* ── 2. strahlengang ─────────────────────────────────────────────────────── */

function StrahlengangKachel({ variante, parameter }: KachelProps) {
  const [g, setG] = useState<number>(() => Number(clampParam(parameter, 1.2, 5.5, 3.6).toFixed(1)));

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Sammellinse (Entwurf A)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 128" role="img" aria-label="Einfacher statischer Strahlengang">
          <rect x="4" y="4" width="332" height="120" rx="6" fill="var(--sheet)" />
          <line x1="18" y1="64" x2="322" y2="64" stroke="var(--rule-stark)" strokeWidth="1" />
          <line x1="170" y1="16" x2="170" y2="112" stroke="var(--muted)" strokeWidth="2" />
          <line x1="78" y1="36" x2="262" y2="92" stroke="var(--muted)" strokeWidth="1.6" />
          <line x1="78" y1="64" x2="78" y2="36" stroke="var(--ink)" strokeWidth="2" />
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$\frac{1}{f} = \frac{1}{g} + \frac{1}{b} \qquad (\text{ohne 3 Hauptstrahlen \& Regler})$" />
        </div>
      </div>
    );
  }

  const f = 2.0;
  const diff = g - f;
  const imUnendlichen = Math.abs(diff) < 0.08;
  const b = imUnendlichen ? Infinity : (f * g) / diff;
  const istReell = !imUnendlichen && b > 0;

  const lx = 170;
  const ay = 90;
  const pxPerCm = 24;
  const objH = 22;
  const gx = lx - g * pxPerCm;
  const gyTop = ay - objH;
  const fLeftX = lx - f * pxPerCm;
  const fRightX = lx + f * pxPerCm;

  const rawBx = imUnendlichen ? 335 : lx + b * pxPerCm;
  const rawByTop = imUnendlichen ? ay : ay + (b / g) * objH;

  const rayToRight = (yLens: number, dx: number, dy: number) => {
    const tMax = (330 - lx) / Math.max(0.01, dx);
    const yAtEdge = yLens + dy * tMax;
    if (yAtEdge < 12) {
      const t = (12 - yLens) / Math.min(-0.01, dy);
      return { x: Math.min(330, lx + dx * t), y: 12 };
    }
    if (yAtEdge > 154) {
      const t = (154 - yLens) / Math.max(0.01, dy);
      return { x: Math.min(330, lx + dx * t), y: 154 };
    }
    return { x: 330, y: yAtEdge };
  };

  const r1End = rayToRight(gyTop, fRightX - lx, ay - gyTop);
  const r2End = rayToRight(ay, lx - gx, ay - gyTop);
  const denom3 = fLeftX - gx;
  const slope3 = Math.abs(denom3) > 0.5 ? (ay - gyTop) / denom3 : 0;
  const yLens3 = gyTop + slope3 * (lx - gx);
  // Near g = f the focal ray is so steep that it misses the lens. Drawing it clamped to the
  // rim would show a ray that no longer passes through F, so it is left out instead.
  const strahl3Trifft = Math.abs(denom3) > 0.5 && Math.abs(yLens3 - ay) <= 62;
  // Same for the image: only drawn where its real tip fits, never squeezed into the frame.
  const bildPasst = !imUnendlichen && rawBx > 12 && rawBx < 326 && rawByTop >= 12 && rawByTop <= 156;
  const massstab = imUnendlichen ? Infinity : -b / g;
  const groesse = Math.abs(massstab) > 1.02 ? "vergrößert" : Math.abs(massstab) < 0.98 ? "verkleinert" : "gleich groß";

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text
            text={`$\\frac{1}{${deTex(f)}} = \\frac{1}{${deTex(g)}} + \\frac{1}{${imUnendlichen ? "\\infty" : deTex(b)}}${imUnendlichen ? "" : `,\\quad V = -\\frac{b}{g} = ${deTex(massstab)}`}$`}
          />
        </strong>
        <span
          className={`cw-pille ${imUnendlichen ? "cw-pille-warn" : istReell ? "cw-pille-ok" : "cw-pille-info"}`}
        >
          {imUnendlichen ? "Bild im ∞" : `${istReell ? "Reell · umgekehrt" : "Virtuell · aufrecht"} · ${groesse}`}
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Strahlengang einer dünnen Sammellinse">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        <line x1="10" y1={ay} x2="330" y2={ay} stroke="var(--rule-stark)" strokeWidth="1" />
        <ellipse cx={lx} cy={ay} rx="5" ry="64" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.6" />
        <circle cx={fLeftX} cy={ay} r="2.8" fill="var(--ink)" />
        <text x={fLeftX - 4} y={ay + 13} fontSize="9" fill="var(--ink)">F</text>
        <circle cx={fRightX} cy={ay} r="2.8" fill="var(--ink)" />
        <text x={fRightX - 4} y={ay + 13} fontSize="9" fill="var(--ink)">F′</text>

        {/* Gegenstand */}
        <line x1={gx} y1={ay} x2={gx} y2={gyTop} stroke="var(--ink)" strokeWidth="2.2" />
        <polygon points={pfeilPolygon(gx, ay, gx, gyTop, 5.5)} fill="var(--ink)" />
        <text x={Math.max(12, gx - 10)} y={ay + 13} fontSize="8.8" fill="var(--ink)">g = {de(g)}</text>

        {/* 3 Hauptstrahlen */}
        <line x1={gx} y1={gyTop} x2={lx} y2={gyTop} stroke="var(--accent)" strokeWidth="1.6" />
        <line x1={lx} y1={gyTop} x2={r1End.x} y2={r1End.y} stroke="var(--accent)" strokeWidth="1.6" />
        <line x1={gx} y1={gyTop} x2={r2End.x} y2={r2End.y} stroke="var(--x1)" strokeWidth="1.6" />
        {strahl3Trifft && (
          <>
            <line x1={gx} y1={gyTop} x2={lx} y2={yLens3} stroke="var(--due)" strokeWidth="1.6" />
            <line x1={lx} y1={yLens3} x2="330" y2={yLens3} stroke="var(--due)" strokeWidth="1.6" />
          </>
        )}

        {/* Virtuelle Rückverlängerungen bei g < f */}
        {bildPasst && !istReell && (
          <>
            <line x1={lx} y1={gyTop} x2={rawBx} y2={rawByTop} stroke="var(--accent)" strokeWidth="1.1" strokeDasharray="3 3" />
            <line x1={gx} y1={gyTop} x2={rawBx} y2={rawByTop} stroke="var(--x1)" strokeWidth="1.1" strokeDasharray="3 3" />
            {strahl3Trifft && (
              <line x1={lx} y1={yLens3} x2={rawBx} y2={rawByTop} stroke="var(--due)" strokeWidth="1.1" strokeDasharray="3 3" />
            )}
          </>
        )}

        {/* Bildpfeil */}
        {bildPasst && (
          <g>
            <line
              x1={rawBx}
              y1={ay}
              x2={rawBx}
              y2={rawByTop}
              stroke={istReell ? "var(--ok)" : "var(--x1)"}
              strokeWidth="2.2"
              strokeDasharray={istReell ? undefined : "4 2"}
            />
            <polygon
              points={pfeilPolygon(rawBx, ay, rawBx, rawByTop, 5.5)}
              fill={istReell ? "var(--ok)" : "var(--x1)"}
            />
            <text
              x={Math.min(296, Math.max(14, rawBx - 8))}
              y={istReell ? ay - 6 : ay + 13}
              fontSize="8.8"
              fontWeight="600"
              fill={istReell ? "var(--ok)" : "var(--x1)"}
            >
              Bild
            </text>
          </g>
        )}

        <text x="14" y="19" fontSize="8.4" fill="var(--accent)">— Parallel</text>
        <text x="72" y="19" fontSize="8.4" fill="var(--x1)">— Mittelpunkt</text>
        <text x="146" y="19" fontSize="8.4" fill={strahl3Trifft ? "var(--due)" : "var(--muted)"}>
          — Brennpunkt{strahl3Trifft ? "" : " (verfehlt die Linse)"}
        </text>
        {!imUnendlichen && !bildPasst && (
          <text x="326" y="156" textAnchor="end" fontSize="8.4" fontWeight="600" fill={istReell ? "var(--ok)" : "var(--x1)"}>
            Bild außerhalb des Ausschnitts (b = {de(b)} cm)
          </text>
        )}
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <label className="cw-feld">
          <span className="cw-klein">
            <strong>Gegenstandsweite <Text text="$g$" />:</strong> {de(g)} cm (<Text text="$f = 2{,}0\text{ cm}$" />)
          </span>
          <input
            type="range"
            min={1.2}
            max={5.5}
            step={0.1}
            value={g}
            onClick={stoppEvent}
            onPointerDown={stoppEvent}
            onChange={(e) => setG(Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  );
}

/* ── 3. geometrie-schnitt ────────────────────────────────────────────────── */

function GeometrieSchnittKachel({ variante, parameter, kontext }: KachelProps) {
  const [thetaDeg, setThetaDeg] = useState<number>(() => Math.round(clampParam(parameter, 10, 82, 56)));
  const [n2, setN2] = useState<number>(1.5);
  const vid = kontext?.varianteId;

  const n1 = 1.0;
  const thetaRad = (thetaDeg * Math.PI) / 180;
  const thetaT = Math.asin(Math.min(0.999, (n1 / n2) * Math.sin(thetaRad)));
  const thetaTDeg = (thetaT * 180) / Math.PI;
  const brewsterDeg = (Math.atan(n2 / n1) * 180) / Math.PI;
  // The slider moves in whole degrees: half a degree picks exactly the nearest step, so no
  // neighbour that visibly misses 90° is called the Brewster angle.
  const istBrewster = Math.abs(thetaDeg - brewsterDeg) <= 0.5;

  const fresnel = (deg: number, idxN2 = n2) => {
    const r = (deg * Math.PI) / 180;
    const t = Math.asin(Math.min(0.999, (n1 / idxN2) * Math.sin(r)));
    const d = r - t;
    const s = r + t;
    const rpRaw = deg === 0 ? Math.pow((n1 - idxN2) / (n1 + idxN2), 2) : Math.pow(Math.tan(d) / Math.tan(s), 2);
    const rsRaw = deg === 0 ? Math.pow((n1 - idxN2) / (n1 + idxN2), 2) : Math.pow(Math.sin(d) / Math.sin(s), 2);
    return {
      rp: Math.min(1, Math.max(0, isFinite(rpRaw) ? rpRaw : 0)),
      rs: Math.min(1, Math.max(0, isFinite(rsRaw) ? rsRaw : 0)),
    };
  };

  const { rp: rpClamped, rs: rsClamped } = fresnel(thetaDeg);

  // Round 1 A: Textbook static diagram + separate legend below
  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Grenzfläche (Entwurf A · mit Legende)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 128" role="img" aria-label="Klassische Grenzflächen-Skizze mit Legende">
          <rect x="4" y="4" width="332" height="120" rx="6" fill="var(--sheet)" />
          <line x1="20" y1="68" x2="320" y2="68" stroke="var(--ink)" strokeWidth="1.5" />
          <line x1="170" y1="14" x2="170" y2="114" stroke="var(--rule-stark)" strokeDasharray="4 3" />
          <line x1="94" y1="20" x2="170" y2="68" stroke="var(--muted)" strokeWidth="1.8" />
          <line x1="170" y1="68" x2="246" y2="20" stroke="var(--muted)" strokeWidth="1.8" />
          <line x1="170" y1="68" x2="216" y2="112" stroke="var(--muted)" strokeWidth="1.8" />
          <text x="106" y="34" fontSize="9" fill="var(--muted)">1</text>
          <text x="228" y="34" fontSize="9" fill="var(--muted)">2</text>
          <text x="206" y="102" fontSize="9" fill="var(--muted)">3</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$\tan(\theta_B) = \frac{n_2}{n_1} \quad \text{· Legende: (1) Einfall, (2) Reflexion, (3) Brechung}$" />
        </div>
      </div>
    );
  }

  // Round 3 B: 2-Spalten-Grenzfall Vergleich (θ < θ_B vs θ = θ_B)
  if (vid === "b-r3-b") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">
            <Text text="$\text{Grenzfall-Vergleich: } \theta_1 < \theta_B \text{ vs. } \theta_1 = \theta_B$" />
          </strong>
          <span className="cw-klein cw-muted">ohne Regler</span>
        </div>
        <div className="cw-vergleich-grid">
          <div className="cw-vergleich-kopf ton-due">
            <Text text="$\theta_1 = 35^\circ < \theta_B$" />
          </div>
          <div className="cw-vergleich-kopf ton-ok">
            <Text text="$\theta_1 = 56{,}3^\circ = \theta_B$" />
          </div>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Grenzfallvergleich vor und am Brewster-Winkel">
          <rect x="4" y="4" width="160" height="124" rx="6" fill="var(--sheet)" />
          <rect x="176" y="4" width="160" height="124" rx="6" fill="var(--sheet)" />
          {/* Links: theta < theta_B */}
          <rect x="6" y="66" width="156" height="60" rx="4" fill="var(--accent-soft)" opacity="0.45" />
          <line x1="6" y1="66" x2="162" y2="66" stroke="var(--ink)" strokeWidth="1.4" />
          <line x1="84" y1="14" x2="84" y2="118" stroke="var(--muted)" strokeDasharray="3 3" />
          <line x1="52" y1="20" x2="84" y2="66" stroke="var(--accent)" strokeWidth="2" />
          <line x1="84" y1="66" x2="116" y2="20" stroke="var(--due)" strokeWidth="2" />
          <line x1="84" y1="66" x2="104" y2="114" stroke="var(--x1)" strokeWidth="2" />
          <path d="M 94 51 A 18 18 0 0 1 91 83" fill="none" stroke="var(--due)" strokeWidth="1.5" />
          <text x="108" y="84" fontSize="8.5" fontWeight="600" fill="var(--due)">122,5° ≠ 90°</text>
          <text x="14" y="114" fontSize="8.5" fill="var(--due)">gemischt (p + s)</text>

          {/* Rechts: theta = theta_B */}
          <rect x="178" y="66" width="156" height="60" rx="4" fill="var(--accent-soft)" opacity="0.45" />
          <line x1="178" y1="66" x2="334" y2="66" stroke="var(--ink)" strokeWidth="1.4" />
          <line x1="256" y1="14" x2="256" y2="118" stroke="var(--muted)" strokeDasharray="3 3" />
          <line x1="193" y1="24" x2="256" y2="66" stroke="var(--accent)" strokeWidth="2" />
          <line x1="256" y1="66" x2="319" y2="24" stroke="var(--ok)" strokeWidth="2" strokeDasharray="5 3" />
          <line x1="256" y1="66" x2="288" y2="114" stroke="var(--x1)" strokeWidth="2" />
          <path d="M 271 56 A 18 18 0 0 1 266 81" fill="none" stroke="var(--ok)" strokeWidth="2" />
          <text x="278" y="71" fontSize="8.8" fontWeight="700" fill="var(--ok)">90°</text>
          <text x="186" y="114" fontSize="8.5" fontWeight="600" fill="var(--ok)">{mitIndex("rein s (⊙) · R_p = 0")}</text>
        </svg>
      </div>
    );
  }

  // Round 2 B (b-r2-c): Split Ray geometry left + R_p/R_s curve right
  if (vid === "b-r2-c") {
    const cx = 78;
    const cy = 86;
    const len = 54;
    const einX = cx - Math.sin(thetaRad) * len;
    const einY = cy - Math.cos(thetaRad) * len;
    const refX = cx + Math.sin(thetaRad) * len;
    const refY = cy - Math.cos(thetaRad) * len;
    const gebX = cx + Math.sin(thetaT) * len;
    const gebY = cy + Math.cos(thetaT) * len;

    const gx0 = 178;
    const gw = 148;
    const gy0 = 138;
    const gh = 104;
    const pxAngle = (deg: number) => gx0 + (deg / 85) * gw;
    const pyRefl = (r: number) => gy0 - r * gh;

    const rpCurve: string[] = [];
    const rsCurve: string[] = [];
    for (let d = 0; d <= 85; d += 2) {
      const fVals = fresnel(d, 1.5);
      rpCurve.push(`${pxAngle(d).toFixed(1)},${pyRefl(fVals.rp).toFixed(1)}`);
      rsCurve.push(`${pxAngle(d).toFixed(1)},${pyRefl(fVals.rs).toFixed(1)}`);
    }

    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">
            <Text text={`$R_p(${thetaDeg}^\\circ) = ${deTex(rpClamped * 100)}\\,\\%,\\quad R_s = ${deTex(rsClamped * 100)}\\,\\%$`} />
          </strong>
          <span className={`cw-pille ${istBrewster ? "cw-pille-ok" : "cw-pille-info"}`}>
            <span>{mitIndex(istBrewster ? "R_p ≈ 0 ✓" : `θ_B = ${de(brewsterDeg)}°`, "html")}</span>
          </span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Gekoppelte Geometrie links und Reflexionskurven rechts">
          <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
          {/* Links: Grenzfläche */}
          <rect x="8" y={cy} width="146" height="68" rx="4" fill="var(--accent-soft)" opacity="0.45" />
          <line x1="8" y1={cy} x2="154" y2={cy} stroke="var(--ink)" strokeWidth="1.4" />
          <line x1={cx} y1="14" x2={cx} y2="150" stroke="var(--muted)" strokeDasharray="3 3" />
          <line x1={einX} y1={einY} x2={cx} y2={cy} stroke="var(--accent)" strokeWidth="2.1" />
          <line x1={cx} y1={cy} x2={refX} y2={refY} stroke="var(--due)" strokeWidth={istBrewster ? 1.5 : 2.1} strokeDasharray={istBrewster ? "4 3" : undefined} />
          <line x1={cx} y1={cy} x2={gebX} y2={gebY} stroke="var(--x1)" strokeWidth="2.1" />
          <text x="14" y="22" fontSize="8.5" fill="var(--muted)">n₁=1,0</text>
          <text x="14" y="102" fontSize="8.5" fill="var(--ink)">n₂=1,5</text>

          {/* Trenner */}
          <line x1="162" y1="12" x2="162" y2="154" stroke="var(--rule)" />

          {/* Rechts: R_p & R_s Graph */}
          <line x1={gx0} y1={gy0} x2={gx0 + gw} y2={gy0} stroke="var(--ink)" strokeWidth="1.2" />
          <line x1={gx0} y1="26" x2={gx0} y2={gy0} stroke="var(--ink)" strokeWidth="1.2" />
          <line x1={pxAngle(brewsterDeg)} y1="26" x2={pxAngle(brewsterDeg)} y2={gy0} stroke="var(--ok)" strokeDasharray="3 3" />
          <polyline points={rsCurve.join(" ")} fill="none" stroke="var(--x1)" strokeWidth="1.9" />
          <polyline points={rpCurve.join(" ")} fill="none" stroke="var(--due)" strokeWidth="2.2" />
          <circle cx={pxAngle(thetaDeg)} cy={pyRefl(rpClamped)} r="4" fill="var(--due)" />
          <circle cx={pxAngle(thetaDeg)} cy={pyRefl(rsClamped)} r="4" fill="var(--x1)" />
          <text x={gx0 + 6} y="20" fontSize="8.5" fontWeight="600" fill="var(--due)">{mitIndex("R_p(θ)")}</text>
          <text x={gx0 + 52} y="20" fontSize="8.5" fontWeight="600" fill="var(--x1)">{mitIndex("R_s(θ)")}</text>
          <text x={pxAngle(brewsterDeg)} y="151" textAnchor="middle" fontSize="8.2" fill="var(--ok)">{mitIndex(`θ_B = ${de(brewsterDeg)}°`)}</text>
          <text x={gx0 + gw} y="151" textAnchor="end" fontSize="8.2" fill="var(--muted)">θ₁</text>
          <text x={gx0 + gw} y={pyRefl(1) + 3} textAnchor="end" fontSize="8.2" fill="var(--muted)">R = 100 %</text>
          <line x1={gx0} y1={pyRefl(1)} x2={gx0 + gw - 46} y2={pyRefl(1)} stroke="var(--rule)" strokeDasharray="2 3" />
        </svg>
        <div className="cw-echte-regler-grid" onClick={stoppEvent}>
          <label className="cw-feld">
            <span className="cw-klein"><strong>Einfallswinkel <Text text="$\theta_1$" />:</strong> {thetaDeg}°</span>
            <input type="range" min={10} max={82} step={1} value={thetaDeg} onClick={stoppEvent} onPointerDown={stoppEvent} onChange={(e) => setThetaDeg(Number(e.target.value))} />
          </label>
        </div>
      </div>
    );
  }

  // Pure Snellius + reflection at Luft → Glas interface (without spoiling θ_B / R_p from tile 1.2)
  if (vid === "snellius") {
    const cx = 120;
    const cy = 86;
    const len = 66;
    const einX = cx - Math.sin(thetaRad) * len;
    const einY = cy - Math.cos(thetaRad) * len;
    const refX = cx + Math.sin(thetaRad) * len;
    const refY = cy - Math.cos(thetaRad) * len;
    const gebX = cx + Math.sin(thetaT) * len;
    const gebY = cy + Math.cos(thetaT) * len;

    return (
      <div className="cw-echte-kachel kompakt" data-testid="kachel-grenzflaeche-snellius">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">
            <Text text={`$n_1\\sin(\\theta_1) = n_2\\sin(\\theta_t) \\quad (\\theta_r = \\theta_1)$`} />
          </strong>
          <span className="cw-pille cw-pille-info">
            <span>{mitIndex(`θ₁ = ${thetaDeg}° → θ_t = ${de(thetaTDeg)}°`, "html")}</span>
          </span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Strahlengang an der Grenzfläche Luft zu Glas">
          <rect x="4" y="4" width="332" height="82" rx="5" fill="var(--sheet)" />
          <rect x="4" y="86" width="332" height="75" rx="5" fill="var(--accent-soft)" opacity="0.5" />
          <line x1="4" y1={cy} x2="336" y2={cy} stroke="var(--ink)" strokeWidth="1.6" />
          <text x="12" y="18" fontSize="9" fill="var(--muted)">n₁ = 1,00 (Luft)</text>
          <text x="12" y="102" fontSize="9" fill="var(--ink)">n₂ = {de(n2, 2)} (Glas)</text>

          <line x1={cx} y1="12" x2={cx} y2="156" stroke="var(--muted)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x={cx + 4} y="20" fontSize="8.5" fill="var(--muted)">Lot</text>

          {/* Einfallender, reflektierter und gebrochener Strahl */}
          <line x1={einX} y1={einY} x2={cx} y2={cy} stroke="var(--accent)" strokeWidth="2.2" />
          <polygon points={pfeilPolygon(einX, einY, (einX + cx) / 2, (einY + cy) / 2, 5.5)} fill="var(--accent)" />
          <line x1={cx} y1={cy} x2={refX} y2={refY} stroke="var(--due)" strokeWidth="2.0" />
          <polygon points={pfeilPolygon(cx, cy, (cx + refX) / 2, (cy + refY) / 2, 5.5)} fill="var(--due)" />
          <line x1={cx} y1={cy} x2={gebX} y2={gebY} stroke="var(--x1)" strokeWidth="2.2" />
          <polygon points={pfeilPolygon(cx, cy, (cx + gebX) / 2, (cy + gebY) / 2, 5.5)} fill="var(--x1)" />

          {/* Winkelbögen am Einfallslot */}
          <path
            d={`M ${cx - Math.sin(thetaRad) * 22} ${cy - Math.cos(thetaRad) * 22} A 22 22 0 0 1 ${cx} ${cy - 22}`}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="1.5"
          />
          <path
            d={`M ${cx} ${cy - 22} A 22 22 0 0 1 ${cx + Math.sin(thetaRad) * 22} ${cy - Math.cos(thetaRad) * 22}`}
            fill="none"
            stroke="var(--due)"
            strokeWidth="1.5"
          />
          <path
            d={`M ${cx} ${cy + 22} A 22 22 0 0 0 ${cx + Math.sin(thetaT) * 22} ${cy + Math.cos(thetaT) * 22}`}
            fill="none"
            stroke="var(--x1)"
            strokeWidth="1.5"
          />

          <text x={Math.max(46, einX - 5)} y={einY + 4} textAnchor="end" fontSize="8.8" fill="var(--accent)">
            θ₁ = {thetaDeg}°
          </text>
          <text x={Math.min(226, refX + 5)} y={refY + 4} fontSize="8.8" fill="var(--due)">
            {mitIndex(`θ_r = ${thetaDeg}°`)}
          </text>
          <text x={gebX + 5} y={gebY - 2} fontSize="8.8" fill="var(--x1)">
            {mitIndex(`θ_t = ${de(thetaTDeg)}°`)}
          </text>

          {/* Strahlen-Übersicht rechts */}
          <rect x="234" y="10" width="98" height="68" rx="5" fill="var(--paper)" stroke="var(--rule)" />
          <text x="242" y="23" fontSize="8.8" fontWeight="600" fill="var(--ink)">Grenzfläche</text>
          <text x="242" y="38" fontSize="8.3" fill="var(--accent)">Einfall: θ₁ = {thetaDeg}°</text>
          <text x="242" y="52" fontSize="8.3" fill="var(--due)">{mitIndex(`Reflex: θ_r = ${thetaDeg}°`)}</text>
          <text x="242" y="66" fontSize="8.3" fill="var(--x1)">{mitIndex(`Brechung: θ_t = ${de(thetaTDeg)}°`)}</text>
        </svg>
        <div className="cw-echte-regler-grid" onClick={stoppEvent}>
          <label className="cw-feld">
            <span className="cw-klein">
              <strong>Einfallswinkel <Text text="$\theta_1$" />:</strong> {thetaDeg}° (
              <Text text={`$\\theta_t = ${deTex(thetaTDeg)}^\\circ$`} />)
            </span>
            <input
              type="range"
              min={10}
              max={82}
              step={1}
              value={thetaDeg}
              onClick={stoppEvent}
              onPointerDown={stoppEvent}
              onChange={(e) => setThetaDeg(Number(e.target.value))}
            />
          </label>
        </div>
      </div>
    );
  }

  // Dipol-Keule variants (b-r1-c, b-r2-b, b-r3-a) AND standard interactive Variant B
  const zeigeDipol = vid === "b-r1-c" || vid === "b-r2-b" || vid === "b-r3-a";
  const cx = 136;
  const cy = 86;
  const len = 68;
  const einX = cx - Math.sin(thetaRad) * len;
  const einY = cy - Math.cos(thetaRad) * len;
  const refX = cx + Math.sin(thetaRad) * len;
  const refY = cy - Math.cos(thetaRad) * len;
  const gebX = cx + Math.sin(thetaT) * len;
  const gebY = cy + Math.cos(thetaT) * len;
  const midRefX = (cx + refX) / 2;
  const midRefY = (cy + refY) / 2;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text
            text={
              zeigeDipol
                ? `Dipol strahlt nicht längs seiner Achse: $R_p(${thetaDeg}^\\circ) = ${deTex(rpClamped * 100)}\\,\\%$`
                : `$\\theta_B = \\arctan\\tfrac{n_2}{n_1} = \\arctan(${deTex(n2, 2)}) = ${deTex(brewsterDeg)}^\\circ$`
            }
          />
        </strong>
        <span className={`cw-pille ${istBrewster ? "cw-pille-ok" : "cw-pille-info"}`}>
          <span>{mitIndex(istBrewster ? "≈ 90°: rein s ✓" : `θ₁ + θ_t = ${de(thetaDeg + thetaTDeg)}°`, "html")}</span>
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Brewster-Winkel mit Polarisation und Dipol-Keule">
        <rect x="4" y="4" width="332" height="82" rx="5" fill="var(--sheet)" />
        <rect x="4" y="86" width="332" height="75" rx="5" fill="var(--accent-soft)" opacity="0.5" />
        <line x1="4" y1={cy} x2="336" y2={cy} stroke="var(--ink)" strokeWidth="1.6" />
        <text x="12" y="18" fontSize="9" fill="var(--muted)">n₁ = 1,00 (Luft)</text>
        <text x="12" y="102" fontSize="9" fill="var(--ink)">n₂ = {de(n2, 2)} (Glas)</text>

        <line x1={cx} y1="12" x2={cx} y2="156" stroke="var(--muted)" strokeWidth="1.2" strokeDasharray="4 3" />
        <text x={cx + 4} y="20" fontSize="8.5" fill="var(--muted)">Lot</text>

        {/* Strahlen */}
        <line x1={einX} y1={einY} x2={cx} y2={cy} stroke="var(--accent)" strokeWidth="2.2" />
        <line
          x1={cx}
          y1={cy}
          x2={refX}
          y2={refY}
          stroke="var(--accent)"
          strokeWidth={istBrewster ? 1.8 : 2.2}
          strokeDasharray={istBrewster ? "5 3" : undefined}
        />
        <line x1={cx} y1={cy} x2={gebX} y2={gebY} stroke="var(--x1)" strokeWidth="2.2" />

        {/* Dipol-Keule senkrecht zum gebrochenen Strahl */}
        {zeigeDipol && (
          <g transform={`translate(${cx},${cy}) rotate(${-thetaTDeg})`}>
            <ellipse cx="0" cy="-16" rx="7" ry="15" fill="var(--due)" fillOpacity="0.22" stroke="var(--due)" strokeWidth="1.3" />
            <ellipse cx="0" cy="16" rx="7" ry="15" fill="var(--due)" fillOpacity="0.22" stroke="var(--due)" strokeWidth="1.3" />
            <line x1="-16" y1="0" x2="16" y2="0" stroke="var(--due)" strokeWidth="2" />
          </g>
        )}

        {/* Left of the ray start and end-anchored, so the label never sits on the ray itself. */}
        <text x={Math.max(48, einX - 5)} y={einY + 4} textAnchor="end" fontSize="9" fill="var(--accent)">θ₁ = {thetaDeg}°</text>
        <text x={gebX + 5} y={gebY - 2} fontSize="9" fill="var(--x1)">{mitIndex(`θ_t = ${de(thetaTDeg)}°`)}</text>

        {/* Zwischenwinkel reflektiert <-> gebrochen */}
        <path
          d={`M ${cx + Math.sin(thetaRad) * 22} ${cy - Math.cos(thetaRad) * 22} A 22 22 0 0 1 ${cx + Math.sin(thetaT) * 22} ${cy + Math.cos(thetaT) * 22}`}
          fill="none"
          stroke={istBrewster ? "var(--ok)" : "var(--due)"}
          strokeWidth={istBrewster ? 2.4 : 1.5}
        />
        <text x={cx + 26} y={cy - 4} fontSize="9.2" fontWeight="600" fill={istBrewster ? "var(--ok)" : "var(--due)"}>
          {istBrewster ? mitIndex("≈ 90° (θ_B)") : `${(180 - thetaDeg - thetaTDeg).toFixed(0)}°`}
        </text>

        {/* Polarisations-Symbole */}
        <circle cx={midRefX} cy={midRefY} r="4" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.4" />
        <circle cx={midRefX} cy={midRefY} r="1.4" fill="var(--ok)" />
        {!istBrewster && (
          <line x1={midRefX - 6} y1={midRefY - 6} x2={midRefX + 6} y2={midRefY + 6} stroke="var(--due)" strokeWidth="1.6" />
        )}

        {/* Live R_p / R_s Balken */}
        <rect x="234" y="10" width="98" height="68" rx="5" fill="var(--paper)" stroke="var(--rule)" />
        <text x="242" y="23" fontSize="8.8" fontWeight="600" fill="var(--ink)">Reflexion</text>
        <text x="242" y="37" fontSize="8.5" fill={istBrewster ? "var(--ok)" : "var(--due)"}>
          {mitIndex(`R_p: ${de(rpClamped * 100)} %`)}
        </text>
        <rect x="242" y="40" width="80" height="5" rx="2.5" fill="var(--faint)" />
        <rect x="242" y="40" width={Math.max(2, rpClamped * 80)} height="5" rx="2.5" fill={istBrewster ? "var(--ok)" : "var(--due)"} />
        <text x="242" y="57" fontSize="8.5" fill="var(--x1)">
          {mitIndex(`R_s: ${de(rsClamped * 100)} %`)}
        </text>
        <rect x="242" y="60" width="80" height="5" rx="2.5" fill="var(--faint)" />
        <rect x="242" y="60" width={Math.max(2, rsClamped * 80)} height="5" rx="2.5" fill="var(--x1)" />
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <label className="cw-feld">
          <span className="cw-klein">
            <strong>Einfallswinkel <Text text="$\theta_1$" />:</strong> {thetaDeg}° (<Text text={`$\\theta_B = ${deTex(brewsterDeg)}^\\circ$`} />)
          </span>
          <input
            type="range"
            min={10}
            max={82}
            step={1}
            value={thetaDeg}
            onClick={stoppEvent}
            onPointerDown={stoppEvent}
            onChange={(e) => setThetaDeg(Number(e.target.value))}
          />
        </label>
        {vid === "b-r1-c" && (
          <label className="cw-feld">
            <span className="cw-klein">
              <strong>Verhältnis <Text text="$n_2/n_1$" />:</strong> {de(n2, 2)}
            </span>
            <input
              type="range"
              min={1.2}
              max={2.0}
              step={0.05}
              value={n2}
              onClick={stoppEvent}
              onPointerDown={stoppEvent}
              onChange={(e) => setN2(Number(e.target.value))}
            />
          </label>
        )}
      </div>
    </div>
  );
}

/* ── 4. herleitung-fluss (echte Brainfog-Rechenzeile mit Subgrid-Parent!) ── */

const RESIDUUM_ZEILEN_KLASSISCH: readonly BrettRechenzeile[] = [
  {
    links: "$f(z)$",
    rechts: "$\\frac{a_{-2}}{(z-z_0)^2} + \\frac{a_{-1}}{z-z_0} + a_0 + a_1(z-z_0) + \\dots$",
  },
  {
    links: "$(z-z_0)^2 f(z)$",
    rechts: "$a_{-2} + a_{-1}(z-z_0) + a_0(z-z_0)^2 + a_1(z-z_0)^3 + \\dots$",
  },
  {
    links: "$\\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$",
    rechts: "$0 + a_{-1} + 2 a_0(z-z_0) + 3 a_1(z-z_0)^2 + \\dots$",
  },
  {
    links: "$\\lim_{z\\to z_0} \\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$",
    rechts: "$a_{-1} + 2 a_0\\cdot 0 + 3 a_1\\cdot 0 + \\dots$",
  },
  {
    links: "$\\lim_{z\\to z_0} \\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$",
    rechts: "$a_{-1}$",
  },
  {
    links: "$\\operatorname{Res}(f, z_0)$",
    rechts: "$\\lim_{z\\to z_0} \\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$",
  },
];

// Surgical 1-term-per-step lines so Brainfog's umformung() LCS diff keeps unchanged terms rock-steady
// and animates ONLY the single changed/moved term with the cursor (never wiping the whole line!).
// Every "warum" names the reason for the step, not the keystroke: a tutor who reads only this
// column aloud has already explained the derivation.
const RESIDUUM_ZEILEN_FOKUSSIERT: readonly BrettRechenzeile[] = [
  {
    links: "$(z-z_0)^2 f(z)$",
    rechts: "$a_{-2} + a_{-1}(z-z_0) + a_0(z-z_0)^2 + \\dots$",
    warum: "Laurent-Reihe mal $(z-z_0)^2$: kein Nenner mehr",
  },
  {
    links: "$\\frac{d}{dz} (z-z_0)^2 f(z)$",
    rechts: "$a_{-1} + 2 a_0(z-z_0) + \\dots$",
    warum: "Ableiten: die Konstante $a_{-2}$ fällt weg",
  },
  {
    links: "$\\lim_{z\\to z_0} \\frac{d}{dz} (z-z_0)^2 f(z)$",
    rechts: "$a_{-1}$",
    warum: "$z \\to z_0$: jeder Term mit $(z-z_0)$ wird $0$",
  },
  {
    links: "$\\lim_{z\\to z_0} \\frac{d}{dz} (z-z_0)^2 f(z)$",
    rechts: "$\\operatorname{Res}(f, z_0)$",
    warum: "Definition: $\\operatorname{Res}(f, z_0) = a_{-1}$",
  },
];

// One notation for Brewster in every tile: θ_B (incidence at the Brewster angle) and θ_t (refracted).
const BREWSTER_ZEILEN_KLASSISCH: readonly BrettRechenzeile[] = [
  { links: "$n_1 \\sin(\\theta_B)$", rechts: "$n_2 \\sin(\\theta_t)$" },
  { links: "$\\theta_B + \\theta_t$", rechts: "$90^\\circ$" },
  { links: "$\\theta_t$", rechts: "$90^\\circ - \\theta_B$" },
  { links: "$n_1 \\sin(\\theta_B)$", rechts: "$n_2 \\sin(90^\\circ - \\theta_B)$" },
  { links: "$n_1 \\sin(\\theta_B)$", rechts: "$n_2 \\cos(\\theta_B)$" },
  { links: "$\\tan(\\theta_B)$", rechts: "$\\frac{n_2}{n_1}$" },
];

const BREWSTER_ZEILEN_FOKUSSIERT: readonly BrettRechenzeile[] = [
  {
    links: "$n_1 \\sin(\\theta_B)$",
    rechts: "$n_2 \\sin(\\theta_t)$",
    warum: "Snellius, Einfall unter $\\theta_B$",
  },
  {
    links: "$n_1 \\sin(\\theta_B)$",
    rechts: "$n_2 \\sin(90^\\circ - \\theta_B)$",
    warum: "Brewster: Reflex $\\perp$ gebrochener Strahl, also $\\theta_t = 90^\\circ - \\theta_B$",
  },
  {
    links: "$n_1 \\sin(\\theta_B)$",
    rechts: "$n_2 \\cos(\\theta_B)$",
    warum: "$\\sin(90^\\circ - x) = \\cos x$",
  },
  {
    links: "$n_1 \\tan(\\theta_B)$",
    rechts: "$n_2$",
    warum: "durch $\\cos(\\theta_B)$ teilen",
  },
  {
    links: "$\\tan(\\theta_B)$",
    rechts: "$\\frac{n_2}{n_1}$",
    warum: "durch $n_1$ teilen",
  },
];

function HerleitungFlussKachel({ variante, parameter, kontext }: KachelProps) {
  const istBrewster = kontext?.thema === "brewster";
  const vid = kontext?.varianteId;
  const fokusZeilen = istBrewster ? BREWSTER_ZEILEN_FOKUSSIERT : RESIDUUM_ZEILEN_FOKUSSIERT;
  const klassischZeilen = istBrewster ? BREWSTER_ZEILEN_KLASSISCH : RESIDUUM_ZEILEN_KLASSISCH;

  const [sichtbar, setSichtbar] = useState<number>(() =>
    variante === "A" ? klassischZeilen.length : Math.round(clampParam(parameter, 2, fokusZeilen.length, 2)),
  );
  const [spielRun, setSpielRun] = useState<number>(0);
  const [spielZeile, setSpielZeile] = useState<number | null>(null);
  const [autoSpielt, setAutoSpielt] = useState<boolean>(false);
  const [fadingWahl, setFadingWahl] = useState<number | null>(null);

  useEffect(() => {
    if (!autoSpielt) return;
    if (spielZeile === null || spielZeile >= fokusZeilen.length - 1) {
      const ende = window.setTimeout(() => setAutoSpielt(false), FORMEL_DAUER + 200);
      return () => window.clearTimeout(ende);
    }
    const timer = window.setTimeout(() => {
      const naechste = spielZeile + 1;
      setSichtbar((s) => Math.max(s, naechste + 1));
      setSpielZeile(naechste);
      setSpielRun((r) => r + 1);
    }, FORMEL_DAUER + 300);
    return () => window.clearTimeout(timer);
  }, [autoSpielt, spielZeile, fokusZeilen.length]);

  function spieleAlle() {
    setSichtbar(1);
    setSpielZeile(0);
    setSpielRun((r) => r + 1);
    setAutoSpielt(true);
  }

  function spieleZeile(idx: number) {
    setAutoSpielt(false);
    setSichtbar((s) => Math.max(s, idx + 1));
    setSpielZeile(idx);
    setSpielRun((r) => r + 1);
  }

  function naechsterSchritt() {
    setAutoSpielt(false);
    if (sichtbar < fokusZeilen.length) {
      const neuIdx = sichtbar;
      setSichtbar(neuIdx + 1);
      setSpielZeile(neuIdx);
      setSpielRun((r) => r + 1);
    } else {
      setSichtbar(1);
      setSpielZeile(0);
      setSpielRun((r) => r + 1);
    }
  }

  // Round 2 A: Fading-Lücke beim Ableitungsschritt (Sweller Worked Example -> Fading)
  if (vid === "h-r2-a") {
    const zeigeRest = fadingWahl === 0;
    const gezeigt = zeigeRest ? RESIDUUM_ZEILEN_FOKUSSIERT : RESIDUUM_ZEILEN_FOKUSSIERT.slice(0, 1);
    return (
      <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
        <div className="cw-herl-ziel">
          <span className="cw-klein">
            <strong>Ziel-Anker:</strong>{" "}
            <Text text={"$\\operatorname{Res}(f,z_0) = \\lim_{z\\to z_0}\\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$"} />
          </span>
        </div>
        <div className="cw-rechnung-scroll">
          <div className="brett-el brett-rechnung cw-rechnung-wrap">
            {gezeigt.map((z, i) => (
              <Rechenzeile
                key={zeigeRest && i === 1 ? `fade-${spielRun}` : i}
                nr={i}
                zeile={z}
                vorher={i > 0 ? RESIDUUM_ZEILEN_FOKUSSIERT[i - 1] : undefined}
                spielt={zeigeRest && i === 1}
                ort="Herleitung"
                kennung="ab-herl-fading"
              />
            ))}
          </div>
        </div>
        {!zeigeRest ? (
          <div className="cw-fading-box">
            <span className="cw-klein">
              <strong>Fading-Lücke (Schritt 2):</strong> Was bleibt nach <Text text="$\frac{d}{dz}$" /> von{" "}
              <Text text="$a_{-2} + a_{-1}(z-z_0) + a_0(z-z_0)^2 + \dots$" /> übrig?
            </span>
            <div className="cw-tags">
              {[
                "$a_{-1} + 2a_0(z-z_0) + \\dots$",
                "$a_{-2} + a_{-1}$",
                "$2a_{-2}(z-z_0)$",
              ].map((opt, idx) => (
                <button
                  key={opt}
                  type="button"
                  className={`cw-filter-chip${fadingWahl === idx ? " aktiv" : ""}`}
                  onClick={(e) => {
                    stoppEvent(e);
                    setFadingWahl(idx);
                    if (idx === 0) setSpielRun((r) => r + 1);
                  }}
                >
                  <Text text={opt} />
                </button>
              ))}
            </div>
            {fadingWahl !== null && fadingWahl !== 0 && (
              <span className="cw-klein cw-text-warn">
                Hinweis: <Text text="$a_{-2}$" /> hängt nicht von <Text text="$z$" /> ab, seine Ableitung ist <Text text="$0$" />. Aus <Text text="$a_{-1}(z-z_0)$" /> wird <Text text="$a_{-1}$" />.
              </span>
            )}
          </div>
        ) : (
          <div className="cw-zeile-abstand">
            <span className="cw-klein cw-text-ok">
              ✓ Richtig: <Text text="$a_{-2}$" /> fällt weg, <Text text="$a_{-1}$" /> steht jetzt ohne Faktor da.
            </span>
            <button
              type="button"
              className="cw-mini-knopf"
              onClick={(e) => {
                stoppEvent(e);
                setFadingWahl(null);
              }}
            >
              ↺ Wiederholen
            </button>
          </div>
        )}
      </div>
    );
  }

  // Round 2 B: 2-Spalten-Kopplung (Links Laurent-Intuition <-> Rechts Rechenschritt)
  if (vid === "h-r2-b") {
    return (
      <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">2-Spalten-Kopplung: Intuition ↔ Rechnung</strong>
          <span className="cw-klein cw-muted">kein blinder Trick</span>
        </div>
        <div className="cw-vergleich-grid">
          <div className="cw-vergleich-kopf ton-accent">
            <strong className="cw-klein">Warum man mit <Text text="$(z-z_0)^2$" /> multipliziert</strong>
          </div>
          <div className="cw-vergleich-kopf ton-ok">
            <strong className="cw-klein">Was dabei mit jedem Term passiert</strong>
          </div>
          <div className="cw-vergleich-zeile">
            <div className="cw-vergleich-zelle">
              <strong>1. Störer:</strong> <Text text="$\frac{a_{-2}}{(z-z_0)^2}$" /> wächst bei <Text text="$z \to z_0$" /> über alle Grenzen
            </div>
            <div className="cw-vergleich-zelle">
              <Text text="$\cdot(z-z_0)^2 \implies a_{-2}$" /> (nur noch eine Konstante)
            </div>
          </div>
          <div className="cw-vergleich-zeile">
            <div className="cw-vergleich-zelle">
              <strong>2. Gesucht:</strong> <Text text="$a_{-1}$" /> sitzt jetzt als <Text text="$a_{-1}(z-z_0)$" />
            </div>
            <div className="cw-vergleich-zelle">
              <Text text="$\frac{d}{dz}$" /> löscht <Text text="$a_{-2}$" /> und lässt <Text text="$a_{-1}$" /> allein stehen
            </div>
          </div>
        </div>
        <div className="cw-rechnung-scroll">
          <div className="brett-el brett-rechnung cw-rechnung-wrap">
            {RESIDUUM_ZEILEN_FOKUSSIERT.slice(1).map((z, i) => (
              <Rechenzeile
                key={i}
                nr={i}
                zeile={z}
                vorher={RESIDUUM_ZEILEN_FOKUSSIERT[i]}
                spielt={false}
                ort="Herleitung"
                kennung="ab-herl-2sp"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Variant A: Classic 6-line chain (ALL visible at once, NO Ziel-Anker, NO Warum-column, NO term colors)
  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">
            Klassische {klassischZeilen.length}-Zeilen-Gleichungskette (ohne Ziel-Anker)
          </strong>
          <span className="cw-klein cw-muted">alles sofort sichtbar</span>
        </div>
        <div className="cw-rechnung-scroll">
          <div className="brett-el brett-rechnung cw-rechnung-wrap ohne-warum">
            {klassischZeilen.map((z, i) => (
              <Rechenzeile
                key={i}
                nr={i}
                zeile={z}
                vorher={i > 0 ? klassischZeilen[i - 1] : undefined}
                spielt={false}
                ort="Herleitung"
                kennung="ab-herl-A"
              />
            ))}
          </div>
        </div>
        <div className="cw-herl-hinweis">
          Kein Ziel-Anker oben, keine Term-Farben und keine „Warum“-Spalte rechts.
        </div>
      </div>
    );
  }

  // Variant B (or standard catalog / lesson): Ziel-Anker + progressive reveal + color-coded terms + Warum column + cursor animation!
  const gezeigte = fokusZeilen.slice(0, sichtbar);
  const zielFormel = istBrewster
    ? "$\\tan(\\theta_B) = \\frac{n_2}{n_1}$"
    : "$\\operatorname{Res}(f,z_0) = \\lim_{z\\to z_0}\\frac{d}{dz}\\big[\\htmlClass{t-faktor}{(z-z_0)^2} f(z)\\big]$";

  return (
    <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
      <div className="cw-herl-ziel">
        <span className="cw-klein">
          <strong>Ziel-Anker:</strong>{" "}
          <Text
            text={
              istBrewster
                ? zielFormel
                : "$\\operatorname{Res}(f,z_0) = \\lim_{z\\to z_0}\\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$"
            }
          />
        </span>
      </div>

      <div className="cw-zeile-abstand">
        <div className="cw-tags">
          {fokusZeilen.map((_, idx) => (
            <button
              key={idx}
              type="button"
              className={`cw-mini-knopf${spielZeile === idx ? " aktiv" : ""}`}
              title="Diesen Umformungsschritt mit Brainfogs Cursor-Animation abspielen"
              onClick={(e) => {
                stoppEvent(e);
                spieleZeile(idx);
              }}
            >
              ▶ Schritt {idx + 1}
            </button>
          ))}
        </div>
        <div className="cw-tags">
          <button
            type="button"
            className={`cw-mini-knopf${autoSpielt ? " aktiv" : ""}`}
            title="Alle Umformungsschritte flüssig nacheinander abspielen"
            onClick={(e) => {
              stoppEvent(e);
              if (autoSpielt) setAutoSpielt(false);
              else spieleAlle();
            }}
          >
            {autoSpielt ? "⏹ Stopp" : "▶ Alle Schritte"}
          </button>
          <button
            type="button"
            className="cw-mini-knopf aktiv"
            onClick={(e) => {
              stoppEvent(e);
              naechsterSchritt();
            }}
          >
            {sichtbar < fokusZeilen.length ? "Nächster Schritt →" : "↺ Von Schritt 1"}
          </button>
        </div>
      </div>

      {/* Direkter Grid-Parent .brett-el.brett-rechnung für subgrid in formel.css! */}
      <div className="cw-rechnung-scroll">
        <div className="brett-el brett-rechnung cw-rechnung-wrap">
          {gezeigte.map((z, i) => {
            const aktiv = spielZeile === i;
            return (
              <Rechenzeile
                key={aktiv ? `${i}:${spielRun}` : i}
                nr={i}
                zeile={z}
                vorher={i > 0 ? fokusZeilen[i - 1] : undefined}
                spielt={aktiv}
                ort="Herleitung"
                kennung={`ab-herl-B`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ── 5. vergleich-zwei-faelle ────────────────────────────────────────────── */

type VergleichZeileKey = "alle" | "feld" | "fresnel" | "brewster" | "symbol";

const VERGLEICH_ZEILEN = [
  {
    key: "feld" as const,
    merkmal: "Feldrichtung",
    s: "$\\vec{E} \\perp$ Einfallsebene",
    p: "$\\vec{E} \\parallel$ Einfallsebene",
  },
  {
    // The formulas are the reason for the Brewster row below: tan → ∞ at θ₁ + θ_t = 90°.
    key: "fresnel" as const,
    merkmal: "Fresnel",
    s: "$r_s = -\\frac{\\sin(\\theta_1-\\theta_t)}{\\sin(\\theta_1+\\theta_t)}$",
    p: "$r_p = \\frac{\\tan(\\theta_1-\\theta_t)}{\\tan(\\theta_1+\\theta_t)}$",
  },
  {
    key: "brewster" as const,
    merkmal: "Brewster-Winkel",
    s: "$R_s(\\theta_B) > 0$ (reflektiert)",
    p: "$R_p(\\theta_B) = 0$ (voll transmittiert)",
  },
  {
    key: "symbol" as const,
    merkmal: "Skizzen-Symbol",
    s: "Kreispunkt $\\odot$ (aus Ebene)",
    p: "Doppelpfeil $\\leftrightarrow$ (in Ebene)",
  },
];

function VergleichZweiFaelleKachel({ variante, parameter }: KachelProps) {
  const [fokus, setFokus] = useState<VergleichZeileKey>(() => {
    // The start row keeps its old mapping (the Brewster row for the usual parameter); the
    // Fresnel row is reached by its chip only.
    const idx = Math.round(clampParam(parameter, 0, 3, 1));
    return (["alle", "feld", "brewster", "symbol"] as const)[idx] ?? "alle";
  });

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">s- vs. p-Polarisation (Entwurf A)</strong>
          <span className="cw-klein cw-muted">Fließtext</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="Bei der s-Polarisation schwingt $\vec{E}$ senkrecht zur Einfallsebene ($\odot$), und am Brewster-Winkel wird weiter reflektiert ($R_s(\theta_B) > 0$). Bei der p-Polarisation schwingt $\vec{E}$ in der Einfallsebene ($\leftrightarrow$), und am Brewster-Winkel wird nichts reflektiert ($R_p(\theta_B) = 0$)." />
        </div>
      </div>
    );
  }

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">s- vs. p-Polarisation</strong>
        <div className="cw-tags" onClick={stoppEvent}>
          {(
            [
              ["alle", "Alle"],
              ["feld", "Feldrichtung"],
              ["fresnel", "Fresnel"],
              ["brewster", "Brewster"],
              ["symbol", "Symbol"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`cw-mini-knopf${fokus === id ? " aktiv" : ""}`}
              onClick={(e) => {
                stoppEvent(e);
                setFokus(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="cw-vergleich-grid">
        <div className="cw-vergleich-kopf ton-ok">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" fill="none" stroke="var(--ok)" strokeWidth="1.6" />
            <circle cx="8" cy="8" r="2.2" fill="var(--ok)" />
          </svg>
          <strong className="cw-klein">s-Polarisation</strong>
        </div>
        <div className="cw-vergleich-kopf ton-due">
          <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true">
            <line x1="3" y1="8" x2="15" y2="8" stroke="var(--due)" strokeWidth="1.8" />
            <polygon points="1,8 5,5 5,11" fill="var(--due)" />
            <polygon points="17,8 13,5 13,11" fill="var(--due)" />
          </svg>
          <strong className="cw-klein">p-Polarisation</strong>
        </div>

        {VERGLEICH_ZEILEN.map((z) => {
          const hervorgehoben = fokus === "alle" || fokus === z.key;
          const istFokus = hervorgehoben && fokus === z.key;
          return (
            <div key={z.key} className={`cw-vergleich-zeile${hervorgehoben ? "" : " gedimmt"}`}>
              <div className={`cw-vergleich-zelle${istFokus ? " fokus" : ""}`}>
                <span className="cw-muted">{z.merkmal}: </span>
                <Text text={z.s} />
              </div>
              <div className={`cw-vergleich-zelle${istFokus ? " fokus" : ""}`}>
                <span className="cw-muted">{z.merkmal}: </span>
                <Text text={z.p} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="cw-herl-hinweis">
        <strong>Merksatz:</strong>{" "}
        <Text text="Bei $\theta_B$ ist $\theta_1 + \theta_t = 90^\circ$, der Nenner von $r_p$ wird unendlich: nur $R_p$ verschwindet, der Reflex ist rein s-polarisiert." />
      </div>
    </div>
  );
}

/* ── 6. prozess-system ───────────────────────────────────────────────────── */

type ProzessBranch = "cauchy" | "residuen" | "kein-satz";

function ProzessSystemKachel({ variante, parameter }: KachelProps) {
  const [branch, setBranch] = useState<ProzessBranch>(() => {
    const idx = Math.round(clampParam(parameter, 0, 2, 1));
    return (["cauchy", "residuen", "kein-satz"] as const)[idx] ?? "residuen";
  });

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Komplexe Integrale (Entwurf A)</strong>
          <span className="cw-klein cw-muted">lineare Checkliste</span>
        </div>
        <ol className="cw-liste cw-muted">
          <li><Text text="Funktion $f(z)$ auf Holomorphie im Gebiet prüfen" /></li>
          <li><Text text="Isolierte Singularitäten $z_k$ im Innern von $\gamma$ suchen" /></li>
          <li><Text text="Cauchy-Integralsatz ($\oint f\,dz=0$) oder Residuensatz anwenden" /></li>
          <li><Text text="Sonst den Weg $z(t)$ einsetzen und direkt integrieren" /></li>
        </ol>
      </div>
    );
  }

  const pfadInfo: Record<ProzessBranch, string> = {
    cauchy: "Analytisch (holomorph) auf und innerhalb von $\\gamma$, keine Singularität $\\implies \\oint_\\gamma f(z)\\,dz = 0$.",
    residuen:
      "Analytisch bis auf isolierte Singularitäten innerhalb von $\\gamma$ $\\implies \\oint_\\gamma f(z)\\,dz = 2\\pi i \\sum_{\\text{innen}} \\operatorname{Res}(f, z_k)$ (Umlauf gegen den Uhrzeigersinn).",
    "kein-satz":
      "Nicht analytisch (z. B. $\\bar{z}$ oder $|z|^2$): kein Satz hilft $\\implies$ Weg einsetzen: $\\int_a^b f(z(t))\\,z'(t)\\,dt$.",
  };

  const istAnalytischAktiv = branch === "cauchy" || branch === "residuen";
  const istPoleAktiv = branch === "residuen";

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text="Entscheidungsbaum: $\oint_\gamma f(z)\,dz$" />
        </strong>
        <div className="cw-tags" onClick={stoppEvent}>
          {(
            [
              ["cauchy", "Cauchy"],
              ["residuen", "Residuensatz"],
              ["kein-satz", "Nicht analytisch"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`cw-mini-knopf${branch === id ? " aktiv" : ""}`}
              onClick={(e) => {
                stoppEvent(e);
                setBranch(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 156" role="img" aria-label="Entscheidungsbaum für komplexe Integrale">
        <rect x="4" y="4" width="332" height="148" rx="6" fill="var(--sheet)" />
        {/* Kanten */}
        <path
          d="M 98 56 L 122 56 L 122 30 L 148 30"
          fill="none"
          stroke={branch === "cauchy" ? "var(--ok)" : "var(--rule-stark)"}
          strokeWidth={branch === "cauchy" ? 2.2 : 1.2}
        />
        <text x="102" y="24" fontSize="8.2" fill={branch === "cauchy" ? "var(--ok)" : "var(--muted)"}>ja (0 Pole)</text>

        <path
          d="M 55 78 L 55 106"
          fill="none"
          stroke={branch === "kein-satz" ? "var(--bad)" : "var(--rule-stark)"}
          strokeWidth={branch === "kein-satz" ? 2.2 : 1.2}
        />
        <text x="61" y="96" fontSize="8.2" fill={branch === "kein-satz" ? "var(--bad)" : "var(--muted)"}>nein</text>

        <path
          d="M 98 66 L 148 84"
          fill="none"
          stroke={istPoleAktiv ? "var(--accent)" : "var(--rule-stark)"}
          strokeWidth={istPoleAktiv ? 2.2 : 1.2}
        />
        <text x="94" y="99" fontSize="8.2" fill={istPoleAktiv ? "var(--accent)" : "var(--muted)"}>bis auf Pole</text>
        <line
          x1="226"
          y1="84"
          x2="246"
          y2="84"
          stroke={istPoleAktiv ? "var(--accent)" : "var(--rule-stark)"}
          strokeWidth={istPoleAktiv ? 2.2 : 1.2}
        />
        <line
          x1="289"
          y1="103"
          x2="289"
          y2="115"
          stroke={istPoleAktiv ? "var(--ok)" : "var(--rule-stark)"}
          strokeWidth={istPoleAktiv ? 2.2 : 1.2}
        />

        {/* Knoten 1 */}
        <g onClick={(e) => { stoppEvent(e); setBranch("cauchy"); }} style={{ cursor: "pointer" }}>
          <rect x="12" y="42" width="86" height="36" rx="6" fill={istAnalytischAktiv ? "var(--accent-soft)" : "var(--paper)"} stroke={istAnalytischAktiv ? "var(--accent)" : "var(--rule-stark)"} strokeWidth="1.5" />
          <text x="55" y="57" textAnchor="middle" fontSize="8.8" fontWeight="600" fill="var(--ink)">1. Analytisch</text>
          <text x="55" y="70" textAnchor="middle" fontSize="8.2" fill="var(--muted)">innerhalb von γ?</text>
        </g>

        {/* Cauchy */}
        <g onClick={(e) => { stoppEvent(e); setBranch("cauchy"); }} style={{ cursor: "pointer" }}>
          <rect x="148" y="12" width="118" height="34" rx="6" fill={branch === "cauchy" ? "var(--accent-soft)" : "var(--paper)"} stroke={branch === "cauchy" ? "var(--ok)" : "var(--rule)"} strokeWidth={branch === "cauchy" ? 1.8 : 1.1} />
          <text x="207" y="27" textAnchor="middle" fontSize="8.6" fontWeight="600" fill={branch === "cauchy" ? "var(--ok)" : "var(--ink)"}>Cauchy-Integralsatz</text>
          <text x="207" y="39" textAnchor="middle" fontSize="8.2" fill="var(--muted)">∮ f(z) dz = 0</text>
        </g>

        {/* Nicht analytisch */}
        <g onClick={(e) => { stoppEvent(e); setBranch("kein-satz"); }} style={{ cursor: "pointer" }}>
          <rect x="12" y="106" width="108" height="34" rx="6" fill={branch === "kein-satz" ? "var(--accent-soft)" : "var(--paper)"} stroke={branch === "kein-satz" ? "var(--bad)" : "var(--rule)"} strokeWidth={branch === "kein-satz" ? 1.8 : 1.1} />
          <text x="66" y="121" textAnchor="middle" fontSize="8.5" fontWeight="600" fill={branch === "kein-satz" ? "var(--bad)" : "var(--ink)"}>Parametrisieren</text>
          <text x="66" y="133" textAnchor="middle" fontSize="8" fill="var(--muted)">z(t) einsetzen, integrieren</text>
        </g>

        {/* Isolierte Pole */}
        <g onClick={(e) => { stoppEvent(e); setBranch("residuen"); }} style={{ cursor: "pointer" }}>
          <rect x="148" y="66" width="78" height="36" rx="6" fill={istPoleAktiv ? "var(--accent-soft)" : "var(--paper)"} stroke={istPoleAktiv ? "var(--accent)" : "var(--rule)"} strokeWidth={istPoleAktiv ? 1.8 : 1.1} />
          <text x="187" y="81" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="var(--ink)">2. Welche Pole</text>
          <text x="187" y="94" textAnchor="middle" fontSize="8.2" fill="var(--muted)">liegen innen?</text>
        </g>

        {/* Residuen */}
        <g onClick={(e) => { stoppEvent(e); setBranch("residuen"); }} style={{ cursor: "pointer" }}>
          <rect x="246" y="66" width="84" height="37" rx="6" fill={istPoleAktiv ? "var(--accent-soft)" : "var(--paper)"} stroke={istPoleAktiv ? "var(--accent)" : "var(--rule)"} strokeWidth={istPoleAktiv ? 1.8 : 1.1} />
          <text x="288" y="81" textAnchor="middle" fontSize="8.4" fontWeight="600" fill="var(--ink)">3. Residuen</text>
          <text x="288" y="94" textAnchor="middle" fontSize="8" fill="var(--muted)">dort berechnen</text>
        </g>

        {/* Ergebnis */}
        <g onClick={(e) => { stoppEvent(e); setBranch("residuen"); }} style={{ cursor: "pointer" }}>
          <rect x="236" y="115" width="96" height="28" rx="6" fill={istPoleAktiv ? "var(--accent-soft)" : "var(--paper)"} stroke={istPoleAktiv ? "var(--ok)" : "var(--rule)"} strokeWidth={istPoleAktiv ? 1.8 : 1.1} />
          <text x="284" y="133" textAnchor="middle" fontSize="8.6" fontWeight="600" fill={istPoleAktiv ? "var(--ok)" : "var(--ink)"}>4. 2πi · Σ Res</text>
        </g>
      </svg>

      <div className="cw-formel-kasten">
        <Text text={pfadInfo[branch]} />
      </div>
    </div>
  );
}

/* ── 7. potential-niveaus ────────────────────────────────────────────────── */

function PotentialNiveausKachel({ variante, parameter }: KachelProps) {
  const [n, setN] = useState<1 | 2 | 3>(() => {
    const idx = Math.round(clampParam(parameter, 1, 3, 2));
    return idx === 1 ? 1 : idx === 3 ? 3 : 2;
  });
  const [breiteFaktor, setBreiteFaktor] = useState<number>(1.0);
  const [endlich, setEndlich] = useState<boolean>(true);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Potentialtopf (Entwurf A)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 124" role="img" aria-label="Statisches Potentialtopf-Schema">
          <rect x="4" y="4" width="332" height="116" rx="6" fill="var(--sheet)" />
          <polyline points="102,14 102,106 238,106 238,14" fill="none" stroke="var(--ink)" strokeWidth="2" />
          {[1, 2, 3].map((lvl) => {
            const y = 106 - (lvl * lvl) * 9;
            return <line key={lvl} x1="102" y1={y} x2="238" y2={y} stroke="var(--muted)" strokeDasharray="4 3" />;
          })}
          <text x="246" y="99" fontSize="8.5" fill="var(--muted)">E₁</text>
          <text x="246" y="72" fontSize="8.5" fill="var(--muted)">E₂</text>
          <text x="246" y="28" fontSize="8.5" fill="var(--muted)">E₃</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$E_n = \frac{\hbar^2 \pi^2 n^2}{2 m L^2} \quad (\text{ohne } \psi_n(x) \text{, ohne endliche Wand})$" />
        </div>
      </div>
    );
  }

  const halfPx = 68 * breiteFaktor;
  const xMid = 170;
  const xLeft = xMid - halfPx;
  const xRight = xMid + halfPx;
  const wellBottom = 142;

  // Energies in units of E₁ of the infinite well with L = 1, measured from the well bottom.
  // z0 = 4,4·L keeps the wall height V₀ = (8,8/π)² ≈ 7,8 fixed while the width changes and
  // still binds three states at the narrow end (z0 = 3,3 > π). The well is shallow on purpose:
  // the levels drop visibly below the infinite well and the wave reaches far into the wall.
  const PX_PRO_ENERGIE = 7;
  const z0 = 4.4 * breiteFaktor;
  const v0 = (8.8 / Math.PI) ** 2;
  const energie = (z: number) => ((2 * z) / (Math.PI * breiteFaktor)) ** 2;
  const zustandVon = (lvl: number) =>
    (endlich ? topfZustand(lvl, z0) : null) ?? topfZustandUnendlich(lvl);
  const yVon = (e: number) => wellBottom - e * PX_PRO_ENERGIE;

  const zustand = zustandVon(n);
  const eN = energie(zustand.z);
  const eUnendlich = (n * n) / (breiteFaktor * breiteFaktor);
  const yLevel = yVon(eN);
  const wellTop = yVon(v0);
  const amp = 13;
  // Decay length 1/κ in the same length unit as L (the half width a is L/2).
  const eindringtiefe = breiteFaktor / 2 / zustand.kappaA;

  const pts: string[] = [];
  for (let i = 0; i <= 160; i++) {
    const u = -1.75 + (3.5 * i) / 160;
    const sx = xMid + u * halfPx;
    if (sx < 14 || sx > 326) continue;
    const sy = yLevel - topfPsi(n, zustand, u) * amp;
    pts.push(`${sx.toFixed(1)},${sy.toFixed(1)}`);
  }
  const knotenX = topfKnoten(n, zustand).map((u) => xMid + u * halfPx);

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$E_${n} = ${deTex(eN, 2)}\\,E_1^{\\infty},\\; \\text{Knoten} = ${n - 1}$`} />
          {endlich && <span className="cw-pille cw-pille-neutral" style={{ marginLeft: 6 }}>∞-Topf: {de(eUnendlich, 2)}</span>}
        </strong>
        <div className="cw-tags" onClick={stoppEvent}>
          {([1, 2, 3] as const).map((level) => (
            <button
              key={level}
              type="button"
              className={`cw-mini-knopf${n === level ? " aktiv" : ""}`}
              onClick={(e) => {
                stoppEvent(e);
                setN(level);
              }}
            >
              n={level}
            </button>
          ))}
          <button
            type="button"
            className={`cw-mini-knopf${endlich ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setEndlich((prev) => !prev);
            }}
          >
            {endlich ? "Endlich" : "∞-Topf"}
          </button>
        </div>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Energieniveaus und Wellenfunktion im Potentialtopf">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        <path
          d={
            endlich
              ? `M 16 ${wellTop} L ${xLeft} ${wellTop} L ${xLeft} ${wellBottom} L ${xRight} ${wellBottom} L ${xRight} ${wellTop} L 324 ${wellTop}`
              : `M ${xLeft} 12 L ${xLeft} ${wellBottom} L ${xRight} ${wellBottom} L ${xRight} 12`
          }
          fill="none"
          stroke="var(--ink)"
          strokeWidth="2"
        />
        {endlich && (
          <text x="20" y={wellTop - 5} fontSize="8.3" fill="var(--muted)">V₀ = {de(v0)}</text>
        )}
        <text x={xMid} y={wellBottom + 14} textAnchor="middle" fontSize="8.6" fill="var(--muted)">
          {endlich
            ? `ψ dringt in die Wand ein (Tiefe 1/κ = ${de(eindringtiefe, 2)}): Eₙ liegt tiefer als im ∞-Topf`
            : "Unendliche Wände: ψ = 0 am Rand, Eₙ = n²/L² (in E₁ bei L = 1)"}
        </text>

        {[1, 2, 3].map((lvl) => {
          const y = yVon(energie(zustandVon(lvl).z));
          return (
            <line
              key={lvl}
              x1={xLeft + 2}
              y1={y}
              x2={xRight - 2}
              y2={y}
              stroke={lvl === n ? "var(--accent)" : "var(--rule)"}
              strokeWidth={lvl === n ? 1.6 : 1}
              strokeDasharray={lvl === n ? undefined : "3 3"}
            />
          );
        })}

        {/* Reference: where the same state sits for infinitely high walls. Only drawn while
            it is still below the wall top, otherwise it would float above the well. */}
        {endlich && eUnendlich < v0 && (
          <>
            <line
              x1={xRight - 26}
              y1={yVon(eUnendlich)}
              x2={xRight - 2}
              y2={yVon(eUnendlich)}
              stroke="var(--muted)"
              strokeWidth="1.2"
              strokeDasharray="1.5 2.5"
            />
            <text x={xRight - 28} y={yVon(eUnendlich) + 3} textAnchor="end" fontSize="7.8" fill="var(--muted)">∞</text>
          </>
        )}

        {endlich && (
          <>
            <rect x="18" y={yLevel - 15} width={Math.max(4, xLeft - 18)} height="30" fill="var(--x1)" opacity="0.14" />
            <rect x={xRight} y={yLevel - 15} width={Math.max(4, 322 - xRight)} height="30" fill="var(--x1)" opacity="0.14" />
            <text x={xRight + 5} y={yLevel - 19} fontSize="8.3" fontWeight="600" fill="var(--x1)">
              ψ ∝ e^(−κd)
            </text>
          </>
        )}

        <polyline points={pts.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2.3" />
        {knotenX.map((kx, idx) => (
          <circle key={idx} cx={kx} cy={yLevel} r="3.4" fill="var(--due)" stroke="var(--sheet)" strokeWidth="1" />
        ))}
        <text x="282" y="22" fontSize="8.8" fontWeight="600" fill="var(--ink)">ψ{["₁", "₂", "₃"][n - 1]}(x)</text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <label className="cw-feld">
          <span className="cw-klein">
            <strong>Topfbreite <Text text="$L$" />:</strong> {de(breiteFaktor, 2)} (Energie in <Text text="$E_1^{\infty}$" /> bei <Text text="$L = 1$" />)
          </span>
          <input
            type="range"
            min={0.75}
            max={1.25}
            step={0.05}
            value={breiteFaktor}
            onClick={stoppEvent}
            onPointerDown={stoppEvent}
            onChange={(e) => setBreiteFaktor(Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  );
}

/* ── 8. matrix-abbildung ─────────────────────────────────────────────────── */

function MatrixAbbildungKachel({ variante, parameter }: KachelProps) {
  const [k, setK] = useState<number>(() => Number(clampParam(parameter, -1.0, 1.3, 0.8).toFixed(2)));
  const [modus, setModus] = useState<"scherung" | "streckung">("scherung");

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">2×2-Matrix (Entwurf A)</strong>
          <span className="cw-klein cw-muted">nur Algebra</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="$A = \begin{pmatrix} 1 & k \\ 0 & 1 \end{pmatrix}, \qquad A\vec{v} = \lambda\vec{v}, \qquad \det(A) = 1$" />
        </div>
        <span className="cw-klein cw-muted">Ohne verformtes Gitter und ohne sichtbare invariante Eigenrichtung.</span>
      </div>
    );
  }

  const a11 = modus === "scherung" ? 1 : 1 + 0.5 * k;
  const a12 = modus === "scherung" ? k : 0;
  const a21 = 0;
  const a22 = 1;
  const det = a11 * a22 - a12 * a21;
  // At k = 0 both modes give the identity: every direction is an eigen-direction, so neither
  // "only one" nor "two" is true there.
  const einheit = Math.abs(k) < 1e-9;

  const ox = 122;
  const oy = 116;
  const sc = 36;
  const tx = (x: number, y: number) => ox + (a11 * x + a12 * y) * sc;
  const ty = (x: number, y: number) => oy - (a21 * x + a22 * y) * sc;

  const p00 = `${tx(0, 0).toFixed(1)},${ty(0, 0).toFixed(1)}`;
  const p10 = `${tx(1, 0).toFixed(1)},${ty(1, 0).toFixed(1)}`;
  const p11 = `${tx(1, 1).toFixed(1)},${ty(1, 1).toFixed(1)}`;
  const p01 = `${tx(0, 1).toFixed(1)},${ty(0, 1).toFixed(1)}`;

  const gridLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = -1; i <= 2; i++) {
    gridLines.push({ x1: tx(i, -0.5), y1: ty(i, -0.5), x2: tx(i, 1.8), y2: ty(i, 1.8) });
    gridLines.push({ x1: tx(-1.2, i), y1: ty(-1.2, i), x2: tx(2.2, i), y2: ty(2.2, i) });
  }

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$A = \\begin{pmatrix}${deTex(a11, 2)} & ${deTex(a12, 2)} \\\\ 0 & 1\\end{pmatrix},\\; \\det(A)=${deTex(det, 2)}$`} />
        </strong>
        <div className="cw-tags" onClick={stoppEvent}>
          <button
            type="button"
            className={`cw-mini-knopf${modus === "scherung" ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setModus("scherung");
            }}
          >
            Scherung
          </button>
          <button
            type="button"
            className={`cw-mini-knopf${modus === "streckung" ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setModus("streckung");
            }}
          >
            Streckung
          </button>
        </div>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Transformiertes 2D-Basisgitter mit Eigenvektorrichtung">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        {gridLines.map((l, idx) => (
          <line key={idx} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="var(--rule)" strokeWidth="1" />
        ))}

        {/* Invariante Eigenrichtung(en) */}
        <line x1="16" y1={oy} x2="238" y2={oy} stroke="var(--ok)" strokeWidth="1.5" strokeDasharray="5 3" />
        <text x="16" y={oy - 6} fontSize="8.5" fontWeight="600" fill="var(--ok)">Eigenrichtung v₁=(1,0)</text>
        {modus === "streckung" && (
          <>
            <line x1={ox} y1="14" x2={ox} y2="152" stroke="var(--ok)" strokeWidth="1.4" strokeDasharray="5 3" />
            <text x={ox + 5} y="24" fontSize="8.4" fill="var(--ok)">v₂=(0,1)</text>
          </>
        )}

        {/* Referenz-Einheitsquadrat */}
        <rect x={ox} y={oy - sc} width={sc} height={sc} fill="none" stroke="var(--muted)" strokeWidth="1" strokeDasharray="3 3" />

        {/* Transformiertes Parallelogramm */}
        <polygon points={`${p00} ${p10} ${p11} ${p01}`} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.6" />

        {/* Basisvektoren A·e1 und A·e2 */}
        <line x1={ox} y1={oy} x2={tx(1, 0)} y2={ty(1, 0)} stroke="var(--ok)" strokeWidth="2.5" />
        <polygon points={pfeilPolygon(ox, oy, tx(1, 0), ty(1, 0), 5.5)} fill="var(--ok)" />
        <text x={tx(1, 0) + 5} y={ty(1, 0) + 12} fontSize="8.8" fontWeight="700" fill="var(--ok)">
          A·e₁ = {de(a11, 2)}·e₁ (Richtung bleibt)
        </text>

        <line x1={ox} y1={oy} x2={tx(0, 1)} y2={ty(0, 1)} stroke="var(--x1)" strokeWidth="2.4" />
        <polygon points={pfeilPolygon(ox, oy, tx(0, 1), ty(0, 1), 5.5)} fill="var(--x1)" />
        <text x={Math.min(206, tx(0, 1) - 12)} y={ty(0, 1) - 6} fontSize="8.8" fontWeight="700" fill="var(--x1)">A·e₂</text>

        {/* A shear has the double eigenvalue 1 but only one eigen-direction: the standard
            example of a matrix that cannot be diagonalised. */}
        <rect x="234" y="10" width="98" height="88" rx="6" fill="var(--paper)" stroke="var(--rule)" />
        <text x="242" y="25" fontSize="8.6" fontWeight="600" fill="var(--ok)">
          {modus === "scherung" ? "λ₁ = λ₂ = 1" : `λ₁ = ${de(a11, 2)}`}
        </text>
        <text x="242" y="40" fontSize="8.6" fontWeight="600" fill={modus === "streckung" ? "var(--ok)" : "var(--muted)"}>
          {einheit ? "k = 0: A = Einheit" : modus === "streckung" ? "λ₂ = 1 (e₂ bleibt)" : "e₂ kippt weg"}
        </text>
        <text x="242" y="56" fontSize="8.4" fill="var(--accent)">
          {modus === "scherung" ? "det = 1: flächentreu" : `det = λ₁·λ₂ = ${de(det, 2)}`}
        </text>
        <text x="242" y="72" fontSize="8" fill="var(--muted)">
          {einheit ? "jede Richtung ist" : modus === "scherung" ? "nur 1 Eigenrichtung:" : "2 Eigenrichtungen:"}
        </text>
        <text x="242" y="85" fontSize="8" fill="var(--muted)">
          {einheit ? "Eigenrichtung (λ = 1)" : modus === "scherung" ? "nicht diagonalisierbar" : "A ist schon diagonal"}
        </text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <label className="cw-feld">
          <span className="cw-klein">
            <strong>Parameter <Text text="$k$" />:</strong> {de(k, 2)} ({modus === "scherung" ? "Scherung" : "x-Streckung"})
          </span>
          <input
            type="range"
            min={-1.0}
            max={1.3}
            step={0.1}
            value={k}
            onClick={stoppEvent}
            onPointerDown={stoppEvent}
            onChange={(e) => setK(Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  );
}
