import { useEffect, useRef, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./synapse.css";

export interface SynapseVerknuepfungProps {
  linksLabel?: string;
  rechtsLabel: string;
  statusText?: string;
  /** Only fires the wave→taut animation once `verknuepft` turns true (or on explicit click). */
  verknuepft?: boolean;
  /** Increment or change to replay the wave-to-taut connection animation. */
  ausloeser?: number | string;
  /** Compact corner badge variant (fits top-right of a tile header, click to connect/replay). */
  inline?: boolean;
  kompakt?: boolean;
  onVerbinden?: () => void;
}

const W = 136;
const H = 22;
const X1 = 10;
const X2 = W - 10;
const Y = H / 2;
const DAUER_MS = 780;

function istAnimAus(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute("data-anim") === "aus";
}

function wellenPfad(fortschritt: number): string {
  const verbinde = Math.min(1, fortschritt / 0.52);
  const endeX = X1 + (X2 - X1) * verbinde;
  const daempfung = fortschritt < 0.52 ? 1 : Math.pow(1 - (fortschritt - 0.52) / 0.48, 2.2);
  const amp = 7 * daempfung;
  const phase = fortschritt * Math.PI * 7;

  if (amp < 0.15 && verbinde >= 1) {
    return `M ${X1} ${Y} L ${X2} ${Y}`;
  }

  const segs = 20;
  let d = `M ${X1} ${Y}`;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const x = X1 + (endeX - X1) * t;
    const huelle = Math.sin(t * Math.PI);
    const y = Y + Math.sin(t * Math.PI * 3 - phase) * amp * huelle;
    d += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

/**
 * Signature Brainfog G5 synapse micro-animation:
 * Stays quiet until a G5 connection actually happens (`verknuepft` becomes true or user clicks),
 * then shoots a snappy waving string (780ms) from source dot to G5 dot and pulls taut.
 */
export function SynapseVerknuepfung({
  linksLabel,
  rechtsLabel,
  statusText,
  verknuepft = false,
  ausloeser = 0,
  inline = false,
  kompakt = false,
  onVerbinden,
}: SynapseVerknuepfungProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const status = statusText ?? t("Mit G5 verknüpft", "Linked with G5");
  const [aktiv, setAktiv] = useState(verknuepft);
  const [pfad, setPfad] = useState<string>(() => (verknuepft ? `M ${X1} ${Y} L ${X2} ${Y}` : ""));
  const [phase, setPhase] = useState<"bereit" | "laeuft" | "gespannt">(() =>
    verknuepft ? (istAnimAus() ? "gespannt" : "laeuft") : "bereit",
  );
  const [lauf, setLauf] = useState(0);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    if (verknuepft) {
      setAktiv(true);
      setLauf((n) => n + 1);
    } else {
      setAktiv(false);
      setPfad("");
      setPhase("bereit");
    }
  }, [verknuepft, ausloeser]);

  useEffect(() => {
    if (!aktiv) {
      setPfad("");
      setPhase("bereit");
      return;
    }
    if (istAnimAus()) {
      setPfad(`M ${X1} ${Y} L ${X2} ${Y}`);
      setPhase("gespannt");
      return;
    }

    setPhase("laeuft");
    const start = performance.now();

    const schritt = (now: number) => {
      const f = Math.min(1, (now - start) / DAUER_MS);
      setPfad(wellenPfad(f));
      if (f < 1) {
        rafRef.current = window.requestAnimationFrame(schritt);
      } else {
        setPhase("gespannt");
      }
    };

    rafRef.current = window.requestAnimationFrame(schritt);
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, [aktiv, lauf]);

  const klick = () => {
    setAktiv(true);
    setLauf((n) => n + 1);
    onVerbinden?.();
  };

  if (inline) {
    return (
      <span
        className={`synapse-inline${phase === "gespannt" ? " gespannt" : ""}`}
        data-testid="synapse-verknuepfung"
        data-phase={phase}
        title={phase === "bereit" ? t("Noch nicht mit G5 verknüpft", "Not yet linked with G5") : status}
      >
        {linksLabel && <span className="synapse-inline-txt">{linksLabel}</span>}
        <svg className="synapse-inline-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <line className="synapse-spur" x1={X1} y1={Y} x2={X2} y2={Y} />
          {pfad && <path className="synapse-faden" d={pfad} />}
          <circle className="synapse-punkt quelle" cx={X1} cy={Y} r={3.6} />
          <circle className="synapse-hof" cx={X2} cy={Y} r={7.5} />
          <circle className="synapse-punkt ziel" cx={X2} cy={Y} r={4} />
        </svg>
        <span className="synapse-inline-ziel">{rechtsLabel}</span>
      </span>
    );
  }

  return (
    <div
      className={`synapse-box${kompakt ? " kompakt" : ""}${phase === "gespannt" ? " gespannt" : ""}`}
      data-testid="synapse-verknuepfung"
      data-phase={phase}
    >
      <div className="synapse-zeile">
        {linksLabel && <span className="synapse-label">{linksLabel}</span>}
        <svg className="synapse-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <line className="synapse-spur" x1={X1} y1={Y} x2={X2} y2={Y} />
          {pfad && <path className="synapse-faden" d={pfad} />}
          <circle className="synapse-punkt quelle" cx={X1} cy={Y} r={3.8} />
          <circle className="synapse-hof" cx={X2} cy={Y} r={8} />
          <circle className="synapse-punkt ziel" cx={X2} cy={Y} r={4.2} />
        </svg>
        <span className="synapse-label ziel">{rechtsLabel}</span>
        <button
          type="button"
          className="synapse-replay"
          title={t("G5-Synapse verbinden / erneut abspielen", "Connect / replay G5 synapse")}
          aria-label={t("Synapse-Verbindung abspielen", "Replay synapse connection")}
          onClick={klick}
        >
          ↻
        </button>
      </div>
    </div>
  );
}
