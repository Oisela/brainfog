import { useEffect, useState, type CSSProperties } from "react";
import { linkOeffnen } from "../../link/oeffnen";
import { webKachelLaden } from "../api";
import type { BrettElement } from "../../../../typen/BrettElement";
import type { WebInhalt } from "../../../../typen/WebInhalt";
import "./web.css";

const webCache = new Map<string, Promise<WebInhalt>>();

export function leereWebCache() {
  webCache.clear();
}

function ladeWeb(url: string): Promise<WebInhalt> {
  const hit = webCache.get(url);
  if (hit) return hit;
  const p = webKachelLaden(url).catch((e) => {
    webCache.delete(url);
    throw e;
  });
  webCache.set(url, p);
  return p;
}

function domainFallback(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function WebKachel({ el, style }: { el: Extract<BrettElement, { art: "web" }>; style: CSSProperties }) {
  const [inhalt, setInhalt] = useState<WebInhalt | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);

  useEffect(() => {
    let aktiv = true;
    setInhalt(null);
    setFehler(null);
    ladeWeb(el.url).then(
      (daten) => {
        if (aktiv) setInhalt(daten);
      },
      (err) => {
        if (aktiv) setFehler(String(err));
      },
    );
    return () => {
      aktiv = false;
    };
  }, [el.url, versuch]);

  const domain = inhalt?.domain || domainFallback(el.url);
  const titel = inhalt?.titel || el.titel || domain;
  const pdf = inhalt?.pdf_hinweis;
  const halt = (e: { stopPropagation: () => void }) => e.stopPropagation();

  return (
    <article className="brett-el brett-web" data-id={el.id} style={style}>
      <header className="brett-web-kopf">
        <div className="brett-web-meta">
          <h3 className="brett-web-titel" title={titel}>
            {titel}
          </h3>
          <div className="brett-web-unterzeile">
            <span className="brett-web-domain">{domain}</span>
            {inhalt?.autor && <span>{inhalt.autor}</span>}
            {inhalt?.datum && <span>{inhalt.datum}</span>}
          </div>
        </div>
        <div className="brett-web-aktionen" onPointerDown={halt}>
          <button
            type="button"
            className="brett-web-knopf"
            onClick={() => void linkOeffnen(el.url).catch(() => {})}
            title={el.url}
          >
            Original öffnen
          </button>
        </div>
      </header>

      {pdf && (
        <div className="brett-web-pdf" onPointerDown={halt}>
          <span>{pdf.arxiv_id ? `PDF-Hinweis · arXiv:${pdf.arxiv_id}` : "PDF-Hinweis · Direkter PDF-Link"}</span>
          <button
            type="button"
            className="brett-web-knopf"
            onClick={() => void linkOeffnen(pdf.pdf_url).catch(() => {})}
            title={pdf.pdf_url}
          >
            PDF öffnen
          </button>
        </div>
      )}

      <div className="brett-web-inhalt" onPointerDown={halt} onWheel={halt}>
        {fehler ? (
          <div role="alert" className="brett-web-status">
            <p>{fehler}</p>
            <button
              type="button"
              className="brett-web-knopf"
              onClick={() => {
                webCache.delete(el.url);
                setVersuch((n) => n + 1);
              }}
            >
              Erneut versuchen
            </button>
          </div>
        ) : !inhalt ? (
          <p className="brett-web-status">Lädt Leseansicht …</p>
        ) : inhalt.absaetze.length > 0 ? (
          inhalt.absaetze.map((a, i) =>
            a.art === "ueberschrift" ? <h4 key={i}>{a.text}</h4> : <p key={i}>{a.text}</p>,
          )
        ) : pdf ? (
          <p className="brett-web-status">Direkter PDF-Link erkannt. Öffne das Dokument über „PDF öffnen“.</p>
        ) : (
          <p className="brett-web-status">Kein Lesetext gefunden.</p>
        )}
      </div>
    </article>
  );
}
