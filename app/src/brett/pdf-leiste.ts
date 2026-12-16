import { lies, schreib } from "../einstellungen/speicher";
import { explorerApi } from "../explorer/api";
import { protokolliere, whiteboardsListe, type BrettEreignis } from "./api";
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

export interface LeistenZustand {
  pdf: LeistenPdf | null;
  notiz?: LeistenNotiz | null;
  offen: boolean;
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

const lade = (): LeistenZustand => ({ pdf: zuletzt(), notiz: null, offen: false, rand: lies(RAND_KEY) === "links" ? "links" : "rechts", fehler: null });

let jetzt = lade();
// Whether the sidebar is on screen (the page "Tutor" is mounted); elsewhere a PDF opens as before.
let da = false;
let nr = 0;
const lauscher = new Set<() => void>();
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
    setze({ pdf: { ...pdf, nr: ++nr, markiere }, notiz: null, offen: true, fehler: null });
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
    setze({ notiz: { ...eintrag, abschnitt, nr: ++nr }, offen: true, fehler: null });
  },
  /** The tab at the edge: the PDF shown last comes back. */
  oeffne() {
    if (jetzt.pdf) schreibe(jetzt.pdf, { art: "wb_pdf_geoeffnet" });
    setze({ notiz: null, offen: true, fehler: null });
  },
  /** Opens the explorer PDF/MD picker cleanly without touching `da` or reloading the last PDF. */
  oeffnePicker() {
    setze({ pdf: null, notiz: null, offen: true, fehler: null });
  },
  schliesse: () => setze({ offen: false, notiz: null }),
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
 * Follows a block's `quelle` on the right sidebar (0.7, Z3-A, point 4): jumps to the PDF page and
 * frames its section when the sidebar is closed, on another page or unframed, and opens a Markdown
 * note framed when the source is a note.
 */
export async function zeigeBlockQuelle(quelle: Quelle): Promise<void> {
  if (!pdfLeiste.da() || (!quelle.datei && !quelle.pdf)) return;
  const stehtSchon = (pfad: string, seite: number, kennung?: string) => {
    const z = pdfLeiste.zustand();
    return z.offen && !z.notiz && z.pdf?.seite === seite && !!z.pdf.markiere && (z.pdf.datei === pfad || (!!kennung && z.pdf.kennung === kennung));
  };
  if (quelle.pdf) {
    const seite = quelle.seite ?? 1;
    if (!stehtSchon(quelle.pdf, seite)) {
      pdfLeiste.zeige(quelle.pdf, seite, null, quelle.abschnitt ? { text: quelle.abschnitt } : undefined);
    }
    return;
  }
  const vaults = (await explorerApi.vaults().catch(() => [])).filter((v) => v.pfad);
  for (const v of vaults) {
    const baum = await explorerApi.baum(v.id).catch(() => null);
    const d = baum?.dateien.find((x) => x.kennung === quelle.datei && x.da);
    if (!d) continue;
    if (/\.pdf$/i.test(d.pfad)) {
      const seite = quelle.seite ?? 1;
      if (!stehtSchon(d.pfad, seite, d.kennung)) {
        pdfLeiste.zeige(d.pfad, seite, null, quelle.abschnitt ? { text: quelle.abschnitt } : undefined, {
          kennung: d.kennung,
          cortex: d.cortex ?? undefined,
        });
      }
    } else if (/\.md$/i.test(d.pfad)) {
      pdfLeiste.zeigeNotiz({ vault: v.id, datei: d }, quelle.abschnitt);
    }
    return;
  }
}
