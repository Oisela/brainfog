import React, { useEffect, useRef, useState } from "react";
import { Text } from "../../../brett/karten";
import { EchteBloch3dBuehne } from "./Echte3dSzene";
import type { KachelKontext } from "./VorlagenKachelnA";

/**
 * Extended A/B learning tiles (3D Bloch/Poincaré sphere + 3 interactive quiz tiles:
 * Sortieren, Regler-Abgleich, Fehler-Finden) with full KaTeX rendering via <Text />.
 */
export function renderVorlagenKachelErweitert(
  key: string,
  variante: "A" | "B",
  parameter?: number,
  kontext?: KachelKontext,
): React.ReactNode | null {
  switch (key) {
    case "bloch-poincare-3d":
      return <BlochPoincare3dKachel variante={variante} parameter={parameter} kontext={kontext} />;
    case "abfrage-sortieren":
      return <AbfrageSortierenKachel variante={variante} parameter={parameter} />;
    case "abfrage-regler-abgleich":
      return <AbfrageReglerAbgleichKachel variante={variante} parameter={parameter} />;
    case "abfrage-fehler-finden":
      return <AbfrageFehlerFindenKachel variante={variante} parameter={parameter} />;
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

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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
        onChange={(e) => {
          e.stopPropagation();
          onChange(Number(e.target.value));
        }}
      />
    </label>
  );
}

/* ── 1. bloch-poincare-3d ────────────────────────────────────────────────── */

type KugelModus = "bloch" | "poincare";

function BlochPoincare3dKachel({ variante, parameter, kontext }: KachelProps) {
  const [modus, setModus] = useState<KugelModus>(() =>
    kontext?.varianteId?.endsWith("-r2-b") ? "poincare" : "bloch",
  );
  const [thetaDeg, setThetaDeg] = useParamWert(parameter, 56, (p) => Math.round(p * 180));
  const [phiDeg, setPhiDeg] = useState<number>(40);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Bloch-Kugel (2D-Skizze · Entwurf A)</strong>
          <span className="cw-klein cw-muted">statisch</span>
        </div>
        <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Statische 2D-Projektion der Bloch-Kugel">
          <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
          <circle cx="170" cy="66" r="44" fill="none" stroke="var(--rule-stark)" strokeWidth="1.4" />
          <ellipse cx="170" cy="66" rx="44" ry="14" fill="none" stroke="var(--muted)" strokeDasharray="3 3" strokeWidth="1.1" />
          <line x1="170" y1="16" x2="170" y2="116" stroke="var(--muted)" strokeWidth="1" />
          <line x1="170" y1="66" x2="196" y2="38" stroke="var(--muted)" strokeWidth="2.2" />
          <circle cx="196" cy="38" r="3.5" fill="var(--muted)" />
          <text x="176" y="20" fontSize="9" fill="var(--muted)">|0⟩</text>
          <text x="176" y="118" fontSize="9" fill="var(--muted)">|1⟩</text>
          <text x="202" y="38" fontSize="9" fill="var(--muted)">|ψ⟩</text>
        </svg>
        <div className="cw-formel-kasten">
          <Text text="$|\psi\rangle = \cos\!\left(\frac{\theta}{2}\right)|0\rangle + e^{i\varphi}\sin\!\left(\frac{\theta}{2}\right)|1\rangle \quad (\text{ohne 3D-Drehen \& Poincaré})$" />
        </div>
      </div>
    );
  }

  const thetaRad = (thetaDeg * Math.PI) / 180;
  const phiRad = (phiDeg * Math.PI) / 180;
  const sxVal = Math.sin(thetaRad) * Math.cos(phiRad);
  const syVal = Math.sin(thetaRad) * Math.sin(phiRad);
  const szVal = Math.cos(thetaRad);
  const cosHalf = Math.cos(thetaRad / 2);
  const sinHalf = Math.sin(thetaRad / 2);
  const p0 = cosHalf * cosHalf * 100;
  const p1 = sinHalf * sinHalf * 100;

  const polarTyp =
    Math.abs(szVal) > 0.96
      ? szVal > 0
        ? "zirkular (rechts, R)"
        : "zirkular (links, L)"
      : Math.abs(szVal) < 0.08
        ? "linear (Äquator)"
        : "elliptisch";

  const formelBlock =
    modus === "bloch" ? (
      <div className="cw-3d-mathe">
        <div className="cw-3d-mathe-zeile">
          <Text text="$|\psi\rangle = \cos\!\left(\tfrac{\theta}{2}\right)|0\rangle + e^{i\varphi}\sin\!\left(\tfrac{\theta}{2}\right)|1\rangle$" />
        </div>
        <div className="cw-3d-mathe-zeile">
          <Text
            text={`$|\\psi\\rangle = ${cosHalf.toFixed(2)}|0\\rangle + ${sinHalf.toFixed(2)}\\,e^{i\\,${phiDeg}^\\circ}|1\\rangle$`}
          />
        </div>
        <div className="cw-3d-mathe-meta">
          <span>
            <Text text={`$P(|0\\rangle) = ${p0.toFixed(0)}\\,\\%$`} />
          </span>
          <span>
            <Text text={`$P(|1\\rangle) = ${p1.toFixed(0)}\\,\\%$`} />
          </span>
        </div>
        <div className="cw-3d-mathe-meta">
          <Text
            text={`$\\vec{r} = (${sxVal.toFixed(2)},\\; ${syVal.toFixed(2)},\\; ${szVal.toFixed(2)})$`}
          />
        </div>
      </div>
    ) : (
      <div className="cw-3d-mathe">
        <div className="cw-3d-mathe-zeile">
          <Text text="$\vec{S} = (S_1, S_2, S_3) = (\sin\theta\cos\varphi,\;\sin\theta\sin\varphi,\;\cos\theta)$" />
        </div>
        <div className="cw-3d-mathe-zeile">
          <Text
            text={`$\\vec{S} = (${sxVal.toFixed(2)},\\; ${syVal.toFixed(2)},\\; ${szVal.toFixed(2)}),\\; \\|\\vec{S}\\| = 1$`}
          />
        </div>
        <div className="cw-3d-mathe-meta">
          <span>
            <strong>Typ:</strong> {polarTyp}
          </span>
          <span>
            <Text text={`$2\\chi = ${(90 - thetaDeg).toFixed(0)}^\\circ,\\; 2\\psi = ${phiDeg}^\\circ$`} />
          </span>
        </div>
      </div>
    );

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <div className="cw-tags" onClick={stoppEvent}>
          <button
            type="button"
            className={`cw-mini-knopf${modus === "bloch" ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setModus("bloch");
            }}
          >
            Bloch (Qubit)
          </button>
          <button
            type="button"
            className={`cw-mini-knopf${modus === "poincare" ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setModus("poincare");
            }}
          >
            Poincaré (Polarisation)
          </button>
        </div>
        <span className="cw-klein cw-muted">3D ↔ KaTeX gekoppelt</span>
      </div>

      <div className="cw-3d-layout nebeneinander">
        <EchteBloch3dBuehne thetaDeg={thetaDeg} phiDeg={phiDeg} modus={modus} />
        {formelBlock}
      </div>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Polarwinkel <Text text="$\theta$" />:</strong> {thetaDeg}°</>}
          value={thetaDeg}
          min={0}
          max={180}
          step={2}
          onChange={setThetaDeg}
        />
        <ReglerFeld
          label={<><strong>Azimut <Text text="$\varphi$" />:</strong> {phiDeg}°</>}
          value={phiDeg}
          min={0}
          max={360}
          step={4}
          onChange={setPhiDeg}
        />
      </div>
    </div>
  );
}

/* ── 2. abfrage-sortieren ────────────────────────────────────────────────── */

interface SortierSchritt {
  id: number;
  formel: string;
  hinweis: string;
}

const BREWSTER_SCHRITTE: SortierSchritt[] = [
  { id: 0, formel: "$n_1\\sin(\\alpha_B) = n_2\\sin(\\beta)$", hinweis: "Snelliussches Brechungsgesetz ansetzen" },
  { id: 1, formel: "$\\alpha_B + \\beta = 90^\\circ \\implies \\sin(\\beta) = \\cos(\\alpha_B)$", hinweis: "Reflex ⊥ gebrochenem Strahl" },
  { id: 2, formel: "$n_1\\sin(\\alpha_B) = n_2\\cos(\\alpha_B)$", hinweis: "sin(β) im Brechungsgesetz ersetzen" },
  { id: 3, formel: "$\\tan(\\alpha_B) = \\frac{n_2}{n_1}$", hinweis: "Durch n₁ · cos(α_B) dividieren" },
];

const START_MISCHUNG = [2, 0, 3, 1];

function AbfrageSortierenKachel({ variante }: KachelProps) {
  const [reihenfolge, setReihenfolge] = useState<number[]>(() => [...START_MISCHUNG]);
  const [geprueft, setGeprueft] = useState<boolean>(false);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Brewster-Herleitung (Entwurf A)</strong>
          <span className="cw-klein cw-muted">passive Liste</span>
        </div>
        <ol className="cw-liste cw-muted">
          {BREWSTER_SCHRITTE.map((s) => (
            <li key={s.id}>
              <Text text={s.formel} />
            </li>
          ))}
        </ol>
        <span className="cw-klein cw-muted">Fertige Lösung ohne Sortier-Aktivität oder Rückmeldung.</span>
      </div>
    );
  }

  const tausche = (idxA: number, idxB: number) => {
    setReihenfolge((prev) => {
      const neu = [...prev];
      const tmp = neu[idxA];
      neu[idxA] = neu[idxB];
      neu[idxB] = tmp;
      return neu;
    });
    setGeprueft(false);
  };

  const richtige = reihenfolge.filter((schrittId, idx) => schrittId === idx).length;
  const allesRichtig = geprueft && richtige === BREWSTER_SCHRITTE.length;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">Ordne die Herleitung: Brewster-Winkel</strong>
        <span className={`cw-klein ${!geprueft ? "cw-muted" : allesRichtig ? "cw-text-ok" : "cw-text-warn"}`}>
          {geprueft ? `${richtige}/4 richtig` : "4 Schritte sortieren"}
        </span>
      </div>

      <div className="cw-stapel-eng" onClick={stoppEvent}>
        {reihenfolge.map((schrittId, idx) => {
          const schritt = BREWSTER_SCHRITTE[schrittId];
          const korrekt = schrittId === idx;
          const statusCls = !geprueft ? "" : korrekt ? " ok" : " bad";
          return (
            <div key={schritt.id} className={`cw-sort-zeile${statusCls}`}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="cw-klein">
                  {geprueft && (
                    <span className={korrekt ? "cw-text-ok" : "cw-text-warn"} style={{ marginRight: 5 }}>
                      {korrekt ? "✓" : "✗"}
                    </span>
                  )}
                  <strong>{idx + 1}.</strong> <Text text={schritt.formel} />
                </div>
                <div className="cw-klein cw-muted" style={{ fontSize: "0.7rem" }}>
                  {schritt.hinweis}
                </div>
              </div>
              <div className="cw-tags">
                <button
                  type="button"
                  className="cw-mini-knopf"
                  disabled={idx === 0}
                  aria-label="Schritt nach oben"
                  onClick={(e) => {
                    stoppEvent(e);
                    tausche(idx, idx - 1);
                  }}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="cw-mini-knopf"
                  disabled={idx === reihenfolge.length - 1}
                  aria-label="Schritt nach unten"
                  onClick={(e) => {
                    stoppEvent(e);
                    tausche(idx, idx + 1);
                  }}
                >
                  ↓
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="cw-zeile-abstand" onClick={stoppEvent}>
        <div className="cw-tags">
          <button
            type="button"
            className="cw-mini-knopf aktiv"
            onClick={(e) => {
              stoppEvent(e);
              setGeprueft(true);
            }}
          >
            Reihenfolge prüfen
          </button>
          <button
            type="button"
            className="cw-mini-knopf"
            onClick={(e) => {
              stoppEvent(e);
              setReihenfolge([...START_MISCHUNG]);
              setGeprueft(false);
            }}
          >
            Neu mischen
          </button>
        </div>
        {geprueft && (
          <span className={`cw-klein ${allesRichtig ? "cw-text-ok" : "cw-text-warn"}`}>
            {allesRichtig ? "✓ Alles in logischer Folge!" : "✗ Markierte Zeilen tauschen"}
          </span>
        )}
      </div>
    </div>
  );
}

/* ── 3. abfrage-regler-abgleich ──────────────────────────────────────────── */

function AbfrageReglerAbgleichKachel({ variante, parameter }: KachelProps) {
  const zielAmp = 1.4;
  const zielPhiDeg = 120;

  const [amp, setAmp] = useParamWert(parameter, 0.8, (p) => Number((0.4 + p * 1.4).toFixed(1)));
  const [phiDeg, setPhiDeg] = useState<number>(30);
  const [geprueft, setGeprueft] = useState<boolean>(false);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Wellen-Abgleich (Entwurf A)</strong>
          <span className="cw-klein cw-muted">reine Textfrage</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="Bestimme Amplitude $A$ und Phase $\Delta\varphi$ von $y(x) = A\sin(x + \Delta\varphi)$, sodass die Kurve $y_{\text{ziel}}(x) = 1{,}4\sin(x + 120^\circ)$ trifft." />
        </div>
        <span className="cw-klein cw-muted">Ohne Zielkurve, Live-Welle und direktes Prozent-Feedback.</span>
      </div>
    );
  }

  const w = 310;
  const x0 = 16;
  const midY = 92;
  const yScale = 30;
  const maxX = Math.PI * 4;
  const schritte = 64;
  const zielPhiRad = (zielPhiDeg * Math.PI) / 180;
  const userPhiRad = (phiDeg * Math.PI) / 180;

  const zielPts: string[] = [];
  const userPts: string[] = [];
  let sumSqErr = 0;
  let sumSqZiel = 0;

  for (let i = 0; i <= schritte; i++) {
    const t = i / schritte;
    const x = t * maxX;
    const px = x0 + t * w;
    const yZiel = zielAmp * Math.sin(x + zielPhiRad);
    const yUser = amp * Math.sin(x + userPhiRad);
    zielPts.push(`${px.toFixed(1)},${(midY - yZiel * yScale).toFixed(1)}`);
    userPts.push(`${px.toFixed(1)},${(midY - yUser * yScale).toFixed(1)}`);
    const diff = yUser - yZiel;
    sumSqErr += diff * diff;
    sumSqZiel += yZiel * yZiel;
  }

  const errRms = Math.sqrt(sumSqErr / (schritte + 1));
  const zielRms = Math.sqrt(sumSqZiel / (schritte + 1)) || 1;
  const prozent = Math.round(clamp(100 * (1 - errRms / (zielRms * 2)), 0, 100));
  const bestanden = prozent >= 90;

  const ampDiff = amp - zielAmp;
  const phiDiff = ((phiDeg - zielPhiDeg + 540) % 360) - 180;
  const hinweisTeile: string[] = [];
  if (Math.abs(ampDiff) >= 0.15) {
    hinweisTeile.push(ampDiff < 0 ? "Amplitude A erhöhen" : "Amplitude A verringern");
  }
  if (Math.abs(phiDiff) >= 12) {
    hinweisTeile.push(phiDiff < 0 ? "Phase Δφ vergrößern (+)" : "Phase Δφ verkleinern (−)");
  }
  const hinweisText = hinweisTeile.length > 0 ? hinweisTeile.join(" · ") : "Feintuning bis ≥ 90 %";

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$y(x) = ${amp.toFixed(1)}\\sin(x + ${phiDeg}^\\circ)$`} />
        </strong>
        <span className={`cw-pille ${prozent >= 90 ? "cw-pille-ok" : prozent >= 65 ? "cw-pille-warn" : "cw-pille-neutral"}`}>
          Treffer: {prozent} %
        </span>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Interaktiver Wellenabgleich mit Zielkurve">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        <line x1={x0} y1={midY} x2={x0 + w} y2={midY} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={x0} y1="28" x2={x0} y2="152" stroke="var(--rule-stark)" strokeWidth="1" />

        <polyline points={zielPts.join(" ")} fill="none" stroke="var(--due)" strokeWidth="2" strokeDasharray="5 3" />
        <polyline
          points={userPts.join(" ")}
          fill="none"
          stroke={geprueft && bestanden ? "var(--ok)" : "var(--accent)"}
          strokeWidth="2.3"
        />

        <line x1="18" y1="18" x2="34" y2="18" stroke="var(--due)" strokeWidth="2" strokeDasharray="4 2" />
        <text x="38" y="21" fontSize="8.8" fontWeight="600" fill="var(--due)">Zielkurve y_ziel(x)</text>
        <line x1="142" y1="18" x2="158" y2="18" stroke={geprueft && bestanden ? "var(--ok)" : "var(--accent)"} strokeWidth="2.2" />
        <text x="162" y="21" fontSize="8.8" fontWeight="600" fill="var(--ink)">Deine Welle</text>
        <text x="324" y="21" textAnchor="end" fontSize="9" fontWeight="700" fill={prozent >= 90 ? "var(--ok)" : "var(--ink)"}>
          {prozent} %
        </text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Amplitude <Text text="$A$" />:</strong> {amp.toFixed(1)}</>}
          value={amp}
          min={0.4}
          max={1.8}
          step={0.1}
          onChange={(v) => {
            setAmp(v);
            setGeprueft(false);
          }}
        />
        <ReglerFeld
          label={<><strong>Phase <Text text="$\Delta\varphi$" />:</strong> {phiDeg}°</>}
          value={phiDeg}
          min={0}
          max={350}
          step={10}
          onChange={(v) => {
            setPhiDeg(v);
            setGeprueft(false);
          }}
        />
      </div>

      <div className="cw-zeile-abstand" onClick={stoppEvent}>
        <button
          type="button"
          className="cw-mini-knopf aktiv"
          onClick={(e) => {
            stoppEvent(e);
            setGeprueft(true);
          }}
        >
          Abgleich prüfen
        </button>
        {geprueft && (
          <span className={`cw-klein ${bestanden ? "cw-text-ok" : "cw-text-warn"}`}>
            {bestanden ? "✓ Treffer! Zielwelle exakt abgeglichen." : `✗ ${hinweisText}`}
          </span>
        )}
      </div>
    </div>
  );
}

/* ── 4. abfrage-fehler-finden ────────────────────────────────────────────── */

interface FehlerSchritt {
  nr: number;
  text: string;
  istFehler: boolean;
}

const FEHLER_SCHRITTE: FehlerSchritt[] = [
  { nr: 1, text: "$n_1\\sin(\\alpha) = n_2\\sin(\\beta) \\quad (\\alpha + \\beta = 90^\\circ)$", istFehler: false },
  { nr: 2, text: "$\\beta = 90^\\circ - \\alpha \\implies n_1\\sin(\\alpha) = n_2\\sin(90^\\circ - \\alpha)$", istFehler: false },
  { nr: 3, text: "$\\sin(90^\\circ - \\alpha) = -\\cos(\\alpha) \\implies n_1\\sin(\\alpha) = -n_2\\cos(\\alpha)$", istFehler: true },
  { nr: 4, text: "$\\tan(\\alpha) = -\\frac{n_2}{n_1}$", istFehler: false },
];

function AbfrageFehlerFindenKachel({ variante }: KachelProps) {
  const [auswahl, setAuswahl] = useState<number | null>(null);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Fehlerdiagnose (Entwurf A)</strong>
          <span className="cw-klein cw-muted">Fließtext</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="Aus $n_1\sin\alpha = n_2\sin\beta$ mit $\alpha+\beta=90^\circ$ folgt $n_1\sin\alpha = n_2\sin(90^\circ-\alpha)$, weiter mit $\sin(90^\circ-\alpha)=-\cos\alpha$ schließlich $\tan\alpha = -\frac{n_2}{n_1}$. Wo liegt der Fehler?" />
        </div>
      </div>
    );
  }

  const gewaehlterSchritt = auswahl !== null ? FEHLER_SCHRITTE[auswahl] : null;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">Finde den Rechenfehler (klicke auf einen Schritt)</strong>
        {auswahl !== null && (
          <button
            type="button"
            className="cw-mini-knopf"
            onClick={(e) => {
              stoppEvent(e);
              setAuswahl(null);
            }}
          >
            Zurücksetzen
          </button>
        )}
      </div>

      <div className="cw-stapel-eng" onClick={stoppEvent}>
        {FEHLER_SCHRITTE.map((s, idx) => {
          const aktiv = auswahl === idx;
          const statusCls = !aktiv ? "" : s.istFehler ? " ok" : " bad";
          return (
            <button
              key={s.nr}
              type="button"
              className={`cw-fehler-knopf${statusCls}`}
              onClick={(e) => {
                stoppEvent(e);
                setAuswahl(idx);
              }}
            >
              <span className="cw-klein">
                <strong>Schritt {s.nr}:</strong> <Text text={s.text} />
              </span>
              {aktiv && (
                <span className={`cw-klein ${s.istFehler ? "cw-text-ok" : "cw-text-warn"}`} style={{ fontWeight: 700, flexShrink: 0 }}>
                  {s.istFehler ? "✓" : "✗"}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {gewaehlterSchritt ? (
        <div className={`cw-klein ${gewaehlterSchritt.istFehler ? "cw-text-ok" : "cw-text-warn"}`}>
          {gewaehlterSchritt.istFehler ? (
            <Text text="✓ Fehler gefunden! Im 1. Quadranten gilt $\sin(90^\circ - \alpha) = +\cos(\alpha)$, nicht $-\cos(\alpha)$." />
          ) : (
            "✗ Dieser Schritt ist korrekt — prüfe das Vorzeichen beim Komplementwinkel."
          )}
        </div>
      ) : (
        <span className="cw-klein cw-muted">Einen der 4 Herleitungsschritte anklicken.</span>
      )}
    </div>
  );
}
