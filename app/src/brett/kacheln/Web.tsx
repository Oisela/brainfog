import { invoke } from "@tauri-apps/api/core";
import { useContext, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { useBildUrl } from "../../bild/Abbildung";
import { formatiereDatum, leseAppSprache, uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { suchUrl, useSuchmaschine } from "../../einstellungen/suchmaschine";
import { istImeKomposition } from "../../layout/tastatur";
import { linkOeffnen } from "../../link/oeffnen";
import { webKachelLaden } from "../api";
import { WEB_ABWURF, WEB_STELLE, type WebAbwurf } from "../flaeche";
import { KACHEL_ZEIGEN } from "../geometrie";
import { BrettKontext, Text } from "../karten";
import { klassifiziereWebEingabe } from "../webSuche";
import { gueltigeSekunde, istSpieler, spielerUrl, videoTitel, videoUrl, youtubeVideo, zeitText } from "../../youtube/adresse";
import { videoBezug, videoFrage } from "../../youtube/tutor";
import { videoNotizen, VideoLeiste, VideoStart } from "../../youtube/VideoAnsicht";
import { legeVor, oeffneTutorLeiste } from "../../tutor/anfrage";
import { kannLive, useLive, WebLive, type LiveGriff, type LiveSchritt, type LiveStand } from "./WebLive";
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

/** The webview writes `https://example.org/` for a typed `https://example.org`. */
function gleicheUrl(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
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

interface VideoStand {
  id: string;
  sekunde: number;
  titel: string;
}

/** The place an address names; the title stays as long as it is the same video. */
const abAdresse = (url: string) => (alt: VideoStand): VideoStand => {
  const ziel = youtubeVideo(url);
  return ziel ? { ...ziel, titel: ziel.id === alt.id ? alt.titel : "" } : alt;
};

export function WebKachel({ el, style }: { el: WebEl; style: CSSProperties }) {
  const [sprache] = useAppSprache();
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
  // The real page instead of the reader (#3123): a state of the view, never saved.
  const [live, setLive] = useLive();
  const [liveStand, setLiveStand] = useState<LiveStand | null>(null);
  const [abgelegt, setAbgelegt] = useState("");
  const griff = useRef<LiveGriff>(null);
  // A YouTube address shows as a video with notes (#1873). `spieler`: the live page is YouTube's bare
  // player and not the real page; `sekunde`: where the video stands, or starts once it is loaded.
  const brett = useContext(BrettKontext);
  const video = youtubeVideo(aktiveUrl);
  const [spieler, setSpieler] = useState(false);
  const [liveNr, setLiveNr] = useState(0);
  // Of one video: another one starts anew. An address he goes to himself counts with its time (`abAdresse`).
  const [videoStand, setVideoStand] = useState<VideoStand>({ id: "", sekunde: 0, titel: "" });
  const videoStart = useRef<HTMLButtonElement>(null);
  const spielt = live && spieler;
  const seiteLive = live && !spieler;
  const videoId = video?.id;
  const { sekunde, titel: liveTitel } = videoStand.id === videoId ? videoStand : { sekunde: video?.sekunde ?? 0, titel: "" };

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
    // Meanwhile the real page is on show; the reader loads once it is back. A video has no reader text,
    // and nothing goes to YouTube before he loads it.
    if (live || videoId) return;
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
  }, [aktiveUrl, versuch, live, videoId]);

  const springeZuNotiz = useRef<(url: string) => boolean>(() => false);
  // Back from a cut-out (WebAusschnittKarte): navigate to its source page if needed, then light up the block.
  useEffect(() => {
    const anwenden = (d: WebSprung) => {
      webSprung.delete(el.id);
      if (d.url && springeZuNotiz.current(d.url)) return;
      setLive(false);
      if (d.url) {
        setVideoStand(abAdresse(d.url));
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

  const seite = live || video ? null : inhalt;
  const marke = spielt ? null : !live ? auswahl : liveStand?.auswahl && liveStand.auswahl !== abgelegt ? { auszug: liveStand.auswahl, stelle: 0 } : null;
  const domain = seite?.domain || domainFallback(aktiveUrl);
  const titel =
    (video ? liveTitel : live ? liveStand?.titel : seite?.titel) ||
    (aktiveUrl === el.url ? el.titel : undefined) ||
    (video ? uebersetze(sprache, "YouTube-Video", "YouTube video") : domain);
  const pdf = seite?.pdf_hinweis;
  const halt = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const aktualisiereVerlauf = (neu: WebVerlauf) => {
    webVerlauf.set(el.id, neu);
    setStand(neu);
    setVideoStand(abAdresse(neu.verlauf[neu.index] ?? el.url));
  };
  const schalteLive = (an: boolean, alsSpieler = false) => {
    setMeldung(null);
    setAuswahl(null);
    setLiveStand(null);
    setSpieler(alsSpieler);
    setLiveNr((n) => n + 1);
    setLive(an);
  };
  const springe = (s: number) => {
    setVideoStand({ id: videoId ?? "", sekunde: s, titel: liveTitel });
    setMeldung(null);
    if (!live) videoStart.current?.focus({ preventScroll: true });
    // Before the video runs there is nothing to move, so the page starts over at that second.
    else if (gueltigeSekunde(liveStand?.sekunde) === null && videoId) liveLaden(spieler ? spielerUrl(videoId, s) : videoUrl(videoId, s));
    else void griff.current?.springe(s).catch(liveFehler);
  };
  springeZuNotiz.current = (url) => {
    const ziel = youtubeVideo(url);
    if (!ziel || ziel.id !== videoId) return false;
    springe(ziel.sekunde);
    return true;
  };
  const liveFehler = (e: unknown) => setMeldung(String(e));
  const liveSchritt = (art: LiveSchritt) => {
    setMeldung(null);
    void griff.current?.schritt(art).catch(liveFehler);
  };
  const liveLaden = (url: string) => {
    setMeldung(null);
    void griff.current?.laden(url).catch(liveFehler);
  };
  const uebernimmStand = (s: LiveStand) => {
    setLiveStand(s);
    const laeuft = (s.url ? youtubeVideo(s.url) : null) ?? video;
    // The page went to a time of its own: it counts until the video itself tells where it is.
    const neueZeit = s.url && !istSpieler(s.url) && !gleicheUrl(s.url, aktiveUrl) ? laeuft?.sekunde : 0;
    if (laeuft)
      setVideoStand((alt) => {
        const bisher = alt.id === laeuft.id ? alt : laeuft.id === videoId ? { sekunde, titel: "" } : { sekunde: laeuft.sekunde, titel: "" };
        return { id: laeuft.id, sekunde: gueltigeSekunde(s.sekunde) ?? (neueZeit || bisher.sekunde), titel: videoTitel(s.titel) || bisher.titel };
      });
    if (spieler) {
      // A link inside the player leads to the real page in the same tile.
      if (!s.url || istSpieler(s.url)) return;
      setSpieler(false);
    }
    if (!s.auswahl) setAbgelegt("");
    // The page moves on by itself: address bar, cut-outs and the reader afterwards follow it.
    if (s.url && !gleicheUrl(s.url, aktiveUrl)) {
      const neu = merkeUrl(el.id, el.url, s.url);
      if (neu) setStand(neu);
      setMeldung(null);
    }
    if (s.hinweis === "blockiert")
      setMeldung(uebersetze(sprache, "Die Seite wollte zu einer privaten oder lokalen Adresse, das wurde blockiert.", "The page tried to open a private or local address; this was blocked."));
    else if (s.hinweis === "download")
      setMeldung(uebersetze(sprache, "Downloads gehen nur im Browser, über „Original öffnen“.", 'Downloads only work in the browser, via "Open original".'));
  };
  const neuLaden = () => {
    webCache.delete(aktiveUrl);
    setMeldung(null);
    if (spielt) schalteLive(true, true);
    setVersuch((n) => n + 1);
  };
  const navigiere = (zielUrl: string) => {
    setMeldung(null);
    setAuswahl(null);
    setLeuchtet(null);
    setVideoStand(abAdresse(zielUrl));
    const neu = merkeUrl(el.id, el.url, zielUrl);
    if (!neu) return neuLaden();
    setLive(false);
    setStand(neu);
  };
  const absenden = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const art = klassifiziereWebEingabe(eingabe);
    if (art.art === "url") {
      if (seiteLive) liveLaden(art.url);
      else navigiere(art.url);
    } else if (art.art === "suche" && seiteLive) liveLaden(suchUrl(art.begriff, maschine));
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
  const ziehe = (d: Omit<WebAbwurf, "von" | "url" | "titel"> & { url?: string }) => {
    if (nurLesen()) return;
    const detail: WebAbwurf = { von: el.id, url: aktiveUrl, titel, ...d };
    kachel.current?.dispatchEvent(new CustomEvent(WEB_ABWURF, { bubbles: true, detail }));
    setAuswahl(null);
    // The mark stays in the foreign page; the button comes back with the next one.
    if (live) setAbgelegt(liveStand?.auswahl ?? "");
  };
  const notizen = video ? videoNotizen(brett?.elemente ?? [], video.id) : [];
  const frageTutor = (bei: number, entwurf: string) => {
    if (!video) return;
    oeffneTutorLeiste();
    legeVor(videoFrage(sprache, bei) + entwurf, videoBezug(el.id, { id: video.id, titel, sekunde: bei }, notizen));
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
          if (aktiv.current) {
            setMeldung(
              uebersetze(
                leseAppSprache(),
                `Bild ließ sich nicht übernehmen: ${String(e)}`,
                `Could not import image: ${String(e)}`,
              ),
            );
          }
        },
      )
      .finally(() => {
        ziehtBildRef.current = false;
        if (aktiv.current) setZiehtBild(false);
      });
  };

  const originalUrl = video ? videoUrl(video.id, sekunde) : aktiveUrl;
  const zurueckLabel = uebersetze(sprache, "Zurück", "Back");
  const vorwaertsLabel = uebersetze(sprache, "Vorwärts", "Forward");
  const aufsWhiteboardLabel = uebersetze(sprache, "Aufs Whiteboard ziehen", "Add to whiteboard");
  const erneutLabel = uebersetze(sprache, "Erneut versuchen", "Try again");

  return (
    <article ref={kachel} className="brett-el brett-web" data-id={el.id} style={style}>
      <header className="brett-web-kopf">
        <div className="brett-web-meta">
          <h3 className="brett-web-titel" title={titel}>
            {titel}
          </h3>
          <div className="brett-web-unterzeile">
            <span className="brett-web-domain">{domain}</span>
            {seite?.autor && <span>{seite.autor}</span>}
            {seite?.datum && <span>{seite.datum}</span>}
          </div>
        </div>
        <div className="brett-web-aktionen" onPointerDown={halt}>
          {marke && (
            <button type="button" className="brett-web-knopf brett-web-ziehen" title={marke.auszug} onClick={() => ziehe(marke)}>
              {aufsWhiteboardLabel}
            </button>
          )}
          {kannLive() && (
            <button
              type="button"
              className="brett-web-knopf"
              title={
                video
                  ? seiteLive
                    ? uebersetze(sprache, "Nur das Video zeigen, ohne die Seite drumherum", "Show only the video, without the page around it")
                    : uebersetze(sprache, "Die ganze YouTube-Seite in der Kachel zeigen, an derselben Stelle", "Show the whole YouTube page in the tile, at the same place")
                  : live
                  ? uebersetze(sprache, "Zurück zum ruhigen Lesetext, mit Bildern und Formeln zum Ablegen", "Back to the calm reader text, with images and formulas to place")
                  : uebersetze(sprache, "Die Webseite selbst in der Kachel zeigen, mit Links und Skripten", "Show the web page itself in the tile, with links and scripts")
              }
              onClick={() => (video ? schalteLive(true, seiteLive) : schalteLive(!live))}
            >
              {seiteLive ? (video ? uebersetze(sprache, "Nur das Video", "Video only") : uebersetze(sprache, "Leseansicht", "Reader view")) : uebersetze(sprache, "Echte Seite", "Real page")}
            </button>
          )}
          <button
            type="button"
            className="brett-web-knopf"
            onClick={() => void linkOeffnen(originalUrl).catch(() => {})}
            title={originalUrl}
          >
            {uebersetze(sprache, "Original öffnen", "Open original")}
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
          aria-label={zurueckLabel}
          title={zurueckLabel}
          disabled={!seiteLive && verlaufIdx === 0}
          onClick={() => {
            if (seiteLive) return liveSchritt("zurueck");
            setLive(false);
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
          aria-label={vorwaertsLabel}
          title={vorwaertsLabel}
          disabled={!seiteLive && verlaufIdx >= verlauf.length - 1}
          onClick={() => {
            if (seiteLive) return liveSchritt("vor");
            setLive(false);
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
          aria-label={uebersetze(sprache, "Neu laden", "Reload")}
          title={uebersetze(sprache, "Seite in der Kachel neu laden", "Reload page in tile")}
          onClick={() => (seiteLive ? liveSchritt("neu") : neuLaden())}
        >
          ↻
        </button>
        <input
          type="text"
          className="brett-web-adresse"
          aria-label={uebersetze(sprache, "Adresse oder Suchbegriff", "URL or search query")}
          placeholder={uebersetze(sprache, "URL oder Suchbegriff …", "URL or search query …")}
          title={
            seiteLive
              ? uebersetze(sprache, "URL oder Suchbegriff hier in der Kachel öffnen", "Open URL or search query here in the tile")
              : uebersetze(sprache, "URL hier laden, Suchbegriff im Browser öffnen", "Load URL here, open search query in browser")
          }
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
          aria-label={uebersetze(sprache, "Öffnen oder suchen", "Open or search")}
          title={
            seiteLive
              ? uebersetze(sprache, "URL oder Suchbegriff hier in der Kachel öffnen", "Open URL or search query here in the tile")
              : uebersetze(
                  sprache,
                  "URL in der Kachel öffnen oder Suchbegriff im Browser suchen",
                  "Open URL in tile or search query in browser",
                )
          }
        >
          {uebersetze(sprache, "Los", "Go")}
        </button>
      </form>

      {pdf && (
        <div className="brett-web-pdf">
          <span>
            {pdf.arxiv_id
              ? uebersetze(sprache, `PDF-Hinweis · arXiv:${pdf.arxiv_id}`, `PDF notice · arXiv:${pdf.arxiv_id}`)
              : uebersetze(sprache, "PDF-Hinweis · Direkter PDF-Link", "PDF notice · Direct PDF link")}
          </span>
          <button
            type="button"
            className="brett-web-knopf"
            onPointerDown={halt}
            onClick={() => void linkOeffnen(pdf.pdf_url).catch(() => {})}
            title={pdf.pdf_url}
          >
            {uebersetze(sprache, "PDF öffnen", "Open PDF")}
          </button>
        </div>
      )}

      {meldung && (
        <p role="alert" className="brett-web-status">
          {meldung}
        </p>
      )}
      {live ? (
        <WebLive
          key={liveNr}
          url={!video ? aktiveUrl : spieler ? spielerUrl(video.id, sekunde) : videoUrl(video.id, sekunde)}
          griff={griff}
          onStand={uebernimmStand}
          onEnde={(grund) => {
            schalteLive(false);
            if (grund) setMeldung(grund);
          }}
        />
      ) : video ? (
        <VideoStart
          ref={videoStart}
          sekunde={sekunde}
          onLaden={kannLive() ? () => schalteLive(true, true) : undefined}
          onBrowser={() => void linkOeffnen(originalUrl).catch(liveFehler)}
        />
      ) : (
        <div ref={leser} className="brett-web-inhalt" onWheel={halt} onMouseUp={merkeAuswahl} onKeyUp={merkeAuswahl}>
          {fehler ? (
            <div role="alert" className="brett-web-status">
              <p>{fehler}</p>
              <button
                type="button"
                className="brett-web-knopf"
                title={uebersetze(sprache, "Webseite erneut laden", "Reload webpage")}
                onClick={neuLaden}
              >
                {erneutLabel}
              </button>
            </div>
          ) : !inhalt ? (
            <p className="brett-web-status">{uebersetze(sprache, "Lädt Leseansicht …", "Loading reader view …")}</p>
          ) : inhalt.absaetze.length > 0 ? (
            inhalt.absaetze.map((a, i) => {
              const klasse = leuchtetStelle === i ? "brett-web-leuchtet" : undefined;
              if (a.art === "bild") {
                const bild = a.bild;
                // shortcut: the app's CSP keeps out pictures from the web, so the reader names them; show them once fetched like `web_bild_ablegen` if he misses them.
                return (
                  <figure key={i} data-stelle={i} className={["brett-web-bild", klasse].filter(Boolean).join(" ")}>
                    <figcaption>
                      {uebersetze(sprache, "Bild", "Image")}
                      {a.text ? `: ${a.text}` : ""}
                    </figcaption>
                    {bild && (
                      <button
                        type="button"
                        className="brett-web-knopf brett-web-ziehen"
                        title={uebersetze(sprache, "Dieses Bild als eigene Kachel aufs Whiteboard legen", "Place this image as a tile on the whiteboard")}
                        disabled={ziehtBild}
                        onClick={() => zieheBild(bild, a.text, i)}
                      >
                        {aufsWhiteboardLabel}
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
            <p className="brett-web-status">
              {uebersetze(
                sprache,
                "Direkter PDF-Link erkannt. Öffne das Dokument über „PDF öffnen“.",
                'Direct PDF link detected. Open the document via "Open PDF".',
              )}
            </p>
          ) : (
            <div className="brett-web-status">
              <p>
                {uebersetze(
                  sprache,
                  "Diese Seite liefert keinen Lesetext (z. B. Seiten, die nur per JavaScript laden).",
                  "This page provides no reader text (e.g. pages that only load via JavaScript).",
                )}
              </p>
              <div className="brett-web-status-aktionen">
                <button
                  type="button"
                  className="brett-web-knopf"
                  title={uebersetze(sprache, "Webseite erneut laden", "Reload webpage")}
                  onClick={neuLaden}
                >
                  {erneutLabel}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {video && (
        <VideoLeiste
          key={video.id}
          sekunde={sekunde}
          hilfe={live && gueltigeSekunde(liveStand?.sekunde) === null}
          notizen={notizen}
          onSprung={springe}
          onNotiz={(bei, text) => {
            if (nurLesen()) return false;
            ziehe({ url: videoUrl(video.id, bei), auszug: text, stelle: 0 });
            return true;
          }}
          onFrage={frageTutor}
        />
      )}
    </article>
  );
}

function datumDe(iso: string | undefined): string | undefined {
  const m = iso && /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

function AuszugBild({ pfad, alt }: { pfad: string; alt: string }) {
  const [sprache] = useAppSprache();
  const lage = useBildUrl(pfad);
  return lage.art === "da" ? (
    <img src={lage.url} alt={alt} draggable={false} />
  ) : (
    <p className="gedaempft">
      {lage.art === "laedt"
        ? uebersetze(sprache, "Bild lädt …", "Loading image …")
        : uebersetze(sprache, "Bild fehlt", "Image missing")}
    </p>
  );
}

/**
 * A cut-out pulled from a web tile (0.9, RW2): the text, formula or picture with a source line
 * (title, domain, day taken) in the style of `AusschnittKarte`. The line leads back to the source
 * tile and lights up the place; is the tile gone, it opens the page in the browser and says so.
 */
export function WebAusschnittKarte({ el, style }: { el: WebEl; style: CSSProperties }) {
  const [sprache] = useAppSprache();
  const brett = useContext(BrettKontext);
  const [meldung, setMeldung] = useState<string | null>(null);
  const domain = domainFallback(el.url);
  const video = youtubeVideo(el.url);
  const quelle = [
    video && zeitText(video.sekunde),
    el.titel,
    domain,
    el.abgerufen &&
      uebersetze(
        sprache,
        `abgerufen ${datumDe(el.abgerufen)}`,
        `retrieved ${formatiereDatum(el.abgerufen, undefined, "en")}`,
      ),
  ]
    .filter(Boolean)
    .join(" · ");
  const zurueck = () => {
    if (el.von && brett?.elemente.some((x) => x.id === el.von)) {
      setMeldung(null);
      const ziel: WebSprung = { stelle: el.stelle, url: el.url };
      webSprung.set(el.von, ziel);
      document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: el.von }));
      document.dispatchEvent(new CustomEvent(WEB_STELLE, { detail: { id: el.von, ...ziel } }));
      return;
    }
    setMeldung(
      uebersetze(
        sprache,
        "Die Web-Kachel liegt nicht mehr auf diesem Whiteboard, die Seite öffnet sich im Browser.",
        "The web tile is no longer on this whiteboard; opening the page in the browser.",
      ),
    );
    void linkOeffnen(el.url).catch((e) => setMeldung(String(e instanceof Error ? e.message : e)));
  };
  return (
    <div
      className="brett-el brett-ausschnitt brett-web-ausschnitt"
      data-id={el.id}
      style={style}
      role="figure"
      aria-label={uebersetze(sprache, `Ausschnitt: ${el.auszug ?? el.titel ?? domain}`, `Excerpt: ${el.auszug ?? el.titel ?? domain}`)}
    >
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
        <button
          type="button"
          className="verweis"
          title={uebersetze(sprache, `${el.url}: zur Quelle`, `${el.url}: go to source`)}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={zurueck}
        >
          {quelle}
        </button>
      </p>
      {meldung && <p className="gedaempft">{meldung}</p>}
    </div>
  );
}
