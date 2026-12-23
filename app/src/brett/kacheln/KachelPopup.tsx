import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { Markdown } from "../../markdown/Markdown";
import { AbfrageInhalt, type AbfrageDaten } from "./Abfrage";
import { confirmClosing, readClosingProposal } from "../abschluss";
import type { FormelMarke } from "../../../../typen/FormelMarke";
import type { Vorschlag } from "../../../../typen/AbschlussVorschlag";
import type { BrettPopup } from "../../../../typen/BrettPopup";
import "./standard.css";

export type KachelPopupArt = null | BrettPopup;

let aktiv: KachelPopupArt = null;
let einstiegDaten: AbfrageDaten | null = null;
let einstiegErgebnis = "Noch nicht abgeschlossen — klick auf „Kurz-Check öffnen“.";
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

/**
 * Productive pop-up store for Einstieg ("Kurz-Check") and Abschluss ("Was willst du lernen?").
 * Closed pop-ups stay reachable via their `kopie` tile on the whiteboard.
 */
export const kachelPopup = {
  zustand: (): KachelPopupArt => aktiv,
  ergebnis: (): string => einstiegErgebnis,
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => {
      hoerer.delete(h);
    };
  },
  oeffne(art: KachelPopupArt, opts?: { abfrage?: AbfrageDaten }) {
    if (opts?.abfrage) einstiegDaten = opts.abfrage;
    aktiv = art;
    melde();
  },
  schliesse() {
    if (!aktiv) return;
    aktiv = null;
    melde();
  },
  merkeEinstieg(text: string) {
    einstiegErgebnis = text;
    melde();
  },
};

/** `brett`: the board on show, whose closing the pop-up saves. */
export function KachelPopup({ brett }: { brett: string | null }) {
  const art = useSyncExternalStore(kachelPopup.abonniere, kachelPopup.zustand, kachelPopup.zustand);
  // Another board or view: an open pop-up must not save there.
  useEffect(() => kachelPopup.schliesse, [brett]);

  useEffect(() => {
    if (art !== "einstieg") return;
    const fertig = () => {
      kachelPopup.merkeEinstieg("Kurz-Check erledigt ✓ — Whiteboard angepasst.");
      kachelPopup.schliesse();
    };
    window.addEventListener("brainfog:kurzcheck-fertig", fertig);
    return () => window.removeEventListener("brainfog:kurzcheck-fertig", fertig);
  }, [art]);

  if (!art) return null;

  if (art === "einstieg") {
    return (
      <Dialog className="kachel-popup" label="Einstieg · Kurz-Check" onSchliessen={kachelPopup.schliesse}>
        <div className="kachel-popup-kopf">
          <div>
            <h2>Einstieg · Kurz-Check</h2>
            <p className="gedaempft klein">
              Beantworte die kurzen Fragen — danach bleibt das Ergebnis als Kopie-Kachel auf dem Whiteboard liegen.
            </p>
          </div>
          <button type="button" aria-label="Schließen" onClick={kachelPopup.schliesse}>
            ✕
          </button>
        </div>
        {einstiegDaten ? (
          <AbfrageInhalt d={einstiegDaten} />
        ) : (
          <p className="gedaempft klein">Kein Kurz-Check geladen.</p>
        )}
        <footer className="kachel-popup-fuss">
          <span className="gedaempft klein">Bleibt als Kopie-Kachel auf dem Whiteboard.</span>
          <button
            type="button"
            className="primaer"
            onClick={() => {
              kachelPopup.merkeEinstieg("Kurz-Check abgeschlossen ✓ — Klick öffnet ihn wieder.");
              kachelPopup.schliesse();
            }}
          >
            Auf Whiteboard übernehmen →
          </button>
        </footer>
      </Dialog>
    );
  }

  return <Abschluss brett={brett} />;
}

const WEG = ["weg", "Weglassen"] as const;

/** The proposal as rows: a card is only made when he picks it (NO3); every formula needs a mark, so it cannot be left out. */
const zeilen = (v: Vorschlag) => [
  ...v.merken.map((titel, i) => ({ id: `m${i}`, art: "Merkpunkt", titel, detail: "", standard: "verstehen", optionen: [["verstehen", "Nur verstehen"], WEG] })),
  ...v.karten.map((k, i) => ({ id: `k${i}`, art: "Karte", titel: k.frage, detail: k.loesung, standard: "weg", optionen: [["auswendig", "Auswendig"], WEG] })),
  ...v.formeln.map((f, i) => ({
    id: `f${i}`,
    art: "Formel",
    titel: f.formel,
    detail: f.warum,
    standard: f.marke as string,
    optionen: [
      ["auswendig", "Auswendig"],
      // The core suggests it only where the subject allows a formula sheet and refuses it elsewhere.
      ...(f.marke === "formelblatt" ? [["formelblatt", "Formelblatt"] as const] : []),
      ["hergeleitet", "Nur verstehen"],
    ],
  })),
];

const anzahl = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

/** „Was willst du lernen?“: the tutor's proposal for the lesson on `brett`, saved by the core once per lesson. */
function Abschluss({ brett }: { brett: string | null }) {
  // undefined: still loading; null: this board has no proposal.
  const [vorschlag, setVorschlag] = useState<Vorschlag | null | undefined>(undefined);
  const [wahl, setWahl] = useState<Record<string, string>>({});
  const [fehler, setFehler] = useState<string | null>(null);
  const [ergebnis, setErgebnis] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  // State only counts after the next render, a double click is faster.
  const unterwegs = useRef(false);

  useEffect(() => {
    if (!brett) return setVorschlag(null);
    let weg = false;
    readClosingProposal(brett).then(
      (v) => {
        if (weg) return;
        setVorschlag(v);
        if (v) setWahl(Object.fromEntries(zeilen(v).map((z) => [z.id, z.standard])));
      },
      (e) => !weg && setFehler(String(e)),
    );
    return () => void (weg = true);
  }, [brett]);

  const offen = vorschlag && !vorschlag.entschieden && !ergebnis ? vorschlag : null;
  // While saving it stays, else an error would go unseen.
  const schliesse = () => {
    if (!unterwegs.current) kachelPopup.schliesse();
  };

  async function uebernimm() {
    if (!brett || !offen || unterwegs.current) return;
    unterwegs.current = true;
    setSpeichert(true);
    setFehler(null);
    const entscheidung = {
      merken: offen.merken.filter((_, i) => wahl[`m${i}`] !== "weg"),
      karten: offen.karten.filter((_, i) => wahl[`k${i}`] !== "weg"),
      formeln: offen.formeln.map(({ formel }, i) => ({ formel, marke: wahl[`f${i}`] as FormelMarke })),
    };
    try {
      const karten = await confirmClosing(brett, offen.plan, entscheidung);
      setErgebnis(
        `Gespeichert: ${anzahl(karten.length, "Karte", "Karten")} angelegt, ${anzahl(entscheidung.merken.length, "Merkpunkt", "Merkpunkte")} behalten, ${anzahl(entscheidung.formeln.length, "Formel", "Formeln")} eingestuft.`,
      );
    } catch (e) {
      setFehler(String(e));
    } finally {
      unterwegs.current = false;
      setSpeichert(false);
    }
  }

  return (
    <Dialog className="kachel-popup" label="Abschluss · Was willst du lernen?" aria-busy={speichert} onSchliessen={schliesse}>
      <div className="kachel-popup-kopf">
        <div>
          <h2>Abschluss · Was willst du lernen?</h2>
          {offen && <p className="gedaempft klein">Entscheide pro Lernpunkt. Gespeichert wird erst mit „Ins Gehirn übernehmen“, einmal je Lektion.</p>}
        </div>
        <button type="button" aria-label="Schließen" disabled={speichert} onClick={schliesse}>
          ✕
        </button>
      </div>
      {offen && (
        <ul className="kachel-popup-liste" data-testid="gehirn-lernwahl">
          {zeilen(offen).map((z) => (
            <li key={z.id} className="kachel-popup-zeile">
              <div className="kachel-popup-punkt">
                <span className="gedaempft klein">{z.art}</span>
                <Markdown text={z.titel} />
                {z.detail && (
                  <div className="gedaempft klein">
                    <Markdown text={z.detail} />
                  </div>
                )}
              </div>
              <span className="auswahl" role="group" aria-label={`Lernziel für ${z.titel}`}>
                {z.optionen.map(([wert, label]) => (
                  <button key={wert} type="button" disabled={speichert} aria-pressed={wahl[z.id] === wert} onClick={() => setWahl((alt) => ({ ...alt, [z.id]: wert }))}>
                    {label}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {vorschlag === undefined && !fehler && <p className="gedaempft klein">Vorschlag wird geladen …</p>}
      {vorschlag === null && (
        <p className="gedaempft klein">Zu diesem Whiteboard gibt es noch keinen Abschluss-Vorschlag. Der Tutor macht ihn am Ende einer vorbereiteten Lektion.</p>
      )}
      {vorschlag?.entschieden && <p className="gedaempft klein">Dieser Abschluss ist schon ins Gehirn übernommen.</p>}
      {ergebnis && <p role="status">{ergebnis}</p>}
      {fehler && (
        <p className="fehler klein" role="alert">
          {offen ? "Nicht gespeichert: " : "Vorschlag nicht geladen: "}
          {fehler}
        </p>
      )}
      <footer className="kachel-popup-fuss">
        <button type="button" disabled={speichert} onClick={schliesse}>
          {offen ? "Abbrechen" : "Schließen"}
        </button>
        {offen && (
          <button type="button" className="primaer" disabled={speichert || Object.values(wahl).every((w) => w === "weg")} onClick={() => void uebernimm()}>
            {speichert ? "Wird gespeichert …" : "Ins Gehirn übernehmen"}
          </button>
        )}
      </footer>
    </Dialog>
  );
}
