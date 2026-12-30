import { useEffect, useMemo, useRef, useState } from "react";
import type { FeedbackVorschauVariante } from "../../../typen/FeedbackVorschauVariante";
import { Dialog } from "../design/Dialog";
import { SymbolBild } from "../design/SymbolBild";

/** Detects whether a preview variant is marked recommended via flag or title label. */
export function istVarianteEmpfohlen(
  variante: FeedbackVorschauVariante & { empfohlen?: boolean },
): boolean {
  if (variante.empfohlen === true) return true;
  return /(?<!nicht\s)\bempfohlen\b/i.test(variante.titel ?? "");
}

/**
 * Strict Content Security Policy embedded into every preview iframe `srcDoc`.
 * Blocks scripts, network, frames, objects, fonts, forms, and base-URI tricks.
 */
export const VORSCHAU_SANDBOX_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';";

const MAX_SNIPPET_BYTES = 128 * 1024;

// Defense-in-depth check on top of Rust-side sanitization: block active markup if malformed data arrives.
const UNSICHERE_MUSTER: readonly { name: string; re: RegExp }[] = [
  { name: "script", re: /<\s*script\b/i },
  { name: "event-handler", re: /\bon[a-z]+\s*=/i },
  { name: "javascript-url", re: /\b(?:javascript|vbscript)\s*:/i },
  { name: "nested-frame", re: /<\s*(?:iframe|object|embed|applet|base|meta)\b/i },
  { name: "external-url", re: /\b(?:url\s*\(\s*['"]?https?:|@import\b)/i },
];

export type SandboxDokumentErgebnis =
  | { ok: true; srcDoc: string }
  | { ok: false; grund: string };

function enthaeltUnsicheresMuster(text: string): string | null {
  for (const m of UNSICHERE_MUSTER) {
    if (m.re.test(text)) return m.name;
  }
  return null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface SandboxFarben {
  bg: string;
  fg: string;
  muted: string;
  rule: string;
  accent: string;
}

function leseRootToken(
  stil: CSSStyleDeclaration | null,
  name: string,
  fallback: string,
): string {
  const wert = stil?.getPropertyValue(name).trim() ?? "";
  return wert || fallback;
}

function leseSandboxFarben(dunkel: boolean): SandboxFarben {
  const stil =
    typeof document !== "undefined" && typeof getComputedStyle === "function"
      ? getComputedStyle(document.documentElement)
      : null;
  return {
    bg: leseRootToken(stil, "--sheet", dunkel ? "#1e2123" : "#fbfcfc"),
    fg: leseRootToken(stil, "--ink", dunkel ? "#e6e8ea" : "#1a1d23"),
    muted: leseRootToken(stil, "--muted", dunkel ? "#9ea5ae" : "#5c636e"),
    rule: leseRootToken(stil, "--rule", dunkel ? "#3b4147" : "#cdd1d5"),
    accent: leseRootToken(stil, "--accent", dunkel ? "#a7c0ab" : "#4a5d4e"),
  };
}

function basisCss(dunkel: boolean, farben: SandboxFarben = leseSandboxFarben(dunkel)): string {
  return [
    `:root{color-scheme:${dunkel ? "dark" : "light"};--bg:${farben.bg};--fg:${farben.fg};--muted:${farben.muted};--rule:${farben.rule};--accent:${farben.accent};}`,
    `*{box-sizing:border-box;}`,
    `html,body{margin:0;padding:12px;background:var(--bg);color:var(--fg);font:13px/1.45 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere;}`,
    `svg{max-width:100%;height:auto;display:block;}`,
    `img{max-width:100%;height:auto;}`,
  ].join("");
}

/**
 * Builds an isolated HTML document for `<iframe sandbox="" srcDoc={...}>`.
 * Returns `{ ok: false, grund }` if empty, oversized, or containing blocked active patterns.
 */
export function baueSandboxDokument(
  variante: FeedbackVorschauVariante,
  dunkel: boolean,
  farben?: SandboxFarben,
): SandboxDokumentErgebnis {
  const html = variante.html?.trim() ?? "";
  const svg = variante.svg?.trim() ?? "";
  const css = variante.css?.trim() ?? "";

  if (!html && !svg) {
    return { ok: false, grund: "Kein HTML- oder SVG-Snippet vorhanden." };
  }
  const gesamtBytes = html.length + svg.length + css.length;
  if (gesamtBytes > MAX_SNIPPET_BYTES) {
    return { ok: false, grund: "Vorschau überschreitet das Größenlimit." };
  }

  for (const teil of [html, svg, css]) {
    const treffer = enthaeltUnsicheresMuster(teil);
    if (treffer) {
      return { ok: false, grund: `Vorschau aus Sicherheitsgründen blockiert (${treffer}).` };
    }
  }

  if (/<\s*\/\s*style/i.test(css)) {
    return { ok: false, grund: "Vorschau aus Sicherheitsgründen blockiert (style-breakout)." };
  }

  const koerper = [html, svg].filter(Boolean).join("\n");
  const titel = escapeHtml(variante.titel || variante.id);

  const srcDoc = [
    "<!doctype html>",
    `<html lang="de">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${VORSCHAU_SANDBOX_CSP}">`,
    `<title>${titel}</title>`,
    `<style>${basisCss(dunkel, farben)}${css ? `\n${css}` : ""}</style>`,
    "</head>",
    `<body>${koerper}</body>`,
    "</html>",
  ].join("");

  return { ok: true, srcDoc };
}

function istDunkelAktiv(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.theme === "dunkel";
}

interface Props {
  variante: FeedbackVorschauVariante;
  /** All sibling A/B/C variants for direct switching inside the fullscreen preview modal. */
  varianten?: readonly FeedbackVorschauVariante[];
  /** Called when the user switches variants inside the fullscreen preview modal. */
  onWechselVariante?: (id: string) => void;
}

/**
 * Renders one A/B/C preview variant inside a strictly locked `<iframe sandbox="">`
 * with zero script/origin/form/popup/network access, an optional fullscreen modal,
 * and a clean text fallback on error.
 */
export function VorschauSandbox({ variante, varianten, onWechselVariante }: Props) {
  const [iframeFehler, setIframeFehler] = useState(false);
  const [vollbildOffen, setVollbildOffen] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const vollbildKnopfRef = useRef<HTMLButtonElement>(null);
  const vollbildSchliessenRef = useRef<HTMLButtonElement>(null);
  const dunkel = istDunkelAktiv();
  const { bg, fg, muted, rule, accent } = leseSandboxFarben(dunkel);
  const empfohlen = istVarianteEmpfohlen(variante);

  useEffect(() => {
    setIframeFehler(false);
  }, [variante.id, variante.html, variante.svg, variante.css]);

  const ergebnis = useMemo(
    () => baueSandboxDokument(variante, dunkel, { bg, fg, muted, rule, accent }),
    [variante, dunkel, bg, fg, muted, rule, accent],
  );

  useEffect(() => {
    const el = iframeRef.current;
    if (!el) return;
    const beiFehler = () => setIframeFehler(true);
    el.addEventListener("error", beiFehler);
    return () => el.removeEventListener("error", beiFehler);
  }, [ergebnis.ok, iframeFehler, variante.id]);
  const bereinigtHinweis =
    variante.sanitization.entfernte_muster && variante.sanitization.entfernte_muster.length > 0
      ? `Entfernte Muster: ${variante.sanitization.entfernte_muster.join(", ")}`
      : "Vorschau wurde vor dem Rendern bereinigt";

  function renderInhalt(klasse: string, testId: string, ref?: typeof iframeRef) {
    if (ergebnis.ok && !iframeFehler) {
      return (
        <iframe
          ref={ref}
          className={klasse}
          data-testid={testId}
          sandbox=""
          srcDoc={ergebnis.srcDoc}
          referrerPolicy="no-referrer"
          loading="lazy"
          title={`Isolierte Vorschau: ${variante.titel}`}
          aria-label={`Isolierte Vorschau für Variante ${variante.id}: ${variante.titel}`}
          onError={() => setIframeFehler(true)}
        />
      );
    }
    return (
      <div className="feedback-vorschau-fallback" data-testid="vorschau-fallback" role="note">
        <p className="feedback-vorschau-fallback-titel">Text-Fallback</p>
        <p className="feedback-vorschau-fallback-text">
          {iframeFehler
            ? "Die isolierte Vorschau konnte nicht geladen werden."
            : !ergebnis.ok
              ? ergebnis.grund
              : "Keine visuelle Vorschau verfügbar."}
        </p>
        {variante.beschreibung && (
          <p className="feedback-vorschau-fallback-beschreibung">{variante.beschreibung}</p>
        )}
      </div>
    );
  }

  return (
    <div className="feedback-vorschau-box" data-testid={`vorschau-variante-${variante.id}`}>
      <div className="feedback-vorschau-kopf">
        <span className="feedback-vorschau-titel">
          <strong>{variante.id}</strong> · {variante.titel}
        </span>
        <div className="feedback-vorschau-kopf-aktionen">
          {empfohlen && (
            <span className="feedback-empfohlen-badge" data-testid="vorschau-empfohlen-badge">
              Empfohlen
            </span>
          )}
          {variante.sanitization.bereinigt && (
            <span
              className="feedback-vorschau-bereinigt"
              title={bereinigtHinweis}
              data-testid="vorschau-bereinigt"
            >
              Bereinigt
            </span>
          )}
          <button
            ref={vollbildKnopfRef}
            type="button"
            className="feedback-vorschau-gross-knopf"
            data-testid="vorschau-grossansicht-knopf"
            aria-label={`Großansicht öffnen für Variante ${variante.id}: ${variante.titel}`}
            title="Vorschau in Großansicht / Vollbild öffnen (Esc zum Schließen)"
            onClick={() => setVollbildOffen(true)}
          >
            <SymbolBild name="vergroessern" groesse={14} />
            <span>Großansicht</span>
          </button>
        </div>
      </div>

      {variante.beschreibung && (
        <p className="feedback-vorschau-beschreibung">{variante.beschreibung}</p>
      )}

      {renderInhalt("feedback-vorschau-iframe", "vorschau-sandbox-iframe", iframeRef)}

      {vollbildOffen && (
        <Dialog
          portal
          schleier
          schleierKlasse="feedback-vorschau-vollbild-schleier"
          className="feedback-vorschau-vollbild"
          data-testid="vorschau-grossansicht-dialog"
          label={`Großansicht: Variante ${variante.id} – ${variante.titel}`}
          onSchliessen={() => setVollbildOffen(false)}
          fokusAuf={vollbildSchliessenRef}
          fallbackFokus={() => vollbildKnopfRef.current}
        >
          <div className="feedback-vorschau-vollbild-kopf">
            <div className="feedback-vorschau-vollbild-titelzeile">
              <strong className="feedback-vorschau-vollbild-titel">
                {variante.id}: {variante.titel}
              </strong>
              {empfohlen && (
                <span className="feedback-empfohlen-badge" data-testid="vorschau-empfohlen-badge">
                  Empfohlen
                </span>
              )}
              {variante.sanitization.bereinigt && (
                <span className="feedback-vorschau-bereinigt" title={bereinigtHinweis}>
                  Bereinigt
                </span>
              )}
            </div>
            <div className="feedback-vorschau-vollbild-aktionen">
              {varianten && varianten.length > 1 && onWechselVariante && (
                <div
                  className="feedback-vorschau-vollbild-tabs"
                  role="tablist"
                  aria-label="Variante in Großansicht wechseln"
                >
                  {varianten.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      role="tab"
                      aria-selected={v.id === variante.id}
                      className="feedback-vorschau-vollbild-tab"
                      data-testid={`vollbild-variante-tab-${v.id}`}
                      aria-label={`Variante ${v.id}: ${v.titel}`}
                      title={`Variante ${v.id}: ${v.titel}`}
                      onClick={() => onWechselVariante(v.id)}
                    >
                      {v.id}
                      {istVarianteEmpfohlen(v) ? " · Empfohlen" : ""}
                    </button>
                  ))}
                </div>
              )}
              <button
                ref={vollbildSchliessenRef}
                type="button"
                className="feedback-vorschau-vollbild-zu"
                data-testid="vorschau-grossansicht-schliessen"
                aria-label="Großansicht schließen"
                title="Großansicht schließen (Esc)"
                onClick={() => setVollbildOffen(false)}
              >
                Schließen
              </button>
            </div>
          </div>
          {variante.beschreibung && ergebnis.ok && !iframeFehler && (
            <p className="feedback-vorschau-beschreibung">{variante.beschreibung}</p>
          )}
          <div className="feedback-vorschau-vollbild-rahmen">
            {renderInhalt("feedback-vorschau-vollbild-iframe", "vorschau-vollbild-iframe")}
          </div>
        </Dialog>
      )}
    </div>
  );
}
