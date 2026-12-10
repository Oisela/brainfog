import React, { useEffect, useRef, useState } from "react";
import { Text } from "../../../brett/karten";
import { EchteGauss3dBuehne } from "./Echte3dSzene";

export interface KachelKontext {
  varianteId?: string;
  thema?: "residuum" | "brewster";
}

/**
 * Interactive Group-A template tiles (9 templates).
 * Variant "A" shows a realistic static textbook baseline (separate formula, no live coupling);
 * Variant "B" (and Round-2 variants) implement Brainfog's Mayer/Sweller/DeFT standard with KaTeX.
 */
export function renderVorlagenKachelA(
  key: string,
  variante: "A" | "B",
  parameter?: number,
  kontext?: KachelKontext,
): React.ReactNode | null {
  switch (key) {
    case "funktion-regler":
      return <FunktionReglerKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "ableitung-integral":
      return <AbleitungIntegralKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "verteilung-grenzwert":
      return <VerteilungGrenzwertKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "vektoren-ebene":
      return <VektorenEbeneKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "feldlinien-2d":
      return <Feldlinien2dKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "3d-feld":
      return <Feld3dKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "koordinaten-element":
      return <KoordinatenElementKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "welle-phase":
      return <WellePhaseKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "phasor-komplex":
      return <PhasorKomplexKachel variante={variante} parameter={parameter} kontext={kontext} />;
    default:
      return null;
  }
}

interface KachelProps {
  variante: "A" | "B";
  parameter?: number;
  kontext?: KachelKontext;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function useParamWert(
  parameter: number | undefined,
  standard: number,
  zuWert: (p01: number) => number,
): [number, React.Dispatch<React.SetStateAction<number>>] {
  const [wert, setWert] = useState<number>(() =>
    parameter !== undefined && !Number.isNaN(parameter)
      ? zuWert(clamp01(parameter / 100))
      : standard,
  );
  const prevParam = useRef<number | undefined>(parameter);
  const zuWertRef = useRef(zuWert);
  zuWertRef.current = zuWert;

  useEffect(() => {
    if (parameter !== undefined && !Number.isNaN(parameter) && parameter !== prevParam.current) {
      prevParam.current = parameter;
      setWert(zuWertRef.current(clamp01(parameter / 100)));
    }
  }, [parameter]);

  return [wert, setWert];
}

function stoppEvent(e: React.SyntheticEvent) {
  e.stopPropagation();
}

function pfeilPolygon(x1: number, y1: number, x2: number, y2: number, len = 6.5): string {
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

function ReglerFeld({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: React.ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="cw-feld" onClick={stoppEvent}>
      <span className="cw-klein">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onClick={stoppEvent}
        onPointerDown={stoppEvent}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

/* ── 1. funktion-regler ──────────────────────────────────────────────────── */

function FunktionReglerKachel({ variante, parameter, kontext }: KachelProps) {
  const [amp, setAmp] = useParamWert(parameter, 1.6, (p) => Math.round((0.6 + p * 1.4) * 10) / 10);
  const [damp, setDamp] = useState<number>(0.22);
  const [x0, setX0] = useState<number>(1.2);
  const [omegaT, setOmegaT] = useState<number>(60);
  const vid = kontext?.varianteId;

  // Round 2.A: Focus-Signaling live tangent + marked zeros
  if (vid === "k-r2-a") {
    const omega = 1.5;
    const f = (x: number) => 1.5 * Math.sin(omega * x);
    const df = (x: number) => 1.5 * omega * Math.cos(omega * x);
    const px = (x: number) => 28 + ((x + 3.2) / 6.4) * 288;
    const py = (y: number) => 86 - y * 30;
    const pts: string[] = [];
    for (let i = 0; i <= 120; i++) {
      const x = -3.2 + (6.4 * i) / 120;
      pts.push(`${px(x).toFixed(1)},${py(f(x)).toFixed(1)}`);
    }
    const y0 = f(x0);
    const slope = df(x0);
    const nullstellen = [-Math.PI / omega, 0, Math.PI / omega].filter((z) => z >= -3.1 && z <= 3.1);
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">
            <Text text={`$f(x) = 1{,}5\\sin(1{,}5x)$`} />
          </strong>
          <span className="cw-klein cw-text-ok">
            <Text text={`$f'(${x0.toFixed(1)}) = ${slope.toFixed(2)}$`} />
          </span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Sinusfunktion mit Live-Tangente und Nullstellen">
          <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
          <line x1="20" y1={py(0)} x2="322" y2={py(0)} stroke="var(--ink)" strokeWidth="1.3" />
          <line x1={px(0)} y1="14" x2={px(0)} y2="150" stroke="var(--ink)" strokeWidth="1.3" />
          <polyline points={pts.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2.3" />
          {nullstellen.map((zx) => (
            <circle key={zx} cx={px(zx)} cy={py(0)} r="3.6" fill="var(--ok)" stroke="var(--sheet)" strokeWidth="1" />
          ))}
          <line
            x1={px(x0 - 0.75)}
            y1={py(y0 + slope * -0.75)}
            x2={px(x0 + 0.75)}
            y2={py(y0 + slope * 0.75)}
            stroke="var(--due)"
            strokeWidth="2.2"
          />
          <circle cx={px(x0)} cy={py(y0)} r="4.5" fill="var(--due)" stroke="var(--sheet)" strokeWidth="1.3" />
          <text x={Math.min(240, px(x0) + 7)} y={Math.max(22, py(y0) - 8)} fontSize="9.2" fontWeight="600" fill="var(--due)">
            P(x₀) · m={slope.toFixed(2)}
          </text>
          <text x="20" y="22" fontSize="8.8" fill="var(--ok)">● Nullstellen: k·π/ω</text>
        </svg>
        <div className="cw-echte-regler-grid" onClick={stoppEvent}>
          <ReglerFeld
            label={<><strong>Punkt <Text text="$x_0$" />:</strong> {x0.toFixed(1)}</>}
            value={x0}
            min={-2.6}
            max={2.6}
            step={0.1}
            onChange={setX0}
          />
        </div>
      </div>
    );
  }

  // Round 2.B: Unit circle phasor left <-> sine wave right
  if (vid === "k-r2-b") {
    const rad = (omegaT * Math.PI) / 180;
    const cx = 74;
    const cy = 84;
    const r = 42;
    const px = cx + r * Math.cos(rad);
    const py = cy - r * Math.sin(rad);
    const xStart = 148;
    const wLen = 168;
    const wx = xStart + (omegaT / 360) * wLen;
    const wave: string[] = [];
    for (let i = 0; i <= 80; i++) {
      const a = (i / 80) * 2 * Math.PI;
      wave.push(`${(xStart + (i / 80) * wLen).toFixed(1)},${(cy - r * Math.sin(a)).toFixed(1)}`);
    }
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">
            <Text text={`$\\operatorname{Im}(e^{i\\omega t}) = \\sin(${omegaT}^\\circ) = ${Math.sin(rad).toFixed(2)}$`} />
          </strong>
          <span className="cw-klein cw-muted">DeFT-Kopplung</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Einheitskreis gekoppelt mit Sinuswelle">
          <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
          <line x1={cx - r - 10} y1={cy} x2={cx + r + 10} y2={cy} stroke="var(--rule-stark)" strokeWidth="1" />
          <line x1={cx} y1={cy - r - 10} x2={cx} y2={cy + r + 10} stroke="var(--rule-stark)" strokeWidth="1" />
          <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--ink)" strokeWidth="1.3" />
          <line x1={xStart} y1={cy} x2={xStart + wLen + 8} y2={cy} stroke="var(--ink)" strokeWidth="1.2" />
          <polyline points={wave.join(" ")} fill="none" stroke="var(--x1)" strokeWidth="2.1" />
          <line x1={px} y1={py} x2={wx} y2={py} stroke="var(--ok)" strokeWidth="1.5" strokeDasharray="4 3" />
          <line x1={cx} y1={cy} x2={px} y2={py} stroke="var(--accent)" strokeWidth="2.3" />
          <polygon points={pfeilPolygon(cx, cy, px, py)} fill="var(--accent)" />
          <circle cx={wx} cy={py} r="4.3" fill="var(--ok)" stroke="var(--sheet)" strokeWidth="1.2" />
          <text x={cx + r + 3} y={cy - 4} fontSize="8.5" fill="var(--muted)">Re</text>
          <text x={cx + 4} y={cy - r - 3} fontSize="8.5" fill="var(--muted)">Im</text>
          <text x={xStart + wLen - 10} y="24" textAnchor="end" fontSize="9" fontWeight="600" fill="var(--x1)">sin(ωt)</text>
        </svg>
        <div className="cw-echte-regler-grid" onClick={stoppEvent}>
          <ReglerFeld
            label={<><strong>Phase <Text text="$\omega t$" />:</strong> {omegaT}°</>}
            value={omegaT}
            min={0}
            max={360}
            step={5}
            onChange={setOmegaT}
          />
        </div>
      </div>
    );
  }

  // Variant A (standard textbook without direct labels / separated formula box)
  if (variante === "A") {
    const istSinusFall = vid === "k-r1-a";
    const pts: string[] = [];
    for (let i = 0; i <= 90; i++) {
      const t = (i / 90) * 6.2;
      const x = 30 + (t / 6.2) * 284;
      const val = istSinusFall ? Math.sin(2.0 * t) : Math.exp(-0.22 * t) * Math.sin(2.4 * t);
      const y = 78 - val * 44;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">
            {istSinusFall ? "Klassische Skizze + Formel unten" : "Schwingungsgraph (Lehrbuch-Stil)"}
          </strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 148" role="img" aria-label="Statischer Funktionsgraph ohne Direktbeschriftung">
          <rect x="4" y="4" width="332" height="140" rx="6" fill="var(--sheet)" />
          <line x1="26" y1="78" x2="318" y2="78" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <line x1="30" y1="16" x2="30" y2="136" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <polyline points={pts.join(" ")} fill="none" stroke="var(--muted)" strokeWidth="2" />
          <text x="310" y="72" fontSize="9" fill="var(--muted)">x</text>
          <text x="36" y="24" fontSize="9" fill="var(--muted)">y</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text
            text={
              istSinusFall
                ? "$f(x) = A\\sin(\\omega x + \\varphi) + c \\quad (A=1{,}4,\\;\\omega=1{,}0,\\;\\varphi=0,\\;c=0)$"
                : "$f(x) = A\\,e^{-\\gamma x}\\sin(\\omega x) \\quad (A=1{,}6,\\;\\gamma=0{,}22,\\;\\omega=2{,}4)$"
            }
          />
        </div>
      </div>
    );
  }

  // Variant B (or generic catalog detail): damped oscillation matching VORLAGEN_KATALOG.beispielAuftrag
  const omega = 2.4;
  const px = (t: number) => 30 + (t / 6.4) * 292;
  const py = (y: number) => 86 - y * 27;
  const kurve: string[] = [];
  const envOben: string[] = [];
  const envUnten: string[] = [];
  for (let i = 0; i <= 120; i++) {
    const t = (i / 120) * 6.4;
    const env = amp * Math.exp(-damp * t);
    const val = env * Math.sin(omega * t);
    const sx = px(t).toFixed(1);
    kurve.push(`${sx},${py(val).toFixed(1)}`);
    envOben.push(`${sx},${py(env).toFixed(1)}`);
    envUnten.push(`${sx},${py(-env).toFixed(1)}`);
  }
  const tPeak = Math.PI / (2 * omega);
  const yPeak = amp * Math.exp(-damp * tPeak);
  const halbwert = Math.LN2 / damp;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$f(x) = ${amp.toFixed(1)}\\,e^{-${damp.toFixed(2)}x}\\sin(${omega.toFixed(1)}x)$`} />
        </strong>
        <span className="cw-klein cw-muted">
          <Text text={`$t_{1/2} = ${halbwert.toFixed(1)}$`} />
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Interaktive gedämpfte Schwingung mit Einhüllender">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        {[1, 2, 3, 4, 5, 6].map((gx) => (
          <line key={gx} x1={px(gx)} y1="14" x2={px(gx)} y2="148" stroke="var(--faint)" strokeWidth="1" />
        ))}
        {[-2, -1, 1, 2].map((gy) => (
          <line key={gy} x1="22" y1={py(gy)} x2="324" y2={py(gy)} stroke="var(--faint)" strokeWidth="1" />
        ))}
        <line x1="22" y1={py(0)} x2="326" y2={py(0)} stroke="var(--ink)" strokeWidth="1.4" />
        <line x1={px(0)} y1="14" x2={px(0)} y2="150" stroke="var(--ink)" strokeWidth="1.4" />
        <text x="320" y={py(0) - 5} fontSize="9.5" fill="var(--muted)">x</text>
        <polyline points={envOben.join(" ")} fill="none" stroke="var(--x1)" strokeWidth="1.3" strokeDasharray="4 3" />
        <polyline points={envUnten.join(" ")} fill="none" stroke="var(--x1)" strokeWidth="1.3" strokeDasharray="4 3" />
        <text x="230" y="25" fontSize="9" fontWeight="600" fill="var(--x1)">±A·e^(−γx)</text>
        <polyline points={kurve.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2.3" />
        <line x1={px(tPeak)} y1={py(0)} x2={px(tPeak)} y2={py(yPeak)} stroke="var(--due)" strokeWidth="1.6" strokeDasharray="3 2" />
        <circle cx={px(tPeak)} cy={py(yPeak)} r="3.5" fill="var(--due)" />
        <text x={px(tPeak) + 6} y={Math.max(22, py(yPeak) - 3)} fontSize="9.2" fontWeight="600" fill="var(--due)">
          A₀ = {amp.toFixed(1)}
        </text>
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Amplitude <Text text="$A$" />:</strong> {amp.toFixed(1)}</>}
          value={amp}
          min={0.5}
          max={2.0}
          step={0.1}
          onChange={setAmp}
        />
        <ReglerFeld
          label={<><strong>Dämpfung <Text text="$\gamma$" />:</strong> {damp.toFixed(2)}</>}
          value={damp}
          min={0.05}
          max={0.55}
          step={0.05}
          onChange={setDamp}
        />
      </div>
    </div>
  );
}

/* ── 2. ableitung-integral ───────────────────────────────────────────────── */

function AbleitungIntegralKachel({ variante, parameter, kontext }: KachelProps) {
  const [x0, setX0] = useParamWert(parameter, 2.2, (p) => Math.round((0.4 + p * 3.4) * 10) / 10);
  const mitNegativ = kontext?.varianteId?.endsWith("-r2-b");

  const f = (x: number) => (mitNegativ ? 0.25 + 1.05 * Math.sin(1.35 * x) : 0.55 + 0.95 * Math.sin(0.8 * x));
  const integral = (x: number) =>
    mitNegativ
      ? 0.25 * x + (1.05 / 1.35) * (1 - Math.cos(1.35 * x))
      : 0.55 * x + (0.95 / 0.8) * (1 - Math.cos(0.8 * x));

  const px = (x: number) => 34 + (x / 4.0) * 288;
  const pyTop = (y: number) => (mitNegativ ? 58 - y * 24 : 84 - y * 36);
  const pyBot = (y: number) => 182 - y * 19;

  const kurveTop: string[] = [];
  const kurveBot: string[] = [];
  for (let i = 0; i <= 80; i++) {
    const x = (i / 80) * 4.0;
    kurveTop.push(`${px(x).toFixed(1)},${pyTop(f(x)).toFixed(1)}`);
    kurveBot.push(`${px(x).toFixed(1)},${pyBot(integral(x)).toFixed(1)}`);
  }

  if (variante === "A") {
    const areaA: string[] = [`${px(0).toFixed(1)},${pyTop(0).toFixed(1)}`];
    for (let i = 0; i <= 30; i++) {
      const x = (i / 30) * 2.0;
      areaA.push(`${px(x).toFixed(1)},${pyTop(f(x)).toFixed(1)}`);
    }
    areaA.push(`${px(2.0).toFixed(1)},${pyTop(0).toFixed(1)}`);
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Fläche unter f(x) (einzelnes Diagramm)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 120" role="img" aria-label="Einzelnes Integraldiagramm ohne gekoppelte Stammfunktion">
          <rect x="4" y="4" width="332" height="112" rx="6" fill="var(--sheet)" />
          <polygon points={areaA.join(" ")} fill="var(--faint)" />
          <line x1="24" y1={pyTop(0)} x2="322" y2={pyTop(0)} stroke="var(--rule-stark)" strokeWidth="1.2" />
          <line x1={px(0)} y1="14" x2={px(0)} y2="100" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <polyline points={kurveTop.join(" ")} fill="none" stroke="var(--muted)" strokeWidth="2" />
          <text x={px(1.0)} y={pyTop(0) - 12} textAnchor="middle" fontSize="9" fill="var(--muted)">A = ∫ f(x)dx</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$F(x) = \int_0^x f(t)\,dt \iff F'(x) = f(x) \quad (\text{ohne } F\text{-Verlauf})$" />
        </div>
      </div>
    );
  }

  const areaPts: string[] = [`${px(0).toFixed(1)},${pyTop(0).toFixed(1)}`];
  const botAktivPts: string[] = [];
  const steps = Math.max(8, Math.round((x0 / 4.0) * 60));
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * x0;
    areaPts.push(`${px(x).toFixed(1)},${pyTop(f(x)).toFixed(1)}`);
    botAktivPts.push(`${px(x).toFixed(1)},${pyBot(integral(x)).toFixed(1)}`);
  }
  areaPts.push(`${px(x0).toFixed(1)},${pyTop(0).toFixed(1)}`);

  const y0 = f(x0);
  const area = integral(x0);
  const tx1 = Math.max(0, x0 - 0.6);
  const tx2 = Math.min(4.0, x0 + 0.6);

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$F(${x0.toFixed(1)}) = ${area.toFixed(2)}$`} />
        </strong>
        <span className="cw-klein cw-text-ok">
          <Text text={`$F'(${x0.toFixed(1)}) = f(${x0.toFixed(1)}) = ${y0.toFixed(2)}$`} />
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 202" role="img" aria-label="Gekoppelte Kurve f(x) oben und Integralfunktion F(x) unten">
        <rect x="4" y="4" width="332" height="194" rx="6" fill="var(--sheet)" />
        {/* Vertikale Verbindungslinie x0 über beide Graphen */}
        <line x1={px(x0)} y1="14" x2={px(x0)} y2="190" stroke="var(--due)" strokeWidth="1.4" strokeDasharray="4 3" />

        {/* Oberes Panel: f(x) + Fläche */}
        <text x="14" y="18" fontSize="9" fontWeight="600" fill="var(--accent)">f(x) (Steigung von F)</text>
        <polygon points={areaPts.join(" ")} fill="var(--accent-soft)" />
        <line x1="24" y1={pyTop(0)} x2="324" y2={pyTop(0)} stroke="var(--ink)" strokeWidth="1.2" />
        <line x1={px(0)} y1="14" x2={px(0)} y2="96" stroke="var(--ink)" strokeWidth="1.2" />
        <polyline points={kurveTop.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2.2" />
        <line x1={px(x0)} y1={pyTop(0)} x2={px(x0)} y2={pyTop(y0)} stroke="var(--ok)" strokeWidth="2.4" />
        <circle cx={px(x0)} cy={pyTop(y0)} r="3.8" fill="var(--ok)" />
        <text x={Math.min(256, px(x0) + 6)} y={Math.max(24, pyTop(y0) - 5)} fontSize="8.8" fontWeight="600" fill="var(--ok)">
          f={y0.toFixed(2)}
        </text>

        {/* Trennlinie */}
        <line x1="12" y1="104" x2="328" y2="104" stroke="var(--rule)" strokeWidth="1" />

        {/* Unteres Panel: F(x) + Tangente mit Steigung f(x0) */}
        <text x="14" y="118" fontSize="9" fontWeight="600" fill="var(--x1)">F(x) = ∫₀ˣ f(t) dt</text>
        <line x1="24" y1={pyBot(0)} x2="324" y2={pyBot(0)} stroke="var(--ink)" strokeWidth="1.2" />
        <line x1={px(0)} y1="112" x2={px(0)} y2="188" stroke="var(--ink)" strokeWidth="1.2" />
        <polyline points={kurveBot.join(" ")} fill="none" stroke="var(--rule-stark)" strokeWidth="1.6" strokeDasharray="3 3" />
        <polyline points={botAktivPts.join(" ")} fill="none" stroke="var(--x1)" strokeWidth="2.4" />
        <line
          x1={px(tx1)}
          y1={pyBot(area + y0 * (tx1 - x0))}
          x2={px(tx2)}
          y2={pyBot(area + y0 * (tx2 - x0))}
          stroke="var(--ok)"
          strokeWidth="2.1"
        />
        <circle cx={px(x0)} cy={pyBot(area)} r="4" fill="var(--ok)" stroke="var(--sheet)" strokeWidth="1.2" />
        <text x={px(x0)} y="194" textAnchor="middle" fontSize="9" fontWeight="600" fill="var(--due)">
          x₀ = {x0.toFixed(1)}
        </text>
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Obergrenze <Text text="$x_0$" />:</strong> {x0.toFixed(1)}</>}
          value={x0}
          min={0.4}
          max={3.8}
          step={0.1}
          onChange={setX0}
        />
      </div>
    </div>
  );
}

/* ── 3. verteilung-grenzwert ─────────────────────────────────────────────── */

function berechneBinomial(n: number, p: number): number[] {
  const probs = new Array<number>(n + 1).fill(0);
  probs[0] = Math.pow(1 - p, n);
  for (let k = 0; k < n; k++) {
    probs[k + 1] = (probs[k] * (n - k) * p) / ((k + 1) * (1 - p));
  }
  return probs;
}

function VerteilungGrenzwertKachel({ variante, parameter, kontext }: KachelProps) {
  const [nVal, setNVal] = useParamWert(parameter, 16, (p) => Math.round(4 + p * 42));
  const [pTreffer, setPTreffer] = useState<number>(() => (kontext?.varianteId?.endsWith("-r2-b") ? 0.25 : 0.5));

  const probs = berechneBinomial(nVal, pTreffer);
  const mu = nVal * pTreffer;
  const sigma = Math.sqrt(nVal * pTreffer * (1 - pTreffer));
  const gauss = (x: number) =>
    (1 / (sigma * Math.sqrt(2 * Math.PI))) * Math.exp(-((x - mu) * (x - mu)) / (2 * sigma * sigma));

  if (variante === "A") {
    const statN = 8;
    const statP = berechneBinomial(statN, 0.5);
    const maxP = Math.max(...statP);
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Binomialverteilung (N = 8 fest)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Statisches Binomialhistogramm">
          <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
          <line x1="22" y1="110" x2="318" y2="110" stroke="var(--rule-stark)" strokeWidth="1.2" />
          {statP.map((pr, k) => {
            const bw = 24;
            const bx = 56 + k * 28;
            const bh = (pr / maxP) * 78;
            return (
              <rect key={k} x={bx} y={110 - bh} width={bw - 4} height={bh} rx="2" fill="var(--faint)" stroke="var(--muted)" />
            );
          })}
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$B(k; N, p) \xrightarrow{N \to \infty} \mathcal{N}(Np,\, Np(1-p)) \quad (\text{ohne } N\text{-Regler})$" />
        </div>
      </div>
    );
  }

  const maxProb = Math.max(...probs, gauss(mu), 0.05);
  const xMin = Math.max(-0.5, mu - 3.6 * sigma);
  const xMax = Math.min(nVal + 0.5, mu + 3.6 * sigma);
  const span = Math.max(2, xMax - xMin);
  const px = (x: number) => 26 + ((x - xMin) / span) * 288;
  const py = (y: number) => 136 - (y / maxProb) * 102;
  const barW = Math.max(3, Math.min(22, (288 / span) * 0.72));

  const gaussPts: string[] = [];
  for (let i = 0; i <= 100; i++) {
    const x = xMin + (i / 100) * span;
    gaussPts.push(`${px(x).toFixed(1)},${py(gauss(x)).toFixed(1)}`);
  }

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$B(N=${nVal},\\,p=${pTreffer.toFixed(2)}) \\to \\mathcal{N}(\\mu=${mu.toFixed(1)},\\,\\sigma=${sigma.toFixed(2)})$`} />
        </strong>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Binomialbalken und Gauß-Grenzkurve">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        <line x1="20" y1={py(0)} x2="322" y2={py(0)} stroke="var(--ink)" strokeWidth="1.3" />
        {/* Balken */}
        {probs.map((pr, k) => {
          if (k < xMin - 1 || k > xMax + 1) return null;
          const h = Math.max(0.5, py(0) - py(pr));
          return (
            <rect
              key={k}
              x={px(k) - barW / 2}
              y={py(pr)}
              width={barW}
              height={h}
              rx="1.5"
              fill="var(--accent-soft)"
              stroke="var(--x1)"
              strokeWidth="0.9"
            />
          );
        })}
        {/* Gauß-Grenzkurve */}
        <polyline points={gaussPts.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2.4" />
        {/* μ und ±σ Marken */}
        <line x1={px(mu)} y1="18" x2={px(mu)} y2={py(0)} stroke="var(--ok)" strokeWidth="1.2" strokeDasharray="3 3" />
        <line x1={px(mu - sigma)} y1={py(gauss(mu - sigma))} x2={px(mu - sigma)} y2={py(0)} stroke="var(--due)" strokeWidth="1.3" strokeDasharray="3 2" />
        <line x1={px(mu + sigma)} y1={py(gauss(mu + sigma))} x2={px(mu + sigma)} y2={py(0)} stroke="var(--due)" strokeWidth="1.3" strokeDasharray="3 2" />

        <text x="20" y="20" fontSize="9" fontWeight="600" fill="var(--x1)">▮ Binomial P(X=k)</text>
        <text x="115" y="20" fontSize="9" fontWeight="600" fill="var(--accent)">— Gauß-Grenze</text>
        <text x={px(mu)} y="151" textAnchor="middle" fontSize="9" fill="var(--ok)">μ={mu.toFixed(1)}</text>
        <text x={Math.max(30, px(mu - sigma))} y="151" textAnchor="middle" fontSize="8.5" fill="var(--due)">−σ</text>
        <text x={Math.min(312, px(mu + sigma))} y="151" textAnchor="middle" fontSize="8.5" fill="var(--due)">+σ</text>
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Stichprobe <Text text="$N$" />:</strong> {nVal}</>}
          value={nVal}
          min={4}
          max={50}
          step={1}
          onChange={setNVal}
        />
        <ReglerFeld
          label={<><strong>Wahrscheinlichkeit <Text text="$p$" />:</strong> {pTreffer.toFixed(2)}</>}
          value={pTreffer}
          min={0.25}
          max={0.75}
          step={0.05}
          onChange={setPTreffer}
        />
      </div>
    </div>
  );
}

/* ── 4. vektoren-ebene ───────────────────────────────────────────────────── */

function VektorenEbeneKachel({ variante, parameter }: KachelProps) {
  const [alpha, setAlpha] = useParamWert(parameter, 36, (p) => Math.round(10 + p * 70));
  const [eBetrag, setEBetrag] = useState<number>(1.2);

  const rad = (alpha * Math.PI) / 180;
  const ep = eBetrag * Math.cos(rad);
  const es = eBetrag * Math.sin(rad);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">E-Feld-Zerlegung (Entwurf A)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Statischer E-Feldvektor ohne Projektionslinien">
          <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
          <line x1="60" y1="104" x2="260" y2="104" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <line x1="120" y1="104" x2="120" y2="24" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <line x1="120" y1="104" x2="200" y2="46" stroke="var(--muted)" strokeWidth="2.2" />
          <polygon points={pfeilPolygon(120, 104, 200, 46)} fill="var(--muted)" />
          <text x="206" y="48" fontSize="10" fill="var(--muted)">E⃗ (α = 36°)</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$\vec{E} = E_p\,\hat{e}_p + E_s\,\hat{e}_s,\quad E_p = E\cos\alpha,\; E_s = E\sin\alpha$" />
        </div>
      </div>
    );
  }

  const ox = 86;
  const oy = 128;
  const scale = 68;
  const ex = ox + ep * scale;
  const ey = oy - es * scale;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$\\vec{E} = ${ep.toFixed(2)}\\,\\hat{e}_p + ${es.toFixed(2)}\\,\\hat{e}_s$`} />
        </strong>
        <span className="cw-klein cw-muted">
          <Text text={`$\\alpha = ${alpha}^\\circ$`} />
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Zerlegung des E-Felds in p- und s-Komponente zur Einfallsebene">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        {/* Einfallsebene schattiert entlang p-Achse */}
        <rect x="34" y={oy - 8} width="186" height="16" rx="4" fill="var(--accent-soft)" opacity="0.7" />
        <text x="150" y="148" fontSize="8.8" fill="var(--muted)">Einfallsebene (∥ p)</text>

        {/* Koordinatenachsen */}
        <line x1="36" y1={oy} x2="222" y2={oy} stroke="var(--rule-stark)" strokeWidth="1.2" />
        <line x1={ox} y1={oy + 12} x2={ox} y2="18" stroke="var(--rule-stark)" strokeWidth="1.2" />
        <text x={ox - 10} y="24" fontSize="9" fontWeight="600" fill="var(--ok)">s</text>
        <text x="216" y={oy + 12} fontSize="9" fontWeight="600" fill="var(--due)">p</text>

        {/* Winkelbogen α */}
        <path
          d={`M ${ox + 24} ${oy} A 24 24 0 0 0 ${(ox + 24 * Math.cos(rad)).toFixed(1)} ${(oy - 24 * Math.sin(rad)).toFixed(1)}`}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.6"
        />
        <text x={ox + 28} y={oy - 8} fontSize="9" fontWeight="600" fill="var(--accent)">α={alpha}°</text>

        {/* Gestrichelte Projektionslinien + 90°-Marken */}
        <line x1={ex} y1={ey} x2={ex} y2={oy} stroke="var(--muted)" strokeWidth="1.2" strokeDasharray="3 3" />
        <line x1={ex} y1={ey} x2={ox} y2={ey} stroke="var(--muted)" strokeWidth="1.2" strokeDasharray="3 3" />
        <polyline points={`${ox + 8},${oy} ${ox + 8},${oy - 8} ${ox},${oy - 8}`} fill="none" stroke="var(--ok)" strokeWidth="1.3" />

        {/* Komponenten Ep (p) und Es (s) */}
        <line x1={ox} y1={oy} x2={ex} y2={oy} stroke="var(--due)" strokeWidth="2.6" />
        <polygon points={pfeilPolygon(ox, oy, ex, oy, 6)} fill="var(--due)" />
        <text x={(ox + ex) / 2} y={oy + 15} textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--due)">
          E_p = {ep.toFixed(2)}
        </text>

        <line x1={ox} y1={oy} x2={ox} y2={ey} stroke="var(--ok)" strokeWidth="2.6" />
        <polygon points={pfeilPolygon(ox, oy, ox, ey, 6)} fill="var(--ok)" />
        <text x={ox - 8} y={(oy + ey) / 2 + 3} textAnchor="end" fontSize="9" fontWeight="700" fill="var(--ok)">
          E_s = {es.toFixed(2)}
        </text>

        {/* Resultierender E-Feldvektor */}
        <line x1={ox} y1={oy} x2={ex} y2={ey} stroke="var(--ink)" strokeWidth="2.4" />
        <polygon points={pfeilPolygon(ox, oy, ex, ey)} fill="var(--ink)" />
        <text x={Math.min(208, ex + 5)} y={Math.max(22, ey - 5)} fontSize="9.5" fontWeight="700" fill="var(--ink)">E⃗</text>

        {/* Live-Box rechts */}
        <rect x="228" y="14" width="102" height="72" rx="6" fill="var(--paper)" stroke="var(--rule)" />
        <text x="236" y="29" fontSize="9" fontWeight="600" fill="var(--ink)">|E⃗| = {eBetrag.toFixed(1)}</text>
        <text x="236" y="46" fontSize="8.8" fontWeight="600" fill="var(--due)">E_p = E·cos α</text>
        <text x="236" y="61" fontSize="8.8" fontWeight="600" fill="var(--ok)">E_s = E·sin α</text>
        <text x="236" y="77" fontSize="8.4" fill="var(--muted)">E_p² + E_s² = E²</text>
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Winkel <Text text="$\alpha$" />:</strong> {alpha}°</>}
          value={alpha}
          min={10}
          max={80}
          step={1}
          onChange={setAlpha}
        />
        <ReglerFeld
          label={<><strong>Feldstärke <Text text="$E_0$" />:</strong> {eBetrag.toFixed(1)}</>}
          value={eBetrag}
          min={0.6}
          max={1.6}
          step={0.1}
          onChange={setEBetrag}
        />
      </div>
    </div>
  );
}

/* ── 5. feldlinien-2d ────────────────────────────────────────────────────── */

function Feldlinien2dKachel({ variante, parameter, kontext }: KachelProps) {
  const [modus, setModus] = useState<"punkt" | "dipol">(() =>
    kontext?.varianteId?.endsWith("-r2-b") ? "punkt" : "dipol",
  );
  const [rDist, setRDist] = useParamWert(parameter, 1.8, (p) => Math.round((1.0 + p * 1.8) * 10) / 10);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Feldlinien-Skizze (statisch)</strong>
          <span className="cw-klein cw-muted">ohne Abstandsgesetz</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Statische Dipol-Feldlinien">
          <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
          {[-38, -22, -8, 8, 22, 38].map((dy) => (
            <path key={dy} d={`M 110 66 Q 170 ${66 + dy * 1.8}, 230 66`} fill="none" stroke="var(--muted)" strokeWidth="1.2" />
          ))}
          <circle cx="110" cy="66" r="6" fill="var(--muted)" />
          <circle cx="230" cy="66" r="6" fill="var(--muted)" />
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$|\vec{E}_{\text{Punkt}}| \propto \frac{1}{r^2}, \qquad |\vec{E}_{\text{Dipol}}| \propto \frac{1}{r^3}$" />
        </div>
      </div>
    );
  }

  const cx = 114;
  const cy = 84;
  const ePunkt = 1 / (rDist * rDist);
  const eDipol = 0.7 / (rDist * rDist * rDist);
  const eAkt = modus === "punkt" ? ePunkt : eDipol;
  const pxProbe = cx + 22 + ((rDist - 1.0) / 1.8) * 84;
  const fLen = Math.max(12, Math.min(44, eAkt * 42));

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={modus === "punkt" ? `$|\\vec{E}| \\propto \\frac{1}{r^2}$` : `$|\\vec{E}| \\propto \\frac{1}{r^3}$`} />
        </strong>
        <div className="cw-tags" onClick={stoppEvent}>
          <button
            type="button"
            className={`cw-mini-knopf${modus === "punkt" ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setModus("punkt");
            }}
          >
            Punktladung
          </button>
          <button
            type="button"
            className={`cw-mini-knopf${modus === "dipol" ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setModus("dipol");
            }}
          >
            Dipol (+/−)
          </button>
        </div>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Feldlinien und Äquipotentiale im Vergleich Punktladung vs Dipol">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        {modus === "punkt" ? (
          <>
            {[28, 52, 76].map((rad) => (
              <circle key={rad} cx={cx} cy={cy} r={rad} fill="none" stroke="var(--rule-stark)" strokeWidth="1.1" strokeDasharray="3 3" />
            ))}
            {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
              const a = (deg * Math.PI) / 180;
              const x2 = cx + Math.cos(a) * 76;
              const y2 = cy + Math.sin(a) * 76;
              return (
                <g key={deg}>
                  <line x1={cx} y1={cy} x2={x2} y2={y2} stroke="var(--accent)" strokeWidth="1.5" />
                  <polygon points={pfeilPolygon(cx, cy, cx + Math.cos(a) * 52, cy + Math.sin(a) * 52, 5)} fill="var(--accent)" />
                </g>
              );
            })}
            <circle cx={cx} cy={cy} r="9" fill="var(--bad)" />
            <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--on-accent)">+</text>
          </>
        ) : (
          <>
            <line x1={cx} y1="12" x2={cx} y2="154" stroke="var(--rule-stark)" strokeWidth="1.1" strokeDasharray="4 3" />
            {[16, 40, 82].map((yc) => {
              const d = 36;
              const r = Math.hypot(d, yc);
              return (
                <g key={yc}>
                  <path d={`M ${cx - d} ${cy} A ${r} ${r} 0 0 1 ${cx + d} ${cy}`} fill="none" stroke="var(--accent)" strokeWidth="1.4" />
                  <path d={`M ${cx - d} ${cy} A ${r} ${r} 0 0 0 ${cx + d} ${cy}`} fill="none" stroke="var(--accent)" strokeWidth="1.4" />
                </g>
              );
            })}
            <line x1={cx - 36} y1={cy} x2={cx + 36} y2={cy} stroke="var(--accent)" strokeWidth="1.6" />
            {[1.6, 2.4].map((k) => {
              const d = 36;
              const off = (d * (k * k + 1)) / (k * k - 1);
              const rad = (2 * d * k) / (k * k - 1);
              return (
                <g key={k}>
                  <circle cx={cx - off} cy={cy} r={rad} fill="none" stroke="var(--rule-stark)" strokeWidth="1" strokeDasharray="3 3" />
                  <circle cx={cx + off} cy={cy} r={rad} fill="none" stroke="var(--rule-stark)" strokeWidth="1" strokeDasharray="3 3" />
                </g>
              );
            })}
            <circle cx={cx - 36} cy={cy} r="8.5" fill="var(--bad)" />
            <text x={cx - 36} y={cy + 3.5} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--on-accent)">+</text>
            <circle cx={cx + 36} cy={cy} r="8.5" fill="var(--x1)" />
            <text x={cx + 36} y={cy + 3.5} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--on-accent)">−</text>
          </>
        )}

        {/* Probeladung +q0 und Kraftpfeil */}
        <line x1={pxProbe} y1={cy - 30} x2={pxProbe + fLen} y2={cy - 30} stroke="var(--ok)" strokeWidth="2.3" />
        <polygon points={pfeilPolygon(pxProbe, cy - 30, pxProbe + fLen, cy - 30, 5.5)} fill="var(--ok)" />
        <circle cx={pxProbe} cy={cy - 30} r="4" fill="var(--ok)" stroke="var(--sheet)" strokeWidth="1.2" />
        <text x={pxProbe} y={cy - 38} fontSize="8.8" fontWeight="600" fill="var(--ok)">+q₀</text>

        {/* Vergleichskasten rechts: 1/r² vs 1/r³ */}
        <rect x="224" y="12" width="108" height="80" rx="6" fill="var(--paper)" stroke="var(--rule)" />
        <text x="232" y="26" fontSize="8.8" fontWeight="600" fill="var(--ink)">Abnahme bei r={rDist.toFixed(1)}</text>
        <text x="232" y="44" fontSize="8.4" fill="var(--x1)">Punkt (r⁻²): {ePunkt.toFixed(2)}</text>
        <rect x="232" y="48" width="90" height="5" rx="2.5" fill="var(--faint)" />
        <rect x="232" y="48" width={Math.min(90, Math.max(3, ePunkt * 82))} height="5" rx="2.5" fill="var(--x1)" />
        <text x="232" y="68" fontSize="8.4" fill="var(--due)">Dipol (r⁻³): {eDipol.toFixed(2)}</text>
        <rect x="232" y="72" width="90" height="5" rx="2.5" fill="var(--faint)" />
        <rect x="232" y="72" width={Math.min(90, Math.max(3, eDipol * 82))} height="5" rx="2.5" fill="var(--due)" />
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Abstand <Text text="$r$" /> der Probeladung:</strong> {rDist.toFixed(1)}</>}
          value={rDist}
          min={1.0}
          max={2.8}
          step={0.1}
          onChange={setRDist}
        />
      </div>
    </div>
  );
}

/* ── 6. 3d-feld ──────────────────────────────────────────────────────────── */

function Feld3dKachel({ variante, parameter }: KachelProps) {
  const [radius, setRadius] = useParamWert(parameter, 1.2, (p) => Math.round((0.5 + p * 1.5) * 10) / 10);
  const laenge = 1.6;
  const lambda = 1.0;
  const mantel = 2 * Math.PI * radius * laenge;
  const eBetrag = lambda / radius;
  const fluss = eBetrag * mantel;

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Gauß-Zylinder (2D-Schnitt)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Flacher 2D-Schnitt durch einen Gauß-Zylinder">
          <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
          <line x1="170" y1="14" x2="170" y2="118" stroke="var(--bad)" strokeWidth="2.4" />
          <rect x="114" y="34" width="112" height="64" fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="4 3" />
          <line x1="226" y1="66" x2="262" y2="66" stroke="var(--muted)" strokeWidth="1.8" />
          <polygon points={pfeilPolygon(226, 66, 262, 66)} fill="var(--muted)" />
          <text x="268" y="69" fontSize="9.5" fill="var(--muted)">E⃗</text>
          <text x="176" y="24" fontSize="9" fill="var(--bad)">+λ</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$\Phi_E = \oint \vec{E}\cdot d\vec{A} = \frac{\lambda L}{\varepsilon_0} \quad (\text{Deckel/Boden: } \vec{E}\perp d\vec{A} \implies 0)$" />
        </div>
      </div>
    );
  }

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">3D Gauß-Zylinder um Linienladung</strong>
        <span className="cw-klein cw-muted">3D ↔ Flussintegral (1 Regler)</span>
      </div>
      <div className="cw-3d-layout nebeneinander">
        <EchteGauss3dBuehne radius={radius} laenge={laenge} />
        <div className="cw-3d-mathe">
          <div className="cw-3d-mathe-zeile">
            <Text text="$\Phi_E = \oint \vec{E}\cdot d\vec{A} = \underbrace{0}_{\text{Deckel}} + E(r)\cdot 2\pi r L = \frac{\lambda L}{\varepsilon_0}$" />
          </div>
          <div className="cw-3d-mathe-zeile">
            <Text
              text={`$E(r) = \\frac{\\lambda}{2\\pi\\varepsilon_0 r} \\propto \\frac{1}{${radius.toFixed(1)}} = ${eBetrag.toFixed(2)}$`}
            />
          </div>
          <div className="cw-3d-mathe-meta">
            <span>
              <Text text={`$A_{\\text{Mantel}} = ${mantel.toFixed(1)}$`} />
            </span>
            <span>
              <Text text={`$\\Phi_E = ${fluss.toFixed(1)}$ (konstant!)`} />
            </span>
          </div>
        </div>
      </div>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Zylinderradius <Text text="$r$" />:</strong> {radius.toFixed(1)} (bei <Text text="$L=1{,}6$" />)</>}
          value={radius}
          min={0.5}
          max={2.0}
          step={0.1}
          onChange={setRadius}
        />
      </div>
    </div>
  );
}

/* ── 7. koordinaten-element ──────────────────────────────────────────────── */

function KoordinatenElementKachel({ variante, parameter }: KachelProps) {
  const [theta, setTheta] = useParamWert(parameter, 52, (p) => Math.round(20 + p * 60));

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Volumenelement (Lehrbuch-Skizze)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 128" role="img" aria-label="Statischer Würfel ohne Kantenfarbcodierung">
          <rect x="4" y="4" width="332" height="120" rx="6" fill="var(--sheet)" />
          <rect x="72" y="42" width="52" height="52" fill="none" stroke="var(--muted)" strokeWidth="1.4" />
          <rect x="90" y="26" width="52" height="52" fill="none" stroke="var(--muted)" strokeWidth="1.4" />
          <line x1="72" y1="42" x2="90" y2="26" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="124" y1="42" x2="142" y2="26" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="124" y1="94" x2="142" y2="78" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="72" y1="94" x2="90" y2="78" stroke="var(--muted)" strokeWidth="1.2" />
          <text x="234" y="66" textAnchor="middle" fontSize="10" fill="var(--muted)">Würfelchen dV</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$dV = r^2\sin\theta\,dr\,d\theta\,d\varphi \quad (\text{ohne Kanten-Farbzuordnung})$" />
        </div>
      </div>
    );
  }

  const rad = (theta * Math.PI) / 180;
  const sinT = Math.sin(rad);
  const cosT = Math.cos(rad);
  const ox = 66;
  const oy = 136;
  const rLen = 70;

  const px = ox + rLen * sinT;
  const py = oy - rLen * cosT;

  const drVec = { x: 22 * sinT, y: -22 * cosT };
  const dthVec = { x: 20 * cosT, y: 20 * sinT };
  const dphLen = 28 * sinT;
  const dphVec = { x: dphLen * 0.75, y: -dphLen * 0.42 };

  const add = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: a.x + b.x, y: a.y + b.y });
  const p0 = { x: px, y: py };
  const pDr = add(p0, drVec);
  const pTh = add(p0, dthVec);
  const pPh = add(p0, dphVec);
  const pDrTh = add(pDr, dthVec);
  const pDrPh = add(pDr, dphVec);
  const pThPh = add(pTh, dphVec);
  const pAll = add(pDrTh, dphVec);

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$dV = r^2\\sin(${theta}^\\circ)\\,dr\\,d\\theta\\,d\\varphi$`} />
        </strong>
        <span className="cw-klein cw-text-warn">
          <Text text={`$\\sin\\theta = ${sinT.toFixed(2)}$`} />
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Kugelkoordinaten-Volumenelement mit farbcodierten Kanten">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        <line x1={ox} y1={oy} x2={ox} y2="18" stroke="var(--ink)" strokeWidth="1.3" />
        <line x1={ox} y1={oy} x2="205" y2={oy} stroke="var(--ink)" strokeWidth="1.3" />
        <line x1={ox} y1={oy} x2={ox + 42} y2={oy - 26} stroke="var(--rule-stark)" strokeWidth="1.1" />
        <text x={ox - 10} y="24" fontSize="9.5" fill="var(--muted)">z</text>

        {/* Radius r & Polarwinkel θ */}
        <line x1={ox} y1={oy} x2={px} y2={py} stroke="var(--ink)" strokeWidth="1.6" />
        <line x1={ox} y1={py} x2={px} y2={py} stroke="var(--due)" strokeWidth="1.2" strokeDasharray="3 2" />
        <text x={(ox + px) / 2} y={Math.max(22, py - 4)} textAnchor="middle" fontSize="8.5" fill="var(--due)">
          r·sinθ
        </text>
        <path
          d={`M ${ox} ${oy - 24} A 24 24 0 0 1 ${(ox + 24 * sinT).toFixed(1)} ${(oy - 24 * cosT).toFixed(1)}`}
          fill="none"
          stroke="var(--ink)"
          strokeWidth="1.4"
        />
        <text x={ox + 15 * sinT + 4} y={oy - 27} fontSize="9" fontWeight="600" fill="var(--ink)">θ={theta}°</text>

        {/* Volumenwürfelchen dV */}
        <polygon
          points={`${p0.x},${p0.y} ${pDr.x},${pDr.y} ${pDrTh.x},${pDrTh.y} ${pTh.x},${pTh.y}`}
          fill="var(--accent-soft)"
          opacity="0.7"
        />
        <line x1={pTh.x} y1={pTh.y} x2={pDrTh.x} y2={pDrTh.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pDr.x} y1={pDr.y} x2={pDrTh.x} y2={pDrTh.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pDr.x} y1={pDr.y} x2={pDrPh.x} y2={pDrPh.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pTh.x} y1={pTh.y} x2={pThPh.x} y2={pThPh.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pPh.x} y1={pPh.y} x2={pDrPh.x} y2={pDrPh.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pPh.x} y1={pPh.y} x2={pThPh.x} y2={pThPh.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pDrTh.x} y1={pDrTh.y} x2={pAll.x} y2={pAll.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pDrPh.x} y1={pDrPh.y} x2={pAll.x} y2={pAll.y} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={pThPh.x} y1={pThPh.y} x2={pAll.x} y2={pAll.y} stroke="var(--rule-stark)" strokeWidth="1" />

        {/* Die 3 farbcodierten Kanten */}
        <line x1={p0.x} y1={p0.y} x2={pDr.x} y2={pDr.y} stroke="var(--accent)" strokeWidth="2.8" />
        <line x1={p0.x} y1={p0.y} x2={pTh.x} y2={pTh.y} stroke="var(--ok)" strokeWidth="2.8" />
        <line x1={p0.x} y1={p0.y} x2={pPh.x} y2={pPh.y} stroke="var(--due)" strokeWidth="2.8" />

        <text x={Math.max(12, pDr.x - 12)} y={Math.max(18, pDr.y - 4)} fontSize="9.2" fontWeight="700" fill="var(--accent)">dr</text>
        <text x={Math.min(204, pTh.x + 3)} y={Math.min(154, pTh.y + 10)} fontSize="9.2" fontWeight="700" fill="var(--ok)">r dθ</text>
        <text x={Math.min(182, pAll.x + 4)} y={Math.max(20, pAll.y + 2)} fontSize="8.8" fontWeight="700" fill="var(--due)">r·sinθ·dφ</text>

        {/* Farbcodierte Produkt-Box rechts */}
        <rect x="218" y="14" width="114" height="82" rx="6" fill="var(--paper)" stroke="var(--rule)" />
        <text x="226" y="30" fontSize="9.2" fontWeight="600" fill="var(--ink)">3 Kanten von dV:</text>
        <text x="226" y="48" fontSize="9.2" fontWeight="600" fill="var(--accent)">• dr (radial)</text>
        <text x="226" y="64" fontSize="9.2" fontWeight="600" fill="var(--ok)">• r·dθ (polar)</text>
        <text x="226" y="80" fontSize="9.2" fontWeight="600" fill="var(--due)">• r·sinθ·dφ</text>
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Polarwinkel <Text text="$\theta$" />:</strong> {theta}° (<Text text={`$\\sin\\theta = ${sinT.toFixed(2)}$`} />)</>}
          value={theta}
          min={20}
          max={80}
          step={1}
          onChange={setTheta}
        />
      </div>
    </div>
  );
}

/* ── 8. welle-phase ──────────────────────────────────────────────────────── */

function WellePhaseKachel({ variante, parameter }: KachelProps) {
  const [phiPiTenths, setPhiPiTenths] = useParamWert(parameter, 10, (p) => Math.round(p * 20));
  const phiPi = phiPiTenths / 10; // in units of π (0 .. 2.0)

  const px = (x: number) => 22 + (x / (4 * Math.PI)) * 296;
  const py = (y: number) => 94 - y * 25;

  if (variante === "A") {
    const p1: string[] = [];
    const p2: string[] = [];
    const p3: string[] = [];
    for (let i = 0; i <= 100; i++) {
      const x = (i / 100) * 4 * Math.PI;
      const y1 = Math.sin(x);
      const y2 = Math.sin(x + 1.4);
      p1.push(`${px(x).toFixed(1)},${py(y1).toFixed(1)}`);
      p2.push(`${px(x).toFixed(1)},${py(y2).toFixed(1)}`);
      p3.push(`${px(x).toFixed(1)},${py(y1 + y2).toFixed(1)}`);
    }
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Wellenüberlagerung (statisch)</strong>
          <span className="cw-klein cw-muted">ohne Phasen-Regler</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Statische Wellenüberlagerung">
          <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
          <line x1="20" y1="68" x2="320" y2="68" stroke="var(--rule)" strokeWidth="1" />
          <polyline points={p1.map((pt) => pt.replace(/,(\d+\.?\d*)/, (_, y) => `,${(Number(y) - 24).toFixed(1)}`)).join(" ")} fill="none" stroke="var(--muted)" strokeWidth="1.3" />
          <polyline points={p2.map((pt) => pt.replace(/,(\d+\.?\d*)/, (_, y) => `,${(Number(y) - 24).toFixed(1)}`)).join(" ")} fill="none" stroke="var(--muted)" strokeWidth="1.3" />
          <polyline points={p3.map((pt) => pt.replace(/,(\d+\.?\d*)/, (_, y) => `,${(Number(y) - 24).toFixed(1)}`)).join(" ")} fill="none" stroke="var(--rule-stark)" strokeWidth="1.8" />
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$y_{\text{ges}} = 2A\cos\!\left(\frac{\Delta\varphi}{2}\right)\sin\!\left(x + \frac{\Delta\varphi}{2}\right)$" />
        </div>
      </div>
    );
  }

  const phi = phiPi * Math.PI;
  const aRes = 2 * Math.abs(Math.cos(phi / 2));
  const istKonstruktiv = aRes >= 1.85;
  const istDestruktiv = aRes <= 0.25;
  const statusKlasse = istKonstruktiv ? "cw-pille-ok" : istDestruktiv ? "cw-pille-warn" : "cw-pille-info";
  const statusText = istKonstruktiv ? "Konstruktiv" : istDestruktiv ? "Destruktiv" : "Teilweise";

  const piTex =
    phiPi === 0
      ? "0"
      : phiPi === 0.5
        ? "\\frac{\\pi}{2}"
        : phiPi === 1
          ? "\\pi"
          : phiPi === 1.5
            ? "\\frac{3\\pi}{2}"
            : phiPi === 2
              ? "2\\pi"
              : `${phiPi.toFixed(1)}\\pi`;

  const w1: string[] = [];
  const w2: string[] = [];
  const wSum: string[] = [];
  for (let i = 0; i <= 120; i++) {
    const x = (i / 120) * 4 * Math.PI;
    const y1 = Math.sin(x);
    const y2 = Math.sin(x + phi);
    const sx = px(x).toFixed(1);
    w1.push(`${sx},${py(y1).toFixed(1)}`);
    w2.push(`${sx},${py(y2).toFixed(1)}`);
    wSum.push(`${sx},${py(y1 + y2).toFixed(1)}`);
  }

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$\\Delta\\varphi = ${piTex},\\quad A_{\\text{res}} = ${aRes.toFixed(2)}$`} />
        </strong>
        <span className={`cw-pille ${statusKlasse}`}>{statusText}</span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Interferenz zweier Wellen mit Phasenversatz in Vielfachen von Pi">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        <line x1="20" y1={py(0)} x2="320" y2={py(0)} stroke="var(--ink)" strokeWidth="1.2" />
        <text x="20" y="20" fontSize="9.2" fontWeight="600" fill="var(--x1)">-- y₁ = sin(x)</text>
        <text x="108" y="20" fontSize="9.2" fontWeight="600" fill="var(--due)">-- y₂ = sin(x+Δφ)</text>
        <text x="225" y="20" fontSize="9.2" fontWeight="700" fill="var(--accent)">— y₁ + y₂</text>

        <polyline points={w1.join(" ")} fill="none" stroke="var(--x1)" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline points={w2.join(" ")} fill="none" stroke="var(--due)" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline points={wSum.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2.5" />
      </svg>
      <div className="cw-zeile-abstand" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Phase <Text text="$\Delta\varphi$" />:</strong> <Text text={`$${piTex}$`} /></>}
          value={phiPiTenths}
          min={0}
          max={20}
          step={1}
          onChange={setPhiPiTenths}
        />
        <div className="cw-tags">
          {(
            [
              [0, "0"],
              [5, "π/2"],
              [10, "π"],
              [20, "2π"],
            ] as const
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              className={`cw-mini-knopf${phiPiTenths === val ? " aktiv" : ""}`}
              onClick={(e) => {
                stoppEvent(e);
                setPhiPiTenths(val);
              }}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── 9. phasor-komplex ───────────────────────────────────────────────────── */

function PhasorKomplexKachel({ variante, parameter }: KachelProps) {
  const [deg, setDeg] = useParamWert(parameter, 55, (p) => Math.round((p * 360) / 5) * 5);

  const cx = 74;
  const cy = 86;
  const r = 44;
  const xStart = 148;
  const wLen = 172;

  const waveCos: string[] = [];
  for (let i = 0; i <= 90; i++) {
    const a = (i / 90) * 2 * Math.PI;
    const wx = xStart + (i / 90) * wLen;
    const wy = cy - r * Math.cos(a);
    waveCos.push(`${wx.toFixed(1)},${wy.toFixed(1)}`);
  }

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Zeiger &amp; Welle getrennt</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Getrennter Kreis und Cosinuswelle">
          <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
          <circle cx={cx} cy="68" r="36" fill="none" stroke="var(--muted)" strokeWidth="1.4" />
          <line x1={cx} y1="68" x2={cx + 24} y2="42" stroke="var(--muted)" strokeWidth="2" />
          <line x1={xStart} y1="68" x2={xStart + wLen} y2="68" stroke="var(--rule)" strokeWidth="1.2" />
          <polyline
            points={waveCos.map((pt) => pt.replace(/,(\d+\.?\d*)/, (_, y) => `,${(Number(y) - 18).toFixed(1)}`)).join(" ")}
            fill="none"
            stroke="var(--muted)"
            strokeWidth="1.8"
          />
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$z(t) = e^{i\omega t},\qquad x(t) = \operatorname{Re}(z) = \cos(\omega t)$" />
        </div>
      </div>
    );
  }

  const rad = (deg * Math.PI) / 180;
  const px = cx + r * Math.cos(rad);
  const py = cy - r * Math.sin(rad);
  const cosVal = Math.cos(rad);
  const wx = xStart + (deg / 360) * wLen;
  const wyCos = cy - r * cosVal;
  const largeArc = deg > 180 ? 1 : 0;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$z = e^{i\\,${deg}^\\circ}$`} />
        </strong>
        <span className="cw-klein cw-text-ok">
          <Text text={`$\\operatorname{Re}(z) = \\cos(${deg}^\\circ) = ${cosVal.toFixed(2)}$`} />
        </span>
      </div>
      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Rotierender Phasor gekoppelt mit seinem Realteil cos(ωt)">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        {/* Einheitskreis links */}
        <line x1={cx - r - 10} y1={cy} x2={cx + r + 12} y2={cy} stroke="var(--rule-stark)" strokeWidth="1.1" />
        <line x1={cx} y1={cy - r - 12} x2={cx} y2={cy + r + 12} stroke="var(--rule-stark)" strokeWidth="1.1" />
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--ink)" strokeWidth="1.4" />
        <text x={cx + r + 3} y={cy - 4} fontSize="8.5" fill="var(--muted)">Re</text>
        <text x={cx + 4} y={cy - r - 4} fontSize="8.5" fill="var(--muted)">Im</text>

        {/* Winkelbogen ωt */}
        {deg >= 358 ? (
          <circle cx={cx} cy={cy} r="15" fill="none" stroke="var(--due)" strokeWidth="1.7" />
        ) : deg > 4 ? (
          <path
            d={`M ${cx + 15} ${cy} A 15 15 0 ${largeArc} 0 ${(cx + 15 * Math.cos(rad)).toFixed(1)} ${(cy - 15 * Math.sin(rad)).toFixed(1)}`}
            fill="none"
            stroke="var(--due)"
            strokeWidth="1.7"
          />
        ) : null}

        {/* Realteil-Projektion auf Re-Achse */}
        <line x1={px} y1={py} x2={px} y2={cy} stroke="var(--rule-stark)" strokeWidth="1.1" strokeDasharray="3 3" />
        <line x1={cx} y1={cy} x2={px} y2={cy} stroke="var(--ok)" strokeWidth="3.2" />
        <circle cx={px} cy={cy} r="3.4" fill="var(--ok)" />

        {/* Cosinuswelle rechts */}
        <line x1={xStart} y1={cy} x2={xStart + wLen + 8} y2={cy} stroke="var(--ink)" strokeWidth="1.2" />
        <line x1={xStart} y1={cy - r - 10} x2={xStart} y2={cy + r + 10} stroke="var(--rule-stark)" strokeWidth="1.2" />
        <polyline points={waveCos.join(" ")} fill="none" stroke="var(--x1)" strokeWidth="2.2" />
        <text x={xStart + wLen} y="20" textAnchor="end" fontSize="9.2" fontWeight="600" fill="var(--x1)">Re(z) = cos(ωt)</text>

        {/* Gekoppelte Realteil-Höhe auf der Cosinuswelle */}
        <line x1={wx} y1={cy} x2={wx} y2={wyCos} stroke="var(--ok)" strokeWidth="2.8" />
        <circle cx={wx} cy={wyCos} r="4.5" fill="var(--ok)" stroke="var(--sheet)" strokeWidth="1.3" />
        <text x={Math.min(316, wx + 6)} y={wyCos < cy ? wyCos - 6 : wyCos + 12} fontSize="9" fontWeight="600" fill="var(--ok)">
          {cosVal.toFixed(2)}
        </text>

        {/* Zeigerpfeil */}
        <line x1={cx} y1={cy} x2={px} y2={py} stroke="var(--accent)" strokeWidth="2.4" />
        <polygon points={pfeilPolygon(cx, cy, px, py)} fill="var(--accent)" />
        <circle cx={px} cy={py} r="3.8" fill="var(--accent)" />
        <text x={cx} y="150" textAnchor="middle" fontSize="8.5" fill="var(--ok)">— Realteil cos(ωt) —</text>
      </svg>
      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Winkel <Text text="$\omega t$" />:</strong> {deg}°</>}
          value={deg}
          min={0}
          max={360}
          step={5}
          onChange={setDeg}
        />
      </div>
    </div>
  );
}
