import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { Markdown } from "../../markdown/Markdown";
import { AbfrageInhalt, type AbfrageDaten, type KurzCheckAntwort } from "./Abfrage";
import { confirmClosing, readClosingProposal } from "../abschluss";
import { protokolliere, tauriBrettApi, verlaufAktualisieren, type BrettEreignis } from "../api";
import type { FormelMarke } from "../../../../typen/FormelMarke";
import type { Vorschlag } from "../../../../typen/AbschlussVorschlag";
import type { BrettPopup } from "../../../../typen/BrettPopup";
import "./standard.css";

export type KachelPopupArt = null | BrettPopup;

export type EinstiegFrageAntwort =
  | { art: "antwort"; gewaehlt: number; richtig: boolean; geraten: boolean }
  | { art: "uebergangen"; weissNicht: boolean };

export interface EinstiegKurzFrage {
  id: string;
  text: string;
  optionen: { text: string; erklaerung: string }[];
  richtig: number;
  antwort: EinstiegFrageAntwort | null;
}

export interface EinstiegStand {
  plan: string | null;
  fragen: EinstiegKurzFrage[];
  abgeschlossen: boolean;
  uebersprungen: boolean;
  vorwissenSatz: string | null;
}

type LokaleAntwort = { gewaehlt: number; geraten: boolean } | { weissNicht: true };

let aktiv: KachelPopupArt = null;
let einstiegDaten: AbfrageDaten | null = null;
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

function leseEinstiegFragen(ereignisse: BrettEreignis[]): EinstiegKurzFrage[] {
  const fragen: EinstiegKurzFrage[] = [];
  for (const e of ereignisse) {
    if (e?.art !== "wb_frage" || e.form !== "einstieg") continue;
    const id = typeof e.frage === "string" ? e.frage : null;
    const text = typeof e.text === "string" ? e.text : null;
    if (!id || !text || !Array.isArray(e.optionen) || e.optionen.length === 0) continue;
    const optionen = e.optionen
      .filter(
        (o): o is { text: string; erklaerung?: string } =>
          typeof o === "object" && o !== null && typeof (o as { text?: unknown }).text === "string",
      )
      .map((o) => ({ text: o.text, erklaerung: typeof o.erklaerung === "string" ? o.erklaerung : "" }));
    if (optionen.length === 0) continue;
    const richtigRoh = Array.isArray(e.richtig) && typeof e.richtig[0] === "number" ? e.richtig[0] : 0;
    const richtig = Number.isInteger(richtigRoh) && richtigRoh >= 0 && richtigRoh < optionen.length ? richtigRoh : 0;

    let antwort: EinstiegFrageAntwort | null = null;
    for (const w of ereignisse) {
      if (w?.frage !== id) continue;
      if (w.art === "wb_frage_beantwortet" && typeof w.gewaehlt === "number") {
        antwort = {
          art: "antwort",
          gewaehlt: w.gewaehlt,
          richtig: typeof w.richtig === "boolean" ? w.richtig : w.gewaehlt === richtig,
          geraten: w.geraten === true,
        };
      } else if (w.art === "wb_frage_uebergangen") {
        antwort = { art: "uebergangen", weissNicht: w.weiss_nicht === true };
      }
    }
    fragen.push({ id, text, optionen, richtig, antwort });
  }
  return fragen;
}

/** Derives the latest Einstieg short-check state from a board's `wb_…` log (since the latest `wb_plan`). */
export function einstiegAusVerlauf(verlauf: BrettEreignis[]): EinstiegStand | null {
  if (!Array.isArray(verlauf) || verlauf.length === 0) return null;
  let ab = -1;
  for (let i = verlauf.length - 1; i >= 0; i--) {
    if (verlauf[i]?.art === "wb_plan") {
      ab = i;
      break;
    }
  }
  const plan = ab >= 0 && typeof verlauf[ab]?.plan === "string" ? (verlauf[ab].plan as string) : null;
  const teil = ab >= 0 ? verlauf.slice(ab + 1) : verlauf;

  let einstiegIdx = -1;
  for (let i = teil.length - 1; i >= 0; i--) {
    if (teil[i]?.art === "wb_einstieg") {
      einstiegIdx = i;
      break;
    }
  }
  const einstiegEv = einstiegIdx >= 0 ? teil[einstiegIdx] : null;

  // Without a lesson plan, a new round of Einstieg questions after an earlier `wb_einstieg` is open.
  if (ab < 0 && einstiegIdx >= 0) {
    const neueFragen = leseEinstiegFragen(teil.slice(einstiegIdx + 1));
    if (neueFragen.length > 0) {
      return {
        plan: null,
        fragen: neueFragen,
        abgeschlossen: false,
        uebersprungen: false,
        vorwissenSatz: null,
      };
    }
  }

  let fragen = leseEinstiegFragen(einstiegIdx >= 0 ? teil.slice(0, einstiegIdx) : teil);
  if (einstiegEv && Array.isArray(einstiegEv.fragen)) {
    const ids = new Set(einstiegEv.fragen.filter((id): id is string => typeof id === "string"));
    fragen = fragen.filter((f) => ids.has(f.id));
  }

  if (fragen.length === 0 && !einstiegEv) return null;
  return {
    plan,
    fragen,
    abgeschlossen: Boolean(einstiegEv),
    uebersprungen: einstiegEv?.uebersprungen === true,
    vorwissenSatz: typeof einstiegEv?.satz === "string" && einstiegEv.satz.trim() ? einstiegEv.satz.trim() : null,
  };
}

/** Human-readable summary of the Einstieg state for the Kopie tile and status banner. */
export function einstiegZusammenfassung(stand: EinstiegStand): string {
  if (stand.uebersprungen) {
    return "Einstieg für diese Lektion übersprungen.";
  }
  if (stand.fragen.length === 0) {
    return stand.vorwissenSatz ? `Vorwissen festgehalten: „${stand.vorwissenSatz}“` : "Einstieg über Vorwissen-Zettel festgehalten.";
  }
  const gesamt = stand.fragen.length;
  if (stand.abgeschlossen) {
    const richtig = stand.fragen.filter((f) => f.antwort?.art === "antwort" && f.antwort.richtig).length;
    return `Kurz-Check abgeschlossen: ${richtig} von ${gesamt} richtig.`;
  }
  const beantwortet = stand.fragen.filter((f) => f.antwort !== null).length;
  if (beantwortet > 0) {
    return `${beantwortet} von ${gesamt} beantwortet — klick auf „Kurz-Check öffnen“.`;
  }
  return `${gesamt} ${gesamt === 1 ? "Frage" : "Fragen"} offen — klick auf „Kurz-Check öffnen“.`;
}

export const leseEinstiegStand = async (brett: string): Promise<EinstiegStand | null> =>
  einstiegAusVerlauf(await tauriBrettApi.verlauf(brett));

/**
 * Productive pop-up store for Einstieg ("Kurz-Check") and Abschluss ("Was willst du lernen?").
 * Closed pop-ups stay reachable via their `kopie` tile on the whiteboard.
 */
export const kachelPopup = {
  zustand: (): KachelPopupArt => aktiv,
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => {
      hoerer.delete(h);
    };
  },
  oeffne(art: KachelPopupArt, opts?: { abfrage?: AbfrageDaten }) {
    einstiegDaten = opts?.abfrage ?? null;
    aktiv = art;
    melde();
  },
  schliesse() {
    if (!aktiv && !einstiegDaten) return;
    aktiv = null;
    einstiegDaten = null;
    melde();
  },
};

/** `brett`: the board on show, whose Einstieg / Abschluss the pop-up reads and saves. */
export function KachelPopup({ brett }: { brett: string | null }) {
  const art = useSyncExternalStore(kachelPopup.abonniere, kachelPopup.zustand, kachelPopup.zustand);
  // Another board or view: an open pop-up must not save there.
  useEffect(() => kachelPopup.schliesse, [brett]);

  if (!art) return null;
  if (art === "einstieg") return <Einstieg brett={brett} direkterKurzCheck={einstiegDaten} />;
  return <Abschluss brett={brett} />;
}

/** Einstieg short-check pop-up: loads real `wb_frage` (form: einstieg) from board history and persists answers + `wb_einstieg`. */
function Einstieg({ brett, direkterKurzCheck }: { brett: string | null; direkterKurzCheck: AbfrageDaten | null }) {
  // undefined: still loading; null: this board has no Einstieg short-check.
  const [stand, setStand] = useState<EinstiegStand | null | undefined>(direkterKurzCheck ? null : undefined);
  const [antworten, setAntworten] = useState<Record<string, LokaleAntwort>>({});
  const [fehler, setFehler] = useState<string | null>(null);
  const [ergebnis, setErgebnis] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const unterwegs = useRef(false);
  const gespeicherteFragen = useRef(new Set<string>());

  useEffect(() => {
    gespeicherteFragen.current.clear();
    setAntworten({});
    setFehler(null);
    setErgebnis(null);
    if (direkterKurzCheck) return setStand(null);
    if (!brett) return setStand(null);
    let weg = false;
    setStand(undefined);
    tauriBrettApi.verlauf(brett).then(
      (verlauf) => {
        if (weg) return;
        verlaufAktualisieren(brett, verlauf);
        setStand(einstiegAusVerlauf(verlauf));
      },
      (e) => {
        if (!weg) {
          setStand(null);
          setFehler(String(e));
        }
      },
    );
    return () => void (weg = true);
  }, [brett, direkterKurzCheck]);

  const kurzcheckDaten = useMemo<AbfrageDaten | null>(() => {
    if (direkterKurzCheck) return direkterKurzCheck;
    if (!stand || stand.fragen.length === 0) return null;
    return {
      art: "kurzcheck",
      titel: "Einstieg",
      fragen: stand.fragen.map((f) => ({
        art: "mc" as const,
        titel: "Einstieg",
        frage: f.text,
        antworten: f.optionen.map((o) => ({ text: o.text, warum: o.erklaerung })),
        richtig: f.richtig,
      })),
    };
  }, [direkterKurzCheck, stand]);

  const offen = Boolean(brett && stand && stand.fragen.length > 0 && !stand.abgeschlossen && !ergebnis);
  const schliesse = () => {
    if (!unterwegs.current) kachelPopup.schliesse();
  };

  async function speichere() {
    if (!brett || !stand || !offen || unterwegs.current) return;
    unterwegs.current = true;
    setSpeichert(true);
    setFehler(null);
    try {
      for (const f of stand.fragen) {
        const lokal = antworten[f.id];
        const bereitsImLog = f.antwort !== null || gespeicherteFragen.current.has(f.id);
        if (!bereitsImLog) {
          if (lokal && "gewaehlt" in lokal) {
            await protokolliere({
              art: "wb_frage_beantwortet",
              brett,
              frage: f.id,
              gewaehlt: lokal.gewaehlt,
              ...(lokal.geraten ? { geraten: true } : {}),
            });
          } else if (lokal && "weissNicht" in lokal) {
            await protokolliere({ art: "wb_frage_uebergangen", brett, frage: f.id, weiss_nicht: true });
          } else {
            await protokolliere({ art: "wb_frage_uebergangen", brett, frage: f.id });
          }
          gespeicherteFragen.current.add(f.id);
        }
      }
      await protokolliere({
        art: "wb_einstieg",
        brett,
        fragen: stand.fragen.map((f) => f.id),
        ...(stand.plan ? { plan: stand.plan } : {}),
      });
      // Re-read the log so the displayed result and Kopie tile always reflect the core's authoritative count.
      const frisch = await tauriBrettApi.verlauf(brett);
      verlaufAktualisieren(brett, frisch);
      const neuerStand = einstiegAusVerlauf(frisch);
      setStand(neuerStand);
      setErgebnis(neuerStand ? einstiegZusammenfassung(neuerStand) : "Einstieg gespeichert.");
    } catch (e) {
      setFehler(String(e));
    } finally {
      unterwegs.current = false;
      setSpeichert(false);
    }
  }

  const speichereRef = useRef(speichere);
  speichereRef.current = speichere;
  const hatAntwort =
    Object.keys(antworten).length > 0 || Boolean(stand?.fragen.some((f) => f.antwort !== null));

  useEffect(() => {
    if (!offen) return;
    const fertig = () => {
      if (hatAntwort) void speichereRef.current();
    };
    window.addEventListener("brainfog:kurzcheck-fertig", fertig);
    return () => window.removeEventListener("brainfog:kurzcheck-fertig", fertig);
  }, [offen, hatAntwort]);

  const onAntwort = (a: KurzCheckAntwort) => {
    const f = stand?.fragen[a.index];
    if (!f || f.antwort !== null) return;
    // Keep the first attempt so clicking "Nochmal" never overwrites what goes into the learning log.
    setAntworten((alt) =>
      f.id in alt
        ? alt
        : {
            ...alt,
            [f.id]: "gewaehlt" in a ? { gewaehlt: a.gewaehlt, geraten: a.geraten } : { weissNicht: true },
          },
    );
  };

  return (
    <Dialog className="kachel-popup" label="Einstieg · Kurz-Check" aria-busy={speichert} onSchliessen={schliesse}>
      <div className="kachel-popup-kopf">
        <div>
          <h2>Einstieg · Kurz-Check</h2>
          {offen && (
            <p className="gedaempft klein">
              Beantworte die kurzen Fragen — danach wird das Ergebnis für diese Lektion gespeichert.
            </p>
          )}
        </div>
        <button type="button" title="Schließen" aria-label="Schließen" disabled={speichert} onClick={schliesse}>
          ✕
        </button>
      </div>
      {stand === undefined && !direkterKurzCheck && !fehler && <p className="gedaempft klein">Kurz-Check wird geladen …</p>}
      {!direkterKurzCheck && stand === null && !fehler && (
        <p className="gedaempft klein">
          Zu diesem Whiteboard gibt es keinen Einstieg-Kurz-Check. Der Tutor legt ihn am Anfang einer vorbereiteten Lektion an.
        </p>
      )}
      {stand && stand.fragen.length === 0 && (
        <p className="gedaempft klein">{einstiegZusammenfassung(stand)}</p>
      )}
      {stand?.abgeschlossen && stand.fragen.length > 0 && !ergebnis && (
        <p className="gedaempft klein" role="status">
          {einstiegZusammenfassung(stand)}
        </p>
      )}
      {kurzcheckDaten && (
        <div className="kachel-popup-inhalt">
          <AbfrageInhalt d={kurzcheckDaten} onAntwort={stand ? onAntwort : undefined} />
        </div>
      )}
      {ergebnis && <p role="status">{ergebnis}</p>}
      {fehler && (
        <p className="fehler klein" role="alert">
          {stand ? "Nicht gespeichert: " : "Kurz-Check nicht geladen: "}
          {fehler}
        </p>
      )}
      <footer className="kachel-popup-fuss">
        <button
          type="button"
          title={offen ? "Abbrechen" : "Schließen"}
          aria-label={offen ? "Abbrechen" : "Schließen"}
          disabled={speichert}
          onClick={schliesse}
        >
          {offen ? "Abbrechen" : "Schließen"}
        </button>
        {offen && (
          <button
            type="button"
            className="primaer"
            title="Einstieg-Ergebnis speichern"
            aria-label="Einstieg speichern"
            disabled={speichert || !hatAntwort}
            onClick={() => void speichere()}
          >
            {speichert ? "Wird gespeichert …" : "Einstieg speichern"}
          </button>
        )}
      </footer>
    </Dialog>
  );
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
