import { lies, schreib } from "../einstellungen/speicher";
import { protokolliere, quelleOrt, whiteboardsListe, type BrettEreignis } from "./api";
import { tutorBrett } from "./seite";
import type { Datei } from "../../../typen/Datei";
import type { Bereich } from "../../../typen/PdfBereich";
import type { Markierung } from "../../../typen/PdfMarkierung";
import type { Quelle } from "../../../typen/Quelle";

// The PDF beside the whiteboard (0.6, A8): a fixed sidebar of the page "Tutor". Kept outside the
// page like its board (`seite.ts`), so the stage and a cut-out tile can open it at a page.

/** The side it stands on, and the PDF it showed last; both stay over a restart. */
export const RAND_KEY = "lern.pdfLeisteRand";
export const ZULETZT_KEY = "lern.pdfLeisteZuletzt";

/** `nr` makes the same page twice a new jump (`PdfSprung`). */
export interface LeistenPdf {
  datei: string;
  seite: number;
  nr: number;
  markiere?: Markierung;
  /** The file's fixed ID and its cortex, where he chose it from his Dateien; the log then names `datei`, not `quelle`. */
  kennung?: string;
  cortex?: string;
}

export interface LeistenNotiz {
  vault: string;
  datei: Datei;
  abschnitt?: string;
  nr: number;
}

export interface LeistenStelle {
  text: string;
  seite?: number;
  bereich?: Bereich;
  abschnitt?: string;
}

export interface LeistenZustand {
  pdf: LeistenPdf | null;
  notiz?: LeistenNotiz | null;
  offen: boolean;
  /** The file picker lies over what is open ("Anderes PDF"); Esc brings the open file back. */
  waehlen: boolean;
  /** The place he asked about last; it goes with his next questions while he stays on that page. */
  stelle: LeistenStelle | null;
  /** The file a formula names is gone: the picker then assigns it anew (WBB3). */
  fehlt: { quelle: Quelle; name: string } | null;
  rand: "rechts" | "links";
  /** A line of the log that could not be written. */
  fehler: string | null;
}

/** A place dragged from the PDF onto the board, sent to the board's plane; it answers with the tile it laid. */
export const PDF_ABWURF = "lern:pdf-ausschnitt";
export interface PdfAbwurf {
  quelle: string;
  seite: number;
  bereich: Bereich;
  text: string;
  /** Height of the page per width, for the shape of the tile. */
  format: number;
  /** Where he let go, in client pixels. */
  x: number;
  y: number;
  gelegt: (kachel: string) => void;
}

function zuletzt(): LeistenPdf | null {
  try {
    const z = JSON.parse(lies(ZULETZT_KEY) ?? "null");
    if (typeof z?.datei !== "string" || !Number.isInteger(z.seite) || z.seite <= 0) return null;
    const fest = (w: unknown) => (typeof w === "string" && w ? w : undefined);
    return { datei: z.datei, seite: z.seite, nr: 0, kennung: fest(z.kennung), cortex: fest(z.cortex) };
  } catch {
    return null;
  }
}

const lade = (): LeistenZustand => ({ pdf: zuletzt(), notiz: null, offen: false, waehlen: false, stelle: null, fehlt: null, rand: lies(RAND_KEY) === "links" ? "links" : "rechts", fehler: null });

let jetzt = lade();
// Whether the sidebar is on screen (the page "Tutor" is mounted); elsewhere a PDF opens as before.
let da = false;
let nr = 0;
const lauscher = new Set<() => void>();
/** Another file or none: nothing of the last one stays marked, missing or half chosen. */
const RUHIG = { waehlen: false, stelle: null, fehlt: null, fehler: null } as const;
function setze(neu: Partial<LeistenZustand>) {
  jetzt = { ...jetzt, ...neu };
  for (const l of lauscher) l();
}

/**
 * One `wb_pdf_…` line about this PDF: `datei` where it has a fixed ID, else `quelle`; with the board
 * beside it and its cortex, without a board the cortex of the file (docs/format/whiteboard.md).
 */
function schreibe(pdf: Pick<LeistenPdf, "datei" | "kennung" | "cortex">, ereignis: BrettEreignis) {
  const brett = tutorBrett.zustand()?.brett;
  const cortex = brett
    ? whiteboardsListe().then(
        (l) => l.find((w) => w.id === brett)?.cortex,
        () => undefined,
      )
    : Promise.resolve(undefined);
  cortex
    .then((c) => {
      const wo = pdf.kennung ? { datei: pdf.kennung } : { quelle: pdf.datei };
      const co = c ?? pdf.cortex;
      return protokolliere({ ...ereignis, ...wo, ...(brett ? { brett } : {}), ...(co ? { cortex: co } : {}) });
    })
    .catch((e) => setze({ fehler: String(e) }));
}

// A PDF belongs to the board it was opened beside (test Z2: after a lesson the old script stayed
// open on another board). Opened on the empty page, it stays for the board his question makes.
let neben: string | null = null;
tutorBrett.abonniere(() => {
  const brett = tutorBrett.zustand()?.brett ?? null;
  if (!brett) return;
  if (neben && brett !== neben && jetzt.offen) setze({ offen: false });
  neben = brett;
});

export const pdfLeiste = {
  zustand: (): LeistenZustand => jetzt,
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },
  da: () => da,
  melde(an: boolean) {
    da = an;
  },
  /**
   * Opens the sidebar with this PDF at this page; `wer` showed it (`null`: silent UI sync, no log).
   * `fest` is its fixed ID and cortex, where the caller knows them; the same PDF shown again by its path alone keeps them.
   */
  zeige(datei: string, seite: number, wer: "ich" | "tutor" | null, markiere?: Markierung, fest?: { kennung?: string; cortex?: string }) {
    const { kennung, cortex } = fest ?? (jetzt.pdf?.datei === datei ? jetzt.pdf : {});
    const pdf = { datei, seite, kennung, cortex };
    if (wer) {
      if (!jetzt.offen || jetzt.pdf?.datei !== datei) schreibe(pdf, { art: "wb_pdf_geoeffnet" });
      schreibe(pdf, { art: "wb_pdf_seite", seite, wer });
    }
    schreib(ZULETZT_KEY, JSON.stringify(pdf));
    // Another page of the same file, or a frame the tutor draws in it: the place he asked about stays his.
    const stelle = jetzt.pdf?.datei === datei && !jetzt.notiz ? jetzt.stelle : null;
    setze({ ...RUHIG, stelle, pdf: { ...pdf, nr: ++nr, markiere }, notiz: null, offen: true });
  },
  /** Remembers a PDF place without opening the sidebar (LV2023: lessons never auto-open the PDF). */
  merke(datei: string, seite: number, markiere?: Markierung, fest?: { kennung?: string; cortex?: string }) {
    const { kennung, cortex } = fest ?? (jetzt.pdf?.datei === datei ? jetzt.pdf : {});
    const pdf = { datei, seite, kennung, cortex };
    schreib(ZULETZT_KEY, JSON.stringify(pdf));
    setze({ pdf: { ...pdf, nr: ++nr, markiere }, notiz: null, fehler: null });
  },
  /** Opens the sidebar with a Markdown note, optionally framing a section (0.7, Z3-A, point 4). */
  zeigeNotiz(eintrag: { vault: string; datei: Datei }, abschnitt?: string) {
    setze({ ...RUHIG, notiz: { ...eintrag, abschnitt, nr: ++nr }, offen: true });
  },
  /** The tab at the edge: the PDF shown last comes back. */
  oeffne() {
    if (jetzt.pdf) schreibe(jetzt.pdf, { art: "wb_pdf_geoeffnet" });
    setze({ ...RUHIG, notiz: null, offen: true });
  },
  /** Opens the PDF/MD picker over what is open; the open file, its page and what he drew stay. */
  oeffnePicker: () => setze({ waehlen: true, offen: true, fehler: null }),
  /** Back from the picker to the open file. */
  schliessePicker: () => setze({ waehlen: false }),
  schliesse: () => setze({ ...RUHIG, offen: false, notiz: null }),
  /** He asked about this place: it stays framed, and his next questions there go along with it. */
  merkeStelle(stelle: LeistenStelle) {
    const { pdf, notiz } = jetzt;
    const rahmen = !notiz && pdf && stelle.seite && stelle.bereich ? { pdf: { ...pdf, seite: stelle.seite, nr: ++nr, markiere: { bereich: stelle.bereich } } } : {};
    setze({ stelle, ...rahmen });
  },
  zeigeFehler: (fehler: string) => setze({ fehler }),
  /** The file `quelle` names is gone: says so in the sidebar and offers to assign it anew. */
  zeigeFehlt: (quelle: Quelle, name: string) => setze({ ...RUHIG, fehlt: { quelle, name }, offen: true }),
  wechsle() {
    const rand = jetzt.rand === "rechts" ? "links" : "rechts";
    schreib(RAND_KEY, rand);
    setze({ rand });
  },
  /** He dragged a place of the open PDF onto the board and it became tile `kachel`. */
  gezogen(seite: number, kachel: string) {
    if (jetzt.pdf) schreibe(jetzt.pdf, { art: "wb_pdf_ausschnitt", seite, kachel });
  },
  /** For tests only: as after a restart. */
  leere() {
    da = false;
    neben = null;
    jetzt = lade();
    for (const l of lauscher) l();
  },
};

/**
 * Follows a `quelle` to its place on the sidebar (0.7, Z3-A, point 4): jumps to the PDF page and
 * frames the exact rectangle, else the section, or opens the note framed. `geklickt`: he asked for
 * it himself, so a file that is gone says so; a block that only plays along stays quiet.
 */
export async function zeigeBlockQuelle(quelle: Quelle, geklickt = false): Promise<void> {
  const datei = quelle.datei ?? quelle.pdf;
  if (!pdfLeiste.da() || !datei) return;
  const ort = await quelleOrt(datei).catch(() => null);
  if (!ort?.da) {
    if (geklickt) pdfLeiste.zeigeFehlt(quelle, (ort?.pfad || quelle.pdf || "").split("/").at(-1) ?? "");
    return;
  }
  const d = ort.datei;
  if (/\.md$/i.test(ort.pfad)) {
    if (ort.vault && d) pdfLeiste.zeigeNotiz({ vault: ort.vault, datei: d }, quelle.abschnitt);
    return;
  }
  const seite = quelle.seite ?? 1;
  const z = pdfLeiste.zustand();
  const gleich = !!z.pdf && (z.pdf.datei === ort.pfad || (!!d && z.pdf.kennung === d.kennung));
  // A finer mark on this page stays; an exact rectangle is as fine as it gets.
  if (!quelle.bereich && z.offen && !z.notiz && !z.waehlen && !z.fehlt && gleich && z.pdf?.seite === seite && z.pdf.markiere) return;
  const markiere = quelle.bereich ? { bereich: quelle.bereich } : quelle.abschnitt ? { text: quelle.abschnitt } : undefined;
  pdfLeiste.zeige(ort.pfad, seite, null, markiere, d ? { kennung: d.kennung, cortex: d.cortex ?? undefined } : undefined);
}
