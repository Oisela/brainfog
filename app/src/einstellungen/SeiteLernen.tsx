import { useEffect, useRef, useState, type FormEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { uebersetze, useAppSprache } from "./appSprache";
import {
  kartenGrenzenLesen,
  kartenGrenzenSetzen,
  lernzeitHeute,
  pomodoroLesen,
  pomodoroSetzen,
  tagesgrenzeLesen,
  tagesgrenzeSetzen,
  type KartenGrenzen,
  type LernzeitHeute,
  type PomodoroLaengen,
} from "./befehle";
import { fehlerText, grenzeAusEingabe, lernzeitAnteil, lernzeitText } from "./meldungen";

/** Today's learning time, quiet: a sentence and a thin bar, no alarm colors. */
export function LernzeitAnzeige({ l }: { l: LernzeitHeute }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const anteil = lernzeitAnteil(l);
  return (
    <div className="lernzeit" data-testid="lernzeit-heute">
      <span className="lernzeit-text">
        {lernzeitText(l, sprache)}
        {l.erreicht && (
          <span className="gedaempft">
            {t(" · Obergrenze erreicht, Zeit für eine Pause", " · Daily limit reached, time for a break")}
          </span>
        )}
      </span>
      {anteil !== null && (
        <span
          className="lernzeit-balken"
          role="meter"
          aria-label={t("Lernzeit heute", "Study time today")}
          aria-valuemin={0}
          aria-valuemax={l.grenze_min ?? 0}
          aria-valuenow={Math.min(l.minuten, l.grenze_min ?? 0)}
        >
          <i style={{ width: `${Math.round(anteil * 100)}%` }} />
        </span>
      )}
    </div>
  );
}

/** Daily limit in minutes (empty = none) and today's learning time beside it. */
export function Tagesgrenze() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [gespeichert, setGespeichert] = useState<number | null | undefined>(undefined);
  const [eingabe, setEingabe] = useState("");
  const [heute, setHeute] = useState<LernzeitHeute | "laedt" | "fehlt">("laedt");
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    let aktiv = true;
    tagesgrenzeLesen().then(
      (g) => {
        if (!aktiv) return;
        setGespeichert(g);
        setEingabe(g === null ? "" : String(g));
      },
      (e) => aktiv && setMeldung({ text: fehlerText(e), fehler: true }),
    );
    lernzeitHeute().then(
      (l) => aktiv && setHeute(l),
      () => aktiv && setHeute("fehlt"),
    );
    return () => {
      aktiv = false;
      lebtRef.current = false;
    };
  }, []);

  const geprueft = grenzeAusEingabe(eingabe, sprache);
  const geaendert = "minuten" in geprueft && gespeichert !== undefined && geprueft.minuten !== gespeichert;

  async function speichere(e: FormEvent) {
    e.preventDefault();
    if (laeuftRef.current) return;
    if (!("minuten" in geprueft)) {
      setMeldung({ text: geprueft.fehler, fehler: true });
      return;
    }
    laeuftRef.current = true;
    setLaeuft(true);
    try {
      await tagesgrenzeSetzen(geprueft.minuten);
      if (!lebtRef.current) return;
      setGespeichert(geprueft.minuten);
      setMeldung({
        text: geprueft.minuten === null ? t("Keine Obergrenze mehr.", "Daily limit removed.") : t("Gespeichert.", "Saved."),
        fehler: false,
      });
      const neuHeute = await lernzeitHeute().catch(() => "fehlt" as const);
      if (lebtRef.current) setHeute(neuHeute);
    } catch (err) {
      if (lebtRef.current) setMeldung({ text: fehlerText(err, sprache), fehler: true });
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  return (
    <>
      <form className="einstellung" onSubmit={(e) => void speichere(e)}>
        <div className="einstellung-text">
          <Hilfe
            name={t("Tagesobergrenze", "Daily limit")}
            text={t(
              "Minuten Lernzeit pro Tag, für alle Geräte (steht im Vault). „Heute“ sagt erst etwas, wenn du sie erreichst. Leer lassen für keine Grenze.",
              "Minutes of study time per day, across all devices (stored in the vault). Today only speaks up when you reach it. Leave empty for no limit.",
            )}
          >
            <label className="einstellung-name" htmlFor="tagesgrenze">
              {t("Tagesobergrenze", "Daily limit")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert zeile-knoepfe">
          <span className="minuten-feld">
            <input
              id="tagesgrenze"
              inputMode="numeric"
              autoComplete="off"
              placeholder={t("keine", "none")}
              value={eingabe}
              disabled={gespeichert === undefined || laeuft}
              aria-invalid={"fehler" in geprueft}
              aria-describedby="tagesgrenze-meldung"
              onChange={(e) => {
                setEingabe(e.target.value);
                setMeldung(null);
              }}
            />
            <span className="gedaempft">min</span>
          </span>
          <button type="submit" disabled={!geaendert || laeuft}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
      <p
        id="tagesgrenze-meldung"
        className={meldung?.fehler ? "klein fehler" : "klein gedaempft"}
        role={meldung?.fehler || "fehler" in geprueft ? "alert" : "status"}
        aria-live="polite"
      >
        {meldung?.text ?? ("fehler" in geprueft ? geprueft.fehler : "")}
      </p>
      {heute === "laedt" ? (
        <p className="klein gedaempft">{t("Lernzeit von heute wird gelesen …", "Loading today's study time …")}</p>
      ) : heute === "fehlt" ? (
        <p className="klein gedaempft">{t("Die Lernzeit von heute ließ sich nicht lesen.", "Could not load today's study time.")}</p>
      ) : (
        <LernzeitAnzeige l={heute} />
      )}
    </>
  );
}

/** Length of work and break; saved on leaving a field, for all devices. */
export function PausenEinstellung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [l, setL] = useState<PomodoroLaengen | null>(null);
  const [an, setAn] = useState(true);
  const [arbeit, setArbeit] = useState("");
  const [pause, setPause] = useState("");
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const lRef = useRef<PomodoroLaengen | null>(null);
  lRef.current = l;
  const anRef = useRef(an);
  anRef.current = an;
  const arbeitRef = useRef(arbeit);
  arbeitRef.current = arbeit;
  const pauseRef = useRef(pause);
  pauseRef.current = pause;
  const kette = useRef<Promise<void>>(Promise.resolve());
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    let aktiv = true;
    pomodoroLesen().then(
      (w) => {
        if (!aktiv) return;
        setL(w);
        lRef.current = w;
        setAn(w.an);
        anRef.current = w.an;
        setArbeit(String(w.arbeit_min));
        arbeitRef.current = String(w.arbeit_min);
        setPause(String(w.pause_min));
        pauseRef.current = String(w.pause_min);
      },
      (e) => aktiv && setMeldung({ text: fehlerText(e), fehler: true }),
    );
    return () => {
      aktiv = false;
      lebtRef.current = false;
    };
  }, []);

  function speichere(neuAn?: boolean) {
    const naechste = kette.current.catch(() => {}).then(async () => {
      if (!lebtRef.current) return;
      const basis = lRef.current;
      if (!basis) return;
      const a = Number(arbeitRef.current);
      const p = Number(pauseRef.current);
      if (
        !arbeitRef.current.trim() ||
        !pauseRef.current.trim() ||
        !Number.isInteger(a) ||
        !Number.isInteger(p) ||
        a < 1 ||
        a > 240 ||
        p < 1 ||
        p > 60
      ) {
        setMeldung({
          text: t(
            "Bitte ganze Minuten eintragen: Arbeit 1 bis 240, Pause 1 bis 60.",
            "Please enter whole minutes: work 1 to 240, break 1 to 60.",
          ),
          fehler: true,
        });
        return;
      }
      const zielAn = neuAn ?? anRef.current;
      if (zielAn === basis.an && a === basis.arbeit_min && p === basis.pause_min) return;
      if (neuAn !== undefined) {
        anRef.current = neuAn;
        setAn(neuAn);
      }
      try {
        const neu = { an: zielAn, arbeit_min: a, pause_min: p };
        await pomodoroSetzen(neu);
        if (!lebtRef.current) return;
        lRef.current = neu;
        setL(neu);
        setMeldung({
          text:
            neuAn !== undefined
              ? neuAn
                ? t("Pausen eingeschaltet.", "Breaks enabled.")
                : t("Pausen ausgeschaltet.", "Breaks disabled.")
              : t("Gespeichert.", "Saved."),
          fehler: false,
        });
      } catch (err) {
        if (!lebtRef.current) return;
        if (neuAn !== undefined) {
          anRef.current = basis.an;
          setAn(basis.an);
        }
        setMeldung({ text: fehlerText(err, sprache), fehler: true });
      }
    });
    kette.current = naechste;
    return naechste;
  }

  return (
    <div className="stapel" data-testid="pausen">
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name={t("Pausen", "Breaks")}
            text={t(
              "Erinnert regelmäßig an eine Pause. Die Uhr zählt nur echte Lernzeit in einer Lektion, einer Runde Karten oder beim Tutor, und nie in der Probeprüfung.",
              "Reminds you to take regular breaks. The timer only counts actual study time in a lesson, card review, or tutor session, and never during a mock exam.",
            )}
          >
            <span className="einstellung-name">{t("Pausen", "Breaks")}</span>
          </Hilfe>
        </div>
        <div className="einstellung-wert">
          <Schalter an={an} disabled={!l} onWechsel={(w) => void speichere(w)}>
            {t("Pausen", "Breaks")}
          </Schalter>
        </div>
      </div>
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name={t("Lernen bis zur Pause", "Study until break")}
            text={t(
              "Minuten echter Lernzeit. Die Uhr läuft nur in einer Lektion, einer Runde Karten oder beim Tutor, und nie in der Probeprüfung.",
              "Minutes of actual study time. The timer only runs in a lesson, card review, or tutor session, and never during a mock exam.",
            )}
          >
            <label className="einstellung-name" htmlFor="pomodoro-arbeit">
              {t("Lernen bis zur Pause", "Study until break")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert">
          <span className="minuten-feld">
            <input
              id="pomodoro-arbeit"
              inputMode="numeric"
              autoComplete="off"
              value={arbeit}
              disabled={!l}
              onChange={(e) => {
                setArbeit(e.target.value);
                arbeitRef.current = e.target.value;
              }}
              onBlur={() => void speichere()}
            />
            <span className="gedaempft">min</span>
          </span>
        </div>
      </div>
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name={t("Länge der Pause", "Break length")}
            text={t("Überspringen geht jederzeit mit einem Klick oder Esc.", "You can skip a break anytime with one click or Esc.")}
          >
            <label className="einstellung-name" htmlFor="pomodoro-pause">
              {t("Länge der Pause", "Break length")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert">
          <span className="minuten-feld">
            <input
              id="pomodoro-pause"
              inputMode="numeric"
              autoComplete="off"
              value={pause}
              disabled={!l}
              onChange={(e) => {
                setPause(e.target.value);
                pauseRef.current = e.target.value;
              }}
              onBlur={() => void speichere()}
            />
            <span className="gedaempft">min</span>
          </span>
        </div>
      </div>
      {meldung && (
        <p className={meldung.fehler ? "fehler klein" : "klein gedaempft"} role={meldung.fehler ? "alert" : "status"}>
          {meldung.text}
        </p>
      )}
    </div>
  );
}

/** Limits of the daily round of cards; saved on leaving a field, for all devices. */
export function KartenGrenzenEinstellung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [g, setG] = useState<KartenGrenzen | null>(null);
  const [minuten, setMinuten] = useState("");
  const [neue, setNeue] = useState("");
  const [mcRichtig, setMcRichtig] = useState("");
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const gRef = useRef<KartenGrenzen | null>(null);
  gRef.current = g;
  const minutenRef = useRef(minuten);
  minutenRef.current = minuten;
  const neueRef = useRef(neue);
  neueRef.current = neue;
  const mcRichtigRef = useRef(mcRichtig);
  mcRichtigRef.current = mcRichtig;
  const kette = useRef<Promise<void>>(Promise.resolve());
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    let aktiv = true;
    kartenGrenzenLesen().then(
      (w) => {
        if (!aktiv) return;
        setG(w);
        gRef.current = w;
        setMinuten(String(w.minuten));
        minutenRef.current = String(w.minuten);
        setNeue(String(w.neue));
        neueRef.current = String(w.neue);
        setMcRichtig(String(w.mc_richtig));
        mcRichtigRef.current = String(w.mc_richtig);
      },
      (e) => aktiv && setMeldung({ text: fehlerText(e), fehler: true }),
    );
    return () => {
      aktiv = false;
      lebtRef.current = false;
    };
  }, []);

  function speichere() {
    const naechste = kette.current.catch(() => {}).then(async () => {
      if (!lebtRef.current) return;
      const basis = gRef.current;
      if (!basis) return;
      // Number("") is 0, and 0 new cards is allowed: an empty field must not save it.
      const zahl = (s: string) => (s.trim() === "" ? NaN : Number(s));
      const m = zahl(minutenRef.current);
      const n = zahl(neueRef.current);
      const r = zahl(mcRichtigRef.current);
      if (!Number.isInteger(m) || !Number.isInteger(n) || !Number.isInteger(r) || m < 1 || n < 0 || r < 1) {
        setMeldung({
          text: t(
            "Bitte ganze Zahlen eintragen: mindestens 1 Minute, neue Karten ab 0, mindestens 1 richtige Antwort.",
            "Please enter whole numbers: at least 1 minute, new cards from 0, at least 1 correct answer.",
          ),
          fehler: true,
        });
        return;
      }
      if (m === basis.minuten && n === basis.neue && r === basis.mc_richtig) return;
      try {
        const neu = { minuten: m, neue: n, mc_richtig: r };
        await kartenGrenzenSetzen(neu);
        if (!lebtRef.current) return;
        gRef.current = neu;
        setG(neu);
        setMeldung({ text: t("Gespeichert.", "Saved."), fehler: false });
      } catch (err) {
        if (lebtRef.current) setMeldung({ text: fehlerText(err, sprache), fehler: true });
      }
    });
    kette.current = naechste;
    return naechste;
  }

  return (
    <div className="stapel" data-testid="karten-grenzen">
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name={t("Karten: Minuten pro Tag", "Cards: minutes per day")}
            text={t(
              "So viel Zeit plant die Wiederholungs-Runde höchstens ein.",
              "Maximum time planned for the daily review round.",
            )}
          >
            <label className="einstellung-name" htmlFor="karten-minuten">
              {t("Karten: Minuten pro Tag", "Cards: minutes per day")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert">
          <span className="minuten-feld">
            <input
              id="karten-minuten"
              inputMode="numeric"
              autoComplete="off"
              value={minuten}
              disabled={!g}
              onChange={(e) => {
                setMinuten(e.target.value);
                minutenRef.current = e.target.value;
              }}
              onBlur={() => void speichere()}
            />
          </span>
        </div>
      </div>
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name={t("Neue Karten pro Tag", "New cards per day")}
            text={t("0 pausiert neue Karten, fällige kommen weiter.", "0 pauses new cards; due cards still appear.")}
          >
            <label className="einstellung-name" htmlFor="karten-neue">
              {t("Neue Karten pro Tag", "New cards per day")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert">
          <span className="minuten-feld">
            <input
              id="karten-neue"
              inputMode="numeric"
              autoComplete="off"
              value={neue}
              disabled={!g}
              onChange={(e) => {
                setNeue(e.target.value);
                neueRef.current = e.target.value;
              }}
              onBlur={() => void speichere()}
            />
          </span>
        </div>
      </div>
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name={t("Richtige Antworten bis zur freien Abfrage", "Correct answers before free recall")}
            text={t(
              "Karten, die du selbst können sollst, kommen zuerst als Multiple Choice. Nach so vielen richtigen Antworten in Folge kommen sie ohne Optionen.",
              "Cards you should recall freely start as multiple choice. After this many correct answers in a row, they appear without options.",
            )}
          >
            <label className="einstellung-name" htmlFor="karten-mc-richtig">
              {t("Richtige Antworten bis zur freien Abfrage", "Correct answers before free recall")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert">
          <span className="minuten-feld">
            <input
              id="karten-mc-richtig"
              inputMode="numeric"
              autoComplete="off"
              value={mcRichtig}
              disabled={!g}
              onChange={(e) => {
                setMcRichtig(e.target.value);
                mcRichtigRef.current = e.target.value;
              }}
              onBlur={() => void speichere()}
            />
          </span>
        </div>
      </div>
      {meldung && (
        <p className={meldung.fehler ? "fehler klein" : "klein gedaempft"} role={meldung.fehler ? "alert" : "status"}>
          {meldung.text}
        </p>
      )}
    </div>
  );
}
