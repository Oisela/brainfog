import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Dialog } from "../design/Dialog";
import { istAltGr } from "../layout/tastatur";
import { useTutorBelegen } from "../tutor/frei/belegt";
import {
  ausschnittSetzen,
  korrekturKeyDa,
  korrekturVorschlaege,
  pdfStand,
  probeAbgeben,
  probeAufgaben,
  probeAuswertung,
  probeErwarten,
  probeKorrigieren,
  probePausieren,
  probeStarten,
  probeUhr,
  probeWeiter,
  type Auswertung,
  type Fehlertyp,
  type KorrekturVorschlag,
  type PdfStand,
  type PruefungKurz,
  type Teilaufgabe,
  type TeilErgebnis,
  type UhrDaten,
} from "../api";
import { Abbildung } from "../bild/Abbildung";
import { SymbolBild } from "../design/SymbolBild";
import { Markdown } from "../markdown/Markdown";
import { steuerungProbe, type SteuerLage } from "../steuerung/api";
import { lies, schreib } from "../einstellungen/speicher";
import { WasDran } from "../steuerung/WasDran";
import { probeEntwurfLaden, probeEntwurfLoeschen } from "../pruefung/api";
import { ProbeSchreibAnsicht } from "../pruefung/ProbeSchreibAnsicht";
import type { ProbeZiel } from "./Altpruefungen";
import { KorrekturTutor } from "./KorrekturTutor";
import { Nachuebung } from "./Nachuebung";
import { PdfFenster, type PdfSprung } from "./PdfFenster";
import { AusschnittBild, mitAusschnitt, ProbeAusschnitte, type TeilOrt } from "./ProbeAusschnitt";
import { Ablauf, Erlaubt, merkeAblaufGesehen, PdfHinweis } from "./ProbeStart";
import {
  brauchtErwartung,
  differenzSatz,
  einschaetzungText,
  FEHLERTYPEN,
  fehlertypFuerTaste,
  fehlertypText,
  haeufigsteFehler,
  ignoriertText,
  kiStandText,
  limitVorgabe,
  noteText,
  parseLimit,
  parsePunkte,
  punkteText,
  restAnteil,
  restText,
  teilTitel,
  tempoSatz,
  ueberzogenText,
  unterpunkt,
  zahlText,
  ZEIT_UM_TEXT,
} from "./pruefungen-darstellung";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./probepruefung.css";

type Phase = "start" | "rechnen" | "nach" | "rahmen";

/** Text or PDF: the last choice stays, it is a matter of habit. */
const ANSICHT_SCHLUESSEL = "probe-aufgaben-als";

/** One line of Markdown (a title may hold formulas) that stays in its row. */
function TitelText({ text, className = "probe-teil-titel" }: { text: string; className?: string }) {
  return (
    <span className={className}>
      <Markdown text={text} />
    </span>
  );
}

/** Number and title of a linked task. */
function TeilName({ nr, titel }: { nr: string; titel?: string | null }) {
  return (
    <span className="probe-teil-name">
      <span className="mono">{nr}</span>
      {titel && <TitelText text={titel} />}
    </span>
  );
}

/** A part as a heading: its number in the margin, its topic, and what it asks for below. */
function TeilKopf({ nr, titel }: { nr: string; titel?: string | null }) {
  const t = titel ? teilTitel(titel) : null;
  return (
    <span className="probe-kopfzeile">
      <span className="probe-nr mono">{nr}</span>
      {t && (
        <span className="probe-kopftext">
          <TitelText text={t.kopf} />
          {t.rest && <TitelText text={t.rest} className="probe-teil-titel probe-teil-rest" />}
        </span>
      )}
    </span>
  );
}

/** A linked past exam task as "I.1 Fermigas: …", formulas set. */
function UnterpunktName({ titel }: { titel: string }) {
  const u = unterpunkt(titel);
  return u.nr === null ? (
    <TitelText text={u.text} className="probe-teil-titel probe-teil-titel-allein" />
  ) : (
    <TeilName nr={u.nr} titel={u.text} />
  );
}

/**
 * The task texts of one part, folded. While the clock runs only the task is shown, never
 * hints or the solution. Without a linked lesson the exam sheet is named instead.
 */
function AufgabeText({ teil, blatt }: { teil: Teilaufgabe; blatt: string | null }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const texte = teil.altaufgaben ?? [];
  if (texte.length === 0) {
    const wo = teil.link ?? blatt;
    return wo ? <p className="gedaempft klein">{tr("Aufgabenblatt:", "Problem sheet:")} {wo}</p> : null;
  }
  return (
    <div className="probe-unterpunkte">
      {texte.map((a) => (
        <details key={a.lektion} className="probe-text">
          <summary>{texte.length > 1 ? <UnterpunktName titel={a.titel} /> : tr("Aufgabentext", "Problem text")}</summary>
          <div className="probe-text-inhalt">
            {a.bilder?.map((b, i) => (
              <Abbildung key={i} pfad={b.pfad} text={b.text} />
            ))}
            <Markdown text={a.aufgabe} />
          </div>
        </details>
      ))}
    </div>
  );
}

function Aufgabenliste({
  pruefung,
  teile,
}: {
  pruefung: PruefungKurz | null;
  teile: Teilaufgabe[] | null;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  if (!pruefung) return null;
  const blatt = pruefung.link ?? null;
  if (!teile || teile.length === 0) {
    return blatt ? <p className="gedaempft">{tr("Aufgabenblatt:", "Problem sheet:")} {blatt}</p> : null;
  }
  return (
    <ol className="liste-schlicht probe-aufgaben" aria-label={tr("Teilaufgaben", "Sub-problems")}>
      {teile.map((t) => (
        <li key={t.nr} className="probe-teil">
          <span className="probe-teil-kopf">
            <TeilKopf nr={t.nr} titel={t.titel} />
            <span className="probe-punkte">{punkteText(t.punkte)}</span>
          </span>
          <AufgabeText teil={t} blatt={blatt} />
        </li>
      ))}
    </ol>
  );
}

/** The parts beside the PDF: what they are worth and, where the data knows it, their page. */
function TeileNebenPdf({
  teile,
  seiten,
  onSeite,
  rahmenNr,
  onRahmenNr,
}: {
  teile: Teilaufgabe[] | null;
  seiten: ReadonlyMap<string, TeilOrt>;
  onSeite: (seite: number) => void;
  /** FX3: the part the next frame in the PDF is kept for; without `onRahmenNr` no frame can be set. */
  rahmenNr?: string | null;
  onRahmenNr?: (nr: string) => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  if (!teile || teile.length === 0) return null;
  return (
    <ol className="liste-schlicht probe-pdf-teile" aria-label={tr("Teilaufgaben", "Sub-problems")}>
      {teile.map((t) => {
        const seite = seiten.get(t.nr)?.seite;
        return (
          <li key={t.nr}>
            <TeilKopf nr={t.nr} titel={t.titel} />
            <span className="probe-punkte">{punkteText(t.punkte)}</span>
            {seite !== undefined && (
              <button className="verweis klein" onClick={() => onSeite(seite)}>
                {tr(`Seite ${seite}`, `Page ${seite}`)}
              </button>
            )}
            {onRahmenNr && (
              <button className="verweis klein" aria-pressed={rahmenNr === t.nr} onClick={() => onRahmenNr(t.nr)}>
                {t.ausschnitt ? tr("Rahmen ändern", "Edit frame") : tr("Rahmen setzen", "Set frame")}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The task of a part for the self-correction (UI2): its cut-out of the exam PDF where there is
 * one, else the task text of its linked lessons, else where the sheet is. Open, because the
 * correction reads the task next to the points.
 */
function Angabe({ teil, ort, blatt }: { teil: Teilaufgabe | undefined; ort: TeilOrt | undefined; blatt: string | null }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  if (!teil) return null;
  const texte = teil.altaufgaben ?? [];
  const bild = ort && teil.ausschnitt ? <AusschnittBild ort={ort} bereich={teil.ausschnitt} nr={teil.nr} /> : null;
  if (!bild && texte.length === 0 && !(teil.link ?? blatt)) return null;
  return (
    <details className="probe-text korrektur-angabe" open>
      <summary>{tr("Aufgabe", "Problem")}</summary>
      <div className="probe-text-inhalt">
        {bild}
        {!bild &&
          texte.map((a) => (
            <div key={a.lektion} className="stapel">
              {a.bilder?.map((b, i) => (
                <Abbildung key={i} pfad={b.pfad} text={b.text} />
              ))}
              <Markdown text={a.aufgabe} />
            </div>
          ))}
        {!bild && texte.length === 0 && <p className="gedaempft klein">{tr("Aufgabenblatt:", "Problem sheet:")} {teil.link ?? blatt}</p>}
      </div>
    </details>
  );
}

/** The solutions of a part's linked lessons, folded, for the self-correction. */
function Loesungen({ teil }: { teil: Teilaufgabe | undefined }) {
  const [sprache] = useAppSprache();
  const texte = (teil?.altaufgaben ?? []).filter((a) => a.loesung);
  if (texte.length === 0) return null;
  return (
    <details className="probe-text korrektur-loesung">
      <summary>{uebersetze(sprache, "Lösung ansehen", "Show solution")}</summary>
      <div className="probe-text-inhalt">
        {texte.map((a) => (
          <div key={a.lektion} className="stapel">
            {texte.length > 1 && (
              <div className="probe-unterpunkt-kopf">
                <UnterpunktName titel={a.titel} />
              </div>
            )}
            <Markdown text={a.loesung ?? ""} />
          </div>
        ))}
      </div>
    </details>
  );
}

function KorrekturZeile({
  probe,
  teil,
  daten,
  eingabe,
  onGespeichert,
  mitTutor,
  vorschlag,
  ort,
  blatt,
  antwort,
}: {
  probe: string;
  teil: TeilErgebnis;
  /** The part as the exam list knows it: title, task and linked solutions. */
  daten: Teilaufgabe | undefined;
  /** Where the part's PDF lies on this device, for its cut-out. */
  ort?: TeilOrt;
  /** The exam's own sheet link, when the part has none. */
  blatt: string | null;
  eingabe: (el: HTMLInputElement | null) => void;
  onGespeichert: () => void;
  /** A key is there: the part can go to the tutor. */
  mitTutor: boolean;
  vorschlag: KorrekturVorschlag | null;
  /** Written answer restored from the draft in read-only form. */
  antwort?: string;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [punkte, setPunkte] = useState(teil.erreicht === null ? "" : zahlText(teil.erreicht));
  const [fehlertyp, setFehlertyp] = useState<Fehlertyp | null>(teil.fehler);
  const [notiz, setNotiz] = useState(teil.notiz ?? "");
  const [meldung, setMeldung] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState(teil.erreicht !== null);
  // Taken over into the fields, not saved: that stays a step of its own.
  const [uebernommen, setUebernommen] = useState<string | null>(null);
  const punkteFeld = useRef<HTMLInputElement | null>(null);

  function uebernehme(v: KorrekturVorschlag) {
    setPunkte(zahlText(v.punkte ?? 0));
    if (v.fehler) setFehlertyp(v.fehler as Fehlertyp);
    setUebernommen(v.id);
    setMeldung(null);
    setGespeichert(false);
    punkteFeld.current?.focus();
  }

  async function speichern() {
    const wert = parsePunkte(punkte, teil.max);
    if (wert === null) {
      setMeldung(tr(`0 bis ${zahlText(teil.max)} in halben Punkten`, `0 to ${zahlText(teil.max)} in half-point steps`));
      return;
    }
    try {
      await probeKorrigieren(probe, teil.nr, wert, fehlertyp, notiz.trim() || null, uebernommen);
      setMeldung(null);
      setGespeichert(true);
      onGespeichert();
    } catch (e) {
      setMeldung(String(e));
    }
  }

  function onTaste(e: KeyboardEvent<HTMLLIElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void speichern();
    }
  }

  // The digits 1 to 8 pick the error type only on the error group, so they stay usable
  // as numbers in the points field.
  function onFehlerTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typ = fehlertypFuerTaste(e.key);
    if (typ) {
      setFehlertyp((alt) => (alt === typ ? null : typ));
      setMeldung(null);
      setGespeichert(false);
      e.preventDefault();
    } else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
      setFehlertyp(null);
      setMeldung(null);
      setGespeichert(false);
      e.preventDefault();
    }
  }

  return (
    <li className="korrektur-zeile" onKeyDown={onTaste}>
      <span className="korrektur-nr">
        <TeilKopf nr={teil.nr} titel={daten?.titel} />
        {teil.familie && <span className="gedaempft klein korrektur-familie">{teil.familie}</span>}
      </span>
      <label className="korrektur-punkte">
        <span className="gedaempft">{tr("von", "of")} {zahlText(teil.max)}</span>
        <input
          ref={(el) => {
            punkteFeld.current = el;
            eingabe(el);
          }}
          inputMode="decimal"
          size={4}
          aria-label={tr(`Punkte für Teilaufgabe ${teil.nr}`, `Points for sub-problem ${teil.nr}`)}
          value={punkte}
          onChange={(e) => {
            setPunkte(e.target.value);
            setMeldung(null);
            setGespeichert(false);
          }}
        />
      </label>
      <div
        className="fehlertypen"
        role="group"
        tabIndex={0}
        aria-label={tr("Fehlertyp, Tasten 1 bis 8, optional", "Error type, keys 1 to 8, optional")}
        onKeyDown={onFehlerTaste}
      >
        {FEHLERTYPEN.map((f) => (
          <button
            key={f.typ}
            type="button"
            tabIndex={-1}
            aria-pressed={fehlertyp === f.typ}
            title={`${f.text} (${f.taste})`}
            onClick={() => {
              setFehlertyp((alt) => (alt === f.typ ? null : f.typ));
              setMeldung(null);
              setGespeichert(false);
            }}
          >
            <kbd>{f.taste}</kbd> {f.text}
          </button>
        ))}
      </div>
      <input
        className="korrektur-notiz"
        placeholder={tr("Notiz (optional)", "Note (optional)")}
        aria-label={tr(`Notiz zu Teilaufgabe ${teil.nr}`, `Note for sub-problem ${teil.nr}`)}
        value={notiz}
        onChange={(e) => {
          setNotiz(e.target.value);
          setMeldung(null);
          setGespeichert(false);
        }}
      />
      <span className="gedaempft korrektur-status" aria-live="polite">
        {meldung ??
          (gespeichert
            ? tr("gespeichert", "saved")
            : uebernommen
              ? tr("Vom Tutor übernommen, Enter speichert", "Adopted from tutor, press Enter to save")
              : tr("Enter speichert", "Enter saves"))}
      </span>
      {teil.vom_tutor && gespeichert && (
        <span className="gedaempft klein">
          {teil.tutor_punkte != null
            ? tr(`Vom Tutor vorgeschlagen: ${zahlText(teil.tutor_punkte)}`, `Suggested by tutor: ${zahlText(teil.tutor_punkte)}`)
            : tr("Nach einem Vorschlag des Tutors", "Based on a tutor suggestion")}
        </span>
      )}
      <Angabe teil={daten} ort={ort} blatt={blatt} />
      {antwort?.trim() && (
        <details className="probe-text korrektur-antwort" open>
          <summary>{tr("Deine Antwort", "Your answer")}</summary>
          <div className="probe-text-inhalt">
            <Markdown text={antwort} />
          </div>
        </details>
      )}
      <Loesungen teil={daten} />
      {mitTutor && <KorrekturTutor probe={probe} nr={teil.nr} start={vorschlag} onUebernehmen={uebernehme} />}
    </li>
  );
}

/** Entries the core did not count; shown during the correction too, not only at the end. */
function NichtGewertet({ a }: { a: Auswertung }) {
  const [sprache] = useAppSprache();
  if (a.ignoriert.length === 0) return null;
  return (
    <ul className="liste-schlicht gedaempft hinweis" aria-label={uebersetze(sprache, "Nicht gewertete Einträge", "Uncounted entries")}>
      {a.ignoriert.map((i, k) => (
        <li key={k}>{ignoriertText(i)}</li>
      ))}
    </ul>
  );
}

function AuswertungBlock({ a, onEnde }: { a: Auswertung; onEnde: () => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const tempo = tempoSatz(a.minuten_pro_punkt, a.soll_minuten_pro_punkt, a.minuten);
  const fehler = haeufigsteFehler(a.fehler);
  const [lage, setLage] = useState<SteuerLage | null>(null);
  // Correcting again changes what follows from the exam.
  const korrektur = JSON.stringify(a.teilaufgaben);
  useEffect(() => {
    let aktuell = true;
    // What follows from it is a help on top: the evaluation stands without it.
    steuerungProbe(a.probe).then(
      (l) => aktuell && setLage(l),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [a.probe, korrektur]);
  return (
    <section className="karte stapel auswertung" aria-labelledby="auswertung-titel">
      <h2 id="auswertung-titel">{tr("Auswertung", "Results")}</h2>
      <p className="auswertung-punkte">
        {punkteText(a.erreicht)} {tr("von", "of")} {zahlText(a.max)}
        {a.erwartet !== null && (
          <span className="gedaempft"> · {tr("erwartet:", "expected:")} {zahlText(a.erwartet)}</span>
        )}
      </p>
      {a.note && <p className="note">{noteText(a.note)}</p>}
      {a.differenz !== null && <p>{differenzSatz(a.differenz)}</p>}
      {tempo && <p>{tempo}</p>}
      {a.ueberzogen_min > 0 && (
        <p className="gedaempft">
          {tr(`${zahlText(a.ueberzogen_min)} Min. über dem Limit weitergerechnet.`, `Worked ${zahlText(a.ueberzogen_min)} min past the limit.`)}
        </p>
      )}
      {a.pro_familie.length > 0 && (
        <>
          <h3>{tr("Je Familie", "By family")}</h3>
          <ul className="liste-schlicht">
            {a.pro_familie.map((f) => (
              <li key={f.familie}>
                {f.familie}
                <span className="gedaempft">
                  {" "}
                  · {zahlText(f.erreicht)} {tr("von", "of")} {zahlText(f.max)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {fehler.length > 0 && (
        <>
          <h3>{tr("Häufigste Fehlertypen", "Most frequent error types")}</h3>
          <ul className="liste-schlicht">
            {fehler.map((f) => (
              <li key={f.typ}>
                {fehlertypText(f.typ)}
                <span className="gedaempft"> · {f.anzahl}×</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Nachuebung probe={a.probe} korrektur={korrektur} onStart={onEnde} />
      {lage && (
        <WasDran
          lage={lage}
          ebene="h3"
          ruhig={tr(
            "In dieser Probeprüfung hat nichts gehakt, was jetzt Vorrang hätte.",
            "Nothing in this mock exam stood out as urgent.",
          )}
          vorher={onEnde}
        />
      )}
    </section>
  );
}

/** Drift-sync interval against the core clock while calculating. */
export const UHR_DRIFT_SYNC_MS = 30_000;

export interface UhrStand {
  daten: UhrDaten;
  syncMs: number;
}

/** Local clock state derived from the last core snapshot via `Date.now()` offset. */
export function lokaleUhr(stand: UhrStand, jetztMs: number): UhrDaten {
  if (!stand.daten.laeuft || stand.daten.abgegeben) return stand.daten;
  const vergangenS = Math.max(0, Math.floor((jetztMs - stand.syncMs) / 1000));
  const rest_s = Math.max(0, stand.daten.rest_s - vergangenS);
  const ueberzogen_s =
    stand.daten.rest_s > vergangenS
      ? stand.daten.ueberzogen_s
      : stand.daten.ueberzogen_s + (vergangenS - stand.daten.rest_s);
  return {
    ...stand.daten,
    gerechnet_s: stand.daten.gerechnet_s + vergangenS,
    rest_s,
    ueberzogen_s,
  };
}

function useLokaleUhr(stand: UhrStand | null, onAblauf?: () => void): UhrDaten | null {
  const [jetztMs, setJetztMs] = useState(() => Date.now());
  const ablaufGemeldetRef = useRef(false);
  const onAblaufRef = useRef(onAblauf);
  onAblaufRef.current = onAblauf;

  useEffect(() => {
    setJetztMs(Date.now());
    ablaufGemeldetRef.current = stand === null || stand.daten.rest_s <= 0;
  }, [stand]);

  const laeuft = stand !== null && stand.daten.laeuft && !stand.daten.abgegeben;
  useEffect(() => {
    if (!laeuft || !stand) return;
    const id = window.setInterval(() => {
      const jetzt = Date.now();
      setJetztMs(jetzt);
      if (!ablaufGemeldetRef.current && lokaleUhr(stand, jetzt).rest_s === 0) {
        ablaufGemeldetRef.current = true;
        onAblaufRef.current?.();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [laeuft, stand]);

  return stand ? lokaleUhr(stand, jetztMs) : null;
}

/** Local 1-second clock display so `Probepruefung` itself does not re-render every second. */
export function ProbeUhrAnzeige({ stand, onAblauf }: { stand: UhrStand | null; onAblauf?: () => void }) {
  const [sprache] = useAppSprache();
  const aktuell = useLokaleUhr(stand, onAblauf);
  const pausiert = aktuell !== null && !aktuell.abgegeben && !aktuell.laeuft;
  return (
    <p className="rest" aria-live="off">
      {aktuell ? (pausiert ? `${restText(aktuell.rest_s)} · ${uebersetze(sprache, "pausiert", "paused")}` : restText(aktuell.rest_s)) : "…"}
    </p>
  );
}

function ProbeZeitBalken({ stand }: { stand: UhrStand | null }) {
  const aktuell = useLokaleUhr(stand);
  if (!aktuell) return null;
  const pausiert = !aktuell.abgegeben && !aktuell.laeuft;
  return (
    <span className={pausiert ? "probe-zeit pausiert" : "probe-zeit"} aria-hidden="true">
      <i style={{ transform: `scaleX(${restAnteil(aktuell.rest_s, aktuell.limit_s)})` }} />
    </span>
  );
}

export function Probepruefung({ ziel, onEnde }: { ziel: ProbeZiel; onEnde: () => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const titelId = useId();
  const titel = ziel.art === "weiter" ? ziel.titel : ziel.pruefung.titel;
  const pruefung = ziel.pruefung ?? null;
  // The list hides the parts of an untouched exam; a started mock exam fetches them itself.
  const verborgen = pruefung !== null && pruefung.teilaufgaben === null;
  const [probeTeile, setProbeTeile] = useState<Teilaufgabe[] | null>(null);
  const [phase, setPhase] = useState<Phase>(ziel.art === "neu" ? "start" : ziel.art === "rahmen" ? "rahmen" : "rechnen");
  // While the clock runs nothing may help, so the panel is gone from the whole app.
  useTutorBelegen(phase === "rechnen");
  const [probe, setProbe] = useState<string | null>(ziel.art === "weiter" ? ziel.probe : null);
  const [uhrStand, setUhrStand] = useState<UhrStand | null>(null);
  const uhr = uhrStand?.daten ?? null;
  const [auswertung, setAuswertung] = useState<Auswertung | null>(null);
  const [limit, setLimit] = useState(
    limitVorgabe(ziel.art === "neu" ? ziel.pruefung.dauer_min : null),
  );
  const [erwartung, setErwartung] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PdfStand | null>(null);
  const [pdfFehler, setPdfFehler] = useState<string | null>(null);
  const [pdfStandNr, setPdfStandNr] = useState(0);
  const [als, setAls] = useState(lies(ANSICHT_SCHLUESSEL) === "pdf" ? "pdf" : "text");
  const [schreibModus, setSchreibModus] = useState(false);
  const [entwurfAntworten, setEntwurfAntworten] = useState<Record<string, string>>({});
  const [hatEntwurf, setHatEntwurf] = useState(false);
  const schreibSpeichern = useRef<(() => Promise<void>) | null>(null);
  const [sprung, setSprung] = useState<PdfSprung | null>(null);
  const [teilSeiten, setTeilSeiten] = useState<ReadonlyMap<string, TeilOrt>>(new Map());
  // With cut-outs the parts show only their tasks; the whole PDF is one click away (PP1).
  const [ganz, setGanz] = useState(ziel.art === "rahmen");
  const wurzel = useRef<HTMLDivElement>(null);
  const punkteFelder = useRef<(HTMLInputElement | null)[]>([]);
  const erwartungFeld = useRef<HTMLInputElement>(null);
  const [mitTutor, setMitTutor] = useState(false);
  const [vorschlaege, setVorschlaege] = useState<KorrekturVorschlag[]>([]);

  const meldeFehler = (e: unknown) => setFehler(String(e));

  // One action at a time: key repeat or a double click must not start, pause or hand in twice.
  const beschaeftigt = useRef(false);
  const [startet, setStartet] = useState(false);
  const [aktionLaeuft, setAktionLaeuft] = useState(false);
  async function exklusiv(f: () => Promise<void>) {
    if (beschaeftigt.current) return;
    beschaeftigt.current = true;
    setAktionLaeuft(true);
    try {
      await f();
    } finally {
      beschaeftigt.current = false;
      setAktionLaeuft(false);
    }
  }

  const ladeAuswertung = useCallback(async (p: string) => {
    setAuswertung(await probeAuswertung(p));
  }, []);

  const syncUhrRef = useRef<(() => void) | null>(null);
  const syncUhr = useCallback(() => {
    syncUhrRef.current?.();
  }, []);

  // The clock itself is the core's; locally it ticks via `Date.now()` offset inside
  // `ProbeUhrAnzeige` and only drift-syncs with the core every 30 s, on actions, or at 0.
  useEffect(() => {
    if (phase !== "rechnen" || !probe) {
      syncUhrRef.current = null;
      return;
    }
    let aktuell = true;
    let laeuft = false;
    let beendet = false;
    let timer: number | undefined;
    // Only an error of the poll itself is cleared by a later successful poll; the error
    // of an action (e.g. a failed hand-in) must stay until the user acts again.
    let eigenerFehler = false;
    // The next request is scheduled only after the answer, so at most one is ever open.
    const frage = () => {
      if (!aktuell || laeuft || beendet) return;
      laeuft = true;
      window.clearTimeout(timer);
      timer = undefined;
      void probeUhr(probe)
        .then(async (u) => {
          if (!aktuell) return;
          setUhrStand({ daten: u, syncMs: Date.now() });
          if (eigenerFehler) {
            eigenerFehler = false;
            setFehler(null);
          }
          if (u.abgegeben) {
            beendet = true;
            await ladeAuswertung(probe);
            if (aktuell) setPhase("nach");
          }
        })
        .catch((e) => {
          if (!aktuell) return;
          eigenerFehler = true;
          meldeFehler(e);
        })
        .finally(() => {
          laeuft = false;
          if (aktuell && !beendet) timer = window.setTimeout(frage, UHR_DRIFT_SYNC_MS);
        });
    };
    syncUhrRef.current = frage;
    frage();
    return () => {
      aktuell = false;
      syncUhrRef.current = null;
      window.clearTimeout(timer);
    };
  }, [phase, probe, ladeAuswertung]);

  // Fetched again after the hand-in, when the core adds the solutions.
  useEffect(() => {
    if (!verborgen || !probe || phase === "start") return;
    let aktuell = true;
    probeAufgaben(probe)
      .then((t) => {
        if (aktuell) setProbeTeile(t);
      })
      .catch((e) => {
        if (aktuell) meldeFehler(e);
      });
    return () => {
      aktuell = false;
    };
  }, [verborgen, probe, phase]);
  const rohTeile = verborgen ? probeTeile : (pruefung?.teilaufgaben ?? null);
  // FX3: the frames he set in this sitting lie over the parts as they were read.
  const [gesetzt, setGesetzt] = useState<ReadonlyMap<string, Pick<Teilaufgabe, "link" | "ausschnitt">>>(new Map());
  const teile = useMemo(() => rohTeile?.map((t) => ({ ...t, ...gesetzt.get(t.nr) })) ?? null, [rohTeile, gesetzt]);
  const [rahmenNr, setRahmenNr] = useState<string | null>(null);
  // Never for an exam kept back: the core refuses it too.
  const kannRahmen = pruefung !== null && !pruefung.unberuehrt && !verborgen;
  async function setzeRahmen(seite: number, bereich: NonNullable<Teilaufgabe["ausschnitt"]>) {
    if (!pruefung || !rahmenNr) return;
    try {
      const link = await ausschnittSetzen(pruefung.id, rahmenNr, seite, bereich);
      setGesetzt((g) => new Map(g).set(rahmenNr, { link, ausschnitt: bereich }));
      // The first frame would flip the view to the cut-outs, away from the PDF he is framing in.
      setGanz(true);
      // On to the next part without a frame, so a whole sheet goes in one pass.
      const i = teile?.findIndex((t) => t.nr === rahmenNr) ?? -1;
      setRahmenNr(teile?.slice(i + 1).find((t) => !t.ausschnitt)?.nr ?? null);
      setFehler(null);
    } catch (e) {
      meldeFehler(e);
    }
  }
  const blattLink = pruefung?.link ?? teile?.find((t) => t.link)?.link ?? null;

  // Only a help: without an answer the exam runs on its task texts, as it always did.
  useEffect(() => {
    if (!blattLink) return;
    let aktuell = true;
    pdfStand(blattLink).then(
      (s) => aktuell && setPdf(s),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [blattLink, pdfStandNr]);

  useEffect(() => {
    const mitLink = (teile ?? []).filter((t) => t.link);
    if (mitLink.length === 0) return;
    let aktuell = true;
    Promise.all(mitLink.map((t) => pdfStand(t.link!))).then(
      (staende) => {
        if (!aktuell) return;
        const seiten = new Map<string, TeilOrt>();
        staende.forEach((s, i) => s?.seite && s.vorhanden && seiten.set(mitLink[i].nr, { datei: s.datei, seite: s.seite }));
        setTeilSeiten(seiten);
      },
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [teile]);

  // Only with a key, and only once the correction is on. The own correction works without it.
  useEffect(() => {
    if (phase !== "nach" || !probe) return;
    let aktuell = true;
    korrekturKeyDa().then(
      (da) => {
        if (!aktuell || !da) return;
        setMitTutor(true);
        korrekturVorschlaege(probe).then(
          (v) => aktuell && setVorschlaege(v),
          () => {},
        );
      },
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [phase, probe]);

  // Keep written answers readable during self-correction; the draft stays until explicitly discarded.
  useEffect(() => {
    if (phase !== "nach" || !probe) return;
    let aktuell = true;
    probeEntwurfLaden(probe).then(
      (entwurf) => {
        if (!aktuell || !entwurf) return;
        setEntwurfAntworten(entwurf.antworten);
        setHatEntwurf(true);
      },
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [phase, probe]);

  const hatText = teile?.some((t) => (t.altaufgaben ?? []).length > 0) ?? false;
  const pdfDa = pdf?.vorhanden === true && pdfFehler === null;
  const zeigePdf = pdf !== null && pdfDa && (als === "pdf" || !hatText || phase === "rahmen");

  useEffect(() => {
    if (phase === "nach" && auswertung && brauchtErwartung(auswertung)) {
      erwartungFeld.current?.focus();
    }
  }, [phase, auswertung]);

  function starte() {
    if (ziel.art !== "neu") return Promise.resolve();
    const min = parseLimit(limit);
    if (min === null) {
      setFehler(tr("Das Limit braucht ganze Minuten, mindestens 1.", "The limit needs whole minutes, at least 1."));
      return Promise.resolve();
    }
    return exklusiv(async () => {
      setStartet(true);
      try {
        setFehler(null);
        setProbe(await probeStarten(ziel.pruefung.id, min));
        merkeAblaufGesehen();
        setPhase("rechnen");
      } catch (e) {
        meldeFehler(e);
      } finally {
        setStartet(false);
      }
    });
  }

  function pauseOderWeiter() {
    if (!probe || !uhr || uhr.abgegeben) return Promise.resolve();
    return exklusiv(async () => {
      try {
        if (uhr.laeuft) await probePausieren(probe);
        else await probeWeiter(probe);
        setUhrStand({ daten: await probeUhr(probe), syncMs: Date.now() });
        setFehler(null);
      } catch (e) {
        meldeFehler(e);
      }
    });
  }

  function gibAb(): Promise<boolean> {
    if (!probe) return Promise.resolve(false);
    let erfolgreich = false;
    return exklusiv(async () => {
      try {
        setFehler(null);
        await schreibSpeichern.current?.();
        await probeAbgeben(probe);
        await ladeAuswertung(probe);
        setPhase("nach");
        erfolgreich = true;
      } catch (e) {
        meldeFehler(e);
      }
    }).then(() => erfolgreich);
  }

  async function entwurfVerwerfen() {
    if (!probe) return;
    try {
      await probeEntwurfLoeschen(probe);
      setEntwurfAntworten({});
      setHatEntwurf(false);
    } catch (e) {
      meldeFehler(e);
    }
  }

  async function speichereErwartung() {
    if (!probe || !auswertung) return;
    const wert = parsePunkte(erwartung, auswertung.max);
    if (wert === null) {
      setFehler(tr(`Bitte 0 bis ${zahlText(auswertung.max)} in halben Punkten.`, `Please enter 0 to ${zahlText(auswertung.max)} in half-point steps.`));
      return;
    }
    try {
      setFehler(null);
      await probeErwarten(probe, wert);
      await ladeAuswertung(probe);
      // The expectation field is gone now; continue in the first points field.
      window.setTimeout(() => punkteFelder.current[0]?.focus(), 0);
    } catch (e) {
      meldeFehler(e);
    }
  }

  // Latest handlers for the document listener below, without re-registering every second.
  const aktionen = useRef({ pauseOderWeiter, gibAb, onEnde, phase });
  aktionen.current = { pauseOderWeiter, gibAb, onEnde, phase };

  useEffect(() => {
    // Text fields keep their keys, and so does the enlarged image: Space on its close button
    // closes it instead of pausing the clock behind it.
    const imTextfeld = (t: EventTarget | null) =>
      t instanceof HTMLInputElement ||
      t instanceof HTMLTextAreaElement ||
      t instanceof HTMLSelectElement ||
      (t instanceof Element && t.closest(".bild-dialog") !== null);

    // Bubble phase on `document` runs before the shell's listener on `window`;
    // stopping propagation keeps the shell's shortcuts out of this full-screen mode.
    function onKey(e: globalThis.KeyboardEvent) {
      if (istAltGr(e)) return;
      const a = aktionen.current;
      const strg = e.ctrlKey || e.metaKey;
      if (e.repeat && (e.key === " " || e.key === "Enter")) {
        // Holding a key must not trigger an action again.
        if (a.phase === "rechnen" && (e.key === " " ? !imTextfeld(e.target) : strg)) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (a.phase === "rechnen" && e.key === " " && !imTextfeld(e.target)) {
        void a.pauseOderWeiter();
      } else if (a.phase === "rechnen" && e.key === "Enter" && strg) {
        void a.gibAb();
      } else {
        // Other Ctrl shortcuts (view switch) are blocked from the shell, but copy and
        // paste in the fields keep working because the default action is left alone.
        if (strg) e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    }
    // A button must not also "click" on Space; the key was already used above.
    function onKeyUp(e: globalThis.KeyboardEvent) {
      if (aktionen.current.phase === "rechnen" && e.key === " " && !imTextfeld(e.target)) {
        e.preventDefault();
      }
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // The PDF with the parts beside it: shared by the running exam and the plain frame view (FX3b).
  const pdfBereich = (
    <>
        {pdf && !pdfDa && (
          <PdfHinweis pdf={pdf} fehler={pdfFehler} onOrdner={() => setPdfStandNr((n) => n + 1)} />
        )}
        {zeigePdf && teile && !ganz && mitAusschnitt(teile, teilSeiten) ? (
          <div className="stapel">
            <ProbeAusschnitte
              teile={teile}
              orte={teilSeiten}
              kopf={(t) => (
                <>
                  <TeilKopf nr={t.nr} titel={t.titel} />
                  <span className="probe-punkte">{punkteText(t.punkte)}</span>
                </>
              )}
              onSeite={(seite) => {
                setGanz(true);
                setSprung((s) => ({ seite, nr: (s?.nr ?? 0) + 1 }));
              }}
            />
          </div>
        ) : zeigePdf ? (
          <div className="probe-pdf">
            <TeileNebenPdf
              teile={teile}
              seiten={teilSeiten}
              onSeite={(seite) => setSprung((s) => ({ seite, nr: (s?.nr ?? 0) + 1 }))}
              rahmenNr={rahmenNr}
              onRahmenNr={kannRahmen ? (nr) => setRahmenNr((r) => (r === nr ? null : nr)) : undefined}
            />
            <PdfFenster
              datei={pdf.datei}
              seite={pdf.seite ?? 1}
              sprung={sprung}
              onFehler={setPdfFehler}
              behalten={
                kannRahmen && rahmenNr
                  ? {
                      name: tr(`als Aufgabe ${rahmenNr} speichern`, `save as problem ${rahmenNr}`),
                      onRahmen: (seite, bereich) => void setzeRahmen(seite, bereich),
                    }
                  : undefined
              }
            />
          </div>
        ) : (
          <Aufgabenliste pruefung={pruefung} teile={teile} />
        )}
    </>
  );

  const zeitUm = uhr !== null && !uhr.abgegeben && uhr.rest_s === 0;
  const pausiert = uhr !== null && !uhr.abgegeben && !uhr.laeuft;
  const mitMitte = phase === "start" || (phase === "nach" && auswertung !== null && brauchtErwartung(auswertung));

  return (
    <Dialog
      schleier={false}
      className={zeigePdf && (phase === "rechnen" || phase === "rahmen") ? "probe probe-mit-pdf" : "probe"}
      aria-labelledby={titelId}
      ref={wurzel}
      fokusAuf={wurzel}
      onSchliessen={onEnde}
    >
      {/* Stays in sight while the tasks scroll: the clock and the two actions of the exam. */}
      <header className="probe-kopf">
        <div className="probe-kopf-innen">
          <div className="probe-kopf-titel">
            <h1 id={titelId}>{titel}</h1>
            <span className="gedaempft klein">
              <kbd>Esc</kbd> {tr("verlassen", "leave")} ·{" "}
              {phase === "rahmen"
                ? tr("gesetzte Rahmen sind schon gespeichert", "saved frames are kept")
                : tr("die Probeprüfung bleibt erhalten", "the mock exam stays saved")}
            </span>
          </div>
          {phase === "rechnen" ? (
            <div className="probe-uhr">
              <ProbeUhrAnzeige stand={uhrStand} onAblauf={syncUhr} />
              <div className="probe-knoepfe">
                <button className="mit-symbol" disabled={aktionLaeuft} onClick={() => void pauseOderWeiter()}>
                  <SymbolBild name={pausiert ? "weiter" : "pause"} />
                  {pausiert ? tr("Weiter", "Resume") : tr("Pause", "Pause")} <kbd>{tr("Leertaste", "Space")}</kbd>
                </button>
                <button className="primaer mit-symbol" disabled={aktionLaeuft} onClick={() => void gibAb()}>
                  <SymbolBild name="haken" />
                  {tr("Abgeben", "Submit")} <kbd>{tr("Strg+Enter", "Ctrl+Enter")}</kbd>
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="probe-schliessen" data-testid="probe-schliessen" onClick={onEnde}>
              {phase === "nach" && auswertung?.vollstaendig ? tr("Fertig", "Done") : tr("Schließen", "Close")}
            </button>
          )}
        </div>
        {phase === "rechnen" && <ProbeZeitBalken stand={uhrStand} />}
      </header>

      <div className="probe-innen">
        {phase === "start" && (
          <div className="karte probe-mitte">
            <p>{tr("Rechne auf Papier. Die Uhr startet mit „Uhr starten“.", "Work on paper. The timer starts when you click “Start timer”.")}</p>
            {pruefung?.einschaetzung && <p className="gedaempft klein">{einschaetzungText(pruefung)}</p>}
            {pruefung?.art === "ki_probe" && <p className="gedaempft klein">{kiStandText(pruefung)}</p>}
            <Erlaubt text={ziel.art === "neu" ? (ziel.erlaubt ?? null) : null} />
            {pdf && <PdfHinweis pdf={pdf} fehler={pdfFehler} vorStart onOrdner={() => setPdfStandNr((n) => n + 1)} />}
            <Ablauf />
            <label className="limit">
              <span>{tr("Limit in Minuten", "Time limit (minutes)")}</span>
              <input
                inputMode="numeric"
                size={5}
                value={limit}
                autoFocus
                onChange={(e) => setLimit(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void starte();
                }}
              />
            </label>
            <button className="primaer mit-symbol" disabled={startet} onClick={() => void starte()}>
              <SymbolBild name="uhr" />
              {tr("Uhr starten", "Start timer")}
            </button>
            {fehler && (
              <p className="fehler" role="alert">
                {fehler}
              </p>
            )}
          </div>
        )}

        {phase === "rahmen" && (
          <div className="probe-rechnen">
            <p className="gedaempft klein">
              {tr(
                "Wähle eine Aufgabe, ziehe ihren Rahmen im PDF und speichere ihn. Eine Probeprüfung wird dabei nicht gestartet.",
                "Select a problem, drag its frame in the PDF, and save it. This does not start a mock exam.",
              )}
            </p>
            {pdfBereich}
          </div>
        )}

        {phase === "rechnen" && (
          <div className="probe-rechnen">
            {zeitUm && uhr && (
              <p className="gedaempft">
                {tr(ZEIT_UM_TEXT, "Time is up.")} {uhr.ueberzogen_s > 0 && ueberzogenText(uhr.ueberzogen_s)}
              </p>
            )}
            <div className="probe-rechnen-kopf">
              <p className="gedaempft klein">
                {pausiert
                  ? tr("Pausiert. Die Uhr steht still.", "Paused. The timer is stopped.")
                  : schreibModus
                    ? tr("Schreibe direkt in der App. Entwürfe werden laufend gesichert.", "Write directly in the app. Drafts are saved continuously.")
                    : tr("Rechne auf Papier. Die Uhr läuft.", "Work on paper. The timer is running.")}
              </p>
              <span className="auswahl" role="group" aria-label={tr("Arbeitsmodus", "Work mode")}>
                <button
                  type="button"
                  aria-pressed={!schreibModus}
                  onClick={() => {
                    void (async () => {
                      try {
                        await schreibSpeichern.current?.();
                        setSchreibModus(false);
                      } catch (e) {
                        meldeFehler(e);
                      }
                    })();
                  }}
                >
                  {tr("Papier", "Paper")}
                </button>
                <button type="button" aria-pressed={schreibModus} onClick={() => setSchreibModus(true)}>
                  {tr("In der App schreiben", "Write in app")}
                </button>
              </span>
              {!schreibModus && pdfDa && hatText && (
                <span className="auswahl" role="group" aria-label={tr("Aufgaben ansehen als", "View problems as")}>
                  {(["text", "pdf"] as const).map((a) => (
                    <button
                      key={a}
                      aria-pressed={zeigePdf === (a === "pdf")}
                      onClick={() => {
                        setAls(a);
                        schreib(ANSICHT_SCHLUESSEL, a);
                      }}
                    >
                      {a === "pdf" ? "PDF" : tr("Text", "Text")}
                    </button>
                  ))}
                </span>
              )}
              {!schreibModus && zeigePdf && mitAusschnitt(teile, teilSeiten) && (
                <button className="verweis klein" onClick={() => setGanz((g) => !g)}>
                  {ganz ? tr("Nur die Aufgaben", "Problems only") : tr("Ganzes PDF", "Full PDF")}
                </button>
              )}
            </div>
            {schreibModus && probe ? (
              <ProbeSchreibAnsicht
                probeId={probe}
                teile={teile ?? []}
                restText={uhr ? (pausiert ? `${restText(uhr.rest_s)} · ${tr("pausiert", "paused")}` : restText(uhr.rest_s)) : "…"}
                linksInhalt={zeigePdf ? (
                  <PdfFenster
                    datei={pdf.datei}
                    seite={pdf.seite ?? 1}
                    sprung={sprung}
                    onFehler={setPdfFehler}
                  />
                ) : undefined}
                speicherRef={schreibSpeichern}
              />
            ) : (
              pdfBereich
            )}
          </div>
        )}

        {phase === "nach" && auswertung && (
          <>
            {brauchtErwartung(auswertung) ? (
              <div className="karte probe-mitte">
                <label className="limit">
                  <span>{tr("Wie viele Punkte erwartest du?", "How many points do you expect?")}</span>
                  <input
                    ref={erwartungFeld}
                    inputMode="decimal"
                    size={5}
                    value={erwartung}
                    onChange={(e) => setErwartung(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void speichereErwartung();
                    }}
                  />
                  <span className="gedaempft">{tr("von", "of")} {zahlText(auswertung.max)}</span>
                </label>
                <p className="gedaempft hinweis">
                  {tr(
                    "Das gilt vor der Korrektur, damit der Vergleich ehrlich bleibt.",
                    "Enter this before grading so the comparison stays honest.",
                  )}
                </p>
                <button className="primaer" onClick={() => void speichereErwartung()}>
                  {tr("Weiter zur Korrektur", "Continue to grading")}
                </button>
                {fehler && (
                  <p className="fehler" role="alert">
                    {fehler}
                  </p>
                )}
              </div>
            ) : (
              <div className={auswertung.vollstaendig ? "probe-nach mit-auswertung" : "probe-nach"}>
                {auswertung.vollstaendig && <AuswertungBlock a={auswertung} onEnde={onEnde} />}
                <section className="stapel probe-korrektur" aria-labelledby="korrektur-titel">
                  <h2 id="korrektur-titel">{tr("Selbstkorrektur", "Self-grading")}</h2>
                  <NichtGewertet a={auswertung} />
                  {hatEntwurf && (
                    <div className="pruefung-zeile-abstand">
                      <span className="gedaempft klein">
                        {tr(
                          "Deine geschriebenen Antworten sind noch als Entwurf gespeichert.",
                          "Your written answers are still saved as a draft.",
                        )}
                      </span>
                      <button
                        type="button"
                        data-testid="probe-entwurf-loeschen"
                        onClick={() => void entwurfVerwerfen()}
                      >
                        {tr("Entwurf löschen", "Delete draft")}
                      </button>
                    </div>
                  )}
                  <p className="gedaempft hinweis">
                    {sprache === "en" ? (
                      <>
                        Points per sub-problem, <kbd>Tab</kbd> moves on, <kbd>Enter</kbd> saves. Saving again updates.
                        {!auswertung.vollstaendig && ` Open: ${auswertung.offen.join(", ")}.`}
                      </>
                    ) : (
                      <>
                        Punkte je Teilaufgabe, <kbd>Tab</kbd> springt weiter, <kbd>Enter</kbd> speichert.
                        Erneut speichern korrigiert.
                        {!auswertung.vollstaendig && ` Offen: ${auswertung.offen.join(", ")}.`}
                      </>
                    )}
                  </p>
                  <ul className="liste-schlicht korrektur-liste">
                    {auswertung.teilaufgaben.map((t, i) => (
                      <KorrekturZeile
                        key={t.nr}
                        probe={auswertung.probe}
                        teil={t}
                        daten={teile?.find((x) => x.nr === t.nr)}
                        ort={teilSeiten.get(t.nr)}
                        blatt={blattLink}
                        mitTutor={mitTutor}
                        vorschlag={vorschlaege.find((v) => v.nr === t.nr) ?? null}
                        antwort={entwurfAntworten[t.nr]}
                        eingabe={(el) => {
                          punkteFelder.current[i] = el;
                        }}
                        onGespeichert={() => {
                          ladeAuswertung(auswertung.probe).catch(meldeFehler);
                          punkteFelder.current[i + 1]?.focus();
                        }}
                      />
                    ))}
                  </ul>
                </section>
              </div>
            )}
          </>
        )}

        {fehler && !mitMitte && (
          <p className="fehler probe-fehler" role="alert">
            {fehler}
          </p>
        )}
      </div>
    </Dialog>
  );
}
