import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { faecherUebersicht, type FachZeile } from "../api";
import { obersterDialog } from "../design/Dialog";
import { Balken } from "../design/Tinte";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { setzeKontext } from "../feedback/kontext";
import { useNavigation } from "../layout/navigation";
import { Denkfeld } from "../lernen/Denkfeld";
import { Markdown } from "../markdown/Markdown";
import { useLernt } from "../pomodoro/lernt";
import type { Aufnahme } from "../sprache/aufnahme";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { meldeOffeneKarte } from "../tutor/frei/api";
import { useVault } from "../vault";
import {
  antwortOhnePruefpunkte,
  hatAuswahlOptionen,
  kalibrierungSatz,
  kartenPruefpunkte,
  nachNote,
  naechsterRhythmus,
  neueRunde,
  RHYTHMUS_START,
  rhythmusHinweisText,
  rundenFortschritt,
  rundenTaste,
  rundeZahlen,
  vorschlagNote,
  waehle,
  wirkungSatz,
  zielPhase,
  type AbfrageModus,
  type RhythmusEreignis,
  type RhythmusStand,
  type Runde,
} from "./ablauf";
import {
  kartenListe,
  tauriWiederholenApi,
  wiederholenFach,
  type Getippt,
  type KalibrierungsSpiegel,
  type Karte,
  type McErgebnis,
  type Wiederholen as Heute,
  type WiederholenApi,
} from "./api";
import { BildVerdeckungAnsicht } from "./BildVerdeckungAnsicht";
import { KartenEditor, karteZuruecknehmen, type Gespeichert } from "./KartenEditor";
import { KartenStimmeKnopf, useKartenStimme } from "./KartenStimmeKnopf";
import "../lernen/lernen.css";
import "./wiederholen.css";

type Lage =
  | { art: "laedt" }
  | { art: "leer"; heute: Heute }
  | { art: "fehler"; text: string }
  | { art: "laeuft"; heute: Heute }
  | {
      art: "fertig";
      satz: string;
      zahlen: string;
      hakte: string | null;
      heute: Heute;
      schwach: Karte[];
      allesSitzt: boolean;
    };

interface Props {
  api?: WiederholenApi;
  aufnahme?: Aufnahme;
}

function artName(art: Karte["art"], sprache: AppSprache): string {
  switch (art) {
    case "formel":
      return uebersetze(sprache, "Formel", "Formula");
    case "begriff":
      return uebersetze(sprache, "Begriff", "Term");
    case "groessenordnung":
      return uebersetze(sprache, "Größenordnung", "Order of magnitude");
    case "verwechslung":
      return uebersetze(sprache, "Verwechslung", "Distinction");
    case "mc":
      return uebersetze(sprache, "Frage", "Question");
  }
}

/** The grades the core knows as 1, 2, 3, in the words of the learner. */
function bewertungenFuer(sprache: AppSprache) {
  return [
    {
      note: 1,
      name: uebersetze(sprache, "Wusste ich nicht", "Didn't know"),
      hilfe: uebersetze(
        sprache,
        "Die Antwort war nicht da oder falsch. Die Karte kommt bald wieder.",
        "The answer wasn't there or was wrong. The card will return soon.",
      ),
    },
    {
      note: 2,
      name: uebersetze(sprache, "Mit Mühe", "With effort"),
      hilfe: uebersetze(
        sprache,
        "Die Antwort stimmte, aber du musstest lange suchen oder warst unsicher.",
        "The answer was right, but you had to search hard or felt unsure.",
      ),
    },
    {
      note: 3,
      name: uebersetze(sprache, "Sofort gewusst", "Knew right away"),
      hilfe: uebersetze(
        sprache,
        "Die Antwort war gleich da und stimmte.",
        "The answer came right away and was correct.",
      ),
    },
  ];
}

function istBedienelement(el: Element | null): boolean {
  if (!el || (el.tagName !== "BUTTON" && el.tagName !== "INPUT")) return false;
  return !(el as HTMLButtonElement | HTMLInputElement).disabled;
}

/** Everything the back of a card adds to the answer. */
function Zusatz({ karte }: { karte: Karte }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      {karte.gueltig_wenn && (
        <div className="karte-zusatz">
          <span className="etikett">{t("Gilt, wenn", "Valid when")}</span>
          <Markdown text={karte.gueltig_wenn} />
        </div>
      )}
      {karte.grenzfaelle.length > 0 && (
        <div className="karte-zusatz">
          <span className="etikett">{t("Grenzfälle", "Edge cases")}</span>
          <Markdown text={karte.grenzfaelle.map((g) => `- ${g}`).join("\n")} />
        </div>
      )}
      {karte.fallen.length > 0 && (
        <div className="karte-zusatz">
          <span className="etikett">{t("Fallen", "Pitfalls")}</span>
          <Markdown text={karte.fallen.map((f) => `- ${f}`).join("\n")} />
        </div>
      )}
    </>
  );
}

/**
 * „Wiederholen“: one card at a time on a quiet full surface. Space turns it over, 1/2/3 rate it,
 * Esc ends the round without penalty. What is due, what counts and how it is scheduled comes
 * from the core; here is only the order of one round.
 */
export function Wiederholen({ api = tauriWiederholenApi, aufnahme }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const bewertungen = bewertungenFuer(sprache);
  const { vault } = useVault();
  const { geheZu, lernpfad } = useNavigation();
  const [fachFilter, setFachFilter] = useState<string | null>(() => wiederholenFach.lies());
  const [faecher, setFaecher] = useState<FachZeile[]>([]);
  const [lage, setLage] = useState<Lage>({ art: "laedt" });
  const [runde, setRunde] = useState<Runde>(() => neueRunde([]));
  const [istNachrunde, setIstNachrunde] = useState(false);
  useLernt(lage.art === "laeuft", runde);
  const [stichworte, setStichworte] = useState("");
  const [eigeneAntwort, setEigeneAntwort] = useState("");
  const [weissNicht, setWeissNicht] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<number[]>([]);
  const [ergebnis, setErgebnis] = useState<McErgebnis | null>(null);
  // „Nur MC“ (unterwegs, PP6): only cards with a multiple choice form, without keywords first.
  const [nurMc, setNurMc] = useState(false);
  // Transient query mode (#2641): switch between easy MC, hard open recall, and up-and-down rhythm.
  const [abfrageModus, setAbfrageModus] = useState<AbfrageModus>("standard");
  const [rhythmus, setRhythmus] = useState<RhythmusStand>(RHYTHMUS_START);
  const [auswahlHilfe, setAuswahlHilfe] = useState(false);
  const abfrageModusRef = useRef(abfrageModus);
  abfrageModusRef.current = abfrageModus;
  const rhythmusRef = useRef(rhythmus);
  rhythmusRef.current = rhythmus;
  const optionKnoepfe = useRef<(HTMLButtonElement | null)[]>([]);
  const antwortZeigenRef = useRef<HTMLButtonElement>(null);
  const produzierenFeld = useRef<HTMLTextAreaElement>(null);
  const fokusZiel = useRef<"option" | "frage" | null>(null);
  const [eingabe, setEingabe] = useState("");
  const [getippt, setGetippt] = useState<Getippt | null>(null);
  const [abgehakt, setAbgehakt] = useState<boolean[]>([]);
  const [vorschlag, setVorschlag] = useState<1 | 2 | 3 | null>(null);
  const [kalibrierung, setKalibrierung] = useState<KalibrierungsSpiegel | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // The card is open for editing: the keys of the round rest, nothing about the round changes.
  const [bearbeite, setBearbeite] = useState(false);
  /** UI6: „Verstehe ich nicht“ first says what it does; the way out is a second click, the way back one too. */
  const [verstehe, setVerstehe] = useState(false);
  const [gespeichert, setGespeichert] = useState<Gespeichert | null>(null);
  // "Zum Verbessern": the open sentence (`null` closed) and the card already marked.
  const [grund, setGrund] = useState<string | null>(null);
  const [vorgemerkt, setVorgemerkt] = useState<string | null>(null);
  // #1748: "Karte ist schlecht" deletes permanently, so require a second click to confirm.
  const [schlechtSicher, setSchlechtSicher] = useState(false);
  const schlechtSicherRef = useRef(schlechtSicher);
  schlechtSicherRef.current = schlechtSicher;
  const sitzung = useRef<string | null>(null);
  // A round by voice (`kartenStimme`) grades cards on its own; after it the day is read again.
  const stimme = useKartenStimme();
  const [neu, setNeu] = useState(0);
  const warAn = useRef(false);
  useEffect(() => {
    if (warAn.current && !stimme.an) setNeu((n) => n + 1);
    warAn.current = stimme.an;
  }, [stimme.an]);
  const feld = useRef<HTMLTextAreaElement>(null);
  const flaeche = useRef<HTMLElement>(null);
  // A key held or a second press while the core writes must not rate the next card.
  const beschaeftigt = useRef(false);
  const [speichert, setSpeichert] = useState(false);
  const aktivRef = useRef(true);
  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
      beschaeftigt.current = false;
    };
  }, []);

  const karte: Karte | undefined = runde.schlange[0];
  const mehrfach = (karte?.richtig.length ?? 0) > 1;

  const waehleFach = (id: string | null) => {
    wiederholenFach.setze(id);
    setFachFilter(id);
  };

  useEffect(() => {
    if (api !== tauriWiederholenApi) return;
    let aktiv = true;
    faecherUebersicht().then(
      (u) => aktiv && setFaecher(u.faecher),
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [vault.root, api]);

  useEffect(() => {
    let aktiv = true;
    setLage({ art: "laedt" });
    setEigeneAntwort("");
    Promise.all([
      api.heute(nurMc),
      fachFilter && api === tauriWiederholenApi ? kartenListe(fachFilter).catch(() => null) : Promise.resolve(null),
    ])
      .then(async ([heute, fachKarten]) => {
        if (!aktiv) return;
        const ids = fachKarten ? new Set(fachKarten.map((k) => k.id)) : null;
        const karten = ids ? heute.karten.filter((k) => ids.has(k.id)) : heute.karten;
        if (karten.length === 0) {
          setLage({ art: "leer", heute });
          return;
        }
        const id = await api.starten();
        if (!aktiv) {
          void api.beenden(id).catch(() => {});
          return;
        }
        sitzung.current = id;
        setIstNachrunde(false);
        setRunde(neueRunde(karten, abfrageModusRef.current, rhythmusRef.current.stufe));
        setLage({ art: "laeuft", heute });
      })
      .catch((e) => aktiv && setLage({ art: "fehler", text: String(e) }));
    return () => {
      aktiv = false;
      // Left with a shortcut in the middle of a round: it still has to end for the time to stop.
      if (sitzung.current) void api.beenden(sitzung.current).catch(() => {});
      sitzung.current = null;
    };
  }, [vault.root, api, fachFilter, neu, nurMc]);

  useEffect(() => {
    if (karte) setzeKontext({ schritt: `karte:${karte.id}` });
    beschaeftigt.current = false;
    setSpeichert(false);
    setVerstehe(false);
    setSchlechtSicher(false);
    setGespeichert(null);
    setEigeneAntwort("");
    // After a long answer the next card must not start scrolled down.
    if (flaeche.current) flaeche.current.scrollTop = 0;
  }, [karte?.id]);

  useEffect(() => {
    if (lage.art === "laeuft" && !stimme.an && karte) {
      meldeOffeneKarte({
        id: karte.id,
        art: artName(karte.art, sprache),
        frage: karte.frage,
        ...(karte.auftrag ? { auftrag: karte.auftrag } : {}),
        antwort: karte.antwort,
        ...(karte.optionen.length > 0 ? { optionen: karte.optionen.map((o) => o.text) } : {}),
        ...(karte.luecke ? { luecke: karte.luecke } : {}),
        ...(karte.thema ? { thema: karte.thema } : {}),
        ...(karte.thema_titel ? { thema_titel: karte.thema_titel } : {}),
        ...(karte.quelle ? { quelle: karte.quelle } : {}),
        ...(karte.gueltig_wenn ? { gueltig_wenn: karte.gueltig_wenn } : {}),
        ...(karte.grenzfaelle.length > 0 ? { grenzfaelle: karte.grenzfaelle } : {}),
        ...(karte.fallen.length > 0 ? { fallen: karte.fallen } : {}),
        aufgedeckt: runde.phase === "antwort" || runde.phase === "ergebnis",
      });
    } else {
      meldeOffeneKarte(null);
    }
    return () => meldeOffeneKarte(null);
  }, [lage.art, karte, runde.phase, stimme.an, sprache]);

  useEffect(() => {
    const ziel = fokusZiel.current;
    fokusZiel.current = null;
    if (ziel === "option" && runde.phase === "optionen") {
      optionKnoepfe.current[0]?.focus();
      return;
    }
    if (ziel === "frage" && runde.phase === "frage") {
      antwortZeigenRef.current?.focus();
      return;
    }
    if (runde.phase === "stichworte") feld.current?.focus();
  }, [runde.phase, karte?.id]);

  useEffect(() => {
    if ((lage.art !== "fertig" && lage.art !== "leer") || !api.kalibrierung) {
      setKalibrierung(null);
      return;
    }
    let aktiv = true;
    api.kalibrierung().then(
      (s) => aktiv && setKalibrierung(s),
      () => aktiv && setKalibrierung(null),
    );
    return () => {
      aktiv = false;
    };
  }, [lage.art, vault.root, api]);

  useEffect(() => {
    setAbgehakt([]);
    setVorschlag(null);
  }, [karte?.id, runde.phase, karte?.pruefpunkte]);

  useEffect(() => {
    if (runde.phase !== "antwort" || !api.notenvorschlag || !karte) {
      setVorschlag(null);
      return;
    }
    const punkte = kartenPruefpunkte(karte);
    if (punkte.length < 2) {
      setVorschlag(null);
      return;
    }
    let aktiv = true;
    api
      .notenvorschlag(punkte.map((p, i) => ({ ...p, erfuellt: abgehakt[i] ?? false })))
      .then(
        (n) => aktiv && setVorschlag(vorschlagNote(n)),
        () => aktiv && setVorschlag(null),
      );
    return () => {
      aktiv = false;
    };
  }, [karte, runde.phase, abgehakt, api]);

  async function beende(schwacheKarten: Karte[] = runde.schwach) {
    setEigeneAntwort("");
    const id = sitzung.current;
    sitzung.current = null;
    if (lage.art !== "laeuft" || !id) {
      geheZu("heute");
      return;
    }
    try {
      const wirkung = await api.beenden(id);
      if (!aktivRef.current) return;
      if (wirkung) {
        setLage({
          art: "fertig",
          satz: wirkungSatz(wirkung, sprache),
          ...rundeZahlen(wirkung, sprache),
          heute: lage.heute,
          schwach: schwacheKarten,
          allesSitzt: schwacheKarten.length === 0 && wirkung.muehe === 0 && wirkung.nicht_gewusst === 0,
        });
      } else geheZu("heute");
    } catch {
      if (!aktivRef.current) return;
      // The reviews are in the log already; only the sentence is missing.
      geheZu("heute");
    }
  }

  /** Starts a focused follow-up round with only the weak cards of the finished session. */
  async function starteNachrunde(karten: Karte[], heute: Heute) {
    if (karten.length === 0 || beschaeftigt.current) return;
    beschaeftigt.current = true;
    setSpeichert(true);
    setFehler(null);
    try {
      const id = await api.starten();
      if (!aktivRef.current) {
        void api.beenden(id).catch(() => {});
        return;
      }
      sitzung.current = id;
      setIstNachrunde(true);
      setStichworte("");
      setEigeneAntwort("");
      setWeissNicht(false);
      setAuswahlHilfe(false);
      setGewaehlt([]);
      setErgebnis(null);
      setEingabe("");
      setGetippt(null);
      setAbgehakt([]);
      setVorschlag(null);
      setGrund(null);
      setVorgemerkt(null);
      setSchlechtSicher(false);
      setVerstehe(false);
      setGespeichert(null);
      setBearbeite(false);
      setRunde(neueRunde(karten, abfrageModusRef.current, rhythmusRef.current.stufe));
      setLage({ art: "laeuft", heute });
    } catch (e) {
      if (aktivRef.current) setFehler(String(e));
    } finally {
      beschaeftigt.current = false;
      if (aktivRef.current) setSpeichert(false);
    }
  }

  /** Runs one write to the core; on failure the card stays and says so. */
  async function schreibend(tu: (id: string) => Promise<void>) {
    const id = sitzung.current;
    if (beschaeftigt.current || !id) return;
    beschaeftigt.current = true;
    setSpeichert(true);
    try {
      await tu(id);
      if (aktivRef.current) setFehler(null);
    } catch (e) {
      if (aktivRef.current) setFehler(String(e));
    } finally {
      beschaeftigt.current = false;
      if (aktivRef.current) setSpeichert(false);
    }
  }

  function naechste(note: number, ersatz?: Karte | null, ereignis?: RhythmusEreignis, entfernt = false) {
    const naechsterStand =
      abfrageModus === "rhythmus" && ereignis && hatAuswahlOptionen(karte)
        ? naechsterRhythmus(rhythmus, ereignis)
        : rhythmus;
    if (naechsterStand !== rhythmus) setRhythmus(naechsterStand);
    const schritt = nachNote(runde, note, ersatz, abfrageModus, naechsterStand.stufe);
    const neu =
      entfernt && karte ? { ...schritt, schwach: schritt.schwach.filter((k) => k.id !== karte.id) } : schritt;
    setRunde(neu);
    setStichworte("");
    setEigeneAntwort("");
    setWeissNicht(false);
    setAuswahlHilfe(false);
    setGewaehlt([]);
    setErgebnis(null);
    setEingabe("");
    setGetippt(null);
    setAbgehakt([]);
    setVorschlag(null);
    setGrund(null);
    setSchlechtSicher(false);
    if (neu.schlange.length === 0) void beende(neu.schwach);
  }

  /** Switches the transient query mode and updates the current card immediately if still open. */
  function wechsleAbfrageModus(neu: AbfrageModus) {
    const naechsterModus = neu === "rhythmus" && abfrageModus === "rhythmus" ? "standard" : neu;
    setAbfrageModus(naechsterModus);
    setRhythmus(RHYTHMUS_START);
    setAuswahlHilfe(false);
    if (hatAuswahlOptionen(karte) && runde.phase !== "antwort" && runde.phase !== "ergebnis") {
      const phaseNeu = zielPhase(karte, naechsterModus, RHYTHMUS_START.stufe);
      if (phaseNeu !== runde.phase) {
        setGewaehlt([]);
        setWeissNicht(false);
        setEigeneAntwort("");
        fokusZiel.current = phaseNeu === "optionen" ? "option" : phaseNeu === "frage" ? "frage" : null;
        setRunde((r) => ({ ...r, phase: phaseNeu }));
      }
    }
  }

  /** Gentle choice help when stuck on an open question that also has multiple-choice options. */
  function auswahlHilfeAnfordern() {
    if (!hatAuswahlOptionen(karte) || runde.phase !== "frage") return;
    setAuswahlHilfe(true);
    setGewaehlt([]);
    setEigeneAntwort("");
    if (abfrageModus === "rhythmus") setRhythmus((s) => naechsterRhythmus(s, { art: "auswahl_hilfe" }));
    fokusZiel.current = "option";
    setRunde((r) => ({ ...r, phase: "optionen" }));
  }

  function modusUmschalten() {
    if (!hatAuswahlOptionen(karte)) return;
    wechsleAbfrageModus(runde.phase === "optionen" ? "frei" : "auswahl");
  }

  function fokusOption(richtung: 1 | -1) {
    const liste = optionKnoepfe.current.filter((b): b is HTMLButtonElement => b !== null && !b.disabled);
    if (liste.length === 0) return;
    const aktuell = liste.indexOf(document.activeElement as HTMLButtonElement);
    const ziel = aktuell < 0 ? (richtung > 0 ? 0 : liste.length - 1) : (aktuell + richtung + liste.length) % liste.length;
    liste[ziel]?.focus();
  }

  /** The card as it is now, in its place in the round. The history hangs on the ID, not the text. */
  function ersetzeKarte(neu: Karte | null) {
    if (!neu) return;
    setRunde((r) => ({
      ...r,
      schlange: r.schlange.map((k) => (k.id === neu.id ? neu : k)),
      schwach: r.schwach.map((k) => (k.id === neu.id ? neu : k)),
    }));
    // The places of the options may have changed.
    setGewaehlt([]);
  }

  function nachSpeichern(g: Gespeichert) {
    ersetzeKarte(g.karte);
    setGespeichert(g);
    setBearbeite(false);
  }

  async function nimmZurueck() {
    if (!karte || !gespeichert) return;
    try {
      const g = await karteZuruecknehmen(api, karte.id, gespeichert);
      if (g) ersetzeKarte(g.karte);
      setGespeichert(null);
    } catch (e) {
      setFehler(String(e));
    }
  }

  const schliesseEditor = useCallback(() => setBearbeite(false), []);

  function bewerte(note: number) {
    if (!karte) return;
    void schreibend(async (id) => {
      const ersatz = await api.bewerten(id, karte.id, note);
      if (!aktivRef.current || sitzung.current !== id) return;
      naechste(note, ersatz ?? null, { art: "frei", note });
    });
  }

  function schlecht() {
    if (!karte) return;
    setSchlechtSicher(false);
    void schreibend(async (id) => {
      await api.schlecht(id, karte.id);
      if (!aktivRef.current || sitzung.current !== id) return;
      // Any grade but 1 takes the card out of the round; no review is written for it.
      naechste(3, null, undefined, true);
    });
  }

  /** Next to the grades, as in the design: a bad card is a verdict on the card, not on him. */
  const schlechtKnopf = schlechtSicher ? (
    <span className="zeile" role="group" aria-label={t("Karte wirklich löschen?", "Really delete card?")}>
      <button type="button" className="verweis" disabled={speichert} onClick={schlecht}>
        {t("Wirklich löschen?", "Really delete?")}
      </button>
      <button type="button" className="verweis" onClick={() => setSchlechtSicher(false)}>
        {t("Abbrechen", "Cancel")}
      </button>
    </span>
  ) : (
    <button
      type="button"
      className="verweis"
      onClick={() => {
        setGrund(null);
        setSchlechtSicher(true);
      }}
    >
      {t("Karte ist schlecht", "Card is bad")}
    </button>
  );

  function markieren(e: FormEvent) {
    e.preventDefault();
    const satz = grund?.trim();
    if (!karte || !satz) return;
    const id = karte.id;
    void schreibend(async (s) => {
      await api.markieren(s, id, satz);
      if (!aktivRef.current || sitzung.current !== s) return;
      setGrund(null);
      setVorgemerkt(id);
    });
  }

  /** Beside "Karte ist schlecht": the card stays, his sentence goes to "zum Verbessern". */
  const verbessernKnopf =
    karte && vorgemerkt === karte.id ? (
      <span className="klein gedaempft" role="status">
        {t("Unter „zum Verbessern“ vorgemerkt.", "Flagged under “to improve”.")}
      </span>
    ) : grund === null ? (
      <button
        type="button"
        className="verweis"
        onClick={() => {
          setSchlechtSicher(false);
          setGrund("");
        }}
      >
        {t("Zum Verbessern", "Flag to improve")}
      </button>
    ) : (
      <form className="zeile" onSubmit={markieren}>
        <input
          type="text"
          aria-label={t("Was ist an der Karte schlecht?", "What is wrong with this card?")}
          placeholder={t("Was ist schlecht daran?", "What is wrong with it?")}
          value={grund}
          onChange={(e) => setGrund(e.target.value)}
          autoFocus
        />
        <button type="submit" disabled={speichert || !grund.trim()}>
          {t("Merken", "Save")}
        </button>
      </form>
    );

  function zuDenOptionen(ohneWissen: boolean) {
    setWeissNicht(ohneWissen);
    setRunde((r) => ({ ...r, phase: "optionen" }));
  }

  function pruefe() {
    if (!karte || gewaehlt.length === 0) return;
    void schreibend(async (id) => {
      const e = await api.mc(id, karte.id, { stichworte, weiss_nicht: weissNicht, gewaehlt });
      if (!aktivRef.current || sitzung.current !== id) return;
      setErgebnis(e);
      setRunde((r) => ({ ...r, phase: "ergebnis" }));
    });
  }

  /** The core compares what he typed; an empty answer is „Weiß ich nicht“. */
  function tippePruefen(text: string) {
    if (!karte) return;
    void schreibend(async (id) => {
      const g = await api.eintippen(id, karte.id, text);
      if (!aktivRef.current || sitzung.current !== id) return;
      setGetippt(g);
      setErgebnis({ richtig: g.richtig, note: g.note });
      setRunde((r) => ({ ...r, phase: "ergebnis" }));
    });
  }

  /** „War doch richtig“ (K3): the core adds a Good to the log, the wrong line stays. */
  function warRichtig() {
    if (!karte) return;
    void schreibend(async (id) => {
      const g = await api.eintippenKorrigieren(id, karte.id);
      if (!aktivRef.current || sitzung.current !== id) return;
      setGetippt(g);
      setErgebnis({ richtig: g.richtig, note: g.note });
    });
  }

  /** „Verstehe ich nicht“ (PP6): only on his click, to the learning path of the topic, else the tutor. */
  function nichtVerstanden() {
    if (karte?.thema) lernpfad({ thema: karte.thema, titel: karte.thema_titel ?? "" });
    else geheZu("tutor");
  }


  function weiter() {
    if (beschaeftigt.current) return;
    if (runde.phase === "frage") {
      if (karte?.eintippen) return;
      setRunde((r) => ({ ...r, phase: "antwort" }));
    } else if (runde.phase === "optionen") pruefe();
    else if (runde.phase === "ergebnis" && ergebnis) {
      naechste(
        ergebnis.note,
        null,
        getippt ? undefined : { art: "mc", richtig: ergebnis.richtig, weissNicht: weissNicht || auswahlHilfe },
      );
    }
  }

  // The handler is registered once; it reads the latest state through this ref.
  const aktion = useRef({
    beende,
    bewerte,
    weiter,
    zuDenOptionen,
    setBearbeite,
    auswahlHilfeAnfordern,
    modusUmschalten,
    fokusOption,
    waehleNr: (_: number) => {},
  });
  aktion.current = {
    beende,
    bewerte,
    weiter,
    zuDenOptionen,
    setBearbeite,
    auswahlHilfeAnfordern,
    modusUmschalten,
    fokusOption,
    waehleNr: (nr) => {
      const o = karte?.optionen[nr];
      if (o) setGewaehlt((g) => waehle(g, o.index, mehrfach));
    },
  };
  const phase = useRef(runde.phase);
  phase.current = runde.phase;
  const laeuft = lage.art === "laeuft" && !bearbeite;

  useEffect(() => {
    if (!laeuft) return;
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || obersterDialog()) return;
      if (schlechtSicherRef.current && e.key === "Escape" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        setSchlechtSicher(false);
        return;
      }
      const aktiv = document.activeElement;
      const imTextfeld = istTextEingabeAktiv(e) || istTextEingabeAktiv(aktiv);
      if (beschaeftigt.current) {
        if (!imTextfeld && (e.key === " " || e.key === "Enter" || /^[1-4]$/.test(e.key))) {
          e.preventDefault();
        }
        return;
      }
      const taste = rundenTaste(e, {
        phase: phase.current,
        imTextfeld,
        aufBedienelement: istBedienelement(aktiv),
      });
      if (!taste) return;
      e.preventDefault();
      const a = aktion.current;
      if (taste.art === "ende") void a.beende();
      else if (taste.art === "weiter") a.weiter();
      else if (taste.art === "note") a.bewerte(taste.note);
      else if (taste.art === "option") a.waehleNr(taste.nr);
      else if (taste.art === "option_fokus") a.fokusOption(taste.richtung);
      else if (taste.art === "auswahl_hilfe") a.auswahlHilfeAnfordern();
      else if (taste.art === "modus_wechseln") a.modusUmschalten();
      else if (taste.art === "bearbeiten") a.setBearbeite(true);
      else a.zuDenOptionen(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [laeuft]);

  const fertig = lage.art === "fertig";
  useEffect(() => {
    if (!fertig) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || obersterDialog()) return;
      e.preventDefault();
      geheZu("heute");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fertig, geheZu]);

  const filterLeiste = (
    <div className="wiederholen-filter" role="group" aria-label={t("Cortex wählen", "Select Cortex")}>
      {faecher.length > 0 && (
        <>
          <button type="button" aria-pressed={fachFilter === null} onClick={() => waehleFach(null)}>
            {t("Alle", "All")}
          </button>
          {faecher.map((f) => (
            <button key={f.id} type="button" aria-pressed={fachFilter === f.id} onClick={() => waehleFach(f.id)}>
              {f.kurz ?? f.titel}
            </button>
          ))}
        </>
      )}
      <button
        type="button"
        aria-pressed={nurMc}
        title={t("Unterwegs: nur Karten mit Optionen, ohne Stichworte davor", "On the go: multiple-choice cards only, without keywords first")}
        onClick={() => setNurMc((n) => !n)}
      >
        {t("Nur MC", "MC only")}
      </button>
      {api === tauriWiederholenApi && <KartenStimmeKnopf />}
    </div>
  );

  // A round by voice runs on its own cards: the page waits and reads the day again when it is over.
  if (stimme.an) {
    return (
      <section className="ansicht">
        <h1>{t("Wiederholen", "Review")}</h1>
        {filterLeiste}
      </section>
    );
  }

  if (lage.art === "laedt") {
    return (
      <section className="ansicht">
        {filterLeiste}
        <p className="gedaempft">{t("Die Karten werden gelesen …", "Loading cards …")}</p>
      </section>
    );
  }
  if (lage.art === "fehler") {
    return (
      <section className="ansicht">
        <h1>{t("Wiederholen", "Review")}</h1>
        {filterLeiste}
        <p className="fehler">{t("Die Karten konnten nicht gelesen werden:", "Could not load cards:")} {lage.text}</p>
      </section>
    );
  }
  const kalibrierungText = kalibrierung ? kalibrierungSatz(kalibrierung, sprache) : null;
  const kalibrierungHinweis = kalibrierungText ? (
    <p className="gedaempft klein wiederholen-kalibrierung" data-testid="kalibrierung">
      {kalibrierungText}
    </p>
  ) : null;

  if (lage.art === "leer") {
    const fachName = faecher.find((f) => f.id === fachFilter);
    const cortexLabel = fachName?.kurz ?? fachName?.titel ?? t("diesem Cortex", "this Cortex");
    return (
      <section className="ansicht">
        <h1>{t("Wiederholen", "Review")}</h1>
        {filterLeiste}
        <p className="gedaempft wiederholen-leer">
          {fachFilter
            ? t(`In ${cortexLabel} ist heute nichts fällig.`, `Nothing is due today in ${cortexLabel}.`)
            : t("Heute ist nichts dran.", "Nothing is due today.")}
        </p>
        {lage.heute.wartet_auf_stufe && (
          <p className="gedaempft klein" data-testid="wartet-auf-stufe">
            {t(
              "Manche Karten haben noch kein bekanntes Thema und kommen darum nicht dran.",
              "Some cards do not have a known topic yet and are skipped for now.",
            )}
          </p>
        )}
        {lage.heute.neue_pausiert && (
          <p className="gedaempft klein">
            {t("Für heute reicht’s, neue Karten warten bis morgen.", "Enough for today — new cards wait until tomorrow.")}
          </p>
        )}
        {kalibrierungHinweis}
        <div className="wiederholen-knoepfe">
          {fachFilter && (
            <button type="button" className="primaer" onClick={() => waehleFach(null)}>
              {t("Alle Cortexe anzeigen", "Show all Cortices")}
            </button>
          )}
          <button onClick={() => geheZu("heute")}>{t("Zu Heute", "Go to Today")}</button>
        </div>
      </section>
    );
  }
  if (lage.art === "fertig") {
    const hatSchwach = lage.schwach.length > 0;
    return (
      <section className="wiederholen" aria-label={t("Wiederholen", "Review")}>
        <div className="wiederholen-innen">
          <p className="karte-frage" data-testid="wirkung">
            {lage.satz}
          </p>
          {(lage.zahlen || lage.hakte || lage.allesSitzt) && (
            <div className="wiederholen-abschluss" data-testid="abschluss-auswertung">
              {lage.zahlen && <p data-testid="zahlen">{lage.zahlen}</p>}
              {lage.hakte && (
                <p className="gedaempft" data-testid="hakte">
                  {lage.hakte}
                </p>
              )}
              {lage.allesSitzt && (
                <p className="status status-geloest" data-testid="alles-sitzt">
                  {t("Alles sitzt.", "Everything stuck.")}
                </p>
              )}
            </div>
          )}
          {lage.heute.rueckstand && (
            <p className="gedaempft klein">
              {t("Der Rest verteilt sich auf die nächsten Tage.", "The rest is spread over the next few days.")}
            </p>
          )}
          {kalibrierungHinweis}
          <div className="wiederholen-knoepfe">
            {hatSchwach && (
              <button
                type="button"
                className="primaer"
                autoFocus
                disabled={speichert}
                onClick={() => void starteNachrunde(lage.schwach, lage.heute)}
              >
                {t(`Nochmal-Karten direkt üben (${lage.schwach.length})`, `Practice missed cards now (${lage.schwach.length})`)}
              </button>
            )}
            <button type="button" className={hatSchwach ? undefined : "primaer"} autoFocus={!hatSchwach} onClick={() => geheZu("heute")}>
              {t("Zu Heute", "Go to Today")}
            </button>
          </div>
          {fehler && <p className="fehler klein">{t("Nicht gestartet:", "Could not start:")} {fehler}</p>}
        </div>
      </section>
    );
  }
  if (!karte) return null;

  const fortschritt = rundenFortschritt(runde);
  const rueckseite = runde.phase === "antwort" || runde.phase === "ergebnis";
  const zeigeOptionen = runde.phase === "optionen" || runde.phase === "ergebnis";
  const istErgebnis = runde.phase === "ergebnis";
  const pruefpunkte = kartenPruefpunkte(karte);
  const hatPruefpunkte = runde.phase === "antwort" && pruefpunkte.length >= 2;
  const eigeneAntwortTrim = eigeneAntwort.trim();
  const zeigeSelbstabgleich = runde.phase === "antwort" && eigeneAntwortTrim !== "";
  const sichtbareAntwort = hatPruefpunkte ? antwortOhnePruefpunkte(karte.antwort, pruefpunkte) : karte.antwort;
  const kannWechseln = hatAuswahlOptionen(karte);
  const rhythmusHinweis =
    abfrageModus === "rhythmus" ? rhythmusHinweisText(rhythmus.hinweis, rhythmus.stufe, sprache) : null;
  optionKnoepfe.current.length = karte.optionen.length;

  return (
    <section className="wiederholen" aria-label={t("Wiederholen", "Review")} ref={flaeche}>
      <div className="wiederholen-innen">
        {filterLeiste}
        {!bearbeite && fortschritt.gesamt > 0 && (
          <div className="wiederholen-fortschritt" data-testid="sitzungs-fortschritt">
            <Balken
              anteil={fortschritt.anteil}
              name={t(
                `${istNachrunde ? "Nachrunde" : "Sitzungsfortschritt"}: ${fortschritt.erledigt} von ${fortschritt.gesamt} Karten`,
                `${istNachrunde ? "Follow-up round" : "Session progress"}: ${fortschritt.erledigt} of ${fortschritt.gesamt} cards`,
              )}
            />
            <span className="etikett wiederholen-fortschritt-zaehler" data-testid="fortschritt-zaehler">
              {istNachrunde
                ? `${t("Nachrunde", "Follow-up")} · ${fortschritt.erledigt} / ${fortschritt.gesamt}`
                : `${fortschritt.erledigt} / ${fortschritt.gesamt}`}
            </span>
          </div>
        )}
        <header className="wiederholen-kopf">
          <span className="etikett">
            {karte.thema_titel ? `${karte.thema_titel} · ` : ""}
            {artName(karte.art, sprache)}
            {karte.optionen.length > 0 && !karte.luecke && !karte.eintippen ? t(" · Multiple Choice", " · Multiple choice") : ""}
            {karte.stichworte_zuerst ? t(" · erst Stichworte", " · keywords first") : ""}
            {karte.luecke ? t(" · Lückentext", " · Cloze") : ""}
            {karte.eintippen ? t(" · Eintippen", " · Type answer") : ""}
            {karte.bild_verdeckung ? t(" · Bild verdecken", " · Image occlusion") : ""}
          </span>
          {!bearbeite && (
            <span className="wiederholen-kopf-knoepfe">
              <button
                className="verweis klein"
                title={karte.thema ? t("Zum Lernpfad des Themas", "Go to topic learning path") : t("Zum Tutor", "Go to Tutor")}
                onClick={() => setVerstehe(true)}
              >
                {t("Verstehe ich nicht", "I don't understand")}
              </button>
              <button className="verweis klein" onClick={() => setBearbeite(true)}>
                {t("Bearbeiten", "Edit")} <kbd>E</kbd>
              </button>
              <button className="verweis klein" onClick={() => void beende()}>
                {t("Beenden", "End")} <kbd>Esc</kbd>
              </button>
            </span>
          )}
        </header>

        {!bearbeite && kannWechseln && (
          <div className="wiederholen-modus-zeile">
            <div className="auswahl" role="group" aria-label={t("Abfrage-Modus", "Query mode")} data-testid="abfrage-modus">
              <button
                type="button"
                aria-pressed={abfrageModus === "auswahl"}
                aria-label={t("Auswahl (leicht): Antwort aus Optionen wählen", "Choice (easy): pick answer from options")}
                title={t("Auswahlfrage (leicht): Antwort aus Optionen wählen (Alt+M zum Wechseln)", "Multiple choice (easy): pick answer from options (Alt+M to switch)")}
                onClick={() => wechsleAbfrageModus("auswahl")}
              >
                {t("Auswahl (leicht)", "Choice (easy)")}
              </button>
              <button
                type="button"
                aria-pressed={abfrageModus === "frei"}
                aria-label={t("Frei antworten (schwer): Frei aus dem Kopf beantworten", "Free recall (hard): answer from memory")}
                title={t("Offene Frage (schwer): Frei aus dem Kopf beantworten (Alt+M zum Wechseln)", "Open recall (hard): answer from memory (Alt+M to switch)")}
                onClick={() => wechsleAbfrageModus("frei")}
              >
                {t("Frei antworten (schwer)", "Free recall (hard)")}
              </button>
              <button
                type="button"
                aria-pressed={abfrageModus === "rhythmus"}
                aria-label={t("Auf-und-Ab-Rhythmus umschalten", "Toggle Up & Down rhythm")}
                title={t("Auf-und-Ab-Rhythmus: nach sicherer Auswahl steigern auf offene Frage, bei Hänger mit Auswahl-Hilfe", "Up & Down rhythm: escalate to open recall after confident choice, offer choice help when stuck")}
                onClick={() => wechsleAbfrageModus("rhythmus")}
              >
                {t("Auf & Ab", "Up & Down")}
              </button>
            </div>
            {rhythmusHinweis && (
              <span className="gedaempft klein" role="status" data-testid="rhythmus-hinweis">
                {rhythmusHinweis}
              </span>
            )}
          </div>
        )}

        {verstehe && !bearbeite && (
          <div className="karte-gespeichert klein" role="status" data-testid="verstehe">
            <span>
              {karte.thema
                ? t(
                    `Wir schauen uns „${karte.thema_titel ?? "das Thema"}“ an. Du verlässt die Runde, die Karte bleibt für die nächste fällig.`,
                    `Let's look at “${karte.thema_titel ?? "the topic"}”. You leave this round, and the card stays due for the next one.`,
                  )
                : t(
                    "Wir gehen zum Tutor. Du verlässt die Runde, die Karte bleibt für die nächste fällig.",
                    "Let's go to the Tutor. You leave this round, and the card stays due for the next one.",
                  )}
            </span>
            <button className="primaer" onClick={nichtVerstanden}>
              {karte.thema ? t("Zum Lernpfad", "Go to learning path") : t("Zum Tutor", "Go to Tutor")}
            </button>
            <button className="verweis" onClick={() => setVerstehe(false)}>
              {t("Zurück zu den Karten", "Back to cards")}
            </button>
          </div>
        )}
        {bearbeite && (
          <KartenEditor api={api} karte={karte.id} onGespeichert={nachSpeichern} onSchliessen={schliesseEditor} />
        )}
        {gespeichert && !bearbeite && (
          <p className="karte-gespeichert klein" role="status" data-testid="karte-gespeichert">
            <span>{t("Gespeichert. Der Lernstand bleibt.", "Saved. Learning progress is kept.")}</span>
            <button className="verweis" onClick={() => void nimmZurueck()}>
              {t("Rückgängig", "Undo")}
            </button>
          </p>
        )}

        {!bearbeite && (
          <>
        <div className="karte-frage" data-testid="frage">
          <Markdown text={karte.frage} />
        </div>
        {karte.luecke && (
          <div className="karte-frage" data-testid="luecke">
            <Markdown text={karte.luecke} />
          </div>
        )}
        {karte.bild_verdeckung && (
          <BildVerdeckungAnsicht verdeckung={karte.bild_verdeckung} aufgedeckt={rueckseite} />
        )}
        {/* The task stays on the back of the card. Multiple choice only says what to do first. */}
        {!zeigeOptionen && karte.auftrag && <p className="gedaempft">{karte.auftrag}</p>}
        {karte.ohne_optionen && runde.phase === "frage" && (
          <p className="gedaempft klein" data-testid="ohne-optionen">
            {t("Diesmal ohne Optionen, aus dem Kopf.", "Without options this time — from memory.")}
          </p>
        )}

        {runde.phase === "frage" && karte.eintippen && (
          <form
            className="wiederholen-knoepfe"
            onSubmit={(e) => {
              e.preventDefault();
              if (eingabe.trim()) tippePruefen(eingabe);
            }}
          >
            <input
              type="text"
              aria-label={t("Deine Antwort", "Your answer")}
              placeholder={t("Antwort eintippen", "Type your answer")}
              value={eingabe}
              onChange={(e) => setEingabe(e.target.value)}
              autoFocus
            />
            <button type="submit" className="primaer" disabled={speichert || !eingabe.trim()}>
              {t("Prüfen", "Check")}
            </button>
            <button type="button" disabled={speichert} onClick={() => tippePruefen("")}>
              {t("Weiß ich nicht", "I don't know")}
            </button>
          </form>
        )}

        {runde.phase === "frage" && !karte.eintippen && (
          <>
            <div className="karte-produzieren" data-testid="erst-produzieren">
              <div className="karte-produzieren-kopf">
                <label htmlFor="karte-eigene-antwort" className="etikett">
                  {t("Erst selbst antworten (optional)", "Try answering first (optional)")}
                </label>
                <span className="gedaempft klein">
                  <kbd>{t("Strg+Enter", "Ctrl+Enter")}</kbd> {t("deckt auf", "reveals")}
                </span>
              </div>
              <textarea
                id="karte-eigene-antwort"
                ref={produzierenFeld}
                className="karte-produzieren-eingabe"
                data-testid="erst-produzieren-eingabe"
                rows={2}
                value={eigeneAntwort}
                placeholder={t("Kurz tippen, Formel mit $…$ oder diktieren …", "Type briefly, formula with $…$, or dictate …")}
                spellCheck={false}
                onChange={(e) => setEigeneAntwort(e.target.value)}
              />
              <div className="karte-produzieren-diktat">
                <FeldDiktat
                  feld={produzierenFeld}
                  wert={eigeneAntwort}
                  onWert={setEigeneAntwort}
                  aufnahme={aufnahme}
                />
              </div>
              {eigeneAntwort.includes("$") && (
                <div
                  className="karte-produzieren-vorschau"
                  aria-label={t("Vorschau", "Preview")}
                  data-testid="erst-produzieren-vorschau"
                >
                  <Markdown text={eigeneAntwort} />
                </div>
              )}
            </div>
            <div className="wiederholen-knoepfe">
              <button ref={antwortZeigenRef} className="primaer" onClick={weiter}>
                {karte.bild_verdeckung ? t("Aufdecken", "Reveal") : t("Antwort zeigen", "Show answer")} <kbd>{t("Leertaste", "Space")}</kbd>
              </button>
              {kannWechseln && (
                <button
                  type="button"
                  title={t("Hänger? Optionen als sanfte Hilfe einblenden (Alt+A)", "Stuck? Show options as gentle help (Alt+A)")}
                  aria-label={t("Auswahl-Hilfe: Optionen einblenden", "Choice help: show options")}
                  onClick={auswahlHilfeAnfordern}
                >
                  {t("Auswahl-Hilfe", "Choice help")} <kbd>Alt+A</kbd>
                </button>
              )}
            </div>
          </>
        )}

        {istErgebnis && getippt && (
          <p className={getippt.richtig ? "status status-geloest" : "status status-fehler"} data-testid="getippt">
            {getippt.richtig
              ? t("Richtig.", "Correct.")
              : t(`Nicht ganz. Erwartet: ${getippt.erwartet}`, `Not quite. Expected: ${getippt.erwartet}`)}
          </p>
        )}
        {istErgebnis && getippt && !getippt.richtig && (
          <div className="wiederholen-knoepfe">
            <button disabled={speichert} onClick={warRichtig}>{t("War doch richtig", "It was right")}</button>
          </div>
        )}

        {runde.phase === "stichworte" && (
          <>
            <Denkfeld
              titel={t("Deine Stichworte, ein Satz reicht", "Your keywords — one sentence is enough")}
              wert={stichworte}
              onWert={setStichworte}
              onAbschicken={() => stichworte.trim() && zuDenOptionen(false)}
              feldRef={feld}
              knopf={t("Zu den Optionen", "To options")}
            />
            <div className="wiederholen-knoepfe">
              <button onClick={() => zuDenOptionen(true)}>
                {t("Weiß ich nicht", "I don't know")} <kbd>Alt+W</kbd>
              </button>
            </div>
          </>
        )}

        {zeigeOptionen && (
          <>
            {stichworte.trim() && (
              <p className="gedaempft klein">
                {t("Deine Stichworte:", "Your keywords:")} {stichworte.trim()}
              </p>
            )}
            {mehrfach && runde.phase === "optionen" && (
              <p className="gedaempft klein">{t("Mehrere sind richtig.", "Multiple answers are correct.")}</p>
            )}
            <ol className="karte-optionen">
              {karte.optionen.map((o, i) => {
                const gewaehlte = gewaehlt.includes(o.index);
                const richtig = karte.richtig.includes(o.index);
                const klasse = `karte-option${istErgebnis ? (richtig ? " richtig" : gewaehlte ? " falsch" : "") : ""}`;
                return (
                  <li key={o.index}>
                    <button
                      ref={(el) => {
                        optionKnoepfe.current[i] = el;
                      }}
                      className={klasse}
                      aria-pressed={gewaehlte}
                      disabled={istErgebnis || speichert}
                      onClick={() => setGewaehlt((g) => waehle(g, o.index, mehrfach))}
                    >
                      {istErgebnis && (richtig || gewaehlte) && (
                        <span className="karte-option-symbol" aria-hidden="true">
                          {richtig ? "✓" : "✗"}
                        </span>
                      )}
                      <kbd>{i + 1}</kbd>
                      <Markdown text={o.text} />
                    </button>
                    {istErgebnis && (richtig || gewaehlte) && (
                      <span className={richtig ? "status status-geloest" : "status status-fehler"}>
                        {richtig
                          ? gewaehlte
                            ? t("richtig", "correct")
                            : t("richtig, nicht gewählt", "correct, not selected")
                          : t("falsch gewählt", "selected wrongly")}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}

        {runde.phase === "optionen" && (
          <div className="wiederholen-knoepfe">
            <button className="primaer" disabled={speichert || gewaehlt.length === 0} onClick={pruefe}>
              {t("Prüfen", "Check")} <kbd>{t("Leertaste", "Space")}</kbd>
            </button>
          </div>
        )}

        {rueckseite && (
          <div className="karte-rueckseite">
            {zeigeSelbstabgleich && (
              <div className="karte-selbstabgleich" data-testid="selbstabgleich">
                <span className="etikett">{t("Deine Antwort", "Your answer")}</span>
                <Markdown text={eigeneAntwortTrim} />
              </div>
            )}
            {sichtbareAntwort && (
              <div className="karte-musterloesung" data-testid="musterloesung">
                {zeigeSelbstabgleich && <span className="etikett">{t("Musterlösung", "Sample solution")}</span>}
                <Markdown text={sichtbareAntwort} />
              </div>
            )}
            <Zusatz karte={karte} />
            {karte.quelle && <p className="gedaempft klein">{t("Quelle:", "Source:")} {karte.quelle}</p>}
            {hatPruefpunkte && (
              <fieldset className="karte-pruefpunkte" data-testid="pruefpunkte">
                <legend className="etikett">{t("Prüfpunkte", "Checkpoints")}</legend>
                <ul>
                  {pruefpunkte.map((p, i) => {
                    const checkId = `pruefpunkt-${i}`;
                    return (
                      <li key={`${karte.id}-${i}`}>
                        <input
                          id={checkId}
                          type="checkbox"
                          checked={abgehakt[i] ?? false}
                          onChange={() =>
                            setAbgehakt((prev) =>
                              pruefpunkte.map((_, j) => (j === i ? !prev[j] : (prev[j] ?? false))),
                            )
                          }
                        />
                        <label htmlFor={checkId} className="karte-pruefpunkt-label">
                          <Markdown text={p.text} />
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            )}
          </div>
        )}

        {runde.phase === "antwort" && (
          <div className="wiederholen-knoepfe wiederholen-haftend">
            <div
              className="wiederholen-knoepfe"
              role="group"
              aria-label={t("Wie gut saß die Antwort?", "How well did you know the answer?")}
              aria-busy={speichert || undefined}
            >
              {bewertungen.map((b) => {
                const vorgeschlagen = hatPruefpunkte && vorschlag === b.note;
                const klassen = [b.note === 3 ? "primaer" : null, vorgeschlagen ? "wiederholen-vorschlag" : null]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <button
                    key={b.note}
                    className={klassen || undefined}
                    data-vorschlag={vorgeschlagen ? "true" : undefined}
                    aria-describedby={vorgeschlagen ? "pruefpunkte-vorschlag" : undefined}
                    title={b.hilfe}
                    disabled={speichert}
                    onClick={() => bewerte(b.note)}
                  >
                    {b.name} <kbd>{b.note}</kbd>
                  </button>
                );
              })}
            </div>
            {hatPruefpunkte && vorschlag !== null && (
              <p
                id="pruefpunkte-vorschlag"
                className="gedaempft klein wiederholen-vorschlag-hinweis"
                role="status"
                data-testid="pruefpunkte-vorschlag"
              >
                {t("Vorschlag:", "Suggestion:")} {bewertungen.find((b) => b.note === vorschlag)?.name} ({vorschlag})
              </p>
            )}
            {schlechtKnopf}
            {verbessernKnopf}
          </div>
        )}

        {runde.phase === "ergebnis" && (
          <div className="wiederholen-knoepfe wiederholen-haftend">
            <button className="primaer" disabled={speichert} onClick={weiter}>
              {t("Weiter", "Next")} <kbd>{t("Leertaste", "Space")}</kbd>
            </button>
            {schlechtKnopf}
            {verbessernKnopf}
          </div>
        )}

          </>
        )}

        {fehler && <p className="fehler klein">{t("Nicht gespeichert:", "Not saved:")} {fehler}</p>}
      </div>
    </section>
  );
}
