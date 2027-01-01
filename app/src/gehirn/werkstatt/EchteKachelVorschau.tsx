import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import katexUrl from "katex/dist/katex.min.js?url&no-inline";
import autoRenderUrl from "katex/dist/contrib/auto-render.min.js?url&no-inline";
import katexStilUrl from "katex/dist/katex.min.css?url&no-inline";
import { Text } from "../../brett/karten";
import { leseAppSprache } from "../../einstellungen/appSprache";
import { appletThemaSchluessel, useAppletThema, useFarbschema } from "../../lernen/farbschema";
import { mitIndex } from "./kacheln/tief";
import { de, deTex } from "./kacheln/zahl";
import "./cortex-werkstatt.css";

interface Props {
  typ: "brewster" | "funktion";
  kompakt?: boolean;
}

const IFRAME_CSS_TOKENS = [
  "--paper",
  "--sheet",
  "--faint",
  "--ink",
  "--muted",
  "--rule",
  "--rule-stark",
  "--accent",
  "--accent-soft",
  "--on-accent",
  "--ok",
  "--due",
  "--bad",
  "--x1",
  "--x2",
  "--x3",
  "--x4",
  "--x5",
  "--sans",
  "--serif",
  "--mono",
  "--s1",
  "--s2",
  "--s3",
  "--s4",
  "--s5",
  "--r-sm",
  "--fs-text",
  "--t-s",
  "--t-l",
  "--t-xl",
  "--lh-xl",
  "--tempo-k",
];

const MIN_KACHEL_HOEHE = 200;
const MAX_KACHEL_HOEHE = 1600;

/** Reads Brainfog's active CSS tokens as inline declarations for sandboxed tile iframes. */
export function liesIframeTokens(): string {
  if (typeof window === "undefined" || typeof document === "undefined") return "";
  const cs = window.getComputedStyle(document.documentElement);
  return IFRAME_CSS_TOKENS.map((t) => {
    const val = cs.getPropertyValue(t).trim();
    return val ? `${t}: ${val};` : "";
  })
    .filter(Boolean)
    .join(" ");
}

/** Resolves the static `/applet/kachel.html` host page URL so tiles never inherit the strict main-window CSP via `srcdoc` (#1918). */
export function kachelFrameUrl(basis: string = typeof document !== "undefined" ? document.baseURI : ""): string {
  try {
    const app = new URL(import.meta.env.BASE_URL || "/", basis);
    return new URL("applet/kachel.html", app).href;
  } catch {
    return "/applet/kachel.html";
  }
}

/** Wraps a live HTML tile fragment with Brainfog's active CSS tokens for standalone HTML previews. */
export function baueIframeDoc(htmlFragment: string): string {
  const tokenCss = liesIframeTokens();
  return `<!doctype html><html lang="${leseAppSprache()}"><head><meta charset="utf-8"><style>
:root { ${tokenCss} --line: var(--rule); --font-sans: var(--sans, system-ui, sans-serif); --font-mono: var(--mono, monospace); }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 8px; background: var(--sheet); color: var(--ink); font-family: var(--font-sans); font-size: var(--fs-text, 15px); line-height: 1.4; overflow-x: hidden; }
svg { max-width: 100%; height: auto; display: block; }
.katex { font-size: max(1rem, 1.05em); }
.katex-display { display: block; margin: 8px 0; font-size: max(1.05rem, 1.1em); overflow-x: auto; overflow-y: hidden; }
button, input, select { font: inherit; color: inherit; }
</style></head><body>${htmlFragment}</body></html>`;
}

/**
 * Shared sandboxed live HTML tile renderer used by Admin-A/B, Live-Assembler Minitests, and
 * `HansKachelBuehne`. Loads `/applet/kachel.html` (instead of `srcDoc`) so inline tile scripts
 * run under Tauri/WebKitGTK without loosening the main window's CSP (#1918), and dynamically
 * resizes to the tile's reported height via `postMessage` when `autoHoehe` is enabled (#1920).
 */
export function LiveKachelFrame({
  html,
  titel,
  className = "cw-ab-iframe",
  autoHoehe = true,
}: {
  html: string;
  titel: string;
  className?: string;
  autoHoehe?: boolean;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bereitRef = useRef(false);
  const [hoehe, setHoehe] = useState<number | null>(null);
  const frameSrc = useMemo(() => kachelFrameUrl(), []);
  const farbschema = useFarbschema();
  const thema = useAppletThema();
  const themaKey = appletThemaSchluessel(thema);
  const mitGeruest = /\bdata-schritt\s*=|\b(?:Erklaer|Bild)\s*\./.test(html);
  // New HTML needs a fresh document: tile scripts share the global scope, so a second tile's
  // top-level `const` of the same name throws and old timers/listeners keep running (#1918).
  const [frame, setFrame] = useState({ html, nr: 0 });
  if (frame.html !== html) setFrame({ html, nr: frame.nr + 1 });

  useEffect(() => {
    bereitRef.current = false;
    setHoehe(null);
  }, [frame.nr]);

  const sendeHtml = useCallback(() => {
    const ziel = iframeRef.current?.contentWindow;
    if (!ziel) return;
    const farbwelt = document.documentElement.dataset.farbwelt;
    const applet = (name: string) => new URL(name, frameSrc).href;
    const abs = (url: string) => new URL(url, document.baseURI).href;
    const stile = [
      abs(katexStilUrl),
      ...(mitGeruest ? [applet("erklaer.css"), applet("erklaer-bild.css")] : []),
    ];
    const skripte = [
      abs(katexUrl),
      abs(autoRenderUrl),
      ...(mitGeruest ? [applet("erklaer.js"), applet("erklaer-bild.js")] : []),
    ];
    ziel.postMessage(
      {
        typ: "kachel-html",
        html,
        tokens: liesIframeTokens(),
        theme: farbschema,
        ...(Object.keys(thema).length > 0 ? { thema } : {}),
        farbwelt,
        autoHoehe,
        geruest: mitGeruest,
        stile,
        skripte,
      },
      "*",
    );
  }, [html, autoHoehe, mitGeruest, frameSrc, farbschema, thema, themaKey]);

  useEffect(() => {
    if (bereitRef.current) sendeHtml();
  }, [sendeHtml]);

  useEffect(() => {
    const beiNachricht = (e: MessageEvent) => {
      const iframe = iframeRef.current;
      if (!iframe?.contentWindow || e.source !== iframe.contentWindow || e.origin !== "null") return;
      const d = e.data as { typ?: unknown; hoehe?: unknown; geruest?: unknown } | null;
      if (!d || typeof d !== "object") return;
      if (d.typ === "kachel-bereit") {
        bereitRef.current = true;
        sendeHtml();
      } else if (d.typ === "kachel-geladen" && d.geruest === true) {
        iframe.contentWindow.postMessage(
          { protokoll: 1, typ: "init", farbschema, ...(Object.keys(thema).length > 0 ? { thema } : {}), tempo: 1, bewegung: "aus" },
          "*",
        );
        iframe.contentWindow.postMessage({ protokoll: 1, typ: "befehl", nr: 1, befehl: { ende: true } }, "*");
      } else if (d.typ === "kachel-hoehe" && autoHoehe && typeof d.hoehe === "number" && Number.isFinite(d.hoehe) && d.hoehe > 0) {
        const begrenzt = Math.max(MIN_KACHEL_HOEHE, Math.min(MAX_KACHEL_HOEHE, Math.ceil(d.hoehe)));
        setHoehe(begrenzt);
      }
    };
    window.addEventListener("message", beiNachricht);
    return () => window.removeEventListener("message", beiNachricht);
  }, [sendeHtml, autoHoehe, farbschema]);

  return (
    <iframe
      key={frame.nr}
      ref={iframeRef}
      className={className}
      title={titel}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src={frameSrc}
      style={autoHoehe && hoehe !== null ? { height: `${hoehe}px` } : undefined}
      onLoad={() => {
        bereitRef.current = true;
        sendeHtml();
      }}
    />
  );
}

/**
 * Two fully worked-out interactive Brainfog Erklärkacheln (Brewster angle + parametric sine wave)
 * with real step progression, live physics/math calculations, and interactive Step-5 tools
 * (regler_aufgabe & vorhersage_stopp) so the prototype feels like actual app tiles.
 */
export function EchteKachelVorschau({ typ, kompakt = false }: Props) {
  if (typ === "brewster") {
    return <BrewsterKachel kompakt={kompakt} />;
  }
  return <FunktionKachel kompakt={kompakt} />;
}

function BrewsterKachel({ kompakt }: { kompakt: boolean }) {
  const [schritt, setSchritt] = useState<1 | 2 | 3>(3);
  const [thetaDeg, setThetaDeg] = useState<number>(38);
  const [n2, setN2] = useState<number>(1.5);
  const [pruefErgebnis, setPruefErgebnis] = useState<{ typ: "ok" | "klein" | "gross"; text: ReactNode } | null>(null);
  const [versuche, setVersuche] = useState<number>(0);

  const n1 = 1.0;
  const thetaRad = (thetaDeg * Math.PI) / 180;
  const thetaT = Math.asin(Math.min(0.999, (n1 / n2) * Math.sin(thetaRad)));
  const thetaTDeg = (thetaT * 180) / Math.PI;
  const brewsterRad = Math.atan(n2 / n1);
  const brewsterDeg = (brewsterRad * 180) / Math.PI;
  const summeDeg = thetaDeg + thetaTDeg;
  const istBrewster = Math.abs(thetaDeg - brewsterDeg) <= 0.5;

  // Fresnel-Reflexionsgrade R_p und R_s (echte Physik)
  const diff = thetaRad - thetaT;
  const sum = thetaRad + thetaT;
  const rp = thetaDeg === 0 ? Math.pow((n1 - n2) / (n1 + n2), 2) : Math.pow(Math.tan(diff) / Math.tan(sum), 2);
  const rs = thetaDeg === 0 ? Math.pow((n1 - n2) / (n1 + n2), 2) : Math.pow(Math.sin(diff) / Math.sin(sum), 2);
  const rpClamped = Math.min(1, Math.max(0, isFinite(rp) ? rp : 0));
  const rsClamped = Math.min(1, Math.max(0, isFinite(rs) ? rs : 0));

  // Strahl-Koordinaten im SVG (Zentrum 160, 105)
  const cx = 160;
  const cy = 105;
  const len = 82;
  const einX = cx - Math.sin(thetaRad) * len;
  const einY = cy - Math.cos(thetaRad) * len;
  const refX = cx + Math.sin(thetaRad) * len;
  const refY = cy - Math.cos(thetaRad) * len;
  const gebX = cx + Math.sin(thetaT) * len;
  const gebY = cy + Math.cos(thetaT) * len;

  function pruefeReglerAufgabe() {
    const neuVersuch = versuche + 1;
    setVersuche(neuVersuch);
    const min = brewsterDeg - 0.5;
    const max = brewsterDeg + 0.5;
    if (thetaDeg >= min && thetaDeg <= max) {
      setPruefErgebnis({
        typ: "ok",
        text: mitIndex(
          `✓ Getroffen (Versuch ${neuVersuch}): θ₁ = ${de(thetaDeg)}° ≈ θ_B = ${de(brewsterDeg)}° → R_p = ${de(rpClamped * 100)} %, reflektierter Strahl rein s-polarisiert!`,
          "html",
        ),
      });
    } else if (thetaDeg < min) {
      setPruefErgebnis({
        typ: "klein",
        text: mitIndex(`↑ Zu klein (Versuch ${neuVersuch}): θ₁ + θ_t = ${de(summeDeg)}° (< 90°). Flacher einfallen lassen (θ₁ erhöhen).`, "html"),
      });
    } else {
      setPruefErgebnis({
        typ: "gross",
        text: mitIndex(`↓ Zu groß (Versuch ${neuVersuch}): θ₁ + θ_t = ${de(summeDeg)}° (> 90°). Steiler einfallen lassen (θ₁ verringern).`, "html"),
      });
    }
  }

  return (
    <div className={`cw-echte-kachel${kompakt ? " kompakt" : ""}`}>
      <div className="cw-zeile-abstand">
        <div>
          <strong>Brewster-Winkel</strong>{" "}
          <span className="cw-klein">
            <Text text={`$\\theta_B = \\arctan(${deTex(n2, 2)}) = ${deTex(brewsterDeg)}^\\circ$`} />
          </span>
        </div>
        {!kompakt && (
          <div className="cw-tags" role="group" aria-label="Kachel-Schritte">
            {([1, 2, 3] as const).map((s) => (
              <button
                key={s}
                type="button"
                className={`cw-mini-knopf${schritt === s ? " aktiv" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSchritt(s);
                }}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 360 205" role="img" aria-label="Interaktive Brewster-Winkel-Kachel">
        {/* Medium 1 & 2 */}
        <rect x="6" y="6" width="348" height="99" rx="6" fill="var(--sheet)" />
        <rect x="6" y="105" width="348" height="94" rx="6" fill="var(--accent-soft)" opacity="0.5" />
        <line x1="6" y1="105" x2="354" y2="105" stroke="var(--ink)" strokeWidth="1.8" />
        <text x="16" y="24" fontSize="10.5" fill="var(--muted)">Medium 1: Luft (n₁ = 1,00)</text>
        <text x="16" y="122" fontSize="10.5" fill="var(--ink)">Medium 2: Glas (n₂ = {de(n2, 2)})</text>

        {/* Einfallslot (ab Schritt 1) */}
        <line x1={cx} y1="16" x2={cx} y2="192" stroke="var(--muted)" strokeWidth="1.3" strokeDasharray="5 4" />
        <text x={cx + 5} y="24" fontSize="9.5" fill="var(--muted)">Lot</text>

        {/* Strahlen (ab Schritt 2) */}
        {schritt >= 2 && (
          <>
            <line x1={einX} y1={einY} x2={cx} y2={cy} stroke="var(--accent)" strokeWidth="2.6" />
            <line
              x1={cx}
              y1={cy}
              x2={refX}
              y2={refY}
              stroke="var(--accent)"
              strokeWidth={istBrewster ? 2.2 : 2.6}
              strokeDasharray={istBrewster ? "6 3" : undefined}
            />
            <line x1={cx} y1={cy} x2={gebX} y2={gebY} stroke="var(--x1)" strokeWidth="2.6" />

            <text x={Math.max(60, einX - 6)} y={einY + 4} textAnchor="end" fontSize="10" fill="var(--accent)">
              θ₁ = {thetaDeg.toFixed(0)}°
            </text>
            <text x={gebX + 6} y={gebY - 4} fontSize="10" fill="var(--x1)">
              {mitIndex(`θ_t = ${de(thetaTDeg)}°`)}
            </text>

            {/* Zwischenwinkel reflektiert ↔ gebrochen */}
            <path
              d={`M ${cx + Math.sin(thetaRad) * 26} ${cy - Math.cos(thetaRad) * 26} A 26 26 0 0 1 ${cx + Math.sin(thetaT) * 26} ${cy + Math.cos(thetaT) * 26}`}
              fill="none"
              stroke={istBrewster ? "var(--ok)" : "var(--due)"}
              strokeWidth={istBrewster ? 2.6 : 1.7}
            />
            <text x={cx + 31} y={cy - 2} fontSize="10.5" fontWeight="600" fill={istBrewster ? "var(--ok)" : "var(--due)"}>
              {istBrewster ? "≈ 90° (Brewster!)" : `${(180 - summeDeg).toFixed(0)}°`}
            </text>
          </>
        )}

        {/* Polarisations-Kodierung + Live-Balken R_p / R_s (ab Schritt 3) */}
        {schritt >= 3 && (
          <>
            {/* s-Polarisation (Punkt im Kreis) am reflektierten Strahl */}
            <circle cx={(cx + refX) / 2} cy={(cy + refY) / 2} r="4.5" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.5" />
            <circle cx={(cx + refX) / 2} cy={(cy + refY) / 2} r="1.6" fill="var(--ok)" />

            {/* p-Polarisation (verschwindet bei Brewster!) */}
            {!istBrewster && (
              <line
                x1={(cx + refX) / 2 - 7}
                y1={(cy + refY) / 2 - 7}
                x2={(cx + refX) / 2 + 7}
                y2={(cy + refY) / 2 + 7}
                stroke="var(--due)"
                strokeWidth="1.8"
              />
            )}

            {/* Kompakte Fresnel-Anzeige rechts */}
            <rect x="256" y="14" width="90" height="78" rx="6" fill="var(--paper)" stroke="var(--rule)" />
            <text x="264" y="29" fontSize="9.5" fontWeight="600" fill="var(--ink)">Reflexion R(θ₁)</text>
            <text x="264" y="46" fontSize="9" fill={istBrewster ? "var(--ok)" : "var(--due)"}>
              {mitIndex(`R_p: ${de(rpClamped * 100)} %`)}
            </text>
            <rect x="264" y="50" width="72" height="6" rx="3" fill="var(--faint)" />
            <rect x="264" y="50" width={Math.max(2, rpClamped * 72)} height="6" rx="3" fill={istBrewster ? "var(--ok)" : "var(--due)"} />
            <text x="264" y="70" fontSize="9" fill="var(--x1)">
              {mitIndex(`R_s: ${de(rsClamped * 100)} %`)}
            </text>
            <rect x="264" y="74" width="72" height="6" rx="3" fill="var(--faint)" />
            <rect x="264" y="74" width={Math.max(2, rsClamped * 72)} height="6" rx="3" fill="var(--x1)" />
          </>
        )}
      </svg>

      <div className="cw-echte-regler-grid" onClick={(e) => e.stopPropagation()}>
        <label className="cw-feld">
          <span className="cw-klein">
            <strong>Einfallswinkel <Text text="$\theta_1$" />:</strong>{" "}
            <Text text={`$${thetaDeg.toFixed(0)}^\\circ\\;(${deTex(thetaDeg / 180, 2)}\\pi)$`} />
          </span>
          <input
            type="range"
            min={5}
            max={84}
            step={1}
            value={thetaDeg}
            onChange={(e) => {
              setThetaDeg(Number(e.target.value));
              setPruefErgebnis(null);
            }}
          />
        </label>
        <label className="cw-feld">
          <span className="cw-klein">
            <strong>Brechungsindex <Text text="$n_2$" />:</strong>{" "}
            <Text text={`$${deTex(n2, 2)}\\;(\\theta_B = ${deTex(brewsterDeg)}^\\circ)$`} />
          </span>
          <input
            type="range"
            min={1.2}
            max={2.0}
            step={0.05}
            value={n2}
            onChange={(e) => {
              setN2(Number(e.target.value));
              setPruefErgebnis(null);
            }}
          />
        </label>
      </div>

      {!kompakt && (
        <div className="cw-echte-tool" onClick={(e) => e.stopPropagation()}>
          <div className="cw-zeile-abstand">
            <span className="cw-klein">
              <strong>Schritt-5-Tool (Regler-Aufgabe):</strong> Stelle <Text text="$\theta_1$" /> so ein, dass der reflektierte Strahl rein s-polarisiert ist (<Text text="$R_p = 0$" />).
            </span>
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={pruefeReglerAufgabe}>
              Wert prüfen (Rust-Check)
            </button>
          </div>
          {pruefErgebnis && (
            <div className={`cw-klein ${pruefErgebnis.typ === "ok" ? "cw-text-ok" : "cw-text-warn"}`}>
              {pruefErgebnis.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FunktionKachel({ kompakt }: { kompakt: boolean }) {
  const [schritt, setSchritt] = useState<1 | 2 | 3>(3);
  const [amp, setAmp] = useState<number>(1.4);
  const [omega, setOmega] = useState<number>(1.0);
  const [x0, setX0] = useState<number>(1.1);

  // Demo für Schritt-5-Tool: vorhersage_stopp (Regler gesperrt bis Hypothese abgegeben)
  const [vorhersageModus, setVorhersageModus] = useState<boolean>(false);
  const [vorhersageWahl, setVorhersageWahl] = useState<number | null>(null);

  const periode = (2 * Math.PI) / omega;
  const f = (x: number) => amp * Math.sin(omega * x);
  const df = (x: number) => amp * omega * Math.cos(omega * x);

  const px = (x: number) => 36 + ((x + 3.5) / 7) * 304;
  const py = (y: number) => 104 - y * 30;

  const punkte: string[] = [];
  for (let i = 0; i <= 140; i++) {
    const x = -3.5 + (7 * i) / 140;
    const y = Math.max(-2.8, Math.min(2.8, f(x)));
    punkte.push(`${px(x).toFixed(1)},${py(y).toFixed(1)}`);
  }

  const y0 = f(x0);
  const steigung = df(x0);
  const tx1 = x0 - 0.7;
  const tx2 = x0 + 0.7;
  const peakX = Math.PI / (2 * omega);

  function starteVorhersageStopp() {
    setOmega(1.0);
    setVorhersageWahl(null);
    setVorhersageModus(true);
  }

  function waehleVorhersage(idx: number) {
    setVorhersageWahl(idx);
    // danach_befehle: Regler ω automatisch verdoppeln!
    setOmega(2.0);
  }

  return (
    <div className={`cw-echte-kachel${kompakt ? " kompakt" : ""}`}>
      <div className="cw-zeile-abstand">
        <div>
          <strong className="cw-klein">
            <Text text={`$f(x) = ${amp.toFixed(1)}\\sin(${omega.toFixed(1)}x)$`} />
          </strong>
          <span className="cw-klein cw-muted">
            {" · "}
            <Text text={`$T = \\frac{2\\pi}{\\omega} = ${periode.toFixed(2)}$`} />
          </span>
        </div>
        {!kompakt && (
          <div className="cw-tags" role="group" aria-label="Kachel-Schritte">
            {([1, 2, 3] as const).map((s) => (
              <button
                key={s}
                type="button"
                className={`cw-mini-knopf${schritt === s ? " aktiv" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSchritt(s);
                }}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <svg className="cw-echte-svg" viewBox="0 0 360 205" role="img" aria-label="Interaktive Funktions-Kachel">
        <rect x="6" y="6" width="348" height="193" rx="6" fill="var(--sheet)" />
        {/* Gitter & Achsen (ab Schritt 1) */}
        {[-3, -2, -1, 0, 1, 2, 3].map((gx) => (
          <line key={gx} x1={px(gx)} y1="16" x2={px(gx)} y2="190" stroke="var(--faint)" strokeWidth="1" />
        ))}
        {[-2, -1, 0, 1, 2].map((gy) => (
          <line key={gy} x1="20" y1={py(gy)} x2="344" y2={py(gy)} stroke="var(--faint)" strokeWidth="1" />
        ))}
        <line x1="20" y1={py(0)} x2="346" y2={py(0)} stroke="var(--ink)" strokeWidth="1.5" />
        <line x1={px(0)} y1="190" x2={px(0)} y2="14" stroke="var(--ink)" strokeWidth="1.5" />
        <text x="342" y={py(0) - 6} fontSize="10" fill="var(--muted)">x</text>
        <text x={px(0) + 6} y="22" fontSize="10" fill="var(--muted)">f(x)</text>

        {/* Kurve + Direktbeschriftung A & T (ab Schritt 2) */}
        {schritt >= 2 && (
          <>
            <polyline points={punkte.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2.6" />
            {peakX <= 3.3 && (
              <>
                <line x1={px(peakX)} y1={py(0)} x2={px(peakX)} y2={py(amp)} stroke="var(--due)" strokeWidth="1.8" strokeDasharray="4 3" />
                <circle cx={px(peakX)} cy={py(amp)} r="3.8" fill="var(--due)" />
                <text x={px(peakX) + 6} y={py(amp) + 10} fontSize="10" fontWeight="600" fill="var(--due)">
                  A = {amp.toFixed(1)}
                </text>
              </>
            )}
            {periode <= 6.6 && (
              <>
                <line x1={px(0)} y1="178" x2={px(Math.min(3.4, periode))} y2="178" stroke="var(--x1)" strokeWidth="2" />
                <text x={px(Math.min(3.4, periode) / 2)} y="172" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--x1)">
                  T = 2π/ω = {periode.toFixed(2)}
                </text>
              </>
            )}
          </>
        )}

        {/* Tangente am Punkt P(x0) (ab Schritt 3) */}
        {schritt >= 3 && (
          <>
            <line
              x1={px(tx1)}
              y1={py(y0 + steigung * (tx1 - x0))}
              x2={px(tx2)}
              y2={py(y0 + steigung * (tx2 - x0))}
              stroke="var(--ok)"
              strokeWidth="2.2"
            />
            <circle cx={px(x0)} cy={py(y0)} r="5" fill="var(--ok)" stroke="var(--sheet)" strokeWidth="1.5" />
            <text x={px(x0) + 8} y={py(y0) - 8} fontSize="9.5" fontWeight="600" fill="var(--ok)">
              P(x₀) · f&apos; = {steigung.toFixed(2)}
            </text>
          </>
        )}
      </svg>

      <div className="cw-echte-regler-grid" onClick={(e) => e.stopPropagation()}>
        <label className="cw-feld">
          <span className="cw-klein"><strong>Amplitude <Text text="$A$" />:</strong> {amp.toFixed(1)}</span>
          <input
            type="range"
            min={0.5}
            max={2.4}
            step={0.1}
            value={amp}
            disabled={vorhersageModus && vorhersageWahl === null}
            onChange={(e) => setAmp(Number(e.target.value))}
          />
        </label>
        <label className="cw-feld">
          <span className="cw-klein"><strong>Frequenz <Text text="$\omega$" />:</strong> {omega.toFixed(1)} rad/s</span>
          <input
            type="range"
            min={0.5}
            max={3.0}
            step={0.1}
            value={omega}
            disabled={vorhersageModus && vorhersageWahl === null}
            onChange={(e) => setOmega(Number(e.target.value))}
          />
        </label>
        {!kompakt && (
          <label className="cw-feld">
            <span className="cw-klein"><strong>Punkt <Text text="$x_0$" />:</strong> {x0.toFixed(1)}</span>
            <input
              type="range"
              min={-2.5}
              max={2.5}
              step={0.1}
              value={x0}
              onChange={(e) => setX0(Number(e.target.value))}
            />
          </label>
        )}
      </div>

      {!kompakt && (
        <div className="cw-echte-tool" onClick={(e) => e.stopPropagation()}>
          <div className="cw-zeile-abstand">
            <span className="cw-klein">
              <strong>Schritt-5-Tool (`vorhersage_stopp`):</strong> Regler sperren bis zur Hypothese, dann automatisch simulieren.
            </span>
            <button type="button" className="cw-knopf" onClick={starteVorhersageStopp}>
              Vorhersage-Stopp testen
            </button>
          </div>
          {vorhersageModus && (
            <div className="cw-stapel-eng">
              <span className="cw-klein">
                Was passiert mit der Periode <strong>T</strong>, wenn wir <strong>ω von 1,0 auf 2,0 verdoppeln</strong>?
                {vorhersageWahl === null && <em className="cw-muted"> (Regler gesperrt bis zur Wahl)</em>}
              </span>
              <div className="cw-tags">
                {["T verdoppelt sich", "T halbiert sich", "T bleibt gleich"].map((opt, i) => (
                  <button
                    key={opt}
                    type="button"
                    className={`cw-filter-chip${vorhersageWahl === i ? " aktiv" : ""}`}
                    onClick={() => waehleVorhersage(i)}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              {vorhersageWahl !== null && (
                <div className={`cw-klein ${vorhersageWahl === 1 ? "cw-text-ok" : "cw-text-warn"}`}>
                  {vorhersageWahl === 1
                    ? "✓ Bestätigt! Danach-Befehl hat ω auf 2,0 gesetzt → T sprang live von 6,28 auf 3,14 (halbiert)."
                    : "Sieh auf den Graphen: ω wurde auf 2,0 verdoppelt, dadurch schrumpfte T von 6,28 auf 3,14 (halbiert sich!)."}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
