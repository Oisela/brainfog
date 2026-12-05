import { lies, schreib } from "../einstellungen/speicher";
import { explorerApi } from "../explorer/api";
import { protokolliere, whiteboardsListe } from "./api";
import { tutorBrett } from "./seite";
// The PDF beside the whiteboard (0.6, A8): a fixed sidebar of the page "Tutor". Kept outside the
// page like its board (`seite.ts`), so the stage and a cut-out tile can open it at a page.
/** The side it stands on, and the PDF it showed last; both stay over a restart. */
export const RAND_KEY = "lern.pdfLeisteRand";
export const ZULETZT_KEY = "lern.pdfLeisteZuletzt";
/** A place dragged from the PDF onto the board, sent to the board's plane; it answers with the tile it laid. */
export const PDF_ABWURF = "lern:pdf-ausschnitt";
function zuletzt() {
    try {
        const z = JSON.parse(lies(ZULETZT_KEY) ?? "null");
        if (typeof z?.datei !== "string" || !Number.isInteger(z.seite) || z.seite <= 0)
            return null;
        const fest = (w) => (typeof w === "string" && w ? w : undefined);
        return { datei: z.datei, seite: z.seite, nr: 0, kennung: fest(z.kennung), cortex: fest(z.cortex) };
    }
    catch {
        return null;
    }
}
const lade = () => ({ pdf: zuletzt(), notiz: null, offen: false, rand: lies(RAND_KEY) === "links" ? "links" : "rechts", fehler: null });
let jetzt = lade();
// Whether the sidebar is on screen (the page "Tutor" is mounted); elsewhere a PDF opens as before.
let da = false;
let nr = 0;
const lauscher = new Set();
function setze(neu) {
    jetzt = { ...jetzt, ...neu };
    for (const l of lauscher)
        l();
}
/**
 * One `wb_pdf_…` line about this PDF: `datei` where it has a fixed ID, else `quelle`; with the board
 * beside it and its cortex, without a board the cortex of the file (docs/format/whiteboard.md).
 */
function schreibe(pdf, ereignis) {
    const brett = tutorBrett.zustand()?.brett;
    const cortex = brett
        ? whiteboardsListe().then((l) => l.find((w) => w.id === brett)?.cortex, () => undefined)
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
let neben = null;
tutorBrett.abonniere(() => {
    const brett = tutorBrett.zustand()?.brett ?? null;
    if (!brett)
        return;
    if (neben && brett !== neben && jetzt.offen)
        setze({ offen: false });
    neben = brett;
});
export const pdfLeiste = {
    zustand: () => jetzt,
    abonniere(l) {
        lauscher.add(l);
        return () => {
            lauscher.delete(l);
        };
    },
    da: () => da,
    melde(an) {
        da = an;
    },
    /**
     * Opens the sidebar with this PDF at this page; `wer` showed it (`null`: silent UI sync, no log).
     * `fest` is its fixed ID and cortex, where the caller knows them; the same PDF shown again by its path alone keeps them.
     */
    zeige(datei, seite, wer, markiere, fest) {
        const { kennung, cortex } = fest ?? (jetzt.pdf?.datei === datei ? jetzt.pdf : {});
        const pdf = { datei, seite, kennung, cortex };
        if (wer) {
            if (!jetzt.offen || jetzt.pdf?.datei !== datei)
                schreibe(pdf, { art: "wb_pdf_geoeffnet" });
            schreibe(pdf, { art: "wb_pdf_seite", seite, wer });
        }
        schreib(ZULETZT_KEY, JSON.stringify(pdf));
        setze({ pdf: { ...pdf, nr: ++nr, markiere }, notiz: null, offen: true, fehler: null });
    },
    /** Opens the sidebar with a Markdown note, optionally framing a section (0.7, Z3-A, point 4). */
    zeigeNotiz(eintrag, abschnitt) {
        setze({ notiz: { ...eintrag, abschnitt, nr: ++nr }, offen: true, fehler: null });
    },
    /** The tab at the edge: the PDF shown last comes back. */
    oeffne() {
        if (jetzt.pdf)
            schreibe(jetzt.pdf, { art: "wb_pdf_geoeffnet" });
        setze({ notiz: null, offen: true, fehler: null });
    },
    schliesse: () => setze({ offen: false, notiz: null }),
    wechsle() {
        const rand = jetzt.rand === "rechts" ? "links" : "rechts";
        schreib(RAND_KEY, rand);
        setze({ rand });
    },
    /** He dragged a place of the open PDF onto the board and it became tile `kachel`. */
    gezogen(seite, kachel) {
        if (jetzt.pdf)
            schreibe(jetzt.pdf, { art: "wb_pdf_ausschnitt", seite, kachel });
    },
    /** For tests only: as after a restart. */
    leere() {
        da = false;
        neben = null;
        jetzt = lade();
        for (const l of lauscher)
            l();
    },
};
/**
 * Follows a block's `quelle` on the right sidebar (0.7, Z3-A, point 4): jumps to the PDF page and
 * frames its section when the sidebar is closed, on another page or unframed, and opens a Markdown
 * note framed when the source is a note.
 */
export async function zeigeBlockQuelle(quelle) {
    if (!pdfLeiste.da() || (!quelle.datei && !quelle.pdf))
        return;
    const stehtSchon = (pfad, seite, kennung) => {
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
        if (!d)
            continue;
        if (/\.pdf$/i.test(d.pfad)) {
            const seite = quelle.seite ?? 1;
            if (!stehtSchon(d.pfad, seite, d.kennung)) {
                pdfLeiste.zeige(d.pfad, seite, null, quelle.abschnitt ? { text: quelle.abschnitt } : undefined, {
                    kennung: d.kennung,
                    cortex: d.cortex ?? undefined,
                });
            }
        }
        else if (/\.md$/i.test(d.pfad)) {
            pdfLeiste.zeigeNotiz({ vault: v.id, datei: d }, quelle.abschnitt);
        }
        return;
    }
}
