import { useEffect, useRef, useState } from "react";
import { faecherUebersicht, type FachZeile } from "../api";
import { Dialog } from "../design/Dialog";
import {
  zuruecksetzenAufheben,
  zuruecksetzenAusfuehren,
  zuruecksetzenListe,
  zuruecksetzenVorschau,
  zuruecksetzenVorschlaege,
  zuruecksetzenVorschlagLassen,
  type Zurueckgesetzt,
  type ZuruecksetzenAuswahl,
  type ZuruecksetzenVorschau,
  type ZuruecksetzenVorschlag,
} from "./befehle";
import { fehlerText } from "./meldungen";
import "./zuruecksetzen.css";

const BLEIBT = "Material, Lektionen, Tafeln, Themen, Plan und Fristen";

/** Today as `YYYY-MM-DD` in local time: the latest day the date field offers. */
function heuteIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** „1. 12. 2026“ from the date part of an ISO string, in the offset it was written in. */
export function tagText(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split("-").map(Number);
  return `${t}. ${m}. ${j}`;
}

/** „Optik, alles vor dem 1. 12. 2026“: what a reset forgets, for the window and the list. */
export function bereichText(fach: string | null, vor: string | null): string {
  return `${fach ?? "Alle Fächer"}, alles ${vor ? `vor dem ${tagText(vor)}` : "bis heute"}`;
}

/** The lines of the confirmation window, from the numbers the core computed. */
export function vorschauZeilen(v: ZuruecksetzenVorschau, verlauf: boolean): string[] {
  const z = [
    `${v.karten} ${v.karten === 1 ? "Karte wandert" : "Karten wandern"} in den Papierkorb`,
    `${v.wiederholungen} ${v.wiederholungen === 1 ? "Wiederholung zählt" : "Wiederholungen zählen"} nicht mehr (die Wiederholung beginnt neu)`,
    `Stufen und Belege im Gehirn zählen nicht mehr${v.belege > 0 ? ` (${v.belege})` : ""}`,
  ];
  if (verlauf) z.push("Verlauf und Lernzeit davor werden ausgeblendet");
  return z;
}

function zeileText(z: Zurueckgesetzt): string {
  // `bis` at the moment of the reset is „bis heute“, otherwise 00:00 of the chosen day.
  const vor = z.bis === z.t ? null : z.bis;
  const fach = z.fach ? (z.fach_titel ?? "ein gelöschtes Fach") : null;
  return `${tagText(z.t)} · ${bereichText(fach, vor)}${z.verlauf ? " · mit Verlauf" : ""}`;
}

/** Settings › Lernen: forget the learning state, with the numbers first and undo at any time. */
export function LernstandZuruecksetzen() {
  const [faecher, setFaecher] = useState<FachZeile[]>([]);
  const [fach, setFach] = useState("");
  const [mitDatum, setMitDatum] = useState(false);
  const [datum, setDatum] = useState("");
  const [verlauf, setVerlauf] = useState(false);
  const [liste, setListe] = useState<Zurueckgesetzt[] | null>(null);
  const [vorschlaege, setVorschlaege] = useState<ZuruecksetzenVorschlag[]>([]);
  // The window shows the choice it was opened with: the form, or a proposal of the tutor.
  const [fenster, setFenster] = useState<{
    zahlen: ZuruecksetzenVorschau;
    auswahl: ZuruecksetzenAuswahl;
    titel: string | null;
    vorschlag: string | null;
  } | null>(null);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const ladeSeqRef = useRef(0);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);

  function neuLaden() {
    const seq = ++ladeSeqRef.current;
    zuruecksetzenListe().then(
      (l) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setListe(l);
      },
      (e) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setMeldung({ text: fehlerText(e), fehler: true });
      },
    );
    zuruecksetzenVorschlaege().then(
      (v) => {
        if (lebtRef.current && seq === ladeSeqRef.current) setVorschlaege(v);
      },
      () => {
        if (lebtRef.current && seq === ladeSeqRef.current) setVorschlaege([]);
      },
    );
  }

  useEffect(() => {
    lebtRef.current = true;
    faecherUebersicht().then(
      (u) => lebtRef.current && setFaecher(u.faecher),
      () => lebtRef.current && setFaecher([]),
    );
    neuLaden();
    return () => {
      lebtRef.current = false;
    };
  }, []);

  const auswahl: ZuruecksetzenAuswahl = {
    fach: fach || null,
    vor: mitDatum ? datum || null : null,
    verlauf,
  };
  const fachTitel = faecher.find((f) => f.id === fach)?.titel ?? null;

  async function ansehen(a = auswahl, titel = fachTitel, vorschlag: string | null = null) {
    if (laeuftRef.current) return;
    if (mitDatum && !datum && !vorschlag) {
      setMeldung({ text: "Bitte ein Datum wählen.", fehler: true });
      return;
    }
    laeuftRef.current = true;
    setMeldung(null);
    setLaeuft(true);
    try {
      const zahlen = await zuruecksetzenVorschau(a);
      if (lebtRef.current) setFenster({ zahlen, auswahl: a, titel, vorschlag });
    } catch (e) {
      if (lebtRef.current) setMeldung({ text: fehlerText(e), fehler: true });
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  /** „Ansehen …“: the form takes the proposal, and the window opens with its numbers. */
  function vorschlagAnsehen(v: ZuruecksetzenVorschlag) {
    if (laeuftRef.current) return;
    setFach(v.fach ?? "");
    setMitDatum(!!v.vor);
    setDatum(v.vor ?? "");
    setVerlauf(v.verlauf);
    const titel = v.fach ? (v.fach_titel ?? "ein gelöschtes Fach") : null;
    void ansehen({ fach: v.fach ?? null, vor: v.vor ?? null, verlauf: v.verlauf }, titel, v.vorschlag);
  }

  async function lassen(id: string) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    try {
      await zuruecksetzenVorschlagLassen(id);
      if (lebtRef.current) neuLaden();
    } catch (e) {
      if (lebtRef.current) setMeldung({ text: fehlerText(e), fehler: true });
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  async function bestaetigen() {
    if (!fenster || laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    try {
      await zuruecksetzenAusfuehren(fenster.auswahl, fenster.vorschlag);
      if (!lebtRef.current) return;
      setFenster(null);
      setMeldung({ text: "Zurückgesetzt. Rückgängig geht jederzeit hier unten.", fehler: false });
      neuLaden();
    } catch (e) {
      if (lebtRef.current) setMeldung({ text: fehlerText(e), fehler: true });
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  async function rueckgaengig(id: string) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    try {
      await zuruecksetzenAufheben(id);
      if (!lebtRef.current) return;
      setMeldung({ text: "Rückgängig gemacht.", fehler: false });
      neuLaden();
    } catch (e) {
      if (lebtRef.current) setMeldung({ text: fehlerText(e), fehler: true });
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  return (
    <div className="zuruecksetzen">
      {vorschlaege.map((v) => (
        <div className="einstellung zuruecksetzen-vorschlag" key={v.vorschlag}>
          <div className="einstellung-text">
            <span className="einstellung-name">Vom Tutor</span>
            <span>
              Vorschlag: {bereichText(v.fach ? (v.fach_titel ?? "ein gelöschtes Fach") : null, v.vor ?? null)}
            </span>
            <span className="einstellung-beschreibung">„{v.grund}“</span>
          </div>
          <div className="einstellung-wert">
            <button type="button" disabled={laeuft} onClick={() => vorschlagAnsehen(v)}>
              Ansehen …
            </button>
            <button type="button" disabled={laeuft} onClick={() => void lassen(v.vorschlag)}>
              Lassen
            </button>
          </div>
        </div>
      ))}
      <div className="einstellung">
        <div className="einstellung-text">
          <label className="einstellung-name" htmlFor="zs-bereich">
            Bereich
          </label>
        </div>
        <div className="einstellung-wert">
          <select id="zs-bereich" value={fach} onChange={(e) => setFach(e.target.value)}>
            <option value="">Alle Fächer</option>
            {faecher.map((f) => (
              <option key={f.id} value={f.id}>
                {f.titel}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="einstellung">
        <div className="einstellung-text">
          <span className="einstellung-name" id="zs-vergessen">
            Vergessen
          </span>
        </div>
        <div className="einstellung-wert" role="radiogroup" aria-labelledby="zs-vergessen">
          <label>
            <input type="radio" name="zs-bis" checked={!mitDatum} onChange={() => setMitDatum(false)} /> alles bis heute
          </label>
          <label>
            <input type="radio" name="zs-bis" checked={mitDatum} onChange={() => setMitDatum(true)} /> alles vor dem
          </label>
          <input
            type="date"
            aria-label="Datum"
            max={heuteIso()}
            value={datum}
            disabled={!mitDatum}
            onChange={(e) => setDatum(e.target.value)}
          />
        </div>
      </div>
      <div className="einstellung">
        <div className="einstellung-text">
          <label className="einstellung-name" htmlFor="zs-verlauf">
            Auch Verlauf und Lernzeit vergessen
          </label>
        </div>
        <div className="einstellung-wert">
          <input id="zs-verlauf" type="checkbox" checked={verlauf} onChange={(e) => setVerlauf(e.target.checked)} />
        </div>
      </div>
      <p>
        <button type="button" className="gefahr" disabled={laeuft} onClick={() => void ansehen()}>
          Zurücksetzen …
        </button>
      </p>
      <p className="klein gedaempft">Bleibt immer: {BLEIBT}.</p>
      {meldung && (
        <p className={meldung.fehler ? "fehler klein" : "klein gedaempft"} role={meldung.fehler ? "alert" : "status"}>
          {meldung.text}
        </p>
      )}
      <h3 className="einstellung-name">Bisher zurückgesetzt</h3>
      <ul className="zuruecksetzen-liste" data-testid="zuruecksetzen-liste">
        {liste?.length === 0 && <li className="gedaempft">noch nie</li>}
        {liste?.map((z) => (
          <li key={z.id}>
            <span>
              {zeileText(z)}
              {z.aufgehoben && <i> · rückgängig gemacht</i>}
            </span>
            {!z.aufgehoben && (
              <button type="button" disabled={laeuft} onClick={() => void rueckgaengig(z.id)}>
                Rückgängig
              </button>
            )}
          </li>
        ))}
      </ul>
      {fenster && (
        <Dialog aria-labelledby="zs-fenster-titel" onSchliessen={() => setFenster(null)} portal>
          <h2 id="zs-fenster-titel">Lernstand zurücksetzen?</h2>
          <p>{bereichText(fenster.titel, fenster.auswahl.vor)}:</p>
          <ul>
            {vorschauZeilen(fenster.zahlen, fenster.auswahl.verlauf).map((z) => (
              <li key={z}>{z}</li>
            ))}
          </ul>
          <p className="klein gedaempft">Bleibt: {BLEIBT}. Rückgängig geht jederzeit.</p>
          <p className="zuruecksetzen-knoepfe">
            <button type="button" onClick={() => setFenster(null)}>
              Abbrechen
            </button>
            <button type="button" className="primaer" disabled={laeuft} onClick={() => void bestaetigen()}>
              Zurücksetzen
            </button>
          </p>
        </Dialog>
      )}
    </div>
  );
}
