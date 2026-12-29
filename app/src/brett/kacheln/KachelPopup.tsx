import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { formatiereDatum, leseAppSprache, pl, uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { Markdown } from "../../markdown/Markdown";
import { AbfrageInhalt, type AbfrageDaten, type KurzCheckAntwort } from "./Abfrage";
import { confirmClosing, latestProposal, letzterAbschluss, mindmap, raeumeAuf, readClosingProposal, readFeynmanOffen } from "../abschluss";
import { protokolliere, tauriBrettApi, useVerlauf, verlaufAktualisieren, type BrettEreignis } from "../api";
import type { FeynmanOffen } from "../../../../typen/FeynmanOffen";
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
export function einstiegZusammenfassung(stand: EinstiegStand, sprache: AppSprache = leseAppSprache()): string {
  if (stand.uebersprungen) {
    return uebersetze(sprache, "Einstieg für diese Lektion übersprungen.", "Warm-up skipped for this lesson.");
  }
  if (stand.fragen.length === 0) {
    return stand.vorwissenSatz
      ? uebersetze(sprache, `Vorwissen festgehalten: „${stand.vorwissenSatz}“`, `Prior knowledge noted: "${stand.vorwissenSatz}"`)
      : uebersetze(sprache, "Einstieg über Vorwissen-Zettel festgehalten.", "Warm-up recorded via prior-knowledge note.");
  }
  const gesamt = stand.fragen.length;
  if (stand.abgeschlossen) {
    const richtig = stand.fragen.filter((f) => f.antwort?.art === "antwort" && f.antwort.richtig).length;
    return uebersetze(
      sprache,
      `Kurz-Check abgeschlossen: ${richtig} von ${gesamt} richtig.`,
      `Quick check completed: ${richtig} of ${gesamt} correct.`,
    );
  }
  const beantwortet = stand.fragen.filter((f) => f.antwort !== null).length;
  if (beantwortet > 0) {
    return uebersetze(
      sprache,
      `${beantwortet} von ${gesamt} beantwortet — klick auf „Kurz-Check öffnen“.`,
      `${beantwortet} of ${gesamt} answered — click "Open quick check".`,
    );
  }
  return uebersetze(
    sprache,
    `${gesamt} ${pl("de", gesamt, "Frage", "Fragen", "question", "questions")} offen — klick auf „Kurz-Check öffnen“.`,
    `${gesamt} ${pl("en", gesamt, "Frage", "Fragen", "question", "questions")} open — click "Open quick check".`,
  );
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
    // Clicking "Auswahl öffnen" on the Kopie tile while the mindmap is open must show the pop-up.
    if (art === "abschluss" && mindmap.zustand()) mindmap.setze(null);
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
  const [sprache] = useAppSprache();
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
    const einstiegTitel = uebersetze(sprache, "Einstieg", "Warm-up");
    return {
      art: "kurzcheck",
      titel: einstiegTitel,
      fragen: stand.fragen.map((f) => ({
        art: "mc" as const,
        titel: einstiegTitel,
        frage: f.text,
        antworten: f.optionen.map((o) => ({ text: o.text, warum: o.erklaerung })),
        richtig: f.richtig,
      })),
    };
  }, [direkterKurzCheck, stand, sprache]);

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
      const aktSprache = leseAppSprache();
      setErgebnis(
        neuerStand ? einstiegZusammenfassung(neuerStand, aktSprache) : uebersetze(aktSprache, "Einstieg gespeichert.", "Warm-up saved."),
      );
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

  const einstiegLabel = uebersetze(sprache, "Einstieg · Kurz-Check", "Warm-up · Quick check");
  const schliessenLabel = uebersetze(sprache, "Schließen", "Close");
  const abbrechenLabel = uebersetze(sprache, "Abbrechen", "Cancel");

  return (
    <Dialog className="kachel-popup" label={einstiegLabel} aria-busy={speichert} onSchliessen={schliesse}>
      <div className="kachel-popup-kopf">
        <div>
          <h2>{einstiegLabel}</h2>
          {offen && (
            <p className="gedaempft klein">
              {uebersetze(
                sprache,
                "Beantworte die kurzen Fragen — danach wird das Ergebnis für diese Lektion gespeichert.",
                "Answer the short questions — then the result will be saved for this lesson.",
              )}
            </p>
          )}
        </div>
        <button type="button" title={schliessenLabel} aria-label={schliessenLabel} disabled={speichert} onClick={schliesse}>
          ✕
        </button>
      </div>
      {stand === undefined && !direkterKurzCheck && !fehler && (
        <p className="gedaempft klein">{uebersetze(sprache, "Kurz-Check wird geladen …", "Loading quick check …")}</p>
      )}
      {!direkterKurzCheck && stand === null && !fehler && (
        <p className="gedaempft klein">
          {uebersetze(
            sprache,
            "Zu diesem Whiteboard gibt es keinen Einstieg-Kurz-Check. Der Tutor legt ihn am Anfang einer vorbereiteten Lektion an.",
            "There is no warm-up quick check for this whiteboard. The tutor creates one at the start of a prepared lesson.",
          )}
        </p>
      )}
      {stand && stand.fragen.length === 0 && (
        <p className="gedaempft klein">{einstiegZusammenfassung(stand, sprache)}</p>
      )}
      {stand?.abgeschlossen && stand.fragen.length > 0 && !ergebnis && (
        <p className="gedaempft klein" role="status">
          {einstiegZusammenfassung(stand, sprache)}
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
          {stand
            ? uebersetze(sprache, "Nicht gespeichert: ", "Not saved: ")
            : uebersetze(sprache, "Kurz-Check nicht geladen: ", "Could not load quick check: ")}
          {fehler}
        </p>
      )}
      <footer className="kachel-popup-fuss">
        <button
          type="button"
          title={offen ? abbrechenLabel : schliessenLabel}
          aria-label={offen ? abbrechenLabel : schliessenLabel}
          disabled={speichert}
          onClick={schliesse}
        >
          {offen ? abbrechenLabel : schliessenLabel}
        </button>
        {offen && (
          <button
            type="button"
            className="primaer"
            title={uebersetze(sprache, "Einstieg-Ergebnis speichern", "Save warm-up result")}
            aria-label={uebersetze(sprache, "Einstieg speichern", "Save warm-up")}
            disabled={speichert || !hatAntwort}
            onClick={() => void speichere()}
          >
            {speichert
              ? uebersetze(sprache, "Wird gespeichert …", "Saving …")
              : uebersetze(sprache, "Einstieg speichern", "Save warm-up")}
          </button>
        )}
      </footer>
    </Dialog>
  );
}

const formatDatum = (iso: string, sprache: AppSprache): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const heute = new Date();
  const istHeute =
    heute.getFullYear() === Number(m[1]) &&
    heute.getMonth() + 1 === Number(m[2]) &&
    heute.getDate() === Number(m[3]);
  if (sprache === "en") {
    const en = formatiereDatum(iso, undefined, "en");
    return istHeute ? `Today (${en})` : en;
  }
  const deutsch = `${m[3]}.${m[2]}.${m[1]}`;
  return istHeute ? `Heute (${deutsch})` : deutsch;
};

/** Only derived or formula-sheet formulas may be dropped; script-only formulas stay memorized or understood. */
const kannWeglassen = (herkunft: Vorschlag["formeln"][number]["herkunft"], marke: FormelMarke) =>
  herkunft === "hergeleitet" || marke === "formelblatt";

const RUECKBLICK_LISTEN = [
  ["allein", "Allein gewusst", "Knew on your own"],
  ["mit_hilfe", "Mit Hilfe", "With help"],
  ["offen", "Noch offen", "Still open"],
] as const;

/** Unified closing pop-up („Abschluss · Was willst du lernen?“) for lessons, exercises and free whiteboards. */
function Abschluss({ brett }: { brett: string | null }) {
  const [sprache] = useAppSprache();
  // undefined: still loading; null: this board has no proposal.
  const [vorschlag, setVorschlag] = useState<Vorschlag | null | undefined>(undefined);
  const [merkenTexte, setMerkenTexte] = useState<string[]>([]);
  const [kartenListe, setKartenListe] = useState<Vorschlag["karten"]>([]);
  const [wahl, setWahl] = useState<Record<string, string>>({});
  const [merkenOffen, setMerkenOffen] = useState<Record<number, boolean>>({});
  const [karteOffen, setKarteOffen] = useState<number | null>(null);
  const [feynman, setFeynman] = useState<FeynmanOffen[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [ergebnis, setErgebnis] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // State only counts after the next render, a double click is faster.
  const unterwegs = useRef(false);
  const karte = useSyncExternalStore(mindmap.abonniere, mindmap.zustand)?.brett === brett;
  const verlauf = useVerlauf(brett);
  const proposalMeta = useMemo(() => (Array.isArray(verlauf) ? latestProposal(verlauf) : null), [verlauf]);
  const revision = proposalMeta?.revision ?? null;
  const proposalPlan = proposalMeta?.plan ?? null;
  const rueckblick = useMemo(() => (Array.isArray(verlauf) ? letzterAbschluss(verlauf) : null), [verlauf]);
  const geladenPlan = useRef<string | null | undefined>(undefined);
  const geladenRev = useRef<string | null>(null);
  const letzteBrett = useRef<string | null>(brett);
  const aktuellePlan = useRef<string | null>(null);
  const aktuelleRev = useRef<string | null>(null);
  aktuellePlan.current = proposalPlan;
  aktuelleRev.current = revision;

  const initWahl = (v: Vorschlag) =>
    Object.fromEntries([
      ...v.merken.map((_, i) => [`m${i}`, "verstehen"]),
      ...v.karten.map((_, i) => [`k${i}`, "weg"]),
      ...v.formeln.map((f, i) => [`f${i}`, f.marke as string]),
    ]);

  useEffect(() => {
    if (letzteBrett.current !== brett) {
      letzteBrett.current = brett;
      geladenRev.current = null;
    }
    geladenPlan.current = undefined;
    setMerkenOffen({});
    setKarteOffen(null);
    setFeynman([]);
    setFehler(null);
    setErgebnis(null);
    if (!brett) return setVorschlag(null);
    let weg = false;
    setVorschlag(undefined);
    readClosingProposal(brett).then(
      (v) => {
        if (weg) return;
        geladenPlan.current = v?.plan ?? null;
        if (geladenRev.current === null && v?.plan && v.plan === aktuellePlan.current) {
          geladenRev.current = aktuelleRev.current;
        }
        setVorschlag(v);
        if (v) {
          setMerkenTexte(v.merken);
          setKartenListe(v.karten);
          setWahl(initWahl(v));
        }
      },
      (e) => !weg && setFehler(String(e)),
    );
    Promise.resolve(readFeynmanOffen(brett)).then(
      (f) => !weg && Array.isArray(f) && setFeynman(f),
      () => {},
    );
    return () => void (weg = true);
  }, [brett, reloadKey]);

  // Reload when a newer proposal revision arrives while the popup is open (e.g. second round on a free board).
  useEffect(() => {
    if (!brett || !revision || !proposalPlan || unterwegs.current) return;
    if (geladenPlan.current === undefined) return;
    if (geladenRev.current === null && geladenPlan.current === proposalPlan) {
      geladenRev.current = revision;
      return;
    }
    if (geladenRev.current === revision) return;
    geladenRev.current = revision;
    setReloadKey((k) => k + 1);
  }, [brett, revision, proposalPlan]);

  const offen = vorschlag && !vorschlag.entschieden && !ergebnis ? vorschlag : null;
  // While saving it stays, else an error would go unseen.
  const schliesse = () => {
    if (!unterwegs.current) kachelPopup.schliesse();
  };

  const gewaehlteKarten = offen ? kartenListe.filter((_, i) => wahl[`k${i}`] !== "weg").length : 0;
  const alleKarten = kartenListe.length > 0 && gewaehlteKarten === kartenListe.length;
  const nichtsGewaehlt = offen ? Object.values(wahl).every((w) => w === "weg") : true;

  const teile = rueckblick
    ? RUECKBLICK_LISTEN.flatMap(([feld, deLabel, enLabel]) =>
        ((rueckblick[feld] as string[] | undefined) ?? []).map((text) => ({
          text,
          was: sprache === "en" ? enLabel : deLabel,
          gut: feld === "allein",
        })),
      )
    : [];
  const sitzen = teile.filter((t) => t.gut).length;

  const verknuepft = vorschlag?.verknuepft ?? [];
  const wiederholungText =
    offen
      ? gewaehlteKarten > 0
        ? uebersetze(sprache, "Heute (neue Karten sind sofort fällig)", "Today (new cards are due immediately)")
        : null
      : vorschlag?.naechste_wiederholung
        ? formatDatum(vorschlag.naechste_wiederholung, sprache)
        : null;

  async function uebernimm() {
    if (!brett || !offen || unterwegs.current) return;
    unterwegs.current = true;
    setSpeichert(true);
    setFehler(null);
    const entscheidung = {
      merken: merkenTexte.filter((_, i) => wahl[`m${i}`] !== "weg").map((t) => t.trim()),
      karten: kartenListe.filter((_, i) => wahl[`k${i}`] !== "weg"),
      formeln: offen.formeln
        .map(({ formel }, i) => ({ formel, marke: wahl[`f${i}`] }))
        .filter((f): f is { formel: string; marke: FormelMarke } => f.marke !== "weg"),
    };
    try {
      const karten = await confirmClosing(brett, offen.plan, entscheidung);
      const aktSprache = leseAppSprache();
      setErgebnis(
        uebersetze(
          aktSprache,
          `Gespeichert: ${karten.length} ${pl("de", karten.length, "Karte", "Karten", "card", "cards")} angelegt, ${entscheidung.merken.length} ${pl("de", entscheidung.merken.length, "Merkpunkt", "Merkpunkte", "key point", "key points")} behalten, ${entscheidung.formeln.length} ${pl("de", entscheidung.formeln.length, "Formel", "Formeln", "formula", "formulas")} eingestuft.`,
          `Saved: ${karten.length} ${pl("en", karten.length, "Karte", "Karten", "card", "cards")} created, ${entscheidung.merken.length} ${pl("en", entscheidung.merken.length, "Merkpunkt", "Merkpunkte", "key point", "key points")} kept, ${entscheidung.formeln.length} ${pl("en", entscheidung.formeln.length, "Formel", "Formeln", "formula", "formulas")} classified.`,
        ),
      );
      Promise.resolve(readClosingProposal(brett)).then(
        (frisch) => {
          if (frisch) setVorschlag(frisch);
        },
        () => {},
      );
    } catch (e) {
      setFehler(String(e));
    } finally {
      unterwegs.current = false;
      setSpeichert(false);
    }
  }

  async function zurUebersicht() {
    if (!brett || unterwegs.current) return;
    setFehler(null);
    try {
      await raeumeAuf(brett);
      if (!offen) kachelPopup.schliesse();
    } catch (e) {
      setFehler(String(e));
    }
  }

  // Hide while the mind map is open on this board so unsaved edits survive toggling back.
  if (karte) return null;

  const wegOption = ["weg", uebersetze(sprache, "Weglassen", "Skip")] as const;
  const abschlussTitel = uebersetze(sprache, "Abschluss · Was willst du lernen?", "Wrap-up · What do you want to learn?");

  return (
    <Dialog className="kachel-popup" label={abschlussTitel} aria-busy={speichert} onSchliessen={schliesse}>
      <div className="kachel-popup-kopf">
        <div>
          <h2>{abschlussTitel}</h2>
          {offen && (
            <p className="gedaempft klein">
              {uebersetze(
                sprache,
                "Entscheide pro Lernpunkt. Gespeichert wird erst mit „Ins Gehirn übernehmen“.",
                'Decide for each item. Nothing is saved until you click "Add to Brain".',
              )}
            </p>
          )}
        </div>
        <button
          type="button"
          className="kachel-popup-zu"
          aria-label={uebersetze(sprache, "Schließen", "Close")}
          disabled={speichert}
          onClick={schliesse}
        >
          ✕
        </button>
      </div>
      {offen && (
        <div className="kachel-popup-inhalt">
          {teile.length > 0 && (
            <div className="kachel-popup-rueckblick" data-testid="ende-rueckblick">
              <strong>
                {sitzen}/{teile.length} {uebersetze(sprache, "sitzen", "solid")}
              </strong>
              {RUECKBLICK_LISTEN.map(([feld, deLabel, enLabel]) => {
                const count = ((rueckblick?.[feld] as string[] | undefined) ?? []).length;
                return count > 0 ? (
                  <span key={feld} className="gedaempft klein">
                    {sprache === "en" ? enLabel : deLabel}: {count}
                  </span>
                ) : null;
              })}
              {typeof rueckblick?.gedankenbild === "string" && (
                <span className="kachel-popup-gedankenbild gedaempft klein">
                  {uebersetze(sprache, "Gedankenbild: ", "Mental model: ")}
                  <Markdown text={rueckblick.gedankenbild} />
                </span>
              )}
            </div>
          )}
          {feynman.length > 0 && (
            <div className="kachel-popup-feynman" data-testid="ende-feynman">
              <span className="gedaempft klein">
                {uebersetze(sprache, "Beim Erklären nicht genannt", "Not mentioned while explaining")}
              </span>
              <ul>
                {feynman.flatMap((f) =>
                  f.punkte.map((p) => (
                    <li key={`${f.aufgabe}:${p}`}>
                      <strong>
                        <Markdown text={p} />
                      </strong>
                      <span className="gedaempft klein">
                        <Markdown text={f.aufgabe} />
                      </span>
                    </li>
                  )),
                )}
              </ul>
            </div>
          )}
          <ul className="kachel-popup-liste" data-testid="gehirn-lernwahl">
            {merkenTexte.map((text, i) => {
              const id = `m${i}`;
              const edit = Boolean(merkenOffen[i]);
              return (
                <li key={id} className="kachel-popup-zeile">
                  <div className="kachel-popup-punkt">
                    <div className="kachel-popup-artzeile">
                      <span className="gedaempft klein">{uebersetze(sprache, "Merkpunkt", "Key point")}</span>
                      <button
                        type="button"
                        className="verweis kachel-popup-mini"
                        aria-label={uebersetze(sprache, `Merkpunkt ${i + 1} bearbeiten`, `Edit key point ${i + 1}`)}
                        aria-expanded={edit}
                        disabled={speichert}
                        onClick={() => setMerkenOffen((alt) => ({ ...alt, [i]: !edit }))}
                      >
                        {edit ? uebersetze(sprache, "Fertig", "Done") : uebersetze(sprache, "Bearbeiten", "Edit")}
                      </button>
                    </div>
                    {edit ? (
                      <textarea
                        className="kachel-popup-feld"
                        aria-label={uebersetze(sprache, `Merkpunkt ${i + 1}`, `Key point ${i + 1}`)}
                        rows={2}
                        disabled={speichert || wahl[id] === "weg"}
                        value={text}
                        onChange={(e) => setMerkenTexte((alt) => alt.map((m, j) => (j === i ? e.target.value : m)))}
                      />
                    ) : (
                      <Markdown text={text} />
                    )}
                  </div>
                  <span className="auswahl" role="group" aria-label={uebersetze(sprache, `Lernziel für ${text}`, `Learning goal for ${text}`)}>
                    {(
                      [
                        ["verstehen", uebersetze(sprache, "Nur verstehen", "Understand only")],
                        wegOption,
                      ] as const
                    ).map(([wert, label]) => (
                      <button
                        key={wert}
                        type="button"
                        disabled={speichert}
                        aria-pressed={wahl[id] === wert}
                        onClick={() => setWahl((alt) => ({ ...alt, [id]: wert }))}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </li>
              );
            })}
            {kartenListe.length > 1 && (
              <li className="kachel-popup-kartenkopf">
                <span className="gedaempft klein">
                  {uebersetze(
                    sprache,
                    `${kartenListe.length} Karten vorgeschlagen · ${gewaehlteKarten} gewählt`,
                    `${kartenListe.length} cards suggested · ${gewaehlteKarten} selected`,
                  )}
                </span>
                <button
                  type="button"
                  disabled={speichert}
                  onClick={() =>
                    setWahl((alt) => ({
                      ...alt,
                      ...Object.fromEntries(kartenListe.map((_, i) => [`k${i}`, alleKarten ? "weg" : "auswendig"])),
                    }))
                  }
                >
                  {alleKarten
                    ? uebersetze(sprache, "Keine auswählen", "Deselect all")
                    : uebersetze(sprache, "Alle auswählen", "Select all")}
                </button>
              </li>
            )}
            {kartenListe.map((k, i) => {
              const id = `k${i}`;
              const istOffen = karteOffen === i;
              return (
                <li key={id} className="kachel-popup-zeile">
                  <div className="kachel-popup-punkt">
                    <span className="gedaempft klein">{uebersetze(sprache, "Karte", "Card")}</span>
                    <button
                      type="button"
                      className="kachel-popup-karte-titel"
                      aria-expanded={istOffen}
                      disabled={speichert}
                      onClick={() => setKarteOffen(istOffen ? null : i)}
                    >
                      <Markdown text={k.frage} />
                    </button>
                    {!istOffen && k.loesung && (
                      <div className="gedaempft klein">
                        <Markdown text={k.loesung} />
                      </div>
                    )}
                    {istOffen && (
                      <div className="kachel-popup-edit">
                        <label className="gedaempft klein">
                          {uebersetze(sprache, "Frage", "Question")}
                          <textarea
                            className="kachel-popup-feld"
                            aria-label={uebersetze(sprache, `Frage der Karte ${i + 1}`, `Question for card ${i + 1}`)}
                            rows={k.art === "mc" ? 4 : 2}
                            disabled={speichert}
                            value={k.frage}
                            onChange={(e) =>
                              setKartenListe((alt) => alt.map((c, j) => (j === i ? { ...c, frage: e.target.value } : c)))
                            }
                          />
                        </label>
                        <label className="gedaempft klein">
                          {uebersetze(sprache, "Lösung", "Answer")}
                          <textarea
                            className="kachel-popup-feld"
                            aria-label={uebersetze(sprache, `Lösung der Karte ${i + 1}`, `Answer for card ${i + 1}`)}
                            rows={2}
                            disabled={speichert}
                            value={k.loesung}
                            onChange={(e) =>
                              setKartenListe((alt) => alt.map((c, j) => (j === i ? { ...c, loesung: e.target.value } : c)))
                            }
                          />
                        </label>
                        {k.warum && (
                          <div className="gedaempft klein">
                            <Markdown text={k.warum} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <span className="auswahl" role="group" aria-label={uebersetze(sprache, `Lernziel für ${k.frage}`, `Learning goal for ${k.frage}`)}>
                    {(
                      [
                        ["auswendig", uebersetze(sprache, "Auswendig", "Memorize")],
                        wegOption,
                      ] as const
                    ).map(([wert, label]) => (
                      <button
                        key={wert}
                        type="button"
                        disabled={speichert}
                        aria-pressed={wahl[id] === wert}
                        onClick={() => setWahl((alt) => ({ ...alt, [id]: wert }))}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </li>
              );
            })}
            {offen.formeln.map((f, i) => {
              const id = `f${i}`;
              const optionen: readonly (readonly [string, string])[] = [
                ["auswendig", uebersetze(sprache, "Auswendig", "Memorize")],
                ...(f.marke === "formelblatt" ? ([["formelblatt", uebersetze(sprache, "Formelblatt", "Formula sheet")]] as const) : []),
                ["hergeleitet", uebersetze(sprache, "Nur verstehen", "Understand only")],
                ...(kannWeglassen(f.herkunft, f.marke) ? ([wegOption] as const) : []),
              ];
              return (
                <li key={id} className="kachel-popup-zeile">
                  <div className="kachel-popup-punkt">
                    <span className="gedaempft klein">{uebersetze(sprache, "Formel", "Formula")}</span>
                    <Markdown text={f.formel} />
                    {f.warum && (
                      <div className="gedaempft klein">
                        <Markdown text={f.warum} />
                      </div>
                    )}
                  </div>
                  <span className="auswahl" role="group" aria-label={uebersetze(sprache, `Lernziel für ${f.formel}`, `Learning goal for ${f.formel}`)}>
                    {optionen.map(([wert, label]) => (
                      <button
                        key={wert}
                        type="button"
                        disabled={speichert}
                        aria-pressed={wahl[id] === wert}
                        onClick={() => setWahl((alt) => ({ ...alt, [id]: wert }))}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {vorschlag === undefined && !fehler && (
        <p className="gedaempft klein">{uebersetze(sprache, "Vorschlag wird geladen …", "Loading proposal …")}</p>
      )}
      {vorschlag === null && (
        <p className="gedaempft klein">
          {uebersetze(
            sprache,
            "Zu diesem Whiteboard gibt es noch keinen Abschluss-Vorschlag. Der Tutor erstellt ihn am Ende einer Lektion, einer Übung oder auf einem freien Whiteboard.",
            "There is no wrap-up proposal for this whiteboard yet. The tutor creates one at the end of a lesson, an exercise, or on a free whiteboard.",
          )}
        </p>
      )}
      {vorschlag?.entschieden && !ergebnis && (
        <p className="gedaempft klein">
          {uebersetze(sprache, "Dieser Abschluss ist schon ins Gehirn übernommen.", "This wrap-up has already been added to your Brain.")}
        </p>
      )}
      {ergebnis && <p role="status">{ergebnis}</p>}
      {(verknuepft.length > 0 || wiederholungText) && (
        <dl className="kachel-popup-meta" data-testid="abschluss-meta">
          {verknuepft.length > 0 && (
            <div>
              <dt className="gedaempft klein">{uebersetze(sprache, "Neu verknüpft", "Newly linked")}</dt>
              <dd>{verknuepft.join(" · ")}</dd>
            </div>
          )}
          {wiederholungText && (
            <div>
              <dt className="gedaempft klein">{uebersetze(sprache, "Nächste Wiederholung", "Next review")}</dt>
              <dd>{wiederholungText}</dd>
            </div>
          )}
        </dl>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {offen
            ? uebersetze(sprache, "Nicht gespeichert: ", "Not saved: ")
            : uebersetze(sprache, "Vorschlag nicht geladen: ", "Could not load proposal: ")}
          {fehler}
        </p>
      )}
      <footer className="kachel-popup-fuss">
        {brett ? (
          <button type="button" disabled={speichert} onClick={() => void zurUebersicht()}>
            {uebersetze(sprache, "Zur Übersicht", "Back to overview")}
          </button>
        ) : (
          <span />
        )}
        <div className="kachel-popup-aktionen">
          <button type="button" disabled={speichert} onClick={schliesse}>
            {offen ? uebersetze(sprache, "Abbrechen", "Cancel") : uebersetze(sprache, "Schließen", "Close")}
          </button>
          {offen && (
            <button
              type="button"
              className="primaer"
              disabled={speichert || nichtsGewaehlt}
              onClick={() => void uebernimm()}
            >
              {speichert
                ? uebersetze(sprache, "Wird gespeichert …", "Saving …")
                : uebersetze(sprache, "Ins Gehirn übernehmen", "Add to Brain")}
            </button>
          )}
        </div>
      </footer>
    </Dialog>
  );
}
