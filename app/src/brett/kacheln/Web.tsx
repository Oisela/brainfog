import { invoke } from "@tauri-apps/api/core";
import { useContext, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { useBildUrl } from "../../bild/Abbildung";
import { suchUrl, useSuchmaschine } from "../../einstellungen/suchmaschine";
import { istImeKomposition } from "../../layout/tastatur";
import { linkOeffnen } from "../../link/oeffnen";
import { webKachelLaden } from "../api";
import { WEB_ABWURF, WEB_STELLE, type WebAbwurf } from "../flaeche";
import { KACHEL_ZEIGEN } from "../geometrie";
import { BrettKontext, Text } from "../karten";
import { klassifiziereWebEingabe } from "../webSuche";
import type { BrettElement } from "../../../../typen/BrettElement";
import type { WebInhalt } from "../../../../typen/WebInhalt";
import "./web.css";

const webCache = new Map<string, Promise<WebInhalt>>();
type WebVerlauf = { startUrl: string; verlauf: string[]; index: number };
const webVerlauf = new Map<string, WebVerlauf>();
type WebSprung = { stelle?: number; url?: string };
const webSprung = new Map<string, WebSprung>();

export function leereWebCache() {
  webCache.clear();
  webVerlauf.clear();
  webSprung.clear();
}

function holeVerlauf(id: string, startUrl: string): WebVerlauf {
  const hit = webVerlauf.get(id);
  if (hit && hit.startUrl === startUrl) return hit;
  const neu: WebVerlauf = { startUrl, verlauf: [startUrl], index: 0 };
  webVerlauf.set(id, neu);
  return neu;
}

function merkeUrl(id: string, startUrl: string, zielUrl: string): WebVerlauf | null {
  const aktuell = holeVerlauf(id, startUrl);
  const aktuelleUrl = aktuell.verlauf[aktuell.index] ?? startUrl;
  if (zielUrl === aktuelleUrl) return null;
  const neu: WebVerlauf = {
    startUrl: aktuell.startUrl,
    verlauf: [...aktuell.verlauf.slice(0, aktuell.index + 1), zielUrl],
    index: aktuell.index + 1,
  };
  webVerlauf.set(id, neu);
  return neu;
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

type WebEl = Extract<BrettElement, { art: "web" }>;
type Auswahl = { auszug: string; stelle: number };

/**
 * What he marked in the reader (0.9, RW2): its text, every KaTeX formula touched taken whole and
 * written back as `\(TeX\)` from its MathML annotation, and the block (`data-stelle`) it starts in.
 */
export function auswahlAuszug(range: Range, wurzel: HTMLElement): Auswahl | null {
  if (range.collapsed || !wurzel.contains(range.commonAncestorContainer)) return null;
  const r = range.cloneRange();
  const element = (n: Node) => (n instanceof Element ? n : n.parentElement);
  const formelAnfang = element(r.startContainer)?.closest(".katex");
  const formelEnde = element(r.endContainer)?.closest(".katex");
  if (formelAnfang) r.setStartBefore(formelAnfang);
  if (formelEnde) r.setEndAfter(formelEnde);
  const teil = r.cloneContents();
  teil.querySelectorAll(".katex").forEach((k) => {
    const tex = k.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    k.replaceWith(tex ? `\\(${tex}\\)` : (k.textContent ?? ""));
  });
  const auszug = (teil.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!auszug) return null;
  const block = element(r.startContainer)?.closest("[data-stelle]") ?? element(r.endContainer)?.closest("[data-stelle]");
  return { auszug, stelle: Number(block?.getAttribute("data-stelle") ?? 0) };
}

export function WebKachel({ el, style }: { el: WebEl; style: CSSProperties }) {
  const [stand, setStand] = useState<WebVerlauf>(() => holeVerlauf(el.id, el.url));
  const verlauf = stand.verlauf;
  const verlaufIdx = stand.index;
  const aktiveUrl = verlauf[verlaufIdx] ?? el.url;
  const [eingabe, setEingabe] = useState(aktiveUrl);
  const [maschine] = useSuchmaschine();
  const [inhalt, setInhalt] = useState<WebInhalt | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  const [auswahl, setAuswahl] = useState<Auswahl | null>(null);
  const [leuchtet, setLeuchtet] = useState<{ stelle: number; url?: string } | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [ziehtBild, setZiehtBild] = useState(false);
  const ziehtBildRef = useRef(false);
  const aktiv = useRef(true);
  const kachel = useRef<HTMLElement>(null);
  const leser = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const aktuell = holeVerlauf(el.id, el.url);
    setStand((alt) => (alt === aktuell ? alt : aktuell));
    setEingabe(aktuell.verlauf[aktuell.index] ?? el.url);
    setMeldung(null);
  }, [el.id, el.url]);

  useEffect(() => {
    setEingabe(aktiveUrl);
  }, [aktiveUrl]);

  useEffect(() => {
    aktiv.current = true;
    return () => {
      aktiv.current = false;
    };
  }, []);

  useEffect(() => {
    let aktiv = true;
    setInhalt(null);
    setFehler(null);
    ladeWeb(aktiveUrl).then(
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
  }, [aktiveUrl, versuch]);

  // Back from a cut-out (WebAusschnittKarte): navigate to its source page if needed, then light up the block.
  useEffect(() => {
    const anwenden = (d: WebSprung) => {
      webSprung.delete(el.id);
      if (d.url) {
        const neu = merkeUrl(el.id, el.url, d.url);
        if (neu) {
          setStand(neu);
          setEingabe(d.url);
          setInhalt(null);
          setFehler(null);
          setMeldung(null);
          setAuswahl(null);
        }
      }
      setLeuchtet({ stelle: d.stelle ?? 0, url: d.url });
    };
    const offen = webSprung.get(el.id);
    if (offen) anwenden(offen);
    const hin = (e: Event) => {
      const d = (e as CustomEvent<{ id: string } & WebSprung>).detail;
      if (d.id !== el.id) return;
      anwenden(d);
    };
    document.addEventListener(WEB_STELLE, hin);
    return () => document.removeEventListener(WEB_STELLE, hin);
  }, [el.id, el.url]);
  const leuchtetStelle = leuchtet && (!leuchtet.url || leuchtet.url === aktiveUrl) ? leuchtet.stelle : null;
  useEffect(() => {
    if (leuchtetStelle === null || !inhalt) return;
    const box = leser.current;
    const ziel = box?.querySelector<HTMLElement>(`[data-stelle="${leuchtetStelle}"]`);
    // By hand, not scrollIntoView: that would also move the board around the tile.
    if (box && ziel) box.scrollTop = ziel.offsetTop - box.clientHeight / 3;
    const aus = setTimeout(() => setLeuchtet(null), 2500);
    return () => clearTimeout(aus);
  }, [leuchtetStelle, inhalt]);

  const domain = inhalt?.domain || domainFallback(aktiveUrl);
  const titel = inhalt?.titel || (aktiveUrl === el.url ? el.titel : undefined) || domain;
  const pdf = inhalt?.pdf_hinweis;
  const halt = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const aktualisiereVerlauf = (neu: WebVerlauf) => {
    webVerlauf.set(el.id, neu);
    setStand(neu);
  };
  const neuLaden = () => {
    webCache.delete(aktiveUrl);
    setMeldung(null);
    setVersuch((n) => n + 1);
  };
  const navigiere = (zielUrl: string) => {
    setMeldung(null);
    setAuswahl(null);
    setLeuchtet(null);
    const neu = merkeUrl(el.id, el.url, zielUrl);
    if (neu) setStand(neu);
    else neuLaden();
  };
  const absenden = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const art = klassifiziereWebEingabe(eingabe);
    if (art.art === "url") navigiere(art.url);
    else if (art.art === "suche") {
      // Reader mode cannot render JS-only search results or clickable links yet, so keep search in the browser.
      setMeldung(null);
      void linkOeffnen(suchUrl(art.begriff, maschine)).catch((err) => setMeldung(String(err instanceof Error ? err.message : err)));
    } else if (art.art === "fehler") setMeldung(art.meldung);
  };
  const adresseTaste = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || istImeKomposition(e)) return;
    if (e.key !== "Tab") e.stopPropagation();
  };
  // Only a writable board listens for WEB_ABWURF; elsewhere a picture would land in the vault with no tile.
  const nurLesen = () => !!kachel.current?.closest(".brett-raum:not(.schreibbar)");
  const ziehe = (d: Omit<WebAbwurf, "von" | "url" | "titel">) => {
    if (nurLesen()) return;
    const detail: WebAbwurf = { von: el.id, url: aktiveUrl, titel, ...d };
    kachel.current?.dispatchEvent(new CustomEvent(WEB_ABWURF, { bubbles: true, detail }));
    setAuswahl(null);
  };
  const merkeAuswahl = () => {
    const s = window.getSelection();
    setAuswahl(s && s.rangeCount && leser.current ? auswahlAuszug(s.getRangeAt(0), leser.current) : null);
  };
  const zieheBild = (url: string, alt: string, stelle: number) => {
    if (nurLesen() || ziehtBildRef.current) return;
    ziehtBildRef.current = true;
    setZiehtBild(true);
    setMeldung(null);
    invoke<string>("web_bild_ablegen", { url })
      .then(
        (bild) => {
          if (aktiv.current) ziehe({ bild, auszug: alt || undefined, stelle });
        },
        (e) => {
          if (aktiv.current) setMeldung(`Bild ließ sich nicht übernehmen: ${String(e)}`);
        },
      )
      .finally(() => {
        ziehtBildRef.current = false;
        if (aktiv.current) setZiehtBild(false);
      });
  };

  return (
    <article ref={kachel} className="brett-el brett-web" data-id={el.id} style={style}>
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
          {auswahl && (
            <button type="button" className="brett-web-knopf brett-web-ziehen" title={auswahl.auszug} onClick={() => ziehe(auswahl)}>
              Aufs Whiteboard ziehen
            </button>
          )}
          <button
            type="button"
            className="brett-web-knopf"
            onClick={() => void linkOeffnen(aktiveUrl).catch(() => {})}
            title={aktiveUrl}
          >
            Original öffnen
          </button>
        </div>
      </header>

      <form
        className="brett-web-nav"
        onSubmit={absenden}
        onPointerDown={halt}
        onClick={halt}
        onDoubleClick={halt}
        onWheel={halt}
      >
        <button
          type="button"
          className="brett-web-knopf"
          aria-label="Zurück"
          title="Zurück"
          disabled={verlaufIdx === 0}
          onClick={() => {
            setMeldung(null);
            setAuswahl(null);
            setLeuchtet(null);
            const aktuell = holeVerlauf(el.id, el.url);
            aktualisiereVerlauf({ ...aktuell, index: Math.max(0, aktuell.index - 1) });
          }}
        >
          ←
        </button>
        <button
          type="button"
          className="brett-web-knopf"
          aria-label="Vorwärts"
          title="Vorwärts"
          disabled={verlaufIdx >= verlauf.length - 1}
          onClick={() => {
            setMeldung(null);
            setAuswahl(null);
            setLeuchtet(null);
            const aktuell = holeVerlauf(el.id, el.url);
            aktualisiereVerlauf({ ...aktuell, index: Math.min(aktuell.verlauf.length - 1, aktuell.index + 1) });
          }}
        >
          →
        </button>
        <button
          type="button"
          className="brett-web-knopf"
          aria-label="Neu laden"
          title="Seite in der Kachel neu laden"
          onClick={neuLaden}
        >
          ↻
        </button>
        <input
          type="text"
          className="brett-web-adresse"
          aria-label="Adresse oder Suchbegriff"
          placeholder="URL oder Suchbegriff …"
          title="URL hier laden, Suchbegriff im Browser öffnen"
          value={eingabe}
          onChange={(e) => {
            setEingabe(e.currentTarget.value);
            if (meldung) setMeldung(null);
          }}
          onKeyDown={adresseTaste}
        />
        <button
          type="submit"
          className="brett-web-knopf"
          aria-label="Öffnen oder suchen"
          title="URL in der Kachel öffnen oder Suchbegriff im Browser suchen"
        >
          Los
        </button>
      </form>

      {pdf && (
        <div className="brett-web-pdf">
          <span>{pdf.arxiv_id ? `PDF-Hinweis · arXiv:${pdf.arxiv_id}` : "PDF-Hinweis · Direkter PDF-Link"}</span>
          <button
            type="button"
            className="brett-web-knopf"
            onPointerDown={halt}
            onClick={() => void linkOeffnen(pdf.pdf_url).catch(() => {})}
            title={pdf.pdf_url}
          >
            PDF öffnen
          </button>
        </div>
      )}

      {meldung && (
        <p role="alert" className="brett-web-status">
          {meldung}
        </p>
      )}
      <div ref={leser} className="brett-web-inhalt" onWheel={halt} onMouseUp={merkeAuswahl} onKeyUp={merkeAuswahl}>
        {fehler ? (
          <div role="alert" className="brett-web-status">
            <p>{fehler}</p>
            <button type="button" className="brett-web-knopf" onClick={neuLaden}>
              Erneut versuchen
            </button>
          </div>
        ) : !inhalt ? (
          <p className="brett-web-status">Lädt Leseansicht …</p>
        ) : inhalt.absaetze.length > 0 ? (
          inhalt.absaetze.map((a, i) => {
            const klasse = leuchtetStelle === i ? "brett-web-leuchtet" : undefined;
            if (a.art === "bild") {
              const bild = a.bild;
              // shortcut: the app's CSP keeps out pictures from the web, so the reader names them; show them once fetched like `web_bild_ablegen` if he misses them.
              return (
                <figure key={i} data-stelle={i} className={["brett-web-bild", klasse].filter(Boolean).join(" ")}>
                  <figcaption>Bild{a.text ? `: ${a.text}` : ""}</figcaption>
                  {bild && (
                    <button type="button" className="brett-web-knopf brett-web-ziehen" disabled={ziehtBild} onClick={() => zieheBild(bild, a.text, i)}>
                      Aufs Whiteboard ziehen
                    </button>
                  )}
                </figure>
              );
            }
            return a.art === "ueberschrift" ? (
              <h4 key={i} data-stelle={i} className={klasse}>
                <Text text={a.text} />
              </h4>
            ) : (
              <p key={i} data-stelle={i} className={klasse}>
                <Text text={a.text} />
              </p>
            );
          })
        ) : pdf ? (
          <p className="brett-web-status">Direkter PDF-Link erkannt. Öffne das Dokument über „PDF öffnen“.</p>
        ) : (
          <div className="brett-web-status">
            <p>Diese Seite liefert keinen Lesetext (z. B. Seiten, die nur per JavaScript laden).</p>
            <div className="brett-web-status-aktionen">
              <button type="button" className="brett-web-knopf" onClick={neuLaden}>
                Erneut versuchen
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

function datumDe(iso: string | undefined): string | undefined {
  const m = iso && /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

function AuszugBild({ pfad, alt }: { pfad: string; alt: string }) {
  const lage = useBildUrl(pfad);
  return lage.art === "da" ? <img src={lage.url} alt={alt} draggable={false} /> : <p className="gedaempft">{lage.art === "laedt" ? "Bild lädt …" : "Bild fehlt"}</p>;
}

/**
 * A cut-out pulled from a web tile (0.9, RW2): the text, formula or picture with a source line
 * (title, domain, day taken) in the style of `AusschnittKarte`. The line leads back to the source
 * tile and lights up the place; is the tile gone, it opens the page in the browser and says so.
 */
export function WebAusschnittKarte({ el, style }: { el: WebEl; style: CSSProperties }) {
  const brett = useContext(BrettKontext);
  const [meldung, setMeldung] = useState<string | null>(null);
  const domain = domainFallback(el.url);
  const quelle = [el.titel, domain, el.abgerufen && `abgerufen ${datumDe(el.abgerufen)}`].filter(Boolean).join(" · ");
  const zurueck = () => {
    if (el.von && brett?.elemente.some((x) => x.id === el.von)) {
      setMeldung(null);
      const ziel: WebSprung = { stelle: el.stelle, url: el.url };
      webSprung.set(el.von, ziel);
      document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: el.von }));
      document.dispatchEvent(new CustomEvent(WEB_STELLE, { detail: { id: el.von, ...ziel } }));
      return;
    }
    setMeldung("Die Web-Kachel liegt nicht mehr auf diesem Whiteboard, die Seite öffnet sich im Browser.");
    void linkOeffnen(el.url).catch((e) => setMeldung(String(e instanceof Error ? e.message : e)));
  };
  return (
    <div className="brett-el brett-ausschnitt brett-web-ausschnitt" data-id={el.id} style={style} role="figure" aria-label={`Ausschnitt: ${el.auszug ?? el.titel ?? domain}`}>
      <div className="brett-ausschnitt-bild">
        {el.bild ? (
          <AuszugBild pfad={el.bild} alt={el.auszug ?? ""} />
        ) : (
          <p>
            <Text text={el.auszug ?? ""} />
          </p>
        )}
      </div>
      <p className="brett-ausschnitt-quelle">
        <button type="button" className="verweis" title={`${el.url}: zur Quelle`} onPointerDown={(e) => e.stopPropagation()} onClick={zurueck}>
          {quelle}
        </button>
      </p>
      {meldung && <p className="gedaempft">{meldung}</p>}
    </div>
  );
}
