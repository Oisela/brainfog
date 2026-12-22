import type { PdfAusschnitt } from "../ansichten/PdfFenster";
import { appZustand, gezeigtesBrett } from "../buehne/zustand";
import { begleitBrett } from "../brett/api";
import { lektionFenster } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { sendeAnTutor } from "./anfrage";
import { oeffneGespeichertesBrett } from "./einstieg";
import type { BegleitKontext, BildAnhang } from "./frei/api";
import { tutorFund } from "./frei/tutorFund";
import type { Datei } from "../../../typen/Datei";

// Learning beside a PDF or a note (0.9, WBB3): the companion board of a file and the questions
// about a place in it. The rules of the tutor beside an open file are checked in the core
// (`bretter::begleit`); here he only gets told what lies open and which place is meant.

/** A file to go through: a PDF by its path, a note by its entry in a Datei-Vault. */
export interface BegleitDatei {
  pfad: string;
  kennung?: string;
  cortex?: string | null;
  /** A note is read from its Datei-Vault, so it needs both. */
  notiz?: { vault: string; datei: Datei };
  seite?: number;
}

export const istNotiz = (pfad: string) => /\.md$/i.test(pfad);
const nameVon = (pfad: string) => pfad.split("/").at(-1)!;

function zeigeDatei(d: BegleitDatei) {
  if (d.notiz) pdfLeiste.zeigeNotiz(d.notiz);
  else pdfLeiste.zeige(d.pfad, d.seite ?? 1, "ich", undefined, { kennung: d.kennung, cortex: d.cortex ?? undefined });
}

/**
 * Opens the one companion board of this file with the file beside it. The core finds the board or
 * makes it and never clears it, so every way in leads to the same place. Rejects with what the
 * core says (an exam kept back, a file that is gone).
 */
export async function oeffneBegleitBoard(d: BegleitDatei, geheZu?: () => void): Promise<void> {
  const kopf = await begleitBrett(d.kennung ?? d.pfad);
  if (tutorBrett.zustand()?.brett !== kopf.id) {
    // The board first: switching to another one closes the PDF that belonged to the last.
    await oeffneGespeichertesBrett({ id: kopf.id, titel: kopf.titel, cortex: kopf.cortex ?? null }, geheZu);
    if (tutorBrett.zustand()?.brett !== kopf.id) return;
  } else {
    geheZu?.();
  }
  const z = pdfLeiste.zustand();
  const liegtSchon = z.offen && !z.waehlen && (d.notiz ? z.notiz?.datei.kennung === d.notiz.datei.kennung : !z.notiz && z.pdf?.datei === d.pfad);
  if (!liegtSchon) zeigeDatei(d);
}

/** What is open beside the board and which place he means, for the context of his question. */
export function begleitKontext(): BegleitKontext | undefined {
  const z = pdfLeiste.zustand();
  if (!pdfLeiste.da() || !z.offen || z.waehlen || z.fehlt) return undefined;
  const st = z.stelle;
  if (z.notiz) {
    return { datei: z.notiz.datei.pfad, kennung: z.notiz.datei.kennung, ...(st && { text: st.text || undefined, abschnitt: st.abschnitt }) };
  }
  if (!z.pdf) return undefined;
  const gelesen = appZustand().pdf;
  const seite = gelesen?.datei === z.pdf.datei ? gelesen.seite : z.pdf.seite;
  // He turned the page: the place marked before is no longer what he means.
  const hier = st && st.seite === seite ? st : null;
  return { datei: z.pdf.datei, kennung: z.pdf.kennung, seite, ...(hier && { text: hier.text || undefined, bereich: hier.bereich }) };
}

/** A place he marked: in a PDF with its rectangle, in a note with the heading above it. */
export type FrageStelle = Partial<Pick<PdfAusschnitt, "seite" | "bereich">> & {
  text: string;
  abschnitt?: string;
  /** The cut-out as a picture, for a place without a text layer. */
  bild?: BildAnhang;
};

const MAX_ZITAT = 600;

function woSteht(st: FrageStelle): string {
  if (st.seite) return `auf Seite ${st.seite}`;
  return st.abschnitt ? `im Abschnitt „${st.abschnitt}“` : "in der Notiz";
}

/** The question as it stands in the chat; the exact place goes along in the context. */
export function frageText(st: FrageStelle, zusatz = ""): string {
  const zitat = [...st.text].length > MAX_ZITAT ? `${[...st.text].slice(0, MAX_ZITAT).join("")} …` : st.text;
  const kopf = zusatz.trim() || `Erklär mir diese Stelle ${woSteht(st)}.`;
  return zitat ? `${kopf}\n\n„${zitat}“` : kopf;
}

/** The board just opened is drawn a moment later; asked before that, the tutor would start another one. */
async function wartetAufsBrett(ms = 3000): Promise<void> {
  const bis = Date.now() + ms;
  while (gezeigtesBrett()?.id !== tutorBrett.zustand()?.brett && Date.now() < bis) await new Promise((r) => setTimeout(r, 50));
}

/** "Frag zu dieser Stelle": asks the tutor at once; the file stays open and the place framed. */
export async function fragZurStelle(st: FrageStelle, zusatz?: string): Promise<void> {
  const vorher = pdfLeiste.zustand();
  const datei = vorher.notiz?.datei.pfad ?? vorher.pdf?.datei;
  if (!datei) return;
  // Without a board there is nowhere to put the answer: the companion board of this file it is.
  if (!tutorBrett.zustand()) {
    try {
      await oeffneBegleitBoard(
        vorher.notiz
          ? { pfad: datei, kennung: vorher.notiz.datei.kennung, cortex: vorher.notiz.datei.cortex, notiz: vorher.notiz }
          : { pfad: datei, kennung: vorher.pdf?.kennung, cortex: vorher.pdf?.cortex, seite: st.seite },
      );
      await wartetAufsBrett();
    } catch (e) {
      pdfLeiste.zeigeFehler(String(e));
      return;
    }
  }
  pdfLeiste.merkeStelle({ text: st.text, seite: st.seite, bereich: st.bereich, abschnitt: st.abschnitt });
  if (!sendeAnTutor({ aktion: "weiter", text: frageText(st, zusatz), bild: st.bild })) {
    pdfLeiste.zeigeFehler("Der Tutor hört hier gerade nicht zu.");
    return;
  }
  const wo = st.seite ? `Seite ${st.seite}` : st.abschnitt;
  tutorFund.zeigeFund(
    "Stelle gelesen",
    [
      {
        id: "datei",
        kurz: istNotiz(datei) ? "Notiz erkannt" : "PDF erkannt",
        detail: [nameVon(datei), wo].filter(Boolean).join(" · "),
      },
      st.text
        ? { id: "stelle", kurz: "Markierte Stelle", detail: `„${[...st.text].slice(0, 120).join("")}${[...st.text].length > 120 ? " …" : ""}“` }
        : { id: "stelle", kurz: "Bild-Ausschnitt", detail: "Bild-Ausschnitt gelesen (kein Textlayer)" },
    ],
    { autoKompakt: true },
  );
}

/** "Daraus richtige Lektion machen": the lesson window with this file ticked and the place as the wish. */
export function lektionAusStelle(st: FrageStelle): void {
  const z = pdfLeiste.zustand();
  const datei = z.notiz?.datei.pfad ?? z.pdf?.datei;
  if (!datei) return;
  const kurz = st.text ? `: ${[...st.text].slice(0, 120).join("")}` : "";
  const wo = st.seite ? `Seite ${st.seite}` : st.abschnitt ? `Abschnitt „${st.abschnitt}“` : "";
  lektionFenster.oeffne({
    datei: z.notiz?.datei.kennung ?? z.pdf?.kennung,
    cortex: z.notiz?.datei.cortex ?? z.pdf?.cortex ?? null,
    was: `${nameVon(datei)}${wo ? `, ${wo}` : ""}${kurz}`,
  });
}
