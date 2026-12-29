import { useEffect, useRef, useState } from "react";
import { faecherUebersicht, type FachZeile } from "../api";
import { Dialog } from "../design/Dialog";
import {
  formatiereDatum,
  leseAppSprache,
  uebersetze,
  useAppSprache,
  type AppSprache,
} from "./appSprache";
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

function bleibtText(sprache: AppSprache): string {
  return uebersetze(
    sprache,
    "Material, Lektionen, Tafeln, Themen, Plan und Fristen",
    "Materials, lessons, boards, topics, study plan, and deadlines",
  );
}

/** Today as `YYYY-MM-DD` in local time: the latest day the date field offers. */
function heuteIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** „1. 12. 2026“ (DE) or „Dec 1, 2026“ (EN) from the date part of an ISO string, in the offset it was written in. */
export function tagText(iso: string, sprache: AppSprache = leseAppSprache()): string {
  const tag = iso.slice(0, 10);
  if (sprache === "en") {
    return formatiereDatum(tag, { year: "numeric", month: "short", day: "numeric" }, "en");
  }
  const [j, m, t] = tag.split("-").map(Number);
  return `${t}. ${m}. ${j}`;
}

/** „Optik, alles vor dem 1. 12. 2026“ / „Optics, everything before Dec 1, 2026“: what a reset forgets. */
export function bereichText(
  fach: string | null,
  vor: string | null,
  sprache: AppSprache = leseAppSprache(),
): string {
  const fachName = fach ?? uebersetze(sprache, "Alle Fächer", "All subjects");
  if (sprache === "en") {
    return `${fachName}, everything ${vor ? `before ${tagText(vor, "en")}` : "up to today"}`;
  }
  return `${fachName}, alles ${vor ? `vor dem ${tagText(vor, "de")}` : "bis heute"}`;
}

/** The lines of the confirmation window, from the numbers the core computed. */
export function vorschauZeilen(
  v: ZuruecksetzenVorschau,
  verlauf: boolean,
  sprache: AppSprache = leseAppSprache(),
): string[] {
  const z = [
    uebersetze(
      sprache,
      `${v.karten} ${v.karten === 1 ? "Karte wandert" : "Karten wandern"} in den Papierkorb`,
      `${v.karten} ${v.karten === 1 ? "card moves" : "cards move"} to trash`,
    ),
    uebersetze(
      sprache,
      `${v.wiederholungen} ${v.wiederholungen === 1 ? "Wiederholung zählt" : "Wiederholungen zählen"} nicht mehr (die Wiederholung beginnt neu)`,
      `${v.wiederholungen} ${v.wiederholungen === 1 ? "review no longer counts" : "reviews no longer count"} (review starts over)`,
    ),
    uebersetze(
      sprache,
      `Stufen und Belege im Gehirn zählen nicht mehr${v.belege > 0 ? ` (${v.belege})` : ""}`,
      `Levels and evidence in Brain no longer count${v.belege > 0 ? ` (${v.belege})` : ""}`,
    ),
  ];
  if (verlauf) {
    z.push(
      uebersetze(
        sprache,
        "Verlauf und Lernzeit davor werden ausgeblendet",
        "History and study time before that will be hidden",
      ),
    );
  }
  return z;
}

function zeileText(z: Zurueckgesetzt, sprache: AppSprache): string {
  // `bis` at the moment of the reset is „bis heute“, otherwise 00:00 of the chosen day.
  const vor = z.bis === z.t ? null : z.bis;
  const fach = z.fach ? (z.fach_titel ?? uebersetze(sprache, "ein gelöschtes Fach", "a deleted subject")) : null;
  const verlaufHinweis = z.verlauf ? uebersetze(sprache, " · mit Verlauf", " · with history") : "";
  return `${tagText(z.t, sprache)} · ${bereichText(fach, vor, sprache)}${verlaufHinweis}`;
}

/** Settings › Lernen: forget the learning state, with the numbers first and undo at any time. */
export function LernstandZuruecksetzen() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const bleibt = bleibtText(sprache);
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
        if (lebtRef.current && seq === ladeSeqRef.current) setMeldung({ text: fehlerText(e, sprache), fehler: true });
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
      setMeldung({ text: t("Bitte ein Datum wählen.", "Please choose a date."), fehler: true });
      return;
    }
    laeuftRef.current = true;
    setMeldung(null);
    setLaeuft(true);
    try {
      const zahlen = await zuruecksetzenVorschau(a);
      if (lebtRef.current) setFenster({ zahlen, auswahl: a, titel, vorschlag });
    } catch (e) {
      if (lebtRef.current) setMeldung({ text: fehlerText(e, sprache), fehler: true });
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
    const titel = v.fach ? (v.fach_titel ?? t("ein gelöschtes Fach", "a deleted subject")) : null;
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
      if (lebtRef.current) setMeldung({ text: fehlerText(e, sprache), fehler: true });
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
      setMeldung({
        text: t(
          "Zurückgesetzt. Rückgängig geht jederzeit hier unten.",
          "Reset complete. You can undo it anytime below.",
        ),
        fehler: false,
      });
      neuLaden();
    } catch (e) {
      if (lebtRef.current) setMeldung({ text: fehlerText(e, sprache), fehler: true });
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
      setMeldung({ text: t("Rückgängig gemacht.", "Undone."), fehler: false });
      neuLaden();
    } catch (e) {
      if (lebtRef.current) setMeldung({ text: fehlerText(e, sprache), fehler: true });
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
            <span className="einstellung-name">{t("Vom Tutor", "From Tutor")}</span>
            <span>
              {t("Vorschlag", "Suggestion")}:{" "}
              {bereichText(
                v.fach ? (v.fach_titel ?? t("ein gelöschtes Fach", "a deleted subject")) : null,
                v.vor ?? null,
                sprache,
              )}
            </span>
            <span className="einstellung-beschreibung">
              {t(`„${v.grund}“`, `“${v.grund}”`)}
            </span>
          </div>
          <div className="einstellung-wert">
            <button type="button" disabled={laeuft} onClick={() => vorschlagAnsehen(v)}>
              {t("Ansehen …", "Review …")}
            </button>
            <button type="button" disabled={laeuft} onClick={() => void lassen(v.vorschlag)}>
              {t("Lassen", "Dismiss")}
            </button>
          </div>
        </div>
      ))}
      <div className="einstellung">
        <div className="einstellung-text">
          <label className="einstellung-name" htmlFor="zs-bereich">
            {t("Bereich", "Scope")}
          </label>
        </div>
        <div className="einstellung-wert">
          <select id="zs-bereich" value={fach} onChange={(e) => setFach(e.target.value)}>
            <option value="">{t("Alle Fächer", "All subjects")}</option>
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
            {t("Vergessen", "Forget")}
          </span>
        </div>
        <div className="einstellung-wert" role="radiogroup" aria-labelledby="zs-vergessen">
          <label>
            <input type="radio" name="zs-bis" checked={!mitDatum} onChange={() => setMitDatum(false)} />{" "}
            {t("alles bis heute", "everything up to today")}
          </label>
          <label>
            <input type="radio" name="zs-bis" checked={mitDatum} onChange={() => setMitDatum(true)} />{" "}
            {t("alles vor dem", "everything before")}
          </label>
          <input
            type="date"
            aria-label={t("Datum", "Date")}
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
            {t("Auch Verlauf und Lernzeit vergessen", "Also forget history and study time")}
          </label>
        </div>
        <div className="einstellung-wert">
          <input id="zs-verlauf" type="checkbox" checked={verlauf} onChange={(e) => setVerlauf(e.target.checked)} />
        </div>
      </div>
      <p>
        <button type="button" className="gefahr" disabled={laeuft} onClick={() => void ansehen()}>
          {t("Zurücksetzen …", "Reset …")}
        </button>
      </p>
      <p className="klein gedaempft">
        {t("Bleibt immer", "Always kept")}: {bleibt}.
      </p>
      {meldung && (
        <p className={meldung.fehler ? "fehler klein" : "klein gedaempft"} role={meldung.fehler ? "alert" : "status"}>
          {meldung.text}
        </p>
      )}
      <h3 className="einstellung-name">{t("Bisher zurückgesetzt", "Past resets")}</h3>
      <ul className="zuruecksetzen-liste" data-testid="zuruecksetzen-liste">
        {liste?.length === 0 && <li className="gedaempft">{t("noch nie", "none yet")}</li>}
        {liste?.map((z) => (
          <li key={z.id}>
            <span>
              {zeileText(z, sprache)}
              {z.aufgehoben && <i>{t(" · rückgängig gemacht", " · undone")}</i>}
            </span>
            {!z.aufgehoben && (
              <button type="button" disabled={laeuft} onClick={() => void rueckgaengig(z.id)}>
                {t("Rückgängig", "Undo")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {fenster && (
        <Dialog aria-labelledby="zs-fenster-titel" onSchliessen={() => setFenster(null)} portal>
          <h2 id="zs-fenster-titel">{t("Lernstand zurücksetzen?", "Reset learning progress?")}</h2>
          <p>{bereichText(fenster.titel, fenster.auswahl.vor, sprache)}:</p>
          <ul>
            {vorschauZeilen(fenster.zahlen, fenster.auswahl.verlauf, sprache).map((z) => (
              <li key={z}>{z}</li>
            ))}
          </ul>
          <p className="klein gedaempft">
            {t(`Bleibt: ${bleibt}. Rückgängig geht jederzeit.`, `Kept: ${bleibt}. You can undo this anytime.`)}
          </p>
          <p className="zuruecksetzen-knoepfe">
            <button type="button" onClick={() => setFenster(null)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="button" className="primaer" disabled={laeuft} onClick={() => void bestaetigen()}>
              {t("Zurücksetzen", "Reset")}
            </button>
          </p>
        </Dialog>
      )}
    </div>
  );
}
