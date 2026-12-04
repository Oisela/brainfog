import { leseKontext } from "../feedback/kontext";
import type { BuehnenBefehl, BuehnenZustand } from "./api";
import { appletStand } from "./live";
import type { BrettSicht } from "../../../typen/BrettSicht";

// The open PDF of a view and the one of the tutor window, set by `PdfFenster`; apart, because beside
// the window (BUEHNE-10) both are on screen. The view and the lesson come from the feedback
// context, which the shell and the lesson player already keep current.
let pdfAnsicht: BuehnenZustand["pdf"] = null;
let pdfFenster: BuehnenZustand["pdf"] = null;
let pdfLinks: BuehnenZustand["pdf"] = null;
// What the tutor window shows, a lesson included; set by `Buehne`. `null` while it is closed.
let buehne: BuehnenBefehl | null = null;
// What the left side shows in its place of the view (BUEHNE-10); `null` while it is not on screen.
let links: BuehnenBefehl | null = null;
// The board on the page "Tutor" (0.6), set by `TutorSeite`, or the tafel on the tab "Tafel" (0.8.11, B3),
// set by `TafelSeite`; `null` while neither is mounted.
let seite: BuehnenBefehl | null = null;
// Whether the window stands beside the view (BUEHNE-10); set by `Buehne`.
let geteilt = false;
// The newest command held back because the learner was busy; set by `Buehne`.
let wartet: BuehnenZustand["buehne_wartet"] = null;
let wartetLinks: BuehnenZustand["buehne_wartet"] = null;
// The lesson whose start page ("Wie willst du lernen?") is open; set by `StartWahl`. The player
// has not started it yet, so the feedback context does not know it.
let startseite: string | null = null;
// Whether the lesson player is on screen; set by `Spieler`. Without it the running lesson of the
// feedback context is not what the learner sees (list, start page, another view's leftovers).
let spieler = false;
// How far each open board is played (B6), by board ID; set by `BrettAbspielen`.
const bretter = new Map<string, BrettSicht>();
const kisten = new Map<string, NonNullable<BrettSicht["kisten"]>>();

/** `imFenster`: `true` for the window (on the right), `"links"` for the left side of it. */
export function meldePdf(stelle: BuehnenZustand["pdf"], imFenster: boolean | "links" = false): void {
  if (imFenster === "links") pdfLinks = stelle;
  else if (imFenster) pdfFenster = stelle;
  else pdfAnsicht = stelle;
}

export function meldeBuehne(gezeigt: BuehnenBefehl | null, linksSeite = false): void {
  if (linksSeite) links = gezeigt;
  else buehne = gezeigt;
}

export function meldeSeite(brett: BuehnenBefehl | null): void {
  seite = brett;
}

/** The page's board if it is on screen: no window over it and no left side in its place. */
const seiteDa = () => ((!buehne || geteilt) && !links ? seite : null);

export function meldeGeteilt(an: boolean): void {
  geteilt = an;
}

export function meldeWartet(w: BuehnenZustand["buehne_wartet"], linksSeite = false): void {
  if (linksSeite) wartetLinks = w;
  else wartet = w;
}

/** A PDF command with the page the learner turned to, not the one the command opened at. */
function geblaettert(b: BuehnenBefehl | null, pdf: BuehnenZustand["pdf"]): BuehnenBefehl | null {
  return b?.art === "pdf" && pdf?.datei === b.datei ? { ...b, seite: pdf.seite } : b;
}

export function meldeStartseite(lektion: string | null): void {
  startseite = lektion;
}

export function meldeSpieler(an: boolean): void {
  spieler = an;
}

/** The step a board is shown at; `null` for the board `id` once it is gone. */
export function meldeBrett(id: string, sicht: BrettSicht | null): void {
  if (sicht) bretter.set(id, sicht);
  else bretter.delete(id);
}

/** Where the surface shows the tiles of a board (0.6, R4), set by `BrettFlaeche`; `null` once it is gone. */
export function meldeKisten(id: string, k: BrettSicht["kisten"] | null): void {
  if (k) kisten.set(id, k);
  else kisten.delete(id);
}

/** The step of the board a side shows, if it shows one, with where its tiles are shown. */
const brettVon = (b: BuehnenBefehl | null): BrettSicht | null => {
  const sicht = b?.art === "brett" ? bretter.get(b.brett) : undefined;
  const k = sicht && kisten.get(sicht.id);
  return sicht ? (k ? { ...sicht, kisten: k } : sicht) : null;
};

/** The board on screen and the step he sees it up to (B7), for what he asks the tutor; the window's first. */
export const gezeigtesBrett = (): BrettSicht | null => brettVon(buehne) ?? brettVon(links) ?? brettVon(seiteDa());

export function appZustand(): BuehnenZustand {
  const k = leseKontext();
  // With the tutor window open only what it shows counts, not the view hidden under it; beside
  // the window the view is on screen too, unless the left side covers it.
  const ansichtDa = (!buehne || geteilt) && !links;
  const sichtbar = (art: BuehnenBefehl["art"]) => ansichtDa || buehne?.art === art;
  // The board of the page "Tutor" is reported like one in the window, so the core sees it is shown.
  const vorn = buehne ?? seiteDa();
  // A PDF in the window is the one he reads; otherwise the view's, if it is on screen.
  const pdf = buehne?.art === "pdf" ? pdfFenster : ansichtDa ? pdfAnsicht : null;
  return {
    // "tutor" is the tutor window only; the app's tutor page (also `tutor` inside the app)
    // reports a name of its own, so `wo_bin_ich` cannot mistake one for the other.
    ansicht: buehne || links ? "tutor" : k.ansicht === "tutor" ? "tutor-seite" : k.ansicht,
    pdf,
    // The page in front wins over a lesson still running in the background.
    lektion: !sichtbar("lektion")
      ? null
      : startseite
        ? { id: startseite, schritt: null }
        : spieler && k.lektion
          ? { id: k.lektion, schritt: k.schritt }
          : null,
    // A lesson is in `lektion`. The page the learner turned to, not the one the command opened at.
    buehne: vorn?.art === "lektion" ? null : geblaettert(vorn, pdfFenster),
    buehne_wartet: wartet,
    // Whichever applet is on screen, in the window or in a view (BUEHNE-8), apart from the left side.
    applet: appletStand(),
    split: geteilt,
    links:
      links || wartetLinks
        ? { buehne: geblaettert(links, pdfLinks), pdf: links ? pdfLinks : null, applet: links ? appletStand(true) : null, buehne_wartet: wartetLinks, brett: brettVon(links) }
        : null,
    brett: brettVon(vorn),
    t: null,
  };
}
