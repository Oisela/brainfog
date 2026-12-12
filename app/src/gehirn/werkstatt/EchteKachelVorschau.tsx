import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { appletUrl } from "../../applet/rahmen";
import { Text } from "../../brett/karten";
import { hatTauriBackend, speichereLiveKachelSkript } from "./kalibrierungStore";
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
  "--mono",
];

const SKRIPT_TAG_RE = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;

/** Ensures canvases never stay 0x0 on mount and redraw cleanly when resized inside sandbox iframes. */
const KACHEL_CANVAS_SCHUTZ_VOR = `(function(){
  var gemerkt = typeof WeakMap === "function" ? new WeakMap() : null;
  function sichereCanvas(c) {
    if (!c) return;
    var r = c.getBoundingClientRect ? c.getBoundingClientRect() : { width: 0, height: 0 };
    if (r.width < 16 && !c.getAttribute("width")) {
      c.style.minWidth = "200px";
      c.width = 240;
    }
    if (r.height < 16 && !c.getAttribute("height")) {
      c.style.minHeight = "200px";
      c.height = 220;
    }
    if (!c.width) c.width = Math.max(200, Math.round(c.clientWidth || r.width || 240));
    if (!c.height) c.height = Math.max(180, Math.round(c.clientHeight || r.height || 220));
  }
  function beobachte(c, ro) {
    sichereCanvas(c);
    if (ro) ro.observe(c);
  }
  var ro = typeof ResizeObserver === "function" ? new ResizeObserver(function(eintraege) {
    var geaendert = false;
    for (var i = 0; i < eintraege.length; i++) {
      var c = eintraege[i].target;
      var cr = eintraege[i].contentRect || {};
      var w = Math.round(cr.width || c.clientWidth || 0);
      var h = Math.round(cr.height || c.clientHeight || 0);
      if (w < 16 || h < 16) continue;
      var prev = gemerkt ? gemerkt.get(c) : null;
      if (!prev || prev[0] !== w || prev[1] !== h) {
        if (gemerkt) gemerkt.set(c, [w, h]);
        if (!c.width || !c.height) { c.width = w; c.height = h; }
        geaendert = true;
      }
    }
    if (geaendert) window.dispatchEvent(new Event("resize"));
  }) : null;
  document.querySelectorAll("canvas").forEach(function(c) { beobachte(c, ro); });
})();`;

const KACHEL_CANVAS_SCHUTZ_NACH = `(function(){
  var raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : function(fn){ setTimeout(fn, 0); };
  raf(function(){
    var hatteNull = false;
    document.querySelectorAll("canvas").forEach(function(c) {
      if (c.width === 0 || c.height === 0) {
        hatteNull = true;
        var r = c.getBoundingClientRect ? c.getBoundingClientRect() : { width: 0, height: 0 };
        c.width = Math.max(200, Math.round(c.clientWidth || r.width || 240));
        c.height = Math.max(180, Math.round(c.clientHeight || r.height || 220));
      }
    });
    if (hatteNull) window.dispatchEvent(new Event("resize"));
  });
})();`;

function leseAktiveTokensCss(): string {
  if (typeof window === "undefined" || typeof document === "undefined") return "";
  const cs = window.getComputedStyle(document.documentElement);
  return IFRAME_CSS_TOKENS.map((t) => {
    const val = cs.getPropertyValue(t).trim();
    return val ? `${t}: ${val};` : "";
  })
    .filter(Boolean)
    .join(" ");
}

/** Splits inline JS `<script>` blocks from an HTML tile fragment so Tauri can load them via `tafel.js`. */
export function zerlegeKachelHtml(htmlFragment: string): { htmlOhneSkript: string; skript: string } {
  const skripte: string[] = [];
  const htmlOhneSkript = htmlFragment.replace(SKRIPT_TAG_RE, (treffer, attr = "", inhalt = "") => {
    const attrText = String(attr || "");
    if (/\bsrc\s*=/i.test(attrText)) return "";
    const typMatch = attrText.match(/\btype\s*=\s*["']?([^"'\s>]+)/i);
    if (typMatch && !/(javascript|ecmascript|module)/i.test(typMatch[1])) {
      return treffer;
    }
    if (String(inhalt).trim()) skripte.push(String(inhalt));
    return "";
  });
  return { htmlOhneSkript, skript: skripte.join(";\n") };
}

/** Wraps an extracted live-tile script with initial canvas sizing and ResizeObserver safeguards. */
export function baueKachelSkript(skript: string): string {
  return `${KACHEL_CANVAS_SCHUTZ_VOR}\n${skript}\n${KACHEL_CANVAS_SCHUTZ_NACH}`;
}

function baueTafelHtmlFragment(htmlOhneSkript: string): string {
  const tokenCss = leseAktiveTokensCss();
  return `<style>
:root { ${tokenCss} --line: var(--rule); --font-sans: var(--sans, system-ui, sans-serif); --font-mono: var(--mono, monospace); }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 8px; background: var(--sheet) !important; color: var(--ink) !important; font-family: var(--font-sans); font-size: 13px; line-height: 1.4; overflow-x: hidden; }
html[data-theme="dunkel"] :not(.kit-zeichnung) > canvas { background: var(--sheet); }
canvas { display: block; max-width: 100%; }
svg { max-width: 100%; height: auto; display: block; }
input[type="range"] { min-width: 0; height: auto; }
button, select, input:not([type="checkbox"]):not([type="radio"]) { font: inherit; color: inherit; min-height: 0; }
</style>${htmlOhneSkript}`;
}

/** Wraps a live HTML tile fragment with Brainfog's active CSS tokens for sandboxed iframe rendering. */
export function baueIframeDoc(htmlFragment: string): string {
  const tokenCss = leseAktiveTokensCss();
  const { htmlOhneSkript, skript } = zerlegeKachelHtml(htmlFragment);
  const skriptBlock = skript.trim() ? `<script>${baueKachelSkript(skript)}</script>` : "";
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>
:root { ${tokenCss} --line: var(--rule); --font-sans: var(--sans, system-ui, sans-serif); --font-mono: var(--mono, monospace); }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 8px; background: var(--sheet); color: var(--ink); font-family: var(--font-sans); font-size: 13px; line-height: 1.4; overflow-x: hidden; }
canvas { display: block; max-width: 100%; }
svg { max-width: 100%; height: auto; display: block; }
button, input, select { font: inherit; color: inherit; }
</style></head><body>${htmlOhneSkript}${skriptBlock}</body></html>`;
}

/**
 * Shared sandboxed live HTML tile renderer used by Admin-A/B and Live-Assembler Minitests.
 *
 * In Tauri, `srcDoc` inherits the app's strict CSP (`script-src` without `'unsafe-inline'`),
 * which silently blocks inline `<script>` tags and leaves `<canvas>` tiles blank. Script-bearing
 * tiles therefore run in the hardened `/applet/tafel.html` host page with an external `tafel.js`
 * loaded through Tauri's existing `asset:` scope (the `tafeln` folder's `tafel.js` files).
 */
export function LiveKachelFrame({ html, titel }: { html: string; titel: string }) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const zerlegt = useMemo(() => zerlegeKachelHtml(html), [html]);
  const hatSkript = zerlegt.skript.trim().length > 0;
  const nutzeTafelRahmen = hatSkript && hatTauriBackend();
  const [skriptUrl, setSkriptUrl] = useState<string | null>(null);
  const [fallbackSrcDoc, setFallbackSrcDoc] = useState(false);

  useEffect(() => {
    setSkriptUrl(null);
    setFallbackSrcDoc(false);
    if (!nutzeTafelRahmen) return;
    let aktiv = true;
    const vollSkript = baueKachelSkript(zerlegt.skript);
    void speichereLiveKachelSkript(vollSkript).then((url) => {
      if (!aktiv) return;
      if (url) {
        setSkriptUrl(url);
      } else {
        setFallbackSrcDoc(true);
      }
    });
    return () => {
      aktiv = false;
    };
  }, [nutzeTafelRahmen, zerlegt.skript]);

  const frameUrl = useMemo(() => {
    if (!skriptUrl) return null;
    return appletUrl({
      meta: { key: "live-kachel", titel, version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
      codeUrl: skriptUrl,
      html: baueTafelHtmlFragment(zerlegt.htmlOhneSkript),
      daten: null,
    });
  }, [skriptUrl, titel, zerlegt.htmlOhneSkript]);

  const srcDoc = useMemo(
    () => (nutzeTafelRahmen && !fallbackSrcDoc ? undefined : baueIframeDoc(html)),
    [html, nutzeTafelRahmen, fallbackSrcDoc],
  );

  function sendeInit() {
    if (!frameUrl) return;
    const schema = document.documentElement.dataset.theme === "dunkel" ? "dunkel" : "hell";
    iframeRef.current?.contentWindow?.postMessage(
      { protokoll: 1, typ: "init", stufe: "C", farbschema: schema, sprache: "de", bewegung: true, tempo: 1 },
      "*",
    );
  }

  return (
    <iframe
      ref={iframeRef}
      className="cw-ab-iframe"
      title={titel}
      sandbox="allow-scripts"
      src={frameUrl ?? undefined}
      srcDoc={frameUrl ? undefined : srcDoc}
      onLoad={sendeInit}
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
