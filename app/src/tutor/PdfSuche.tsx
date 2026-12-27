import { useEffect, useRef, useState } from "react";
import { whiteboardsListe } from "../brett/api";
import { DATEIEN_GEAENDERT, explorerApi, type Baum } from "../explorer/api";
import { registriereAuswahlAktionen } from "../feedback/auswahl-aktionen";
import { enthaelt, normalisiere } from "../lernen/liste";
import { Markdown } from "../markdown/Markdown";
import { fragZurStelle, lektionAusStelle, type FrageStelle } from "./begleit";
import { DateiBaum, waehleDateien, type SuchDatei } from "./DateiBaum";
import type { Datei } from "../../../typen/Datei";
import type { DateiVault } from "../../../typen/DateiVault";
import type { Whiteboard } from "../../../typen/Whiteboard";

export interface PdfSucheApi {
  vaults?: () => Promise<DateiVault[]>;
  baum?: (vault: string) => Promise<Pick<Baum, "dateien">>;
  whiteboards?: () => Promise<Whiteboard[]>;
  textLesen?: (vault: string, kennung: string) => Promise<string>;
}

/** The list last read, per board: shown at once on the next opening while it is read again (3051). */
let zuletzt = new WeakMap<object, { brett: string | null; cortex?: string; alle: SuchDatei[] }>();
if (typeof window !== "undefined") {
  window.addEventListener(DATEIEN_GEAENDERT, () => {
    zuletzt = new WeakMap();
  });
}

/** The picker of the sidebar: reads the file lists once per open and hands them to [`DateiBaum`]. */
export function PdfSuche({
  brett,
  gleich,
  onWaehle,
  vaults = explorerApi.vaults,
  baum = explorerApi.baum,
  whiteboards = whiteboardsListe,
}: {
  brett: string | null;
  gleich: boolean;
  onWaehle: (eintrag: SuchDatei) => void;
  vaults?: () => Promise<DateiVault[]>;
  baum?: (vault: string) => Promise<Pick<Baum, "dateien">>;
  whiteboards?: () => Promise<Whiteboard[]>;
}) {
  const [gemerkt] = useState(() => {
    const z = zuletzt.get(baum);
    return z?.brett === brett ? z : undefined;
  });
  const [alle, setAlle] = useState<SuchDatei[] | null>(gemerkt?.alle ?? null);
  const [cortex, setCortex] = useState(gemerkt?.cortex);
  const [fehler, setFehler] = useState<string | null>(null);
  const hatListeRef = useRef(gemerkt !== undefined);
  const apiRef = useRef({ vaults, baum, whiteboards, onWaehle });
  apiRef.current = { vaults, baum, whiteboards, onWaehle };

  useEffect(() => {
    let aus = false;
    let lauf = 0;
    let erstesFertig = false;
    const lade = (autoWaehle: boolean) => {
      const nr = ++lauf;
      (async () => {
        const c = brett ? (await apiRef.current.whiteboards()).find((w) => w.id === brett)?.cortex || undefined : undefined;
        const vs = (await apiRef.current.vaults()).filter((v) => v.pfad);
        const baeume = await Promise.all(vs.map(async (v) => ({ vault: v.id, dateien: (await apiRef.current.baum(v.id)).dateien })));
        const geladen = baeume.flatMap((b) => b.dateien.map((datei) => ({ vault: b.vault, datei })));
        if (aus || nr !== lauf) return;
        erstesFertig = true;
        // Point 10: from the tab with a single PDF there is nothing to choose, it opens at once.
        const pdfs = waehleDateien(geladen, "", c).filter((e) => /\.pdf$/i.test(e.datei.pfad));
        if (autoWaehle && pdfs.length === 1) {
          apiRef.current.onWaehle(pdfs[0]);
          return;
        }
        zuletzt.set(apiRef.current.baum, { brett, cortex: c, alle: geladen });
        hatListeRef.current = true;
        setCortex(c);
        setAlle(geladen);
        setFehler(null);
      })().catch((e) => {
        if (aus || nr !== lauf) return;
        if (!hatListeRef.current) setFehler(String(e));
      });
    };
    lade(gleich);
    const beiAenderung = () => lade(gleich && !erstesFertig);
    window.addEventListener(DATEIEN_GEAENDERT, beiAenderung);
    return () => {
      aus = true;
      window.removeEventListener(DATEIEN_GEAENDERT, beiAenderung);
    };
  }, [brett]);

  return <DateiBaum alle={alle} cortex={cortex} fehler={fehler} onWaehle={onWaehle} />;
}

/** Strips a leading YAML frontmatter block (`--- ... ---`) so notes in the sidebar show only their content (0.7, Z4-A). */
export function ohneFrontmatter(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").trimStart();
}

/** Lower case with umlauts as digraphs: "Zählen" equals "Zaehlen" but not "Zahlen". "ß" stays, "Maße" is not "Masse". */
function ausgeschrieben(text: string): string {
  return text.normalize("NFD").toLowerCase().replace(/([aou])\u0308/g, "$1e");
}

/**
 * How a title word may stand in the text, strictest first; a looser one only decides between places equal so far.
 * `enthaelt` alone takes "Kräfte" for "Kraft", digraphs alone take "Prüfen" for `pruefe`.
 */
const STUFEN: ((text: string, wort: string) => boolean)[] = [
  (t, w) => t.normalize("NFC").toLowerCase().includes(w.toLowerCase()),
  (t, w) => ausgeschrieben(t).includes(ausgeschrieben(w)),
  (t, w) => enthaelt(normalisiere(t), normalisiere(w)),
];

/** Read-only Markdown note shown in the Tutor sidebar instead of the PDF, framing `abschnitt` if given. */
export function PdfNotiz({
  vault,
  datei,
  abschnitt,
  textLesen = explorerApi.textLesen,
}: {
  vault: string;
  datei: Datei;
  abschnitt?: string;
  textLesen?: (vault: string, kennung: string) => Promise<string>;
}) {
  const [text, setText] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const kasten = useRef<HTMLDivElement>(null);
  const lesenRef = useRef(textLesen);
  lesenRef.current = textLesen;

  useEffect(() => {
    let lebt = true;
    setText(null);
    setFehler(null);
    lesenRef.current(vault, datei.kennung).then(
      (t) => lebt && setText(t),
      () => lebt && setFehler("Die Notiz konnte nicht gelesen werden."),
    );
    return () => {
      lebt = false;
    };
  }, [vault, datei.kennung]);

  useEffect(() => {
    const el = kasten.current;
    if (!el || text === null) return;
    el.querySelectorAll(".wb-notiz-marke").forEach((n) => n.classList.remove("wb-notiz-marke"));
    const ziel = abschnitt?.trim();
    if (!ziel) return;
    const woerter = ziel.normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
    if (!woerter.length) return;
    let beste: Element | null = null;
    let punkte = 0;
    for (const n of el.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li")) {
      const t = n.textContent ?? "";
      const treffer = STUFEN.reduce((p, steht) => p * (woerter.length + 1) + woerter.filter((w) => steht(t, w)).length, 0);
      if (treffer > punkte) {
        punkte = treffer;
        beste = n;
      }
    }
    if (beste) {
      beste.classList.add("wb-notiz-marke");
      beste.scrollIntoView?.({ block: "center" });
    }
  }, [text, abschnitt]);

  // "Frag zu diesem Abschnitt" at a marked text, with the heading above it as the place.
  useEffect(() => {
    const el = kasten.current;
    if (!el || text === null) return;
    const lies = (): FrageStelle | null => {
      const sel = document.getSelection();
      const markiert = sel?.toString().replace(/\s+/g, " ").trim();
      if (!sel?.anchorNode || !markiert || !el.contains(sel.anchorNode)) return null;
      const anfang = sel.getRangeAt(0).startContainer;
      const davor = [...el.querySelectorAll("h1, h2, h3, h4, h5, h6")].filter(
        (h) => h.contains(anfang) || h.compareDocumentPosition(anfang) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      return { text: markiert, abschnitt: davor.at(-1)?.textContent?.trim() || undefined };
    };
    // Typing the question into the strip takes the selection away; the last one is what he means.
    let letzte: FrageStelle | null = null;
    const merke = () => {
      letzte = lies() ?? letzte;
    };
    document.addEventListener("selectionchange", merke);
    const stelle = () => lies() ?? letzte;
    const ab = registriereAuswahlAktionen(el, {
      tutor: {
        name: "Frag zu diesem Abschnitt",
        frage: (zusatz) => {
          const st = stelle();
          if (st) void fragZurStelle(st, zusatz);
        },
        lektion: () => {
          const st = stelle();
          if (st) lektionAusStelle(st);
        },
      },
    });
    return () => {
      ab();
      document.removeEventListener("selectionchange", merke);
    };
  }, [text]);

  if (fehler) {
    return (
      <p className="fehler" role="alert">
        {fehler}
      </p>
    );
  }
  if (text === null) return <p className="gedaempft">Notiz wird geladen …</p>;
  return (
    <div ref={kasten} className="wb-pdf-notiz">
      <Markdown text={ohneFrontmatter(text)} />
    </div>
  );
}
