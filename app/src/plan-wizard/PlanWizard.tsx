import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { AufgabenTreffer } from "../../../typen/AufgabenTreffer";
import type { PlanAenderungen } from "../../../typen/PlanAenderungen";
import type { FachZeile, Prio, TutorBrainUebersicht } from "../api";
import { Pruefungsangaben } from "../ansichten/Pruefungsangaben";
import { LernzeitJeTag, QuellenPriorisierung } from "../cortex/CortexEinstellungen";
import type { Entscheidung, LernmittelZeile } from "../cortex/fachApi";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { lies, schreib } from "../einstellungen/speicher";
import { istImeKomposition } from "../layout/tastatur";
import { enthaelt, normalisiere } from "../lernen/liste";
import { Markdown } from "../markdown/Markdown";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { PlanSeiteDaten, PostenAenderung } from "../tag/planApi";
import { GrundChips, inLernreihenfolge, postenVon, wochenText, wocheVon } from "../tag/teile";
import { tauriPlanWizardApi, type PlanWizardApi } from "./api";
import {
  bekannteIds,
  cortexVon,
  LERNMODI,
  lernmodusVon,
  MODUS_PRAEFIX,
  neuSeit,
  planAuftrag,
  QUELLE,
  SCHWERPUNKT_PRAEFIX,
  wiesoText,
  type FachKontext,
  type Modus,
} from "./logik";
import {
  dedupeVorschlaege,
  lokaleVorschlaege,
  parseTutorAntwort,
  wizardTutorAuftrag,
  type WizardAenderung,
  type WizardTutorKontext,
  type WizardVorschlagEintrag,
} from "./tutor";
import "./plan-wizard.css";

// Guided plan wizard (0.8.56, P1 + P2): choose "neu" or "update", five steps, optional narrow
// tutor sidebar (free text/dictation -> diff preview -> 1-click apply, never silent overwrite),
// and only "Plan übernehmen" writes the plan. Settings in steps 1-4 save at once through the
// existing commands, like everywhere else in the app.

/** IDs of the rules and memories known when the wizard last took a plan; a setting of this device, not vault content. */
// shortcut: per device only, move into the vault if "neu seit" must hold across devices.
export const ABGLEICH_KEY = "lern.plan-wizard.abgleich";

const SCHRITTE = [
  "Was weiß Brainfog über mich?",
  "Cortices & Fächer",
  "Quellen & Prio 1",
  "Lernmodus & Prüfungswissen",
  "Plan-Vorschau & Wieso",
];

const SCHRITTE_KURZ = ["Über mich", "Fächer", "Quellen", "Lernmodus", "Vorschau"];

const ENTSCHEIDUNG: [Entscheidung, string][] = [
  ["durcharbeiten", "Prio 1"],
  ["nachschlagen", "Prio 2"],
  ["nicht", "Ignorieren"],
];

interface Daten {
  faecher: FachZeile[];
  brain: TutorBrainUebersicht;
  seite: PlanSeiteDaten;
  aenderungen: PlanAenderungen | null;
}

interface TutorNachricht {
  von: "ich" | "tutor";
  text: string;
}

const name = (f: FachZeile) => f.kurz ?? f.titel;
const anzahl = (n: number, eins: string, mehr: string) => `${n} ${n === 1 ? eins : mehr}`;

/** Prevents Enter from submitting a form while an IME composition is active. */
function ignoriereImeEnter(e: ReactKeyboardEvent) {
  if (istImeKomposition(e) && e.key === "Enter") e.preventDefault();
}

/** Entries under their heading, in the order the headings first come up. */
function gruppiere<T>(liste: readonly T[], titel: (x: T) => string): [string, T[]][] {
  const gruppen = new Map<string, T[]>();
  for (const x of liste) gruppen.set(titel(x), [...(gruppen.get(titel(x)) ?? []), x]);
  return [...gruppen];
}

/** One foldable group of a long list (#2715): closed, its heading still says how much is in it. */
function Gruppe({ titel, zahl, offen, children }: { titel: string; zahl?: number; offen: boolean; children: ReactNode }) {
  return (
    <details className="plan-wizard-gruppe" open={offen}>
      <summary>
        {titel}
        {zahl !== undefined && <span className="klein gedaempft"> · {zahl}</span>}
      </summary>
      {children}
    </details>
  );
}

/** Lerntage per subject in the plan week that holds today (else the last one before). */
function aktuelleBudgets(seite: PlanSeiteDaten): Record<string, string> {
  const woche = seite.plan?.wochen.filter((w) => w.ab <= seite.tag).at(-1);
  return Object.fromEntries((woche?.faecher ?? []).map((f) => [f.fach, String(f.lerntage)]));
}

export function PlanWizard({
  api = tauriPlanWizardApi,
  offen = true,
  startModus = null,
  startSchritt = 0,
  geaenderteSchritte = [],
  onSchliessen,
}: {
  api?: PlanWizardApi;
  offen?: boolean;
  startModus?: Modus | null;
  startSchritt?: number;
  geaenderteSchritte?: readonly number[];
  onSchliessen: (uebernommen: boolean) => void;
}) {
  const [modus, setModus] = useState<Modus | null>(startModus);
  const [schritt, setSchritt] = useState(() => Math.max(0, Math.min(SCHRITTE.length - 1, startSchritt)));
  const [maxSchritt, setMaxSchritt] = useState(() => Math.max(0, Math.min(SCHRITTE.length - 1, startSchritt)));
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [budget, setBudget] = useState<Record<string, string>>({});
  const [quellen, setQuellen] = useState<Record<string, LernmittelZeile[]>>({});
  const [antwort, setAntwort] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [minimiert, setMinimiert] = useState(false);
  const [zuletzt] = useState(() => bekannteIds(lies(ABGLEICH_KEY)));
  const [regelCortex, setRegelCortex] = useState("");
  const [neueRegel, setNeueRegel] = useState("");
  const [schwerpunkt, setSchwerpunkt] = useState<Record<string, string>>({});
  const [aufgabenSuche, setAufgabenSuche] = useState<Record<string, string>>({});
  const [aufgabenTreffer, setAufgabenTreffer] = useState<Record<string, AufgabenTreffer[] | undefined>>({});
  const [aufgabenLaeuft, setAufgabenLaeuft] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState("");
  const [tutorOffen, setTutorOffen] = useState(false);
  const [tutorEingabe, setTutorEingabe] = useState("");
  const [tutorVerlauf, setTutorVerlauf] = useState<TutorNachricht[]>([]);
  const [tutorVorschlaege, setTutorVorschlaege] = useState<WizardVorschlagEintrag[]>([]);
  const [tutorLaeuft, setTutorLaeuft] = useState(false);
  const tutorFeldRef = useRef<HTMLInputElement>(null);
  const budgetVorgefuellt = useRef(false);
  const montiertRef = useRef(true);
  const ladeSeqRef = useRef(0);
  const quellenSeqRef = useRef<Record<string, number>>({});
  const laeuftRef = useRef(false);
  const tutorLaeuftRef = useRef(false);
  const tutorSeqRef = useRef(0);
  const aufgabenSeqRef = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!offen) setMinimiert(false);
  }, [offen]);

  useEffect(() => {
    montiertRef.current = true;
    return () => {
      montiertRef.current = false;
    };
  }, []);

  const laden = useCallback(async () => {
    const seq = ++ladeSeqRef.current;
    const [faecher, brain, seite, aenderungen] = await Promise.all([
      api.faecher(),
      api.brain(),
      api.plan(),
      api.aenderungen().catch(() => null),
    ]);
    if (!montiertRef.current || seq !== ladeSeqRef.current) return;
    setDaten({ faecher, brain, seite, aenderungen });
    if (startModus === "update" && !budgetVorgefuellt.current) {
      budgetVorgefuellt.current = true;
      setBudget(aktuelleBudgets(seite));
    }
  }, [api, startModus]);

  useEffect(() => {
    const erwarteteSeq = ladeSeqRef.current + 1;
    laden().catch((e) => {
      if (montiertRef.current && ladeSeqRef.current === erwarteteSeq) setFehler(String(e));
    });
  }, [laden]);

  const aktive = daten?.faecher.filter((f) => !f.pausiert) ?? [];
  const aktiveIds = aktive.map((f) => f.id).join(" ");
  useEffect(() => {
    if (schritt !== 2 && !tutorOffen) return;
    let aktiv = true;
    for (const id of aktiveIds.split(" ").filter(Boolean)) {
      const seq = (quellenSeqRef.current[id] ?? 0) + 1;
      quellenSeqRef.current[id] = seq;
      api.lernmittel(id).then(
        (l) => {
          if (!aktiv || !montiertRef.current || quellenSeqRef.current[id] !== seq) return;
          setQuellen((alt) => ({ ...alt, [id]: l }));
        },
        (e) => {
          if (!aktiv || !montiertRef.current || quellenSeqRef.current[id] !== seq) return;
          setFehler(String(e));
        },
      );
    }
    return () => {
      aktiv = false;
    };
  }, [schritt, tutorOffen, aktiveIds, api]);

  // A filter left over from another step would hide entries without a word.
  useEffect(() => setFilter(""), [schritt, modus]);
  const suche = normalisiere(filter.trim());
  const passt = (...texte: (string | null | undefined)[]) => texte.some((t) => t != null && enthaelt(normalisiere(t), suche));
  const passtFach = (f: FachZeile) => passt(f.kurz, f.titel);
  const nichtsGefunden = <p className="gedaempft">Nichts passt zu „{filter.trim()}“.</p>;

  /** Runs one existing command, then reads everything anew. */
  async function tue(befehl: () => Promise<unknown>) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    try {
      await befehl();
      if (!montiertRef.current) return;
      await laden();
      if (!montiertRef.current) return;
      setFehler(null);
    } catch (e) {
      if (montiertRef.current) setFehler(String(e));
    } finally {
      laeuftRef.current = false;
      if (montiertRef.current) setLaeuft(false);
    }
  }

  function starte(m: Modus) {
    if (!daten || laeuftRef.current) return;
    setModus(m);
    setSchritt(0);
    setMaxSchritt(0);
    budgetVorgefuellt.current = true;
    setBudget(m === "update" ? aktuelleBudgets(daten.seite) : {});
  }

  function schrittWechseln(ziel: number) {
    if (laeuftRef.current) return;
    const naechster = Math.max(0, Math.min(SCHRITTE.length - 1, ziel));
    setSchritt(naechster);
    setMaxSchritt((m) => Math.max(m, naechster));
  }

  function schrittWeiter() {
    schrittWechseln(schritt + 1);
  }

  function schrittZurueck() {
    if (laeuftRef.current) return;
    if (schritt === 0) {
      setModus(null);
      setMaxSchritt(0);
    } else {
      setSchritt((s) => Math.max(0, s - 1));
    }
  }

  const g = daten?.brain.nutzer_gedaechtnis;
  const regelnAlle = Object.values(g?.cortex_lernregeln ?? {}).flat();
  const erinnerungen = [...(g?.globale_erfahrungen ?? []), ...Object.values(g?.cortex_erfahrungen ?? {}).flat()];
  const bekannte = Object.keys(g?.cortex_lernregeln ?? {});
  const regelnVon = (f: FachZeile) => g?.cortex_lernregeln[cortexVon(f, bekannte)] ?? [];
  const modusVon = (f: FachZeile) => lernmodusVon(regelnVon(f))?.text.slice(MODUS_PRAEFIX.length) ?? null;
  const vorschlag = daten?.seite.vorschlaege.at(-1) ?? null;
  const markiert = new Set(geaenderteSchritte.length ? geaenderteSchritte : (daten?.aenderungen?.schritte ?? []));

  /** Loads missing sources of active subjects so both Step 5 and Tutor diff proposals see them. */
  async function alleQuellenLaden(): Promise<Record<string, LernmittelZeile[]>> {
    const fehlend = aktive.filter((f) => !quellen[f.id]);
    if (fehlend.length === 0) return quellen;
    const geladen = Object.fromEntries(await Promise.all(fehlend.map(async (f) => [f.id, await api.lernmittel(f.id)] as const)));
    const alle = { ...quellen, ...geladen };
    if (montiertRef.current) setQuellen((alt) => ({ ...alt, ...geladen }));
    return alle;
  }

  function tutorKontext(alleQuellen: Record<string, LernmittelZeile[]>): WizardTutorKontext {
    return {
      faecher: daten!.faecher,
      budget,
      quellen: alleQuellen,
      modi: Object.fromEntries(daten!.faecher.map((f) => [f.id, modusVon(f)])),
      bekannteCortices: bekannte,
      heute: daten!.seite.tag,
    };
  }

  async function tutorFragen(e: FormEvent) {
    e.preventDefault();
    const frage = tutorEingabe.trim();
    if (!frage || !daten || tutorLaeuftRef.current) return;
    tutorLaeuftRef.current = true;
    const seq = ++tutorSeqRef.current;
    setTutorEingabe("");
    setTutorLaeuft(true);
    setTutorVerlauf((alt) => [...alt, { von: "ich", text: frage }]);
    try {
      const alleQuellen = await alleQuellenLaden();
      if (!montiertRef.current || seq !== tutorSeqRef.current) return;
      const k = tutorKontext(alleQuellen);
      let roh = "";
      let fehlerText: string | null = null;
      try {
        roh = await api.tutorBeraten(wizardTutorAuftrag(frage, k));
      } catch (err) {
        fehlerText = String(err);
      }
      if (!montiertRef.current || seq !== tutorSeqRef.current) return;
      const parsed = roh ? parseTutorAntwort(roh, k) : { text: "", vorschlaege: [] };
      const diff = fehlerText !== null ? lokaleVorschlaege(frage, k) : parsed.vorschlaege;
      if (parsed.text) {
        setTutorVerlauf((alt) => [...alt, { von: "tutor", text: parsed.text }]);
      } else if (diff.length > 0) {
        setTutorVerlauf((alt) => [
          ...alt,
          {
            von: "tutor",
            text: "Ich habe deine Änderung lokal als Vorschlag vorbereitet — bitte prüfe sie vor dem Übernehmen.",
          },
        ]);
      } else if (fehlerText) {
        setFehler(fehlerText);
      }
      if (diff.length > 0) {
        setTutorVorschlaege((alt) => dedupeVorschlaege([...alt, ...diff]));
      }
    } catch (err) {
      if (montiertRef.current && seq === tutorSeqRef.current) setFehler(String(err));
    } finally {
      if (seq === tutorSeqRef.current) {
        tutorLaeuftRef.current = false;
        if (montiertRef.current) setTutorLaeuft(false);
      }
    }
  }

  async function quelleSetzen(fach: string, datei: string, entscheidung: Entscheidung) {
    await api.lernmittelSetzen(fach, datei, entscheidung);
    // A read still under way may have begun before this write; its answer must not undo the choice.
    quellenSeqRef.current[fach] = (quellenSeqRef.current[fach] ?? 0) + 1;
    setQuellen((alt) => ({ ...alt, [fach]: (alt[fach] ?? []).map((z) => (z.datei === datei ? { ...z, entscheidung } : z)) }));
  }

  async function wendeAenderungAn(a: WizardAenderung) {
    switch (a.art) {
      case "datum":
        await api.pruefungsdatumSetzen(a.fachId, a.nachher);
        return;
      case "prio":
        await api.prioSetzen(a.fachId, a.nachher);
        return;
      case "pause":
        await api.pauseSetzen(a.fachId, a.nachher);
        return;
      case "budget":
        setBudget((alt) => ({ ...alt, [a.fachId]: a.nachher }));
        return;
      case "quelle":
        await quelleSetzen(a.fachId, a.datei, a.nachher);
        return;
      case "lernmodus": {
        const f = daten?.faecher.find((x) => x.id === a.fachId);
        if (!f) return;
        const cortex = cortexVon(f, bekannte);
        for (const r of regelnVon(f).filter((r) => r.text.startsWith(MODUS_PRAEFIX))) await api.regelEntfernen(r.id);
        await api.regelSpeichern(cortex, MODUS_PRAEFIX + a.nachher, QUELLE);
        return;
      }
      case "schwerpunkt": {
        const f = daten?.faecher.find((x) => x.id === a.fachId);
        if (!f) return;
        await api.regelSpeichern(cortexVon(f, bekannte), SCHWERPUNKT_PRAEFIX + a.text, QUELLE);
        return;
      }
      case "regel":
        await api.regelSpeichern(a.cortex, a.text, QUELLE);
        return;
    }
  }

  async function vorschlagUebernehmen(eintrag: WizardVorschlagEintrag) {
    await tue(async () => {
      await wendeAenderungAn(eintrag.aenderung);
      setTutorVorschlaege((alt) => alt.filter((x) => x.id !== eintrag.id));
    });
  }

  async function alleVorschlaegeUebernehmen() {
    const liste = [...tutorVorschlaege];
    if (liste.length === 0 || laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    let angewendet = 0;
    let fehlerText: string | null = null;
    try {
      for (const eintrag of liste) {
        if (!montiertRef.current) break;
        try {
          await wendeAenderungAn(eintrag.aenderung);
          angewendet += 1;
          if (montiertRef.current) {
            setTutorVorschlaege((alt) => alt.filter((x) => x.id !== eintrag.id));
          }
        } catch (e) {
          fehlerText = String(e);
          break;
        }
      }
      if (montiertRef.current) setFehler(fehlerText);
    } finally {
      if (angewendet > 0 && montiertRef.current) {
        try {
          await laden();
        } catch (e) {
          if (montiertRef.current) setFehler((alt) => alt ?? String(e));
        }
      }
      laeuftRef.current = false;
      if (montiertRef.current) setLaeuft(false);
    }
  }

  let inhalt;
  if (fehler && !daten) {
    inhalt = <p className="fehler" role="alert">Der Stand konnte nicht gelesen werden: {fehler}</p>;
  } else if (!daten) {
    inhalt = <p className="gedaempft">Dein Stand wird gelesen …</p>;
  } else if (!modus) {
    const hatPlan = Boolean(daten.seite.plan);
    inhalt = (
      <div className="plan-wizard-wahl">
        <p>Willst du alles neu planen oder deinen bestehenden Stand gezielt anpassen?</p>
        <button type="button" className={hatPlan ? undefined : "primaer"} onClick={() => starte("neu")}>
          Alles neu planen
        </button>
        <button type="button" className={hatPlan ? "primaer" : undefined} onClick={() => starte("update")}>
          Bestehenden Stand updaten
        </button>
      </div>
    );
  } else {
    inhalt = (
      <>
        <div className="plan-wizard-kopf">
          <p className="klein gedaempft">
            {modus === "neu" ? "Alles neu planen" : "Bestehenden Stand updaten"} · Schritt {schritt + 1} von {SCHRITTE.length}
          </p>
          <button
            type="button"
            className="verweis"
            aria-expanded={tutorOffen}
            data-testid="plan-wizard-tutor-knopf"
            onClick={() => setTutorOffen((an) => !an)}
          >
            Tutor-Begleitung
          </button>
        </div>
        <nav className="plan-wizard-schritte" aria-label="Schritte im Plan-Assistenten">
          {SCHRITTE.map((sTitel, i) => {
            const aktuell = i === schritt;
            const erledigt = i < schritt;
            const geaendert = modus === "update" && markiert.has(i);
            const erreichbar = i <= maxSchritt || geaendert;
            const klassen = ["chip", aktuell && "aktiv", erledigt && "erledigt"].filter(Boolean).join(" ");
            return (
              <button
                key={sTitel}
                type="button"
                className={klassen}
                aria-current={aktuell ? "step" : undefined}
                aria-label={`Schritt ${i + 1} von ${SCHRITTE.length}: ${sTitel}${geaendert ? " (geändert)" : ""}`}
                data-testid={`plan-wizard-schritt-${i}`}
                disabled={laeuft || !erreichbar}
                onClick={() => {
                  if (!aktuell && erreichbar) schrittWechseln(i);
                }}
              >
                <span className="plan-wizard-schritt-nr" aria-hidden="true">
                  {erledigt ? "✓" : i + 1}
                </span>
                <span>{SCHRITTE_KURZ[i]}</span>
                {geaendert && (
                  <span className="plan-wizard-geaendert" data-testid={`plan-wizard-geaendert-${i}`}>
                    geändert
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="plan-wizard-kopf">
          <h2>{SCHRITTE[schritt]}</h2>
          <input
            type="search"
            className="plan-wizard-filter"
            aria-label="Liste filtern"
            placeholder="Filtern: Fach oder Text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && filter) {
                e.preventDefault();
                e.stopPropagation();
                e.nativeEvent.stopPropagation();
                setFilter("");
              }
            }}
          />
        </div>
        {schritt === 0 && schrittWissen()}
        {schritt === 1 && schrittFaecher()}
        {schritt === 2 && schrittQuellen()}
        {schritt === 3 && schrittModus()}
        {schritt === 4 && schrittVorschau()}
      </>
    );
  }

  function schrittWissen() {
    const cortex = regelCortex || (daten!.faecher[0] ? cortexVon(daten!.faecher[0], bekannte) : "");
    const cortices = [...new Set([...daten!.faecher.map((f) => cortexVon(f, bekannte)), ...bekannte])];
    const neueRegeln = neuSeit(regelnAlle, zuletzt).length;
    const neueErinnerungen = neuSeit(erinnerungen, zuletzt).length;
    const offen = daten!.seite.vorschlaege.length;
    const aend = daten!.aenderungen;
    const regeln = regelnAlle.filter((x) => passt(x.cortex, x.text));
    const gemerkt = erinnerungen.filter((x) => passt(x.cortex ?? "Allgemein", x.regel, x.grund));
    function merken(e: FormEvent) {
      e.preventDefault();
      const text = neueRegel.trim();
      if (text)
        void tue(async () => {
          await api.regelSpeichern(cortex, text, QUELLE);
          setNeueRegel("");
        });
    }
    return (
      <div className="plan-wizard-abschnitte">
        {modus === "update" && (
          <p className="randnotiz" data-testid="plan-wizard-neu">
            {zuletzt
              ? [
                  neueRegeln && anzahl(neueRegeln, "neue Lernregel", "neue Lernregeln"),
                  neueErinnerungen && anzahl(neueErinnerungen, "neue Erinnerung", "neue Erinnerungen"),
                  offen && anzahl(offen, "offener Plan-Vorschlag", "offene Plan-Vorschläge"),
                ]
                  .filter(Boolean)
                  .join(" · ") || "Seit dem letzten Abgleich ist nichts dazugekommen."
              : "Erster Abgleich: es gibt noch keinen Vergleichsstand."}
          </p>
        )}
        {aend?.gesnoozt && aend.snooze_bis && (
          <div className="plan-wizard-zeile" data-testid="plan-wizard-snooze">
            <span className="klein gedaempft">Plan-Hinweis bis {aend.snooze_bis} zurückgestellt.</span>
            <button type="button" className="verweis" disabled={laeuft} onClick={() => void tue(() => api.snoozeSetzen(null))}>
              Wieder anzeigen
            </button>
          </div>
        )}
        {!suche && (
          <Gruppe titel="Lernprofil" offen={false}>
            <p className="plan-wizard-profil">{g?.profil_vorschau?.trim() || "Noch kein Lernprofil hinterlegt."}</p>
          </Gruppe>
        )}
        <section>
          <h3>Aktive Cortex-Lernregeln</h3>
          {regelnAlle.length === 0 ? <p className="gedaempft">Noch keine Lernregeln.</p> : regeln.length === 0 && nichtsGefunden}
          {gruppiere(regeln, (x) => x.cortex).map(([titel, liste], i) => (
            <Gruppe key={`${titel}${suche && "*"}`} titel={titel} zahl={liste.length} offen={i === 0 || !!suche}>
              <ul className="plan-wizard-liste">
                {liste.map((r) => (
                  <li key={r.id}>
                    <span className="plan-wizard-text">{r.text}</span>
                    <button type="button" aria-label={`Lernregel „${r.text}“ löschen`} disabled={laeuft} onClick={() => void tue(() => api.regelEntfernen(r.id))}>
                      Löschen
                    </button>
                  </li>
                ))}
              </ul>
            </Gruppe>
          ))}
          <form className="plan-wizard-zeile" onSubmit={merken} onKeyDown={ignoriereImeEnter}>
            <select aria-label="Cortex der Regel" value={cortex} onChange={(e) => setRegelCortex(e.target.value)}>
              {cortices.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input aria-label={`Neue Lernregel für ${cortex}`} placeholder="z. B. Erst Skizze, dann Formel" value={neueRegel} onChange={(e) => setNeueRegel(e.target.value)} />
            <button type="submit" disabled={laeuft || !neueRegel.trim() || !cortex}>
              Regel merken
            </button>
          </form>
        </section>
        <section>
          <h3>Gemerkte Vorlieben & Lücken</h3>
          {erinnerungen.length === 0 ? <p className="gedaempft">Der Tutor hat sich noch nichts gemerkt.</p> : gemerkt.length === 0 && nichtsGefunden}
          {gruppiere(gemerkt, (x) => x.cortex ?? "Allgemein").map(([titel, liste], i) => (
            <Gruppe key={`${titel}${suche && "*"}`} titel={titel} zahl={liste.length} offen={i === 0 || !!suche}>
              <ul className="plan-wizard-liste">
                {liste.map((e) => (
                  <li key={e.id}>
                    <span className="plan-wizard-text">
                      {e.regel} <span className="klein gedaempft">({e.grund})</span>
                    </span>
                    <button type="button" aria-label={`Erinnerung „${e.regel}“ löschen`} disabled={laeuft} onClick={() => void tue(() => api.erfahrungZurueck(e.id))}>
                      Löschen
                    </button>
                  </li>
                ))}
              </ul>
            </Gruppe>
          ))}
        </section>
        {!suche && (
          <section>
            <h3>Zeitbudget</h3>
            <LernzeitJeTag />
          </section>
        )}
      </div>
    );
  }

  function schrittFaecher() {
    const gruppen = gruppiere(
      daten!.faecher.filter(passtFach).sort((a, b) => Number(Boolean(a.pausiert)) - Number(Boolean(b.pausiert))),
      (f) => (f.pausiert ? "Pausiert" : "Aktiv"),
    );
    if (suche && gruppen.length === 0) return nichtsGefunden;
    return gruppen.map(([titel, faecher], i) => (
      <Gruppe key={`${titel}${suche && "*"}`} titel={titel} zahl={faecher.length} offen={i === 0 || !!suche}>
        <ul className="plan-wizard-liste plan-wizard-faecher">
          {faecher.map((f) => (
            <li key={f.id}>
              <span className="plan-wizard-name">
                <b>{name(f)}</b>
                <span className="klein gedaempft">Cortex {cortexVon(f, bekannte)}</span>
              </span>
              <span data-testid={`plan-wizard-pause-${f.id}`}>
                <Schalter an={!f.pausiert} disabled={laeuft} onWechsel={(an) => void tue(() => api.pauseSetzen(f.id, !an))}>
                  {f.pausiert ? "pausiert" : "aktiv"}
                </Schalter>
              </span>
              <select
                aria-label={`Priorität ${name(f)}`}
                value={f.prio ?? ""}
                disabled={laeuft}
                onChange={(e) => {
                  const prio = (e.target.value || null) as Prio | null;
                  void tue(() => api.prioSetzen(f.id, prio));
                }}
              >
                <option value="">nach Datum</option>
                <option value="hoch">hoch</option>
                <option value="mittel">mittel</option>
                <option value="niedrig">niedrig</option>
              </select>
              <label className="plan-wizard-budget">
                <input
                  aria-label={`Wochen-Budget ${name(f)}`}
                  inputMode="decimal"
                  size={3}
                  disabled={f.pausiert}
                  value={budget[f.id] ?? ""}
                  onChange={(e) => setBudget((alt) => ({ ...alt, [f.id]: e.target.value }))}
                />
                <span className="klein gedaempft">Lerntage/Woche</span>
              </label>
            </li>
          ))}
        </ul>
      </Gruppe>
    ));
  }

  function schrittQuellen() {
    const quellenVon = (f: FachZeile) => (passtFach(f) ? quellen[f.id] : quellen[f.id]?.filter((q) => passt(q.titel)));
    // A subject whose sources are still loading stays, it may yet hold a match.
    const sichtbar = aktive.filter((f) => passtFach(f) || quellenVon(f)?.length !== 0);
    return (
      <div className="plan-wizard-abschnitte">
        {aktive.length === 0 ? <p className="gedaempft">Kein aktives Fach.</p> : sichtbar.length === 0 && nichtsGefunden}
        {sichtbar.map((f, i) => (
          <Gruppe key={`${f.id}${suche && "*"}`} titel={name(f)} zahl={quellenVon(f)?.length} offen={i === 0 || !!suche}>
            {passtFach(f) && <QuellenPriorisierung fachId={f.id} />}
            {!quellen[f.id] ? (
              <p className="gedaempft">Quellen werden gelesen …</p>
            ) : quellen[f.id].length === 0 ? (
              <p className="gedaempft">Keine Skripte, Blätter oder Altklausuren in diesem Fach.</p>
            ) : (
              <ul className="plan-wizard-liste">
                {quellenVon(f)!.map((q) => (
                  <li key={q.datei}>
                    <span className="plan-wizard-text">{q.titel}</span>
                    <span className="klein gedaempft">{{ blatt: "Übungsblatt", altpruefung: "Altklausur", datei: "Skript/PDF" }[q.art]}</span>
                    <select
                      aria-label={q.titel}
                      value={q.entscheidung ?? ""}
                      disabled={laeuft}
                      onChange={(e) => {
                        // Read now: while saving, React puts the controlled select back to its old value.
                        const wert = e.target.value as Entscheidung;
                        void tue(() => quelleSetzen(f.id, q.datei, wert));
                      }}
                    >
                      <option value="" disabled>
                        noch offen
                      </option>
                      {ENTSCHEIDUNG.map(([wert, text]) => (
                        <option key={wert} value={wert}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            )}
          </Gruppe>
        ))}
      </div>
    );
  }

  function schrittModus() {
    return (
      <div className="plan-wizard-abschnitte">
        {aktive.length === 0 ? <p className="gedaempft">Kein aktives Fach.</p> : !aktive.some(passtFach) && nichtsGefunden}
        {aktive.filter(passtFach).map((f, i) => {
          const cortex = cortexVon(f, bekannte);
          const jetzt = modusVon(f);
          const schwerpunkte = regelnVon(f).filter((r) => r.text.startsWith(SCHWERPUNKT_PRAEFIX));
          return (
            <Gruppe key={`${f.id}${suche && "*"}`} titel={name(f)} offen={i === 0 || !!suche}>
              <div className="auswahl" role="group" aria-label={`Lernmodus ${name(f)}`}>
                {LERNMODI.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={jetzt === m}
                    disabled={laeuft}
                    onClick={() =>
                      jetzt !== m &&
                      void tue(async () => {
                        // Every mode rule goes, not only the shown one, so no contradicting duplicate stays.
                        for (const r of regelnVon(f).filter((r) => r.text.startsWith(MODUS_PRAEFIX))) await api.regelEntfernen(r.id);
                        await api.regelSpeichern(cortex, MODUS_PRAEFIX + m, QUELLE);
                      })
                    }
                  >
                    {m}
                  </button>
                ))}
              </div>
              {schwerpunkte.length > 0 && (
                <p className="klein">Prüfer-Schwerpunkte: {schwerpunkte.map((r) => r.text.slice(SCHWERPUNKT_PRAEFIX.length)).join(" · ")}</p>
              )}
              <form
                className="plan-wizard-zeile"
                onKeyDown={ignoriereImeEnter}
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = schwerpunkt[f.id]?.trim();
                  if (text)
                    void tue(async () => {
                      await api.regelSpeichern(cortex, SCHWERPUNKT_PRAEFIX + text, QUELLE);
                      setSchwerpunkt((a) => ({ ...a, [f.id]: "" }));
                    });
                }}
              >
                <input
                  aria-label={`Prüfer-Schwerpunkt ${name(f)}`}
                  placeholder="z. B. Fourier-Optik, Herleitungen"
                  value={schwerpunkt[f.id] ?? ""}
                  onChange={(e) => setSchwerpunkt((a) => ({ ...a, [f.id]: e.target.value }))}
                />
                <button type="submit" disabled={laeuft || !schwerpunkt[f.id]?.trim()}>
                  Schwerpunkt merken
                </button>
              </form>
              <form
                className="plan-wizard-zeile"
                onKeyDown={ignoriereImeEnter}
                onSubmit={(e) => {
                  e.preventDefault();
                  const begriff = aufgabenSuche[f.id]?.trim() ?? "";
                  if (!begriff) return;
                  const seq = (aufgabenSeqRef.current[f.id] ?? 0) + 1;
                  aufgabenSeqRef.current[f.id] = seq;
                  setAufgabenLaeuft((alt) => ({ ...alt, [f.id]: true }));
                  void api
                    .aufgabenSuchen(f.id, begriff)
                    .then((treffer) => {
                      if (!montiertRef.current || aufgabenSeqRef.current[f.id] !== seq) return;
                      setAufgabenTreffer((alt) => ({ ...alt, [f.id]: treffer }));
                      setFehler(null);
                    })
                    .catch((err) => {
                      if (!montiertRef.current || aufgabenSeqRef.current[f.id] !== seq) return;
                      setFehler(String(err));
                    })
                    .finally(() => {
                      if (montiertRef.current && aufgabenSeqRef.current[f.id] === seq) {
                        setAufgabenLaeuft((alt) => ({ ...alt, [f.id]: false }));
                      }
                    });
                }}
              >
                <input
                  aria-label={`Aufgaben suchen ${name(f)}`}
                  placeholder="Aufgabe im Cache suchen (z. B. Interferenz)"
                  value={aufgabenSuche[f.id] ?? ""}
                  onChange={(e) => setAufgabenSuche((a) => ({ ...a, [f.id]: e.target.value }))}
                />
                <button type="submit" disabled={Boolean(aufgabenLaeuft[f.id]) || !aufgabenSuche[f.id]?.trim()}>
                  Aufgaben suchen
                </button>
              </form>
              {aufgabenTreffer[f.id] &&
                (aufgabenTreffer[f.id]!.length === 0 ? (
                  <p className="klein gedaempft">Keine gecachte Aufgabe gefunden.</p>
                ) : (
                  <ul className="plan-wizard-liste" data-testid={`aufgaben-treffer-${f.id}`}>
                    {aufgabenTreffer[f.id]!.map((tr, i) => (
                      <li key={`${tr.quelle}-${tr.aufgabe.nr}-${i}`}>
                        <span className="plan-wizard-text">
                          <b>Aufgabe {tr.aufgabe.nr}</b>
                          {tr.aufgabe.titel ? ` — ${tr.aufgabe.titel}` : ""}{" "}
                          <span className="klein gedaempft">
                            ({tr.quelle}, S. {tr.aufgabe.seite}
                            {tr.aufgabe.themen?.length ? ` · ${tr.aufgabe.themen.join(", ")}` : ""})
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ))}
              {!f.gebiet && <Pruefungsangaben fach={f} immerOffen onGeaendert={() => void tue(async () => {})} />}
            </Gruppe>
          );
        })}
      </div>
    );
  }

  /** Asks the tutor with everything from steps 1-4; sources of a skipped step 3 are read first. */
  async function vorschlagHolen() {
    const alle = await alleQuellenLaden();
    const kontext: Record<string, FachKontext> = Object.fromEntries(aktive.map((f) => [f.id, { regeln: regelnVon(f), quellen: alle[f.id] ?? [] }]));
    setAntwort(await api.tutorFragen(planAuftrag(modus!, daten!.faecher, budget, kontext, g?.profil_vorschau)));
  }

  function schrittVorschau() {
    const v = vorschlag;
    const fach = (id: string) => daten!.faecher.find((f) => f.id === id);
    const titel = daten!.seite.titel;
    const fachVon = (a: PostenAenderung) => fach(a.art === "verschoben" ? a.nach_fach : a.fach);
    const bloecke = (v && daten!.seite.begruendung?.[v.id]) ?? [];
    // All weeks stay open: he sees the whole plan before he takes it.
    const posten = inLernreihenfolge(v?.vergleich.posten ?? [], bloecke).filter(({ a }) =>
      passt(fachVon(a)?.kurz, fachVon(a)?.titel, titel[postenVon(a).id], postenVon(a).text ?? "Posten"),
    );
    return (
      <div className="plan-wizard-abschnitte">
        <div className="plan-wizard-zeile">
          <button type="button" disabled={laeuft} onClick={() => void tue(vorschlagHolen)}>
            Vorschlag holen
          </button>
          {modus === "update" && daten!.seite.rest?.verschieben != null && (
            <button type="button" disabled={laeuft} onClick={() => void tue(() => api.restVorschlagen())}>
              Rest der Woche verschieben
            </button>
          )}
          {laeuft && <span className="dreht" aria-label="Läuft" />}
        </div>
        {antwort && <p className="klein gedaempft">{antwort}</p>}
        {!v ? (
          <p className="gedaempft">
            Noch kein Vorschlag. „Vorschlag holen“ fragt den Tutor mit allem aus den Schritten 1–4; geschrieben wird erst mit „Plan übernehmen“.
          </p>
        ) : (
          <section>
            <p className="klein gedaempft">{v.quelle === "app" ? "Vorschlag der App" : "Vorschlag des Tutors"}</p>
            {v.grund && <p>{v.grund}</p>}
            {suche && v.vergleich.posten.length > 0 && posten.length === 0 && nichtsGefunden}
            {bloecke.length > 0 && (
              <p className="klein gedaempft">Je Woche in Lernreihenfolge: nahe Prüfungen und Fälliges zuerst, Grundlagen vor Aufbau, dazwischen Abwechslung.</p>
            )}
            {gruppiere(posten, ({ a }) => wocheVon(a)).map(([woche, liste]) => (
              <Gruppe key={`${woche}${suche && "*"}`} titel={`Woche ${wochenText(woche)}`} zahl={liste.length} offen>
                <ul className="plan-wizard-liste">
                  {liste.map(({ a, gruende }, i) => {
                    const p = postenVon(a);
                    const f = fachVon(a);
                    // The chip names the exam already.
                    const wieso = f ? wiesoText(gruende?.some((g) => g.startsWith("Prüfung")) ? { ...f, tage_bis: null } : f, modusVon(f)) : "";
                    return (
                      <li key={i} className="plan-wizard-block">
                        <span>
                          {f && <b>{name(f)} </b>}
                          {titel[p.id] ?? p.text ?? "Posten"}{" "}
                          <span className="klein gedaempft">
                            {{ hinzugefuegt: "neu", entfernt: "fällt weg", geaendert: "geändert", verschoben: "verschoben" }[a.art]}
                          </span>
                        </span>
                        <GrundChips gruende={gruende} />
                        {wieso && <span className="klein">Wieso: {wieso}</span>}
                      </li>
                    );
                  })}
                </ul>
              </Gruppe>
            ))}
            {Boolean(v.bedacht?.length || v.nachteile?.length) && (
              <>
                <h3>Wieso genau so?</h3>
                <ul className="plan-wizard-liste">
                  {(v.bedacht ?? []).map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                  {(v.nachteile ?? []).map((t) => (
                    <li key={t}>Nachteil: {t}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </div>
    );
  }

  function tutorSeitenleiste() {
    return (
      <aside className="plan-wizard-tutor" aria-label="Tutor-Begleitung">
        <div className="plan-wizard-tutor-kopf">
          <h3>Tutor-Begleitung</h3>
          <button type="button" className="verweis" onClick={() => setTutorOffen(false)}>
            Ausblenden
          </button>
        </div>
        <div className="plan-wizard-tutor-verlauf" role="log" aria-live="polite">
          {tutorVerlauf.length === 0 && (
            <p className="klein gedaempft">
              Schreib oder sprich, was sich geändert hat — z. B. „Prüfung verschoben“, „Skript Kap. 4 ist jetzt Prio 1“ oder „mehr Altklausuren rechnen“.
            </p>
          )}
          {tutorVerlauf.map((n, i) =>
            n.von === "tutor" ? (
              <div key={i} className="plan-wizard-blase plan-wizard-blase-tutor">
                <Markdown text={n.text} latexKlammern />
              </div>
            ) : (
              <p key={i} className="plan-wizard-blase plan-wizard-blase-ich">
                {n.text}
              </p>
            ),
          )}
        </div>
        {tutorVorschlaege.length > 0 && (
          <div className="plan-wizard-diffs">
            <div className="plan-wizard-tutor-kopf">
              <span className="klein">
                <b>Vorgeschlagene Änderungen</b>
              </span>
              {tutorVorschlaege.length > 1 && (
                <button type="button" className="verweis" disabled={laeuft} onClick={() => void alleVorschlaegeUebernehmen()}>
                  Alle übernehmen
                </button>
              )}
            </div>
            {tutorVorschlaege.map((e) => (
              <div key={e.id} className="plan-wizard-diff" data-testid="plan-wizard-diff">
                <span className="klein gedaempft">Schritt {e.schritt + 1}</span>
                <b>{e.label}</b>
                <span className="klein plan-wizard-diff-werte">
                  <del>{e.vorherText}</del> → <ins>{e.nachherText}</ins>
                </span>
                <div className="plan-wizard-diff-knoepfe">
                  <button type="button" className="diff-uebernehmen" disabled={laeuft} onClick={() => void vorschlagUebernehmen(e)}>
                    Übernehmen
                  </button>
                  <button
                    type="button"
                    className="verweis"
                    disabled={laeuft}
                    onClick={() => setTutorVorschlaege((alt) => alt.filter((x) => x.id !== e.id))}
                  >
                    Verwerfen
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <form className="plan-wizard-tutor-form" onKeyDown={ignoriereImeEnter} onSubmit={(e) => void tutorFragen(e)}>
          <input
            ref={tutorFeldRef}
            aria-label="Nachricht an Tutor-Begleitung"
            placeholder="Was anpassen?"
            value={tutorEingabe}
            onChange={(e) => setTutorEingabe(e.target.value)}
            disabled={tutorLaeuft}
          />
          <FeldDiktat feld={tutorFeldRef} wert={tutorEingabe} onWert={setTutorEingabe} deaktiviert={tutorLaeuft} />
          <button type="submit" disabled={tutorLaeuft || !tutorEingabe.trim()}>
            Fragen
          </button>
        </form>
      </aside>
    );
  }

  async function uebernehmen() {
    if (!vorschlag || laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    try {
      await api.entscheiden(vorschlag.id, true);
      if (!montiertRef.current) return;
      schreib(ABGLEICH_KEY, JSON.stringify([...regelnAlle, ...erinnerungen].map((e) => e.id)));
      setMinimiert(false);
      onSchliessen(true);
    } catch (e) {
      if (montiertRef.current) setFehler(String(e));
    } finally {
      laeuftRef.current = false;
      if (montiertRef.current) setLaeuft(false);
    }
  }

  if (!offen) return null;

  const beschaeftigt = laeuft || tutorLaeuft;
  const istBeschaeftigt = () => laeuftRef.current || tutorLaeuftRef.current;
  const hatTutorAntwort = tutorVerlauf.some((n) => n.von === "tutor");
  const chipStand = beschaeftigt ? "laeuft" : fehler ? "fehler" : vorschlag || antwort || hatTutorAntwort ? "bereit" : "offen";
  const chipText = beschaeftigt
    ? "Plan-Assistent denkt …"
    : fehler
      ? "Plan-Assistent: Fehler"
      : vorschlag || antwort
        ? "Plan-Vorschlag bereit"
        : hatTutorAntwort
          ? "Plan-Assistent bereit"
          : "Plan-Assistent öffnen";
  const chipZeichen = chipStand === "fehler" ? "!" : chipStand === "bereit" ? "✓" : null;

  return (
    <>
      <Dialog
        portal
        fangTasten
        label="Plan-Assistent"
        className={tutorOffen && modus ? "plan-wizard mit-tutor" : "plan-wizard"}
        data-testid="plan-wizard"
        versteckt={minimiert}
        schliessenBeiEsc={(e) => {
          if (istImeKomposition(e)) return false;
          if (filter && e.target instanceof HTMLInputElement && e.target.type === "search") {
            e.preventDefault();
            e.stopPropagation();
            setFilter("");
            return false;
          }
          return true;
        }}
        schliessenBeiSchleier
        onSchliessen={() => {
          if (istBeschaeftigt()) {
            setMinimiert(true);
          } else {
            setMinimiert(false);
            onSchliessen(false);
          }
        }}
        groesseMerken="plan-wizard"
      >
        <div className={tutorOffen && modus ? "plan-wizard-raster" : undefined}>
          <div className="plan-wizard-haupt">
            {inhalt}
            {fehler && daten && (
              <p className="klein fehler" role="alert">
                {fehler}
              </p>
            )}
            {modus && (
              <div className="plan-wizard-fuss">
                <button
                  type="button"
                  className="plan-wizard-minimieren"
                  data-testid="plan-wizard-minimieren"
                  onClick={() => setMinimiert(true)}
                >
                  Minimieren
                </button>
                <button type="button" disabled={laeuft} onClick={schrittZurueck}>
                  Zurück
                </button>
                {schritt < SCHRITTE.length - 1 ? (
                  <>
                    <button type="button" className="verweis" disabled={laeuft} onClick={schrittWeiter}>
                      Überspringen
                    </button>
                    <button type="button" className="primaer" disabled={laeuft} onClick={schrittWeiter}>
                      Weiter
                    </button>
                  </>
                ) : (
                  <button type="button" className="primaer" disabled={!vorschlag || laeuft} onClick={() => void uebernehmen()}>
                    Plan übernehmen
                  </button>
                )}
              </div>
            )}
          </div>
          {tutorOffen && modus && daten && tutorSeitenleiste()}
        </div>
      </Dialog>
      {minimiert &&
        createPortal(
          <div className="plan-wizard-chip-wrap" role="status" aria-live="polite">
            <button
              type="button"
              className="plan-wizard-chip"
              data-testid="plan-wizard-chip"
              data-stand={chipStand}
              aria-label={`${chipText} – Dialog wieder öffnen`}
              onClick={() => setMinimiert(false)}
            >
              {beschaeftigt ? (
                <span className="dreht" aria-hidden="true" />
              ) : chipZeichen ? (
                <span className="plan-wizard-chip-zeichen" aria-hidden="true">
                  {chipZeichen}
                </span>
              ) : null}
              <span className="plan-wizard-chip-text">{chipText}</span>
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

/** The one way in, used by Home and Cortex alike (Einstiegsweg-Invarianz). Steps 1-4 save at once,
 *  so the caller reads anew on every close, not only after "Plan übernehmen". */
export function PlanWizardKnopf({ onGeschlossen }: { onGeschlossen?: () => void }) {
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button type="button" data-testid="plan-wizard-oeffnen" onClick={() => setOffen(true)}>
        Plan anpassen
      </button>
      {offen && (
        <PlanWizard
          onSchliessen={() => {
            setOffen(false);
            onGeschlossen?.();
          }}
        />
      )}
    </>
  );
}
