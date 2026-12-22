import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Bruecke } from "../applet/bruecke";
import { PNG_DATEN } from "../applet/protokoll";
import { begrenzeBildMasse, freigebenCanvas } from "../bild/speicher";
import type { BuehnenSpalte, BuehnenZustand } from "./api";
import { aufLinkerSeite, sichtbaresApplet } from "./live";
import { appZustand } from "./zustand";

/**
 * The picture of the stage for `buehne_bild` (BUEHNE-8, docs/format/buehne.md): on a request of
 * the shell the app draws what the learner sees, the drawing of the visible applet or else the
 * visible PDF page, and hands it back with the state it was drawn in. Never a screenshot.
 */

/** The shell's event with a picture request, see `buehne::BILD_EREIGNIS` in the shell. */
export const BILD_EREIGNIS = "buehne-bild";

/** A request: its ID and the side to draw (BUEHNE-10), as `buehne::bild::Anfrage`. */
export interface BildAnfrage {
  id: string;
  spalte?: BuehnenSpalte;
}
/** Long edge of the picture: what Claude takes without scaling it down (`buehne::bild::KANTE`). */
export const KANTE = 1568;
/** The tool waits 5 s in all; most of it is the applet's. */
export const APPLET_FRIST_MS = 3000;

export interface BildApi {
  /** Calls `bei` with every new request. The promise gives the function that stops. */
  bei(bei: (anfrage: BildAnfrage) => void): Promise<() => void>;
  /** The PNG (base64 without the data URL head) and the state it was drawn in. */
  ablegen(anfrage: string, png: string, zustand: BuehnenZustand): Promise<void>;
}

export const tauriBildApi: BildApi = {
  bei: (bei) => listen<BildAnfrage>(BILD_EREIGNIS, (e) => bei(e.payload)),
  ablegen: (anfrage, png, zustand) => invoke<void>("buehne_bild", { anfrage, png, zustand }),
};

/** Width and height with at most KANTE on the long edge; never enlarged. */
export function aufMass(breite: number, hoehe: number): [number, number] {
  const masse = begrenzeBildMasse(breite, hoehe, { maxKante: KANTE });
  return masse ? [masse.breite, masse.hoehe] : [1, 1];
}

let letzteNr = 0;

/** Asks the applet for its drawing; `null` if it does not answer in time. */
export function appletBild(bruecke: Bruecke, frist = APPLET_FRIST_MS): Promise<string | null> {
  const nr = ++letzteNr;
  return new Promise((fertig) => {
    const uhr = setTimeout(() => {
      aus();
      fertig(null);
    }, frist);
    // The bridge checked source and shape (`parseAppletNachricht`); the nr ties it to this request.
    const aus = bruecke.abonniere((n) => {
      if (n.typ !== "bild" || n.nr !== nr) return;
      clearTimeout(uhr);
      aus();
      fertig(n.png);
    });
    bruecke.bild(nr);
  });
}

/** The PDF page on screen, drawn again within KANTE, with what the tutor points at on it (BUEHNE-9). */
function pdfBild(links: boolean): string | null {
  const seite = [...document.querySelectorAll<HTMLCanvasElement>(".pdf-fenster canvas")]
    .filter((c) => !c.closest("[hidden]") && aufLinkerSeite(c) === links)
    .at(-1);
  if (!seite?.width || !seite.height) return null;
  const c = document.createElement("canvas");
  [c.width, c.height] = aufMass(seite.width, seite.height);
  try {
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(seite, 0, 0, c.width, c.height);
    // The marks lie over the canvas in shares of the page (`left`, `top`, … in %), so no layout is needed.
    const farbe = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    for (const m of seite.parentElement?.querySelectorAll<HTMLElement>(".pdf-marke") ?? []) {
      const [x, y, b, h] = [m.style.left, m.style.top, m.style.width, m.style.height].map((v, i) => (parseFloat(v) / 100) * (i % 2 ? c.height : c.width));
      if (m.classList.contains("pdf-rahmen")) {
        g.strokeStyle = farbe("--pdf-rahmen");
        g.lineWidth = 3;
        g.strokeRect(x, y, b, h);
      } else {
        g.globalAlpha = 0.6;
        g.globalCompositeOperation = "multiply";
        g.fillStyle = farbe("--pdf-marke");
        g.fillRect(x, y, b, h);
        g.globalAlpha = 1;
        g.globalCompositeOperation = "source-over";
      }
    }
    return c.toDataURL("image/png");
  } finally {
    freigebenCanvas(c);
  }
}

/** What the learner sees on a side: the visible applet's drawing, else the visible PDF page. */
export async function buehnenBild(links = false): Promise<string | null> {
  const applet = sichtbaresApplet(links);
  return applet ? appletBild(applet.bruecke) : pdfBild(links);
}

/** Answers one request. With nothing to draw there is no answer, and the tool says so. */
export async function antworte(api: BildApi, anfrage: BildAnfrage, zeichne = buehnenBild): Promise<void> {
  // The state of the moment the picture is chosen: what the tool checks is what was drawn.
  const zustand = appZustand();
  // The left side only while it is on screen; otherwise the one window, as `bild::motiv` decides.
  const png = await zeichne(anfrage.spalte === "links" && !!zustand.links?.buehne).catch(() => null);
  if (!png?.startsWith(PNG_DATEN)) return;
  await api.ablegen(anfrage.id, png.slice(PNG_DATEN.length), zustand).catch(() => {});
}

/** Answers the picture requests of `buehne_bild` while the stage is mounted. */
export function useBildAnfragen(api: BildApi = tauriBildApi): void {
  useEffect(() => {
    let aus: (() => void) | null = null;
    let aktiv = true;
    api
      .bei((anfrage) => void antworte(api, anfrage))
      .then(
        (f) => (aktiv ? (aus = f) : f()),
        // Without the shell (tests, browser preview) nobody asks.
        () => {},
      );
    return () => {
      aktiv = false;
      aus?.();
    };
  }, [api]);
}
