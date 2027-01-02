import React, { useState } from "react";
import { Text } from "../../../brett/karten";
import { EchteBloch3dBuehne } from "./Echte3dSzene";
import { ReglerFeld, stoppEvent, useParamWert, type KachelKontext } from "./VorlagenKachelnA";
import { de, deTex } from "./zahl";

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
    case "experiment-aufbau":
      return <ExperimentAufbauKachel variante={variante} parameter={parameter} />;
    case "operator-kommutator":
      return <OperatorKommutatorKachel variante={variante} parameter={parameter} />;
    case "phasendiagramm-thermo":
      return <PhasendiagrammThermoKachel variante={variante} parameter={parameter} />;
    case "schaltkreis-bode":
      return <SchaltkreisBodeKachel variante={variante} parameter={parameter} />;
    default:
      return null;
  }
}

interface KachelProps {
  variante: "A" | "B";
  parameter?: number;
  kontext?: KachelKontext;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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

  // Which pole is called R and which L depends on the textbook, so the label names the pole
  // instead of pretending there is one convention.
  const polarTyp =
    Math.abs(szVal) > 0.96
      ? szVal > 0
        ? "zirkular (Nordpol)"
        : "zirkular (Südpol, Gegensinn)"
      : Math.abs(szVal) < 0.08
        ? "linear (Äquator)"
        : "elliptisch";
  // Angles on the sphere are twice the angles of the ellipse: that factor 2 is the point of
  // the picture, so both readings are shown next to each other.
  const lageDeg = (phiDeg / 2) % 180;
  const elliptDeg = (90 - thetaDeg) / 2;

  const formelBlock =
    modus === "bloch" ? (
      <div className="cw-3d-mathe">
        <div className="cw-3d-mathe-zeile">
          <Text text="$|\psi\rangle = \cos\!\left(\tfrac{\theta}{2}\right)|0\rangle + e^{i\varphi}\sin\!\left(\tfrac{\theta}{2}\right)|1\rangle$" />
        </div>
        <div className="cw-3d-mathe-zeile">
          <Text
            text={`$|\\psi\\rangle = ${deTex(cosHalf, 2)}\\,|0\\rangle + ${deTex(sinHalf, 2)}\\,e^{i\\,${phiDeg}^\\circ}|1\\rangle$`}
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
            text={`$\\vec{r} = (${deTex(sxVal, 2)};\\; ${deTex(syVal, 2)};\\; ${deTex(szVal, 2)})$`}
          />
        </div>
        <div className="cw-3d-mathe-meta">
          <span>
            Gegenüber auf der Kugel = orthogonal (<Text text="$|0\rangle \perp |1\rangle$" />), darum <Text text="$\theta/2$" />.
          </span>
        </div>
      </div>
    ) : (
      <div className="cw-3d-mathe">
        <div className="cw-3d-mathe-zeile">
          <Text text="$\vec{S} = (S_1, S_2, S_3) = (\sin\theta\cos\varphi,\;\sin\theta\sin\varphi,\;\cos\theta)$" />
        </div>
        <div className="cw-3d-mathe-zeile">
          <Text
            text={`$\\vec{S} = (${deTex(sxVal, 2)};\\; ${deTex(syVal, 2)};\\; ${deTex(szVal, 2)}),\\; \\|\\vec{S}\\| = 1$`}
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
        <div className="cw-3d-mathe-meta">
          <span>
            Ellipse: Achse gedreht um <Text text={`$\\psi = ${deTex(lageDeg, 0)}^\\circ$`} />, Elliptizität <Text text={`$\\chi = ${deTex(elliptDeg, 0)}^\\circ$`} />
          </span>
        </div>
        <div className="cw-3d-mathe-meta">
          <span>Gegenüber auf der Kugel = senkrecht zueinander polarisiert, darum die doppelten Winkel.</span>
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

// Same symbols as every other Brewster tile: θ_B (incidence) and θ_t (refracted). Each hint
// names the reason for the step, so a correct order can be argued and not just guessed.
const BREWSTER_SCHRITTE: SortierSchritt[] = [
  { id: 0, formel: "$n_1\\sin(\\theta_B) = n_2\\sin(\\theta_t)$", hinweis: "Start: Brechungsgesetz von Snellius" },
  { id: 1, formel: "$\\theta_B + \\theta_t = 90^\\circ \\implies \\sin(\\theta_t) = \\cos(\\theta_B)$", hinweis: "Brewster-Bedingung: Reflex ⊥ gebrochener Strahl" },
  { id: 2, formel: "$n_1\\sin(\\theta_B) = n_2\\cos(\\theta_B)$", hinweis: "$\\sin(\\theta_t)$ im Brechungsgesetz ersetzen" },
  { id: 3, formel: "$\\tan(\\theta_B) = \\frac{n_2}{n_1}$", hinweis: "durch $n_1\\cos(\\theta_B)$ teilen" },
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
                  <Text text={schritt.hinweis} />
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
            {allesRichtig ? "✓ Richtig. Der Kern ist Schritt 2: θ_B + θ_t = 90°." : "✗ Markierte Zeilen stehen falsch: Was brauchst du, bevor du einsetzen kannst?"}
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
    hinweisTeile.push(phiDiff < 0 ? "Phase Δφ vergrößern (Kurve rutscht nach links)" : "Phase Δφ verkleinern (Kurve rutscht nach rechts)");
  }
  const hinweisText = hinweisTeile.length > 0 ? hinweisTeile.join(" · ") : "Fast: noch fein nachstellen bis 90 %";

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$y(x) = ${deTex(amp)}\\sin(x + ${phiDeg}^\\circ)$`} />
        </strong>
        <span className={`cw-pille ${prozent >= 90 ? "cw-pille-ok" : prozent >= 65 ? "cw-pille-warn" : "cw-pille-neutral"}`}>
          Treffer: {prozent} %
        </span>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 165" role="img" aria-label="Interaktiver Wellenabgleich mit Zielkurve">
        <rect x="4" y="4" width="332" height="157" rx="6" fill="var(--sheet)" />
        <line x1={x0} y1={midY} x2={x0 + w} y2={midY} stroke="var(--rule-stark)" strokeWidth="1" />
        <line x1={x0} y1="28" x2={x0} y2="152" stroke="var(--rule-stark)" strokeWidth="1" />
        {/* Grid to read values off: without it the learner can only guess and nudge. */}
        {[1, -1].map((wert) => (
          <g key={wert}>
            <line x1={x0} y1={midY - wert * yScale} x2={x0 + w} y2={midY - wert * yScale} stroke="var(--rule)" strokeWidth="0.8" strokeDasharray="2 3" />
            <text x="334" y={midY - wert * yScale - 2.5} textAnchor="end" fontSize="7.4" fill="var(--muted)">{wert === 1 ? "1" : "−1"}</text>
          </g>
        ))}
        {["π", "2π", "3π", "4π"].map((name, idx) => {
          const px = x0 + ((idx + 1) / 4) * w;
          return (
            <g key={name}>
              <line x1={px} y1="30" x2={px} y2="149" stroke="var(--rule)" strokeWidth="0.8" strokeDasharray="2 3" />
              <text x={px} y="157.5" textAnchor={idx === 3 ? "end" : "middle"} fontSize="7.6" fill="var(--muted)">{name}</text>
            </g>
          );
        })}

        <polyline points={zielPts.join(" ")} fill="none" stroke="var(--due)" strokeWidth="2" strokeDasharray="5 3" />
        <polyline
          points={userPts.join(" ")}
          fill="none"
          stroke={geprueft && bestanden ? "var(--ok)" : "var(--accent)"}
          strokeWidth="2.3"
        />

        <line x1="18" y1="18" x2="34" y2="18" stroke="var(--due)" strokeWidth="2" strokeDasharray="4 2" />
        <text x="38" y="21" fontSize="8.8" fontWeight="600" fill="var(--due)">Zielkurve</text>
        <line x1="142" y1="18" x2="158" y2="18" stroke={geprueft && bestanden ? "var(--ok)" : "var(--accent)"} strokeWidth="2.2" />
        <text x="162" y="21" fontSize="8.8" fontWeight="600" fill="var(--ink)">Deine Welle</text>
        <text x="324" y="21" textAnchor="end" fontSize="9" fontWeight="700" fill={prozent >= 90 ? "var(--ok)" : "var(--ink)"}>
          {prozent} %
        </text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Amplitude <Text text="$A$" />:</strong> {de(amp)}</>}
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
        {geprueft ? (
          <span className={`cw-klein ${bestanden ? "cw-text-ok" : "cw-text-warn"}`}>
            {bestanden ? `✓ Treffer: Ziel ist A = ${de(zielAmp)} und Δφ = ${zielPhiDeg}°.` : `✗ ${hinweisText}`}
          </span>
        ) : (
          <span className="cw-klein cw-muted">Erst ablesen, dann stellen: Spitzenhöhe = A, der Start bei x = 0 verrät Δφ.</span>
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
  /** Feedback for exactly this click: says why the step holds, or where its mistake comes from. */
  rueckmeldung: string;
}

const FEHLER_SCHRITTE: FehlerSchritt[] = [
  {
    nr: 1,
    text: "$n_1\\sin(\\theta_B) = n_2\\sin(\\theta_t) \\quad (\\theta_B + \\theta_t = 90^\\circ)$",
    istFehler: false,
    rueckmeldung: "✗ Schritt 1 stimmt: Snellius, dazu die Brewster-Bedingung $\\theta_B + \\theta_t = 90^\\circ$.",
  },
  {
    nr: 2,
    text: "$\\theta_t = 90^\\circ - \\theta_B \\implies n_1\\sin(\\theta_B) = n_2\\sin(90^\\circ - \\theta_B)$",
    istFehler: false,
    rueckmeldung: "✗ Schritt 2 stimmt: Hier ist nur $\\theta_t = 90^\\circ - \\theta_B$ eingesetzt.",
  },
  {
    nr: 3,
    text: "$\\sin(90^\\circ - \\theta_B) = -\\cos(\\theta_B) \\implies n_1\\sin(\\theta_B) = -n_2\\cos(\\theta_B)$",
    istFehler: true,
    rueckmeldung:
      "✓ Fehler gefunden: $\\sin(90^\\circ - x) = +\\cos(x)$ gilt für jeden Winkel. Probe mit $x = 0$: $\\sin 90^\\circ = 1 = \\cos 0$.",
  },
  {
    // A consequential error: the division is done correctly, the wrong sign is inherited.
    nr: 4,
    text: "$\\tan(\\theta_B) = -\\frac{n_2}{n_1}$",
    istFehler: false,
    rueckmeldung:
      "✗ Folgefehler: Hier wird richtig geteilt, das Minus kommt von weiter oben. Gut gesehen ist aber: $\\tan(\\theta_B) < 0$ kann für $0^\\circ < \\theta_B < 90^\\circ$ nicht sein.",
  },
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
          <Text text="Aus $n_1\sin\theta_B = n_2\sin\theta_t$ mit $\theta_B+\theta_t=90^\circ$ folgt $n_1\sin\theta_B = n_2\sin(90^\circ-\theta_B)$, weiter mit $\sin(90^\circ-\theta_B)=-\cos\theta_B$ schließlich $\tan\theta_B = -\frac{n_2}{n_1}$. Wo liegt der Fehler?" />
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
          <Text text={gewaehlterSchritt.rueckmeldung} />
        </div>
      ) : (
        <span className="cw-klein cw-muted">Klicke den Schritt an, in dem der Fehler entsteht (nicht den, in dem er nur weiterläuft).</span>
      )}
    </div>
  );
}

/* ── 5. experiment-aufbau ────────────────────────────────────────────────── */

function ExperimentAufbauKachel({ variante, parameter }: KachelProps) {
  const [phiDeg, setPhiDeg] = useParamWert(parameter, 60, (p) => Math.round(p * 360));
  const [einzelphoton, setEinzelphoton] = useState(true);

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Strahlteiler-Aufbau (Entwurf A)</strong>
          <span className="cw-klein cw-muted">ohne Klick-Kopplung</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="$g^{(2)}(0) = \frac{\langle \hat{n}_1 \hat{n}_2 \rangle}{\langle \hat{n}_1 \rangle \langle \hat{n}_2 \rangle}$ — statische Beschreibung ohne Detektor-Klicks." />
        </div>
      </div>
    );
  }

  const phiRad = (phiDeg * Math.PI) / 180;
  const p1 = Math.round(Math.cos(phiRad / 2) ** 2 * 100);
  const p2 = 100 - p1;
  const g2 = einzelphoton ? 0 : 1;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <div className="cw-tags" onClick={stoppEvent}>
          <button
            type="button"
            className={`cw-mini-knopf${einzelphoton ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setEinzelphoton(true);
            }}
          >
            Einzelphoton (HBT)
          </button>
          <button
            type="button"
            className={`cw-mini-knopf${!einzelphoton ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setEinzelphoton(false);
            }}
          >
            Klassisch (Kohärent)
          </button>
        </div>
        <span className="cw-pille cw-pille-neutral">
          <Text text={`$g^{(2)}(0) = ${g2}$`} />
        </span>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Interferometer und Detektor-Aufbau">
        <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
        <rect x="16" y="54" width="44" height="24" rx="4" fill="var(--accent-bg)" stroke="var(--accent)" strokeWidth="1.3" />
        <text x="38" y="69" textAnchor="middle" fontSize="9" fontWeight="600" fill="var(--ink)">Quelle</text>
        <line x1="60" y1="66" x2="146" y2="66" stroke="var(--accent)" strokeWidth="2" />
        <line x1="132" y1="80" x2="160" y2="52" stroke="var(--ink)" strokeWidth="2.4" />
        <text x="146" y="94" textAnchor="middle" fontSize="8.5" fill="var(--muted)">Strahlteiler 50:50</text>
        <line x1="146" y1="66" x2="252" y2="66" stroke="var(--accent)" strokeWidth="1.8" strokeDasharray={p1 === 0 ? "3 3" : undefined} />
        <line x1="146" y1="66" x2="146" y2="24" stroke="var(--due)" strokeWidth="1.8" strokeDasharray={p2 === 0 ? "3 3" : undefined} />
        <line x1="146" y1="24" x2="252" y2="24" stroke="var(--due)" strokeWidth="1.8" />
        <rect x="252" y="54" width="74" height="24" rx="4" fill="var(--paper)" stroke="var(--accent)" strokeWidth="1.4" />
        <text x="289" y="69" textAnchor="middle" fontSize="8.8" fontWeight="600" fill="var(--ink)">D₁ · {p1} %</text>
        <rect x="252" y="12" width="74" height="24" rx="4" fill="var(--paper)" stroke="var(--due)" strokeWidth="1.4" />
        <text x="289" y="27" textAnchor="middle" fontSize="8.8" fontWeight="600" fill="var(--ink)">D₂ · {p2} %</text>
        <text x="170" y="116" textAnchor="middle" fontSize="8.6" fontWeight="600" fill={einzelphoton ? "var(--ok)" : "var(--muted)"}>
          {einzelphoton ? "Koinzidenz D₁ ∧ D₂ = 0 (Anti-Bunching)" : "Koinzidenz D₁ ∧ D₂ > 0 (Poisson-Klicks)"}
        </text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Phase <Text text="$\Delta\varphi$" />:</strong> {phiDeg}°</>}
          value={phiDeg}
          min={0}
          max={360}
          step={15}
          onChange={setPhiDeg}
        />
      </div>
    </div>
  );
}

/* ── 6. operator-kommutator ──────────────────────────────────────────────── */

function OperatorKommutatorKachel({ variante, parameter }: KachelProps) {
  const [n, setN] = useParamWert(parameter, 2, (p) => clamp(Math.round(p * 4), 0, 4));

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Leiteroperatoren (Entwurf A)</strong>
          <span className="cw-klein cw-muted">reine Gleichung</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="$[\hat{a}, \hat{a}^\dagger] = 1,\quad \hat{a}^\dagger|n\rangle = \sqrt{n+1}|n+1\rangle,\quad \hat{a}|n\rangle = \sqrt{n}|n-1\rangle$" />
        </div>
      </div>
    );
  }

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$[\\hat{a}, \\hat{a}^\\dagger]|${n}\\rangle = (${n + 1} - ${n})|${n}\\rangle = |${n}\\rangle$`} />
        </strong>
        <span className="cw-pille cw-pille-neutral">
          <Text text={`$|n\\rangle = |${n}\\rangle$`} />
        </span>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="Fock-Zustandsleiter mit Auf- und Absteiger">
        <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
        {[0, 1, 2, 3, 4].map((k) => {
          const y = 110 - k * 22;
          const aktiv = k === n;
          return (
            <g key={k}>
              <line
                x1="74"
                y1={y}
                x2="184"
                y2={y}
                stroke={aktiv ? "var(--accent)" : "var(--rule-stark)"}
                strokeWidth={aktiv ? 2.6 : 1.3}
              />
              <text x="64" y={y + 3} textAnchor="end" fontSize="9" fontWeight={aktiv ? "700" : "500"} fill={aktiv ? "var(--accent)" : "var(--ink)"}>
                |{k}⟩
              </text>
              <text x="194" y={y + 3} fontSize="8" fill="var(--muted)">
                E = ({k} + ½)ℏω
              </text>
            </g>
          );
        })}
        {n < 4 && (
          <text x="276" y={110 - n * 22 - 8} fontSize="8.5" fontWeight="600" fill="var(--ok)">
            ↑ a† : √{n + 1}
          </text>
        )}
        <text x="276" y={110 - n * 22 + 12} fontSize="8.5" fontWeight="600" fill="var(--due)">
          {n > 0 ? `↓ a : √${n}` : "a|0⟩ = 0"}
        </text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Besetzungszahl <Text text="$n$" />:</strong> {n}</>}
          value={n}
          min={0}
          max={4}
          step={1}
          onChange={setN}
        />
      </div>
    </div>
  );
}

/* ── 7. phasendiagramm-thermo ────────────────────────────────────────────── */

function PhasendiagrammThermoKachel({ variante, parameter }: KachelProps) {
  const [tHot, setTHot] = useParamWert(parameter, 600, (p) => Math.round(350 + p * 450));
  const tCold = 300;

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">Carnot-Kreisprozess (Entwurf A)</strong>
          <span className="cw-klein cw-muted">ohne Flächen-Kopplung</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="$\eta_C = 1 - \frac{T_k}{T_h},\quad W = \oint p\,\mathrm{d}V$" />
        </div>
      </div>
    );
  }

  const eta = Math.max(0, 1 - tCold / tHot);
  const scale = clamp((tHot - tCold) / 500, 0.12, 1);
  const topLeftY = Math.round(66 - scale * 44);
  const topRightY = topLeftY + 14;
  const bottomLeftY = 86;
  const bottomRightY = 100;
  const labelThY = Math.max(15, topLeftY - 5);
  const labelWorkY = Math.round((topRightY + bottomLeftY) / 2) + 3;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$\\eta_C = 1 - \\frac{${tCold}\\,\\text{K}}{${tHot}\\,\\text{K}} = ${deTex(eta * 100, 1)}\\,\\%$`} />
        </strong>
        <span className="cw-pille cw-pille-neutral">Fläche = Nutzarbeit W</span>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="pV-Diagramm eines Carnot-Kreisprozesses">
        <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
        <line x1="36" y1="112" x2="316" y2="112" stroke="var(--rule-stark)" strokeWidth="1.2" />
        <line x1="36" y1="14" x2="36" y2="112" stroke="var(--rule-stark)" strokeWidth="1.2" />
        <text x="24" y="22" fontSize="9" fontWeight="600" fill="var(--ink)">p</text>
        <text x="312" y="123" fontSize="9" fontWeight="600" fill="var(--ink)">V</text>
        <path
          d={`M 84 ${topLeftY} Q 146 ${topLeftY + 10} 210 ${topRightY} Q 234 ${Math.round((topRightY + bottomRightY) / 2) + 3} 262 ${bottomRightY} Q 188 96 116 ${bottomLeftY} Q 98 ${Math.round((topLeftY + bottomLeftY) / 2) + 2} 84 ${topLeftY} Z`}
          fill="var(--accent-bg)"
          stroke="var(--accent)"
          strokeWidth="2"
        />
        <text x="150" y={labelThY} textAnchor="middle" fontSize="8.2" fill="var(--due)">
          Isotherm T_h = {tHot} K
        </text>
        <text x="188" y="108" textAnchor="middle" fontSize="8.2" fill="var(--muted)">
          Isotherm T_k = {tCold} K
        </text>
        <text x="172" y={labelWorkY} textAnchor="middle" fontSize="8.8" fontWeight="700" fill="var(--accent)">
          W = ∮ p dV
        </text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Heiß-Temperatur <Text text="$T_h$" />:</strong> {tHot} K</>}
          value={tHot}
          min={350}
          max={800}
          step={25}
          onChange={setTHot}
        />
      </div>
    </div>
  );
}

/* ── 8. schaltkreis-bode ─────────────────────────────────────────────────── */

function SchaltkreisBodeKachel({ variante, parameter }: KachelProps) {
  const [fgHz, setFgHz] = useParamWert(parameter, 1000, (p) => Math.round(200 + p * 3800));

  if (variante === "A") {
    return (
      <div className="cw-echte-kachel kompakt">
        <div className="cw-zeile-abstand">
          <strong className="cw-klein cw-muted">RC-Tiefpass (Entwurf A)</strong>
          <span className="cw-klein cw-muted">getrennte Formel</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text="$H(i\omega) = \frac{1}{1 + i\omega R C},\quad f_g = \frac{1}{2\pi R C}$" />
        </div>
      </div>
    );
  }

  const xFg = 166 + ((Math.log10(fgHz) - 2) / 2) * 124;

  return (
    <div className="cw-echte-kachel kompakt">
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">
          <Text text={`$f_g = \\frac{1}{2\\pi R C} = ${fgHz}\\,\\text{Hz}$`} />
        </strong>
        <span className="cw-pille cw-pille-neutral">−3 dB · −45° bei f_g</span>
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 340 132" role="img" aria-label="RC-Schaltbild gekoppelt mit Bode-Diagramm">
        <rect x="4" y="4" width="332" height="124" rx="6" fill="var(--sheet)" />
        {/* Links: RC-Schaltbild */}
        <text x="16" y="24" fontSize="8.5" fontWeight="600" fill="var(--muted)">RC-Tiefpass</text>
        <line x1="18" y1="54" x2="42" y2="54" stroke="var(--ink)" strokeWidth="1.5" />
        <rect x="42" y="46" width="34" height="16" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.4" />
        <text x="59" y="57" textAnchor="middle" fontSize="8.5" fill="var(--ink)">R</text>
        <line x1="76" y1="54" x2="122" y2="54" stroke="var(--ink)" strokeWidth="1.5" />
        <line x1="98" y1="54" x2="98" y2="74" stroke="var(--ink)" strokeWidth="1.5" />
        <line x1="86" y1="74" x2="110" y2="74" stroke="var(--accent)" strokeWidth="2" />
        <line x1="86" y1="82" x2="110" y2="82" stroke="var(--accent)" strokeWidth="2" />
        <line x1="98" y1="82" x2="98" y2="104" stroke="var(--ink)" strokeWidth="1.5" />
        <line x1="18" y1="104" x2="122" y2="104" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="114" y="81" fontSize="8.5" fill="var(--accent)">C</text>
        <text x="18" y="48" fontSize="8" fill="var(--muted)">U_e</text>
        <text x="112" y="48" fontSize="8" fill="var(--ink)">U_a</text>

        {/* Rechts: Bode-Amplitudengang */}
        <line x1="154" y1="106" x2="324" y2="106" stroke="var(--rule-stark)" strokeWidth="1.1" />
        <line x1="154" y1="22" x2="154" y2="106" stroke="var(--rule-stark)" strokeWidth="1.1" />
        <polyline
          points={`156,34 ${xFg.toFixed(1)},34 320,96`}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.1"
        />
        <line x1={xFg} y1="24" x2={xFg} y2="106" stroke="var(--due)" strokeDasharray="3 3" strokeWidth="1.2" />
        <circle cx={xFg} cy="40" r="3.4" fill="var(--due)" />
        <text x={xFg} y="118" textAnchor="middle" fontSize="8" fontWeight="600" fill="var(--due)">f_g</text>
        <text x="322" y="32" textAnchor="end" fontSize="8" fill="var(--muted)">−20 dB/Dek.</text>
      </svg>

      <div className="cw-echte-regler-grid" onClick={stoppEvent}>
        <ReglerFeld
          label={<><strong>Grenzfrequenz <Text text="$f_g$" />:</strong> {fgHz} Hz</>}
          value={fgHz}
          min={200}
          max={4000}
          step={100}
          onChange={setFgHz}
        />
      </div>
    </div>
  );
}
