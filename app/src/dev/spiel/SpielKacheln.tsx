import "./spiel.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { EINHEIT } from "../../brett/geometrie";
import { BlattInhalt, type Loesungsblatt } from "../../brett/kacheln/Loesungsblatt";
import { pdfLeiste } from "../../brett/pdf-leiste";
import { Markdown } from "../../markdown/Markdown";
import { type AbfrageArt, AbfrageKachel, Mc, type McDaten, Rahmen, type StandardArt, StandardKachel } from "./KachelStandard";
import { KachelPopup, kachelPopup } from "./KachelPopup";
import { PruefBlatt, PruefKopf, PruefRand } from "./Pruefung";

// DEV: tile kinds the core does not know yet (flash card, tile standard, exam sheet and margin), played in the
// places of a real whiteboard. The builder lays an empty place (`kasten`) and notes here what plays
// in it; this layer draws it inside that place, so it moves and zooms with the board.
// shortcut: the content lives in localStorage of this device, a real tile kind is core work for the Main.

export type Spiel =
  | { art: "karte"; vorne: string; hinten: string }
  | { art: "standard"; was: StandardArt }
  /** A multiple choice from the tutor's data only; the fixed parts are the app's. */
  | { art: "mc"; titel: string; d: McDaten }
  | { art: "abfrage"; was: AbfrageArt }
  /** A tile of the tile standard with free text (the tutor's words, a summary, a guiding question). */
  | { art: "info"; kind: string; titel: string; text: string; knopf?: string; popup?: "einstieg" | "gehirn" }
  /** Unified outer tile frame for a real calculation + side formulas inside a fixed Matrix cell. */
  | { art: "rechenrahmen"; titel: string }
  /** Real HTML Lösungsblatt (BlattInhalt) for exercise paper/external mode — works in every vault without a hardcoded ULID. */
  | { art: "htmlblatt"; korrigiert?: boolean }
  /** The exam's or in-app exercise's answer sheet (`uebung: true` hides the mock-exam head bar). */
  | { art: "pruefblatt"; uebung?: boolean }
  | { art: "pruefrand" };

const KEY = "dev.spielkacheln";
let spiele: Record<string, Spiel> = JSON.parse(localStorage.getItem(KEY) ?? "{}");
const hoerer = new Set<() => void>();
const melde = () => {
  localStorage.setItem(KEY, JSON.stringify(spiele));
  for (const h of hoerer) h();
};

export const spielKacheln = {
  setze(platz: string, s: Spiel) {
    spiele = { ...spiele, [platz]: s };
    melde();
  },
};

// Uncovering (Alessio 16. 12.): the tiles of a raster carry letters A, B, C, so the tutor can say
// "schau dir B an"; what is not on yet is blurred until he takes it or Alessio clicks it.
// shortcut: kept in memory only, a dev board is laid anew when opened; the real rule is core work.
let marken: Record<string, { buchstabe: string; verdeckt: boolean }> = {};
export const aufdecken = {
  setze(id: string, buchstabe: string, verdeckt: boolean) {
    marken = { ...marken, [id]: { buchstabe, verdeckt } };
    for (const h of hoerer) h();
  },
  auf(id: string) {
    if (marken[id]?.verdeckt) aufdecken.setze(id, marken[id].buchstabe, false);
  },
};

export function SpielKacheln() {
  const abo = (h: () => void) => (hoerer.add(h), () => void hoerer.delete(h));
  const alle = useSyncExternalStore(abo, () => spiele);
  const m = useSyncExternalStore(abo, () => marken);
  // The places come and go with the board's drawing: ONLY trigger a re-render when the actual mounted board tile IDs change (prevents MutationObserver feedback storms!).
  const [, neu] = useState(0);
  useEffect(() => {
    let t = 0;
    let letzteSignatur = "";
    const pruefe = () => {
      const ids = [...document.querySelectorAll<HTMLElement>(".brett-el[data-id]")].map((e) => e.dataset.id ?? "").join(",");
      const hatSteuerung = document.querySelector(".brett-steuerung") ? "1" : "0";
      const sig = `${hatSteuerung}:${ids}`;
      if (sig !== letzteSignatur) {
        letzteSignatur = sig;
        neu((x) => x + 1);
      }
    };
    pruefe();
    const mo = new MutationObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(pruefe, 120);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      window.clearTimeout(t);
      mo.disconnect();
    };
  }, []);
  const offen = Object.entries(alle).flatMap(([platz, s]) => {
    const ort = document.querySelector(`.brett-el.brett-kasten[data-id="${platz}"]`);
    return ort ? [{ platz, s, ort }] : [];
  });
  // The exam's head shows ONLY on a mock exam sheet, never on an exercise's in-app A4 sheet.
  const kopf = offen.some(({ s }) => s.art === "pruefblatt" && !s.uebung) && document.querySelector(".brett-steuerung")?.closest(".brett");
  const markiert = Object.entries(m).flatMap(([id, mk]) => {
    const ort = document.querySelector(`.brett-el[data-id="${id}"]`);
    return ort ? [{ id, mk, ort }] : [];
  });
  return (
    <>
      {offen.map(({ platz, s, ort }) => createPortal(<SpielKachel s={s} />, ort, platz))}
      {markiert.map(({ id, mk, ort }) =>
        createPortal(
          <>
            {mk.verdeckt && (
              <button type="button" className="spiel-verdeckt" onClick={() => aufdecken.auf(id)}>
                Klick zum Aufdecken
              </button>
            )}
            <span className="spiel-buchstabe">{mk.buchstabe}</span>
          </>,
          ort,
          `mk-${id}`,
        ),
      )}
      {kopf && createPortal(<PruefKopf />, kopf, "pruefkopf")}
      <KachelPopup />
    </>
  );
}

// The played tile fills its frame below the frame's name: one frame, the name is its header.
const IM_PLATZ = { inset: `${4 * EINHEIT}px 0 0` };

function SpielKachel({ s }: { s: Spiel }) {
  if (s.art === "karte") return <Karte vorne={s.vorne} hinten={s.hinten} />;
  if (s.art === "standard") return <StandardKachel was={s.was} />;
  if (s.art === "mc") return <Mc d={s.d} titel={s.titel} />;
  if (s.art === "abfrage") return <AbfrageKachel was={s.was} />;
  if (s.art === "info")
    return <InfoKachel kind={s.kind} titel={s.titel} text={s.text} knopf={s.knopf} popup={s.popup} />;
  if (s.art === "rechenrahmen")
    return (
      <div className="spiel-rechenrahmen">
        <span className="spiel-rechenrahmen-kopf">Rechnung · {s.titel}</span>
      </div>
    );
  if (s.art === "htmlblatt") return <HtmlLoesungsblatt korrigiert={s.korrigiert} />;
  if (s.art === "pruefblatt") return <PruefBlatt uebung={s.uebung} />;
  return <PruefRand />;
}

/** Reactive info tile: updates live when Einstieg Kurz-Check finishes so Tile 1A reflects the fresh status immediately. */
function InfoKachel({ kind, titel, text, knopf, popup }: { kind: string; titel: string; text: string; knopf?: string; popup?: "einstieg" | "gehirn" }) {
  const ergebnis = useSyncExternalStore(kachelPopup.abonniere, kachelPopup.ergebnis, kachelPopup.ergebnis);
  const anzeigeText =
    popup === "einstieg"
      ? `${ergebnis}\n\n- **Lücke (Erinnern):** Gauß-Formel\n- **Zuordnen:** $\\varepsilon_0, \\Phi, \\rho$\n- **MC:** Feld innen`
      : text;
  return (
    <Rahmen
      art={kind}
      titel={titel}
      fuss={
        knopf ? (
          <button type="button" onClick={() => popup && kachelPopup.oeffne(popup)}>
            {knopf}
          </button>
        ) : undefined
      }
    >
      <Markdown text={anzeigeText} />
    </Rahmen>
  );
}

function baueElektrostatikBlatt(korrigiert = false): Loesungsblatt {
  return {
    id: "dev-blatt-1",
    titel: "Aufgabe 1 · Homogen geladene Vollkugel",
    sprache: "de",
    fassung: 1,
    abschnitte: [
      {
        id: "a-geg",
        art: "gegeben",
        aufgabe: "1",
        teil: "a",
        zeilen: [
          { id: "z1", art: "satz", text: "Kugel mit Radius $R$ und Gesamtladung $Q$ homogen im Volumen verteilt:", herkunft: "angesagt" },
          { id: "z2", art: "formel", formel: "$\\rho = \\dfrac{Q}{\\tfrac{4}{3}\\pi R^3}$", nr: "1", herkunft: "angesagt", skript: { quelle: "10-Testpaket Elektrostatik/skript.pdf", seite: 1 } },
        ],
      },
      {
        id: "a-ges",
        art: "gesucht",
        aufgabe: "1",
        teil: "a",
        zeilen: [{ id: "z3", art: "satz", text: "Elektrisches Feld $E(r)$ innen ($r < R$) und außen ($r > R$).", herkunft: "angesagt" }],
      },
      {
        id: "a-s1",
        art: "schritt",
        aufgabe: "1",
        teil: "a",
        titel: "Gaußfläche & Symmetrie ($r < R$)",
        zeilen: [
          { id: "z4", art: "formel", formel: "$\\oint_{\\partial V} \\vec E \\cdot \\mathrm d\\vec A = \\dfrac{Q_{\\text{ein}}}{\\varepsilon_0}$", nr: "2", herkunft: "angesagt", skript: { quelle: "10-Testpaket Elektrostatik/skript.pdf", seite: 1 } },
          { id: "z5", art: "formel", formel: "$E(r)\\cdot 4\\pi r^2 = \\dfrac{Q\\,r^3}{\\varepsilon_0 R^3}$", herkunft: "angesagt", schicht: "ansatz", verdeckt: !korrigiert },
          { id: "z6", art: "ergebnis", formel: "$E(r) = \\dfrac{Q\\,r}{4\\pi\\varepsilon_0 R^3} \\quad (r < R)$", stufe: "schluss", herkunft: "angesagt", schicht: "ergebnis", verdeckt: true },
        ],
      },
    ],
    notizen: [{ id: "n1", anker: { zeile: "z2" }, text: "konstant wegen homogener Verteilung" }],
    hinweise: korrigiert
      ? [{ id: "h1", anker: { zeile: "z5" }, text: "Prüfe: bei $r < R$ liegt nur der Volumenanteil $(r/R)^3$ innen — nicht die ganze Ladung $Q$." }]
      : [],
    symbole: [
      { zeichen: "$\\rho$", bedeutung: "Raumladungsdichte", einheit: "C/m³" },
      { zeichen: "$\\varepsilon_0$", bedeutung: "elektrische Feldkonstante", einheit: "As/(Vm)" },
    ],
  };
}

/** Real HTML Lösungsblatt (uses the app's real `BlattInhalt` + `loesungsblatt.css`): uncover steps, notes & tutor hints right ON the sheet. */
function HtmlLoesungsblatt({ korrigiert = false }: { korrigiert?: boolean }) {
  const [blatt, setBlatt] = useState<Loesungsblatt>(() => baueElektrostatikBlatt(korrigiert));
  const [pdfStatus, setPdfStatus] = useState(false);

  useEffect(() => {
    setBlatt((alt) => ({
      ...alt,
      hinweise: korrigiert
        ? [{ id: "h1", anker: { zeile: "z5" }, text: "Korrektur direkt am Blatt: Bei $r < R$ liegt nur $(r/R)^3\\,Q$ innen — nicht die ganze Ladung $Q$." }]
        : alt.hinweise,
      abschnitte: alt.abschnitte.map((a) => ({
        ...a,
        zeilen: a.zeilen.map((z) => (korrigiert && z.id === "z5" ? { ...z, verdeckt: false } : z)),
      })),
    }));
  }, [korrigiert]);

  const deckeAuf = (zeileId?: string) => {
    setBlatt((alt) => {
      let schon = false;
      return {
        ...alt,
        abschnitte: alt.abschnitte.map((a) => ({
          ...a,
          zeilen: a.zeilen.map((z) => {
            if (!z.verdeckt) return z;
            if (zeileId ? z.id === zeileId : !schon) {
              schon = true;
              return { ...z, verdeckt: false };
            }
            return z;
          }),
        })),
      };
    });
  };

  const naechste = blatt.abschnitte.flatMap((a) => a.zeilen).find((z) => z.verdeckt);

  return (
    <div className="spiel-kachel ganz brett-el brett-loesungsblatt" data-testid="html-loesungsblatt">
      <button
        type="button"
        className="lb-pdf"
        title="Als PDF (A4) neben das Übungsblatt speichern"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setPdfStatus(true)}
      >
        {pdfStatus ? "PDF ✓" : "↓ PDF"}
      </button>
      <BlattInhalt
        blatt={blatt}
        oeffne={(skript) => pdfLeiste.zeige(skript.quelle, skript.seite, "ich")}
        onAufdecken={(z) => deckeAuf(z.id)}
        notiz={{
          neu: async (zeile, text) =>
            setBlatt((alt) => ({ ...alt, notizen: [...(alt.notizen ?? []), { id: `n-${Date.now()}`, anker: { zeile }, text }] })),
          aendern: async (notizId, text) =>
            setBlatt((alt) => ({
              ...alt,
              notizen: text ? (alt.notizen ?? []).map((n) => (n.id === notizId ? { ...n, text } : n)) : (alt.notizen ?? []).filter((n) => n.id !== notizId),
            })),
        }}
      />
      <div className="lb-uebung" onPointerDown={(e) => e.stopPropagation()}>
        {naechste && (
          <button type="button" className="lb-aufdecken" onClick={() => deckeAuf()}>
            Nächste Stufe aufdecken ({naechste.schicht === "ergebnis" ? "Ergebnis" : "Ansatz / Zwischenschritt"})
          </button>
        )}
      </div>
    </div>
  );
}

function Karte({ vorne, hinten }: { vorne: string; hinten: string }) {
  const [gedreht, setGedreht] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="spiel-kachel" style={IM_PLATZ}>
      <div className="spiel-kachel-inhalt">
        <Markdown text={vorne} />
        {gedreht && (
          <div className="spiel-karte-hinten">
            <Markdown text={hinten} />
          </div>
        )}
      </div>
      <div className="brett-frage-optionen spiel-kachel-knoepfe">
        {!gedreht ? (
          <button type="button" onClick={() => setGedreht(true)}>
            Umdrehen
          </button>
        ) : note ? (
          <span className="gedaempft">{note}</span>
        ) : (
          (
            [
              ["Nochmal", "gleich nochmal"],
              ["Schwer", "morgen wieder"],
              ["Gut", "in 3 Tagen wieder"],
              ["Leicht", "in 8 Tagen wieder"],
            ] as const
          ).map(([wort, wann]) => (
            <button key={wort} type="button" onClick={() => setNote(`${wort}: ${wann}`)}>
              {wort}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

