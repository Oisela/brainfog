import { useEffect, useMemo, useRef, useState } from "react";
import { whiteboardsListe } from "../brett/api";
import { SymbolBild } from "../design/SymbolBild";
import { explorerApi, type Baum } from "../explorer/api";
import { Markdown } from "../markdown/Markdown";
import type { Datei } from "../../../typen/Datei";
import type { DateiVault } from "../../../typen/DateiVault";
import type { Whiteboard } from "../../../typen/Whiteboard";
import "./pdf-suche.css";

const MAX_TREFFER = 20;

export interface SuchDatei {
  vault: string;
  datei: Datei;
}

export interface PdfSucheApi {
  vaults?: () => Promise<DateiVault[]>;
  baum?: (vault: string) => Promise<Pick<Baum, "dateien">>;
  whiteboards?: () => Promise<Whiteboard[]>;
  textLesen?: (vault: string, kennung: string) => Promise<string>;
}

/**
 * Selects files for the sidebar: without search text, only present PDFs of the board's cortex (or
 * all PDFs if none match); with search text, present `.pdf` and `.md` files whose path contains
 * every typed word, own cortex first, capped at 20.
 */
export function waehleDateien(eintraege: readonly SuchDatei[], suche: string, cortex?: string | null): SuchDatei[] {
  const trim = suche.trim();
  if (!trim) {
    const pdfs = eintraege.filter((e) => e.datei.da && /\.pdf$/i.test(e.datei.pfad));
    if (!cortex) return pdfs;
    const eigene = pdfs.filter((e) => e.datei.cortex === cortex);
    return eigene.length ? eigene : pdfs;
  }
  const woerter = trim.toLocaleLowerCase("de").split(/\s+/);
  const treffer = eintraege.filter((e) => {
    if (!e.datei.da || !/\.(pdf|md)$/i.test(e.datei.pfad)) return false;
    const pfad = e.datei.pfad.toLocaleLowerCase("de");
    return woerter.every((w) => pfad.includes(w));
  });
  if (!cortex) return treffer.slice(0, MAX_TREFFER);
  const eigene = treffer.filter((e) => e.datei.cortex === cortex);
  const andere = treffer.filter((e) => e.datei.cortex !== cortex);
  return [...eigene, ...andere].slice(0, MAX_TREFFER);
}

interface PdfOrdnerGruppe {
  ordner: string;
  eintraege: SuchDatei[];
}

/** Groups matching PDF/MD files by folder path for an Explorer-like tree view (Alessio 16. 12.). */
function gruppiereNachOrdner(treffer: readonly SuchDatei[]): PdfOrdnerGruppe[] {
  const gruppen = new Map<string, SuchDatei[]>();
  for (const e of treffer) {
    const i = e.datei.pfad.lastIndexOf("/");
    const ordner = i > 0 ? e.datei.pfad.slice(0, i) : "";
    const liste = gruppen.get(ordner) ?? [];
    liste.push(e);
    gruppen.set(ordner, liste);
  }
  return [...gruppen.entries()].map(([ordner, eintraege]) => ({ ordner, eintraege }));
}

/**
 * Searchable Explorer-style tree picker for PDFs (and Markdown notes on search) across local
 * Datei-Vaults. Reads the file lists once per open; without search text keeps the previous behavior
 * (single cortex PDF opens at once from the tab) and offers a one-click switch to browse every folder.
 */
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
  const [alle, setAlle] = useState<SuchDatei[] | null>(null);
  const [cortex, setCortex] = useState<string>();
  const [alleOrdner, setAlleOrdner] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const feld = useRef<HTMLInputElement>(null);
  const sucheRef = useRef("");
  sucheRef.current = suche;
  const apiRef = useRef({ vaults, baum, whiteboards, onWaehle });
  apiRef.current = { vaults, baum, whiteboards, onWaehle };

  useEffect(() => {
    feld.current?.focus();
  }, []);

  useEffect(() => {
    let aus = false;
    (async () => {
      const c = brett ? (await apiRef.current.whiteboards()).find((w) => w.id === brett)?.cortex || undefined : undefined;
      const vs = (await apiRef.current.vaults()).filter((v) => v.pfad);
      const baume = await Promise.all(
        vs.map(async (v) => ({ vault: v.id, dateien: (await apiRef.current.baum(v.id)).dateien })),
      );
      const geladen = baume.flatMap((b) => b.dateien.map((datei) => ({ vault: b.vault, datei })));
      if (aus) return;
      const ohneSuche = waehleDateien(geladen, "", c);
      // Point 10: from the tab with a single PDF there is nothing to choose, it opens at once.
      if (gleich && !sucheRef.current.trim() && ohneSuche.length === 1) {
        apiRef.current.onWaehle(ohneSuche[0]);
        return;
      }
      setCortex(c);
      setAlle(geladen);
    })().catch((e) => aus || setFehler(String(e)));
    return () => {
      aus = true;
    };
  }, [brett]);

  const treffer = useMemo(
    () => (alle ? waehleDateien(alle, suche, alleOrdner ? null : cortex) : null),
    [alle, suche, cortex, alleOrdner],
  );
  const ordner = useMemo(() => (treffer ? gruppiereNachOrdner(treffer) : []), [treffer]);

  return (
    <div className="wb-pdf-explorer">
      <div className="wb-pdf-filterzeile">
        <input
          ref={feld}
          type="search"
          className="wb-pdf-suche"
          aria-label="PDF oder Notiz suchen"
          placeholder="Name eines PDFs oder einer Notiz"
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && treffer?.length) {
              e.preventDefault();
              onWaehle(treffer[0]);
            }
          }}
        />
        {cortex && !suche.trim() && (
          <div className="auswahl wb-pdf-umfang" role="group" aria-label="PDF-Ordner-Filter">
            <button type="button" aria-pressed={!alleOrdner} onClick={() => setAlleOrdner(false)}>
              Dieses Fach
            </button>
            <button type="button" aria-pressed={alleOrdner} onClick={() => setAlleOrdner(true)}>
              Alle PDFs
            </button>
          </div>
        )}
      </div>
      {fehler ? (
        <p className="fehler">{fehler}</p>
      ) : !treffer ? (
        <p className="gedaempft">PDFs werden gesucht …</p>
      ) : !treffer.length ? (
        <p className="gedaempft">
          {suche.trim()
            ? "Nichts gefunden."
            : "Kein PDF in deinen Dateien. Der Tutor kann dir eines zeigen: „zeig mir Seite 42 im Skriptum“."}
        </p>
      ) : (
        <div className="wb-pdf-baum" role="tree" aria-label="PDF-Explorer">
          {ordner.map((g) => (
            <details key={g.ordner || "__root__"} className="wb-pdf-ordner" open>
              {g.ordner && (
                <summary className="wb-pdf-ordner-kopf">
                  <SymbolBild name="ordner" />
                  <span>{g.ordner}</span>
                </summary>
              )}
              <ul className="wb-pdf-wahl" aria-label={g.ordner ? `PDFs in ${g.ordner}` : "PDF oder Notiz wählen"}>
                {g.eintraege.map((e) => {
                  const idx = e.datei.pfad.lastIndexOf("/");
                  const praefix = idx >= 0 ? e.datei.pfad.slice(0, idx + 1) : "";
                  const dateiName = idx >= 0 ? e.datei.pfad.slice(idx + 1) : e.datei.pfad;
                  return (
                    <li key={`${e.vault}:${e.datei.kennung}`}>
                      <button type="button" className="verweis wb-pdf-datei" title={e.datei.pfad} onClick={() => onWaehle(e)}>
                        {praefix && <span className="wb-pdf-pfad-versteckt">{praefix}</span>}
                        <span className="wb-pdf-dateiname">{dateiName}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

/** Strips a leading YAML frontmatter block (`--- ... ---`) so notes in the sidebar show only their content (0.7, Z4-A). */
export function ohneFrontmatter(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").trimStart();
}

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
    const woerter = ziel.toLocaleLowerCase("de").split(/\W+/).filter((w) => w.length >= 3);
    if (!woerter.length) return;
    let beste: Element | null = null;
    let punkte = 0;
    for (const n of el.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li")) {
      const t = (n.textContent ?? "").toLocaleLowerCase("de");
      const treffer = woerter.filter((w) => t.includes(w)).length;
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
