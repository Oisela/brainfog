import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { AufgabenTreffer } from "../../../typen/AufgabenTreffer";
import type { PlanAenderungen } from "../../../typen/PlanAenderungen";
import type { QuellenRang } from "../../../typen/QuellenRang";
import type { FachZeile, Prio, TutorBrainUebersicht } from "../api";
import { Pruefungsangaben } from "../ansichten/Pruefungsangaben";
import { LernzeitJeTag, QuellenPriorisierung } from "../cortex/CortexEinstellungen";
import { tagAusEingabe } from "../cortex/darstellung";
import type { Entscheidung, LernmittelZeile } from "../cortex/fachApi";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { Haken } from "../design/Tinte";
import { formatiereZahl, pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { ARTEN } from "../explorer/abgleich";
import { useStatusPlatz } from "../layout/statusPlatz";
import { istImeKomposition } from "../layout/tastatur";
import { enthaelt, normalisiere } from "../lernen/liste";
import { Markdown } from "../markdown/Markdown";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { PlanSeiteDaten, PostenAenderung } from "../tag/planApi";
import { GrundChips, inLernreihenfolge, postenVon, wochenText, wocheVon } from "../tag/teile";
import { tauriPlanWizardApi, type PlanWizardApi, type PlanWizardDatei } from "./api";
import {
  bekannteIds,
  cortexVon,
  dokumenteFuerFach,
  feinschliffAuftrag,
  istPdfDokument,
  kurzQuelle,
  lerntageVon,
  LERNMODI,
  LERNMODUS_EN,
  lernmodusVon,
  MODUS_PRAEFIX,
  neuSeit,
  planAuftrag,
  PRIO_EN,
  QUELLE,
  SCHWERPUNKT_PRAEFIX,
  umfangVon,
  wiesoText,
  zeitVorschau,
  zuWizardSchritt,
  type CortexDokument,
  type FachKontext,
  type Lernzeit,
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

// Guided 4-step plan wizard (0.8.90, PA2-01/PA2-02; subjects first in 0.8.92, FB3466):
// 1. Stoff Fach für Fach (subject-by-subject navigation, all Cortex docs + status + type dropdown)
// 2. Planungs-Chat (optional, 1-click skip, carries context into later steps & proposal prompt)
// 3. Zeit & Lerntage (first the scope chosen in step 1, then learning time, budgets and what they add up to)
// 4. Plan-Vorschlag (proposal with reasons and refinement; only "Plan übernehmen" writes the plan)

/** IDs of the rules and memories known when the wizard last took a plan; a setting of this device, not vault content. */
// shortcut: per device only, move into the vault if "neu seit" must hold across devices.
export const ABGLEICH_KEY = "lern.plan-wizard.abgleich";

const SCHRITTE = [
  ["Stoff Fach für Fach", "Material by subject"],
  ["Planungs-Chat", "Planning chat"],
  ["Zeit & Lerntage", "Time & study days"],
  ["Plan-Vorschlag", "Plan proposal"],
] as const;

const CHAT_IMPULSE = [
  ["Prüfung rückt näher", "Exam is getting closer"],
  ["Weniger Zeit diese Woche", "Less time this week"],
  ["Mehr Altklausuren rechnen", "Practice more past exams"],
  ["Erst Grundlagen festigen", "Solidify the basics first"],
] as const;

const ENTSCHEIDUNG: [Entscheidung, string, string][] = [
  ["durcharbeiten", "Prio 1", "Prio 1"],
  ["nachschlagen", "Prio 2", "Prio 2"],
  ["nicht", "Ignorieren", "Ignore"],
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
function Gruppe({
  titel,
  zahl,
  offen,
  testId,
  children,
}: {
  titel: string;
  zahl?: number;
  offen: boolean;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <details className="plan-wizard-gruppe" open={offen} data-testid={testId}>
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

/** Quiet status badge for a decided Cortex document (zero yellow, always text alongside color). */
function dokumentStatus(entscheidung: Entscheidung, t: (de: string, en: string) => string): { text: string; klasse: string } {
  switch (entscheidung) {
    case "durcharbeiten":
      return { text: "Prio 1", klasse: "status status-geloest" };
    case "nachschlagen":
      return { text: "Prio 2", klasse: "status status-laeuft" };
    case "nicht":
      return { text: t("Ignoriert", "Ignored"), klasse: "status status-offen" };
  }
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const zahl = (n: number) => formatiereZahl(n, { maximumFractionDigits: 1 }, sprache);
  const lerntageText = (n: number) => `${zahl(n)} ${pl(sprache, n, "Lerntag", "Lerntage", "study day", "study days")}`;
  const [modus, setModus] = useState<Modus | null>(startModus);
  const [schritt, setSchritt] = useState(() => Math.max(0, Math.min(SCHRITTE.length - 1, startSchritt)));
  const [maxSchritt, setMaxSchritt] = useState(() => Math.max(0, Math.min(SCHRITTE.length - 1, startSchritt)));
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [budget, setBudget] = useState<Record<string, string>>({});
  const [quellen, setQuellen] = useState<Record<string, LernmittelZeile[]>>({});
  const [quellenRaenge, setQuellenRaenge] = useState<Record<string, QuellenRang>>({});
  const [rangVersion, setRangVersion] = useState<Record<string, number>>({});
  const [dateien, setDateien] = useState<PlanWizardDatei[] | null>(null);
  const [fachIndex, setFachIndex] = useState(0);
  const [antwort, setAntwort] = useState<string | null>(null);
  const [zeit, setZeit] = useState<Lernzeit | null>(null);
  /** The proposal this run fetched and the settings it was made from; anything else on show is older. */
  const [geholt, setGeholt] = useState<{ id: string; angaben: string } | null>(null);
  const [ohneNeuen, setOhneNeuen] = useState(false);
  const [planLaeuft, setPlanLaeuft] = useState(false);
  const [abgebrochen, setAbgebrochen] = useState(false);
  const [feinschliff, setFeinschliff] = useState("");
  const [feinschliffe, setFeinschliffe] = useState<string[]>([]);
  const feinschliffFeldRef = useRef<HTMLInputElement>(null);
  const inhaltRef = useRef<HTMLDivElement>(null);
  const budgetModusRef = useRef<Modus | null>(startModus);
  const [laeuft, setLaeuft] = useState(false);
  const [minimiert, setMinimiert] = useState(false);
  const statusZiel = useStatusPlatz();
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
  const [chatEingabe, setChatEingabe] = useState("");
  const [tutorVerlauf, setTutorVerlauf] = useState<TutorNachricht[]>([]);
  const [tutorVorschlaege, setTutorVorschlaege] = useState<WizardVorschlagEintrag[]>([]);
  const [tutorLaeuft, setTutorLaeuft] = useState(false);
  const tutorFeldRef = useRef<HTMLInputElement>(null);
  const chatFeldRef = useRef<HTMLInputElement>(null);
  const budgetVorgefuellt = useRef(false);
  const montiertRef = useRef(true);
  const ladeSeqRef = useRef(0);
  const quellenSeqRef = useRef<Record<string, number>>({});
  const rangSeqRef = useRef<Record<string, number>>({});
  const dateienSeqRef = useRef(0);
  const laeuftRef = useRef(false);
  const tueSeqRef = useRef(0);
  const planLaeuftRef = useRef(false);
  const planSeqRef = useRef(0);
  const tutorFrageAktivRef = useRef(false);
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
    if (fachIndex >= aktive.length && aktive.length > 0) {
      setFachIndex(aktive.length - 1);
    }
  }, [aktive.length, fachIndex]);

  useEffect(() => {
    if (schritt !== 0 && schritt !== 2 && !tutorOffen) return;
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

  useEffect(() => {
    if (schritt !== 0 || !api.quellenRang) return;
    let aktiv = true;
    for (const id of aktiveIds.split(" ").filter(Boolean)) {
      const seq = (rangSeqRef.current[id] ?? 0) + 1;
      rangSeqRef.current[id] = seq;
      api.quellenRang(id).then(
        (r) => {
          if (!aktiv || !montiertRef.current || rangSeqRef.current[id] !== seq) return;
          setQuellenRaenge((alt) => ({ ...alt, [id]: r }));
        },
        () => {},
      );
    }
    return () => {
      aktiv = false;
    };
  }, [schritt, aktiveIds, api]);

  useEffect(() => {
    if (schritt !== 0 && schritt !== 2) return;
    if (!api.cortexDateien) {
      setDateien([]);
      return;
    }
    let aktiv = true;
    const seq = ++dateienSeqRef.current;
    api.cortexDateien().then(
      (liste) => {
        if (!aktiv || !montiertRef.current || dateienSeqRef.current !== seq) return;
        setDateien(liste);
      },
      (e) => {
        if (!aktiv || !montiertRef.current || dateienSeqRef.current !== seq) return;
        setDateien([]);
        setFehler(String(e));
      },
    );
    return () => {
      aktiv = false;
    };
  }, [schritt, api]);

  const zeitLesen = useCallback(
    // No learning time (or a failed read) only costs the hours, never the step.
    () => api.lernzeit().catch(() => null),
    [api],
  );
  useEffect(() => {
    if (schritt < 2) return;
    let aktiv = true;
    void zeitLesen().then((z) => aktiv && z && setZeit(z));
    return () => {
      aktiv = false;
    };
  }, [schritt, zeitLesen]);

  // A filter left over from another step would hide entries without a word.
  useEffect(() => setFilter(""), [schritt, modus]);
  const suche = normalisiere(filter.trim());
  const passt = (...texte: (string | null | undefined)[]) => texte.some((t) => t != null && enthaelt(normalisiere(t), suche));
  const passtFach = (f: FachZeile) => passt(f.kurz, f.titel);
  const nichtsGefunden = <p className="gedaempft">{t(`Nichts passt zu „${filter.trim()}“.`, `Nothing matches “${filter.trim()}”.`)}</p>;

  /** Runs one existing command, then reads everything anew. */
  async function tue(befehl: () => Promise<unknown>) {
    if (laeuftRef.current) return;
    const seq = ++tueSeqRef.current;
    laeuftRef.current = true;
    setLaeuft(true);
    try {
      await befehl();
      if (!montiertRef.current || seq !== tueSeqRef.current) return;
      await laden();
      if (!montiertRef.current || seq !== tueSeqRef.current) return;
      setFehler(null);
    } catch (e) {
      if (montiertRef.current && seq === tueSeqRef.current) setFehler(String(e));
    } finally {
      if (seq === tueSeqRef.current) {
        laeuftRef.current = false;
        if (montiertRef.current) setLaeuft(false);
      }
    }
  }

  function starte(m: Modus) {
    if (!daten || laeuftRef.current) return;
    setModus(m);
    setSchritt(0);
    setMaxSchritt(0);
    setFachIndex(0);
    setAbgebrochen(false);
    budgetVorgefuellt.current = true;
    // Going back to this choice and taking the same way again keeps what was typed.
    if (budgetModusRef.current !== m) setBudget(m === "update" ? aktuelleBudgets(daten.seite) : {});
    budgetModusRef.current = m;
  }

  function schrittWechseln(ziel: number) {
    if (laeuftRef.current) return;
    const naechster = Math.max(0, Math.min(SCHRITTE.length - 1, ziel));
    setSchritt(naechster);
    setMaxSchritt((m) => Math.max(m, naechster));
    setAbgebrochen(false);
  }

  function schrittWeiter() {
    schrittWechseln(schritt + 1);
  }

  function schrittZurueck() {
    if (laeuftRef.current) return;
    setAbgebrochen(false);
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
  const markiert = new Set(
    geaenderteSchritte.length ? geaenderteSchritte : (daten?.aenderungen?.schritte ?? []).map(zuWizardSchritt),
  );
  const planungsKontext = tutorVerlauf.filter((n) => n.von === "ich").map((n) => n.text);

  /** Loads missing sources of active subjects so both Step 4 and Tutor diff proposals see them. */
  async function alleQuellenLaden(): Promise<Record<string, LernmittelZeile[]>> {
    const fehlend = aktive.filter((f) => !quellen[f.id]);
    if (fehlend.length === 0) return quellen;
    const geladen = Object.fromEntries(await Promise.all(fehlend.map(async (f) => [f.id, await api.lernmittel(f.id)] as const)));
    const alle = { ...quellen, ...geladen };
    if (montiertRef.current) setQuellen((alt) => ({ ...alt, ...geladen }));
    return alle;
  }

  /** Loads missing PDF source ranks (including `hauptskriptum`) so Step 4 forwards them into `planAuftrag`. */
  async function alleRaengeLaden(): Promise<Record<string, QuellenRang>> {
    if (!api.quellenRang) return quellenRaenge;
    const fehlend = aktive.filter((f) => !quellenRaenge[f.id]);
    if (fehlend.length === 0) return quellenRaenge;
    const eintraege = await Promise.all(
      fehlend.map(async (f) => {
        try {
          return [f.id, await api.quellenRang!(f.id)] as const;
        } catch {
          return null;
        }
      }),
    );
    const geladen = Object.fromEntries(eintraege.filter((x): x is readonly [string, QuellenRang] => x !== null));
    const alle = { ...quellenRaenge, ...geladen };
    if (montiertRef.current && Object.keys(geladen).length > 0) setQuellenRaenge((alt) => ({ ...alt, ...geladen }));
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

  async function nachrichtSenden(rohFrage: string, quelleFeld: "chat" | "leiste") {
    const frage = rohFrage.trim();
    if (!frage || !daten || tutorLaeuftRef.current) return;
    tutorLaeuftRef.current = true;
    const seq = ++tutorSeqRef.current;
    if (quelleFeld === "chat") setChatEingabe("");
    else setTutorEingabe("");
    setAbgebrochen(false);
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
            text: t(
              "Ich habe deine Änderung lokal als Vorschlag vorbereitet — bitte prüfe sie vor dem Übernehmen.",
              "I prepared your change locally as a proposal — please review it before applying.",
            ),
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

  async function quelleSetzen(fach: string, dok: Pick<CortexDokument, "datei" | "titel" | "lernmittelArt">, entscheidung: Entscheidung) {
    await api.lernmittelSetzen(fach, dok.datei, entscheidung);
    // A read still under way may have begun before this write; its answer must not undo the choice.
    quellenSeqRef.current[fach] = (quellenSeqRef.current[fach] ?? 0) + 1;
    setQuellen((alt) => {
      const liste = alt[fach] ?? [];
      if (liste.some((z) => z.datei === dok.datei)) {
        return { ...alt, [fach]: liste.map((z) => (z.datei === dok.datei ? { ...z, entscheidung } : z)) };
      }
      return {
        ...alt,
        [fach]: [...liste, { datei: dok.datei, titel: dok.titel, art: dok.lernmittelArt ?? "datei", entscheidung, text: null }],
      };
    });
  }

  async function dateiArtAendern(dok: CortexDokument, art: string) {
    if (!dok.vaultId || !api.dateiArtSetzen) return;
    await api.dateiArtSetzen(dok.vaultId, dok.datei, art, dok.cortex);
    dateienSeqRef.current += 1;
    setDateien((alt) =>
      alt ? alt.map((d) => (d.vaultId === dok.vaultId && d.kennung === dok.datei ? { ...d, art } : d)) : alt,
    );
  }

  async function rangNachladen(fach: string) {
    if (!api.quellenRang) return;
    const seq = (rangSeqRef.current[fach] ?? 0) + 1;
    rangSeqRef.current[fach] = seq;
    try {
      const stand = await api.quellenRang(fach);
      if (!montiertRef.current || rangSeqRef.current[fach] !== seq) return;
      setQuellenRaenge((alt) => ({ ...alt, [fach]: stand }));
    } catch {
      // Ignore transient read errors while syncing from QuellenPriorisierung.
    }
  }

  async function hauptskriptumSetzen(fach: string, pfad: string | null) {
    if (!api.quellenRangSetzen) return;
    const aktuell =
      quellenRaenge[fach] ??
      (api.quellenRang ? await api.quellenRang(fach) : { fach, hauptskriptum: null, hat_leseplan: false, quellen: [] });
    const neu = pfad
      ? aktuell.hat_leseplan
        ? [pfad, ...aktuell.quellen.filter((q) => kurzQuelle(q) !== kurzQuelle(pfad))]
        : [pfad]
      : aktuell.hat_leseplan
        ? aktuell.quellen
        : [];
    const stand = await api.quellenRangSetzen(fach, neu, pfad);
    rangSeqRef.current[fach] = (rangSeqRef.current[fach] ?? 0) + 1;
    setQuellenRaenge((alt) => ({ ...alt, [fach]: stand }));
    setRangVersion((alt) => ({ ...alt, [fach]: (alt[fach] ?? 0) + 1 }));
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
        await quelleSetzen(a.fachId, { datei: a.datei, titel: a.titel, lernmittelArt: "datei" }, a.nachher);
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

  function kontextHinweis() {
    if (planungsKontext.length === 0) return null;
    return (
      <p className="plan-wizard-kontext klein" data-testid="plan-wizard-kontext-hinweis">
        {t("Kontext aus Planungs-Chat:", "Context from the planning chat:")}{" "}
        <b>{pl(sprache, planungsKontext.length, "1 Hinweis", `${planungsKontext.length} Hinweise`, "1 note", `${planungsKontext.length} notes`)}</b>{" "}
        {t("wird in den Plan-Vorschlag mitgenommen.", "will go into the plan proposal.")}
      </p>
    );
  }

  function diffListe() {
    if (tutorVorschlaege.length === 0) return null;
    return (
      <div className="plan-wizard-diffs">
        <div className="plan-wizard-tutor-kopf">
          <span className="klein">
            <b>{t("Vorgeschlagene Änderungen", "Proposed changes")}</b>
          </span>
          {tutorVorschlaege.length > 1 && (
            <button type="button" className="verweis" disabled={laeuft} onClick={() => void alleVorschlaegeUebernehmen()}>
              {t("Alle übernehmen", "Apply all")}
            </button>
          )}
        </div>
        {tutorVorschlaege.map((e) => (
          <div key={e.id} className="plan-wizard-diff" data-testid="plan-wizard-diff">
            <span className="klein gedaempft">{t(`Schritt ${e.schritt + 1}`, `Step ${e.schritt + 1}`)}</span>
            <b>{e.label}</b>
            <span className="klein plan-wizard-diff-werte">
              <del>{e.vorherText}</del> → <ins>{e.nachherText}</ins>
            </span>
            <div className="plan-wizard-diff-knoepfe">
              <button type="button" className="diff-uebernehmen" disabled={laeuft} onClick={() => void vorschlagUebernehmen(e)}>
                {t("Übernehmen", "Apply")}
              </button>
              <button
                type="button"
                className="verweis"
                disabled={laeuft}
                onClick={() => setTutorVorschlaege((alt) => alt.filter((x) => x.id !== e.id))}
              >
                {t("Verwerfen", "Discard")}
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  function verlaufAnzeige() {
    return (
      <div className="plan-wizard-tutor-verlauf" role="log" aria-live="polite">
        {tutorVerlauf.length === 0 && (
          <p className="klein gedaempft">
            {t(
              "Optional: Beschreibe Probleme, Prüfungsdruck oder Änderungswünsche — z. B. „Prüfung verschoben“ oder „mehr Altklausuren rechnen“.",
              'Optional: Describe issues, exam pressure, or changes — e.g. "Exam moved" or "practice more past exams".',
            )}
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
    );
  }

  function schrittPlanungsChat() {
    const cortex = regelCortex || (daten!.faecher[0] ? cortexVon(daten!.faecher[0], bekannte) : "");
    const cortices = [...new Set([...daten!.faecher.map((f) => cortexVon(f, bekannte)), ...bekannte])];
    const neueRegeln = neuSeit(regelnAlle, zuletzt).length;
    const neueErinnerungen = neuSeit(erinnerungen, zuletzt).length;
    const offenAnzahl = daten!.seite.vorschlaege.length;
    const aend = daten!.aenderungen;
    const regeln = regelnAlle.filter((x) => passt(x.cortex, x.text));
    const allgemeinLabel = t("Allgemein", "General");
    const gemerkt = erinnerungen.filter((x) => passt(x.cortex ?? allgemeinLabel, x.regel, x.grund));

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
                  neueRegeln &&
                    `${neueRegeln} ${pl(sprache, neueRegeln, "neue Lernregel", "neue Lernregeln", "new learning rule", "new learning rules")}`,
                  neueErinnerungen &&
                    `${neueErinnerungen} ${pl(sprache, neueErinnerungen, "neue Erinnerung", "neue Erinnerungen", "new memory", "new memories")}`,
                  offenAnzahl &&
                    `${offenAnzahl} ${pl(sprache, offenAnzahl, "offener Plan-Vorschlag", "offene Plan-Vorschläge", "open plan proposal", "open plan proposals")}`,
                ]
                  .filter(Boolean)
                  .join(" · ") ||
                t("Seit dem letzten Abgleich ist nichts dazugekommen.", "Nothing new since the last sync.")
              : t("Erster Abgleich: es gibt noch keinen Vergleichsstand.", "First sync: no previous baseline yet.")}
          </p>
        )}
        {aend?.gesnoozt && aend.snooze_bis && (
          <div className="plan-wizard-zeile" data-testid="plan-wizard-snooze">
            <span className="klein gedaempft">
              {t(`Plan-Hinweis bis ${aend.snooze_bis} zurückgestellt.`, `Plan hint snoozed until ${aend.snooze_bis}.`)}
            </span>
            <button type="button" className="verweis" disabled={laeuft} onClick={() => void tue(() => api.snoozeSetzen(null))}>
              {t("Wieder anzeigen", "Show again")}
            </button>
          </div>
        )}
        <section className="plan-wizard-chat-box" aria-label={t("Planungs-Chat", "Planning chat")}>
          <div className="plan-wizard-chat-kopf">
            <p className="klein gedaempft">
              {t(
                "Besprich kurz, was gerade drückt oder sich geändert hat. Deine Hinweise gehen direkt als Planungs-Kontext mit.",
                "Briefly discuss what feels tight or has changed. Your notes go straight into the planning context.",
              )}
            </p>
            <button
              type="button"
              className="verweis plan-wizard-skip-chat"
              data-testid="plan-wizard-skip-chat"
              disabled={laeuft}
              onClick={schrittWeiter}
            >
              {t("Überspringen", "Skip")}
            </button>
          </div>
          <div className="plan-wizard-impulse" role="group" aria-label={t("Schnell-Impulse", "Quick prompts")}>
            {CHAT_IMPULSE.map(([de, en]) => {
              const impuls = t(de, en);
              return (
                <button
                  key={de}
                  type="button"
                  className="chip"
                  disabled={tutorLaeuft}
                  onClick={() => {
                    if (tutorOffen) {
                      setTutorEingabe(impuls);
                      tutorFeldRef.current?.focus();
                    } else {
                      setChatEingabe(impuls);
                    }
                  }}
                >
                  {impuls}
                </button>
              );
            })}
          </div>
          {tutorOffen ? (
            <p className="klein gedaempft">
              {t(
                "Der Dialog und alle Änderungsvorschläge laufen rechts in der Tutor-Begleitung.",
                "The conversation and all proposed changes run on the right in the tutor companion.",
              )}
            </p>
          ) : (
            <>
              {verlaufAnzeige()}
              {diffListe()}
              <form
                className="plan-wizard-zeile"
                onKeyDown={ignoriereImeEnter}
                onSubmit={(e) => {
                  e.preventDefault();
                  void nachrichtSenden(chatEingabe, "chat");
                }}
              >
                <input
                  ref={chatFeldRef}
                  aria-label={t("Planungs-Chat Nachricht", "Planning chat message")}
                  placeholder={t(
                    "z. B. Diese Woche weniger Zeit, erst Grundlagen in T3",
                    "e.g. Less time this week, focus on basics in T3 first",
                  )}
                  value={chatEingabe}
                  onChange={(e) => setChatEingabe(e.target.value)}
                  disabled={tutorLaeuft}
                />
                <FeldDiktat feld={chatFeldRef} wert={chatEingabe} onWert={setChatEingabe} deaktiviert={tutorLaeuft} />
                <button type="submit" data-testid="plan-wizard-chat-senden" disabled={tutorLaeuft || !chatEingabe.trim()}>
                  {t("Senden", "Send")}
                </button>
              </form>
            </>
          )}
        </section>

        <Gruppe
          titel={t(
            "Was Brainfog über dich weiß (Profil, Regeln, Erinnerungen)",
            "What Brainfog knows about you (profile, rules, memories)",
          )}
          zahl={regelnAlle.length + erinnerungen.length}
          offen={Boolean(suche)}
        >
          {!suche && (
            <p className="plan-wizard-profil">
              {g?.profil_vorschau?.trim() || t("Noch kein Lernprofil hinterlegt.", "No learning profile saved yet.")}
            </p>
          )}
          <section>
            <h3>{t("Aktive Cortex-Lernregeln", "Active Cortex learning rules")}</h3>
            {regelnAlle.length === 0 ? (
              <p className="gedaempft">{t("Noch keine Lernregeln.", "No learning rules yet.")}</p>
            ) : (
              regeln.length === 0 && nichtsGefunden
            )}
            {gruppiere(regeln, (x) => x.cortex).map(([titel, liste], i) => (
              <Gruppe key={`${titel}${suche && "*"}`} titel={titel} zahl={liste.length} offen={i === 0 || !!suche}>
                <ul className="plan-wizard-liste">
                  {liste.map((r) => (
                    <li key={r.id}>
                      <span className="plan-wizard-text">{r.text}</span>
                      <button
                        type="button"
                        aria-label={t(`Lernregel „${r.text}“ löschen`, `Delete learning rule "${r.text}"`)}
                        disabled={laeuft}
                        onClick={() => void tue(() => api.regelEntfernen(r.id))}
                      >
                        {t("Löschen", "Delete")}
                      </button>
                    </li>
                  ))}
                </ul>
              </Gruppe>
            ))}
            <form className="plan-wizard-zeile" onSubmit={merken} onKeyDown={ignoriereImeEnter}>
              <select aria-label={t("Cortex der Regel", "Rule Cortex")} value={cortex} onChange={(e) => setRegelCortex(e.target.value)}>
                {cortices.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                aria-label={t(`Neue Lernregel für ${cortex}`, `New learning rule for ${cortex}`)}
                placeholder={t("z. B. Erst Skizze, dann Formel", "e.g. Sketch first, then formula")}
                value={neueRegel}
                onChange={(e) => setNeueRegel(e.target.value)}
              />
              <button type="submit" disabled={laeuft || !neueRegel.trim() || !cortex}>
                {t("Regel merken", "Save rule")}
              </button>
            </form>
          </section>
          <section>
            <h3>{t("Gemerkte Vorlieben & Lücken", "Saved preferences & gaps")}</h3>
            {erinnerungen.length === 0 ? (
              <p className="gedaempft">{t("Der Tutor hat sich noch nichts gemerkt.", "The tutor has not saved anything yet.")}</p>
            ) : (
              gemerkt.length === 0 && nichtsGefunden
            )}
            {gruppiere(gemerkt, (x) => x.cortex ?? allgemeinLabel).map(([titel, liste], i) => (
              <Gruppe key={`${titel}${suche && "*"}`} titel={titel} zahl={liste.length} offen={i === 0 || !!suche}>
                <ul className="plan-wizard-liste">
                  {liste.map((e) => (
                    <li key={e.id}>
                      <span className="plan-wizard-text">
                        {e.regel} <span className="klein gedaempft">({e.grund})</span>
                      </span>
                      <button
                        type="button"
                        aria-label={t(`Erinnerung „${e.regel}“ löschen`, `Delete memory "${e.regel}"`)}
                        disabled={laeuft}
                        onClick={() => void tue(() => api.erfahrungZurueck(e.id))}
                      >
                        {t("Löschen", "Delete")}
                      </button>
                    </li>
                  ))}
                </ul>
              </Gruppe>
            ))}
          </section>
        </Gruppe>
      </div>
    );
  }

  function schrittStoff() {
    if (aktive.length === 0) return <p className="gedaempft">{t("Kein aktives Fach.", "No active subject.")}</p>;
    const sicherIndex = Math.max(0, Math.min(aktive.length - 1, fachIndex));
    const f = aktive[sicherIndex];
    const quellenVonFach = quellen[f.id];
    const alleDoks = dokumenteFuerFach(f, bekannte, dateien ?? [], quellenVonFach ?? []);
    const sichtbar = suche
      ? alleDoks.filter((d) => passt(d.titel, d.dateiArt ? (ARTEN[d.dateiArt] ?? d.dateiArt) : undefined))
      : alleDoks;
    const laedtQuellen = !quellenVonFach || dateien === null;

    return (
      <div className="plan-wizard-abschnitte">
        {kontextHinweis()}
        <div className="plan-wizard-fach-nav" aria-label={t("Fach-Navigation", "Subject navigation")}>
          <div className="plan-wizard-fach-nav-kopf">
            <span className="klein" data-testid="fach-fortschritt">
              <b>
                {t(`Fach ${sicherIndex + 1} von ${aktive.length}`, `Subject ${sicherIndex + 1} of ${aktive.length}`)}
              </b>{" "}
              · {name(f)}
            </span>
            <div className="plan-wizard-fach-knoepfe">
              <button
                type="button"
                data-testid="fach-zurueck"
                disabled={sicherIndex === 0}
                onClick={() => setFachIndex((i) => Math.max(0, i - 1))}
              >
                {t("Vorheriges Fach", "Previous subject")}
              </button>
              <button
                type="button"
                data-testid="fach-weiter"
                disabled={sicherIndex >= aktive.length - 1}
                onClick={() => setFachIndex((i) => Math.min(aktive.length - 1, i + 1))}
              >
                {t("Nächstes Fach", "Next subject")}
              </button>
            </div>
          </div>
          {aktive.length > 1 && (
            <div className="plan-wizard-fach-chips" role="tablist" aria-label={t("Fächer", "Subjects")}>
              {aktive.map((fach, i) => {
                const aktiv = i === sicherIndex;
                return (
                  <button
                    key={fach.id}
                    type="button"
                    role="tab"
                    aria-selected={aktiv}
                    className={aktiv ? "chip aktiv" : "chip"}
                    onClick={() => setFachIndex(i)}
                  >
                    {i + 1}. {name(fach)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!suche && (
          <section aria-label={t("Quellen-Priorisierung", "Source prioritization")}>
            <QuellenPriorisierung
              key={`${f.id}-${rangVersion[f.id] ?? 0}`}
              fachId={f.id}
              onGeaendert={() => void rangNachladen(f.id)}
            />
          </section>
        )}
        <section className={!suche ? "plan-wizard-getrennt" : undefined} aria-label={t(`Dokumente in ${name(f)}`, `Documents in ${name(f)}`)}>
          <h3>{t("Alle Dokumente im Cortex", "All documents in Cortex")}</h3>
          {laedtQuellen && alleDoks.length === 0 ? (
            <p className="gedaempft">{t("Dokumente werden gelesen …", "Reading documents …")}</p>
          ) : alleDoks.length === 0 ? (
            <p className="gedaempft">{t("Keine Cortex-Dokumente in diesem Fach gefunden.", "No Cortex documents found in this subject.")}</p>
          ) : sichtbar.length === 0 ? (
            nichtsGefunden
          ) : (
            <ul className="plan-wizard-liste" data-testid={`fach-dokumente-${f.id}`}>
              {sichtbar.map((d) => {
                const status = d.entscheidung !== null ? dokumentStatus(d.entscheidung, t) : null;
                const rang = quellenRaenge[f.id];
                const kannHaupt = Boolean(api.quellenRangSetzen) && istPdfDokument(d) && d.pfad !== null;
                const istHaupt = Boolean(
                  kannHaupt && rang?.hauptskriptum && kurzQuelle(rang.hauptskriptum) === kurzQuelle(d.pfad!),
                );
                const artWert = d.dateiArt && d.dateiArt in ARTEN ? d.dateiArt : "";
                const lernmittelLabel = d.lernmittelArt
                  ? {
                      blatt: t("Übungsblatt", "Exercise sheet"),
                      altpruefung: t("Altprüfung", "Past exam"),
                      datei: t("Skript/PDF", "Notes/PDF"),
                    }[d.lernmittelArt]
                  : null;
                return (
                  <li key={d.datei} className="plan-wizard-dok-zeile" data-testid={`dok-zeile-${d.datei}`}>
                    <span className="plan-wizard-dok-info">
                      <span className="plan-wizard-text">{d.titel}</span>
                      {istHaupt && (
                        <span className="status status-geloest" data-testid={`dok-haupt-${d.datei}`}>
                          {t("Hauptskriptum", "Main script")}
                        </span>
                      )}
                      {status && (
                        <span className={status.klasse} data-testid={`dok-status-${d.datei}`}>
                          {status.text}
                        </span>
                      )}
                      {!d.da && (
                        <span className="status status-offen" data-testid={`dok-da-${d.datei}`}>
                          {t("kommt noch", "coming soon")}
                        </span>
                      )}
                    </span>
                    <span className="plan-wizard-dok-steuerung">
                      {kannHaupt && (
                        <button
                          type="button"
                          data-testid={istHaupt ? `dok-haupt-entfernen-${d.datei}` : `dok-haupt-setzen-${d.datei}`}
                          aria-label={
                            istHaupt
                              ? t(`Hauptskriptum „${d.titel}“ entfernen`, `Clear main script "${d.titel}"`)
                              : t(`„${d.titel}“ als Hauptskriptum (Prio 1)`, `Set "${d.titel}" as main script (Prio 1)`)
                          }
                          disabled={laeuft}
                          onClick={() => void tue(() => hauptskriptumSetzen(f.id, istHaupt ? null : d.pfad!))}
                        >
                          {istHaupt ? t("Hauptskriptum entfernen", "Clear main script") : t("Als Hauptskriptum", "Main script")}
                        </button>
                      )}
                      {d.vaultId && api.dateiArtSetzen ? (
                        <select
                          aria-label={t(`Dokumenttyp ${d.titel}`, `Document type ${d.titel}`)}
                          data-testid={`dok-typ-${d.datei}`}
                          value={artWert}
                          disabled={laeuft}
                          onChange={(e) => {
                            const wert = e.target.value;
                            if (wert) void tue(() => dateiArtAendern(d, wert));
                          }}
                        >
                          {!artWert && (
                            <option value="" disabled>
                              {t("Typ wählen …", "Choose type …")}
                            </option>
                          )}
                          {Object.entries(ARTEN).map(([wert, label]) => (
                            <option key={wert} value={wert}>
                              {label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        lernmittelLabel && <span className="klein gedaempft">{lernmittelLabel}</span>
                      )}
                      <select
                        aria-label={d.titel}
                        value={d.entscheidung ?? ""}
                        disabled={laeuft}
                        onChange={(e) => {
                          const wert = e.target.value as Entscheidung;
                          void tue(() => quelleSetzen(f.id, d, wert));
                        }}
                      >
                        <option value="" disabled>
                          {t("noch offen", "still open")}
                        </option>
                        {ENTSCHEIDUNG.map(([wert, de, en]) => (
                          <option key={wert} value={wert}>
                            {t(de, en)}
                          </option>
                        ))}
                      </select>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    );
  }

  /** What step 1 left to learn: the ground on which the days are handed out (2982). */
  function umfangAnzeige() {
    const laedt = dateien === null || aktive.some((f) => !quellen[f.id]);
    const zeilen = aktive.map((f) => ({
      f,
      ...umfangVon(dokumenteFuerFach(f, bekannte, dateien ?? [], quellen[f.id] ?? [])),
      schwerpunkte: regelnVon(f).filter((r) => r.text.startsWith(SCHWERPUNKT_PRAEFIX)).length,
    }));
    const doks = (n: number) => `${n} ${pl(sprache, n, "Dokument", "Dokumente", "document", "documents")}`;
    const fokus = (n: number) => `${n} ${pl(sprache, n, "Schwerpunkt", "Schwerpunkte", "focus topic", "focus topics")}`;
    const summe = (w: "dokumente" | "schwerpunkte") => zeilen.reduce((s, z) => s + z[w], 0);
    return (
      <section data-testid="plan-wizard-umfang">
        <div className="plan-wizard-kopf">
          <h3>{t("Dein Umfang", "Your scope")}</h3>
          <button type="button" className="verweis" disabled={laeuft} onClick={() => schrittWechseln(0)}>
            {t("Stoff ändern", "Change material")}
          </button>
        </div>
        {aktive.length === 0 ? (
          <p className="gedaempft">{t("Kein aktives Fach. Schalte unten eines ein.", "No active subject. Switch one on below.")}</p>
        ) : laedt ? (
          <p className="gedaempft">{t("Dokumente werden gelesen …", "Reading documents …")}</p>
        ) : (
          <>
            <p>
              <b>
                {aktive.length} {pl(sprache, aktive.length, "Fach", "Fächer", "subject", "subjects")} · {doks(summe("dokumente"))} · {fokus(summe("schwerpunkte"))}
              </b>
            </p>
            <ul className="plan-wizard-liste">
              {zeilen.map((z) => (
                <li key={z.f.id}>
                  <b className="plan-wizard-name">{name(z.f)}</b>
                  <span className="klein">
                    {[
                      doks(z.dokumente),
                      z.prio1 && `${z.prio1} ${t("Prio 1", "priority 1")}`,
                      z.prio2 && `${z.prio2} ${t("Prio 2", "priority 2")}`,
                      z.ignoriert && `${z.ignoriert} ${t("ignoriert", "ignored")}`,
                      z.offen && `${z.offen} ${t("noch offen", "undecided")}`,
                      z.schwerpunkte && fokus(z.schwerpunkte),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    );
  }

  /** `LernzeitJeTag` saves by itself on blur; reading its fields along keeps the hours below in step while typing. */
  function zeitMitlesen(e: FormEvent<HTMLElement>) {
    const tag = [...e.currentTarget.querySelectorAll("input")].indexOf(e.target as HTMLInputElement);
    const wert = tagAusEingabe((e.target as HTMLInputElement).value);
    if (tag < 0 || "fehler" in wert || (wert.minuten ?? 0) > 1440) return;
    setZeit((alt) => ({ grenze: alt?.grenze ?? null, jeTag: Array.from({ length: 7 }, (_, i) => (i === tag ? wert.minuten : (alt?.jeTag[i] ?? null))) }));
  }

  const vorschauZeit = zeitVorschau(zeit ?? { jeTag: [], grenze: null }, aktive, budget);
  /** " ≈ 4,5 h" for learning days, empty while no learning time is set. */
  const stunden = (lerntage: number) => (vorschauZeit.jeLerntag === null ? "" : ` ≈ ${zahl((lerntage * vorschauZeit.jeLerntag) / 60)} h`);

  /** What the budgets add up to per week and until each exam. */
  function zeitAnzeige() {
    const v = vorschauZeit;
    const zuViel = v.verplant - v.tageFrei;
    return (
      <section data-testid="plan-wizard-zeit">
        <h3>{t("Verplante Zeit", "Planned time")}</h3>
        {v.faecher.length === 0 ? (
          <p className="gedaempft">
            {t("Trag oben Lerntage je Fach ein. Ohne Angabe teilt der Tutor selbst auf.", "Enter study days per subject above. Without them the tutor divides the week itself.")}
          </p>
        ) : (
          <>
            <p>
              <b>
                {t("Pro Woche", "Per week")}: {lerntageText(v.verplant)}
                {stunden(v.verplant)}
              </b>
              {v.jeLerntag !== null && (
                <span className="klein gedaempft">
                  {" "}
                  {v.ohneVorgabe === 0 && t(`von ${zahl(v.wochenMinuten / 60)} h Lernzeit · `, `of ${zahl(v.wochenMinuten / 60)} h study time · `)}
                  {t(`1 Lerntag ≈ ${zahl(v.jeLerntag / 60)} h (Schnitt deiner Tage)`, `1 study day ≈ ${zahl(v.jeLerntag / 60)} h (average of your days)`)}
                </span>
              )}
            </p>
            <ul className="plan-wizard-liste">
              {v.faecher.map((z) => {
                const f = aktive.find((x) => x.id === z.id)!;
                return (
                  <li key={z.id}>
                    <b className="plan-wizard-name">{name(f)}</b>
                    <span className="klein">
                      {lerntageText(z.lerntage)}
                      {stunden(z.lerntage)} {t("pro Woche", "per week")}
                      {" · "}
                      {z.bisPruefung === null
                        ? t("kein Prüfungstermin", "no exam date")
                        : `${t("bis zur Prüfung", "until the exam")}: ${lerntageText(z.bisPruefung)}${stunden(z.bisPruefung)}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {v.jeLerntag === null && (
          <p className="klein gedaempft">{t("Trag oben Minuten je Wochentag ein, dann siehst du hier auch Stunden.", "Enter minutes per weekday above to see hours here too.")}</p>
        )}
        {zuViel > 0 && (
          <p className="klein fehler" role="alert">
            {t(
              `${lerntageText(zuViel)} mehr verplant, als deine Woche hat (${lerntageText(v.tageFrei)}).`,
              `${lerntageText(zuViel)} more planned than your week has (${lerntageText(v.tageFrei)}).`,
            )}
          </p>
        )}
      </section>
    );
  }

  function schrittZeit() {
    const gruppen = gruppiere(
      daten!.faecher.filter(passtFach).sort((a, b) => Number(Boolean(a.pausiert)) - Number(Boolean(b.pausiert))),
      (f) => (f.pausiert ? t("Pausiert", "Paused") : t("Aktiv", "Active")),
    );
    return (
      <div className="plan-wizard-abschnitte">
        {kontextHinweis()}
        {!suche && umfangAnzeige()}
        {!suche && (
          <section onChange={zeitMitlesen}>
            <h3>{t("Zeitbudget je Wochentag", "Study time per weekday")}</h3>
            <LernzeitJeTag />
          </section>
        )}
        <section>
          <h3>{t("Fächer & Wochen-Budget", "Subjects & weekly budget")}</h3>
          {suche && gruppen.length === 0 && nichtsGefunden}
          {gruppen.map(([titel, faecher], i) => (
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
                        {f.pausiert ? t("pausiert", "paused") : t("aktiv", "active")}
                      </Schalter>
                    </span>
                    <select
                      aria-label={t(`Priorität ${name(f)}`, `Priority ${name(f)}`)}
                      value={f.prio ?? ""}
                      disabled={laeuft}
                      onChange={(e) => {
                        const prio = (e.target.value || null) as Prio | null;
                        void tue(() => api.prioSetzen(f.id, prio));
                      }}
                    >
                      <option value="">{t("nach Datum", "by date")}</option>
                      <option value="hoch">{t("hoch", PRIO_EN.hoch)}</option>
                      <option value="mittel">{t("mittel", PRIO_EN.mittel)}</option>
                      <option value="niedrig">{t("niedrig", PRIO_EN.niedrig)}</option>
                    </select>
                    <label className="plan-wizard-budget">
                      <input
                        aria-label={t(`Wochen-Budget ${name(f)}`, `Weekly budget ${name(f)}`)}
                        aria-invalid={Number.isNaN(lerntageVon(budget[f.id])) || undefined}
                        inputMode="decimal"
                        size={3}
                        disabled={f.pausiert}
                        value={budget[f.id] ?? ""}
                        onChange={(e) => setBudget((alt) => ({ ...alt, [f.id]: e.target.value }))}
                      />
                      <span className="klein gedaempft">{t("Lerntage/Woche", "study days/week")}</span>
                    </label>
                    {Number.isNaN(lerntageVon(budget[f.id])) && (
                      <span className="klein fehler" role="alert">
                        {t("Bitte eine Zahl von 0 bis 7, z. B. 1,5.", "Please enter a number from 0 to 7, e.g. 1.5.")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Gruppe>
          ))}
        </section>
        {!suche && zeitAnzeige()}
        {aktive.filter(passtFach).length > 0 && (
          <section>
            <h3>{t("Lernmodus & Prüfungswissen", "Learning mode & exam details")}</h3>
            {aktive.filter(passtFach).map((f) => {
              const cortex = cortexVon(f, bekannte);
              const jetzt = modusVon(f);
              const schwerpunkte = regelnVon(f).filter((r) => r.text.startsWith(SCHWERPUNKT_PRAEFIX));
              return (
                <Gruppe
                  key={`${f.id}${suche && "*"}`}
                  titel={name(f)}
                  offen={Boolean(suche)}
                  testId={`fach-optionen-${f.id}`}
                >
                  <div className="auswahl" role="group" aria-label={t(`Lernmodus ${name(f)}`, `Learning mode ${name(f)}`)}>
                    {LERNMODI.map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={jetzt === m}
                        disabled={laeuft}
                        onClick={() =>
                          jetzt !== m &&
                          void tue(async () => {
                            for (const r of regelnVon(f).filter((r) => r.text.startsWith(MODUS_PRAEFIX))) await api.regelEntfernen(r.id);
                            await api.regelSpeichern(cortex, MODUS_PRAEFIX + m, QUELLE);
                          })
                        }
                      >
                        {t(m, LERNMODUS_EN[m])}
                      </button>
                    ))}
                  </div>
                  {schwerpunkte.length > 0 && (
                    <p className="klein">{t("Prüfer-Schwerpunkte", "Examiner focus")}: {schwerpunkte.map((r) => r.text.slice(SCHWERPUNKT_PRAEFIX.length)).join(" · ")}</p>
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
                      aria-label={t(`Prüfer-Schwerpunkt ${name(f)}`, `Examiner focus ${name(f)}`)}
                      placeholder={t("z. B. Fourier-Optik, Herleitungen", "e.g. Fourier optics, derivations")}
                      value={schwerpunkt[f.id] ?? ""}
                      onChange={(e) => setSchwerpunkt((a) => ({ ...a, [f.id]: e.target.value }))}
                    />
                    <button type="submit" disabled={laeuft || !schwerpunkt[f.id]?.trim()}>
                      {t("Schwerpunkt merken", "Save focus")}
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
                      aria-label={t(`Aufgaben suchen ${name(f)}`, `Search exercises ${name(f)}`)}
                      placeholder={t("Aufgabe im Cache suchen (z. B. Interferenz)", "Search cached exercises (e.g. interference)")}
                      value={aufgabenSuche[f.id] ?? ""}
                      onChange={(e) => setAufgabenSuche((a) => ({ ...a, [f.id]: e.target.value }))}
                    />
                    <button type="submit" disabled={Boolean(aufgabenLaeuft[f.id]) || !aufgabenSuche[f.id]?.trim()}>
                      {t("Aufgaben suchen", "Search exercises")}
                    </button>
                  </form>
                  {aufgabenTreffer[f.id] &&
                    (aufgabenTreffer[f.id]!.length === 0 ? (
                      <p className="klein gedaempft">{t("Keine gecachte Aufgabe gefunden.", "No cached exercise found.")}</p>
                    ) : (
                      <ul className="plan-wizard-liste" data-testid={`aufgaben-treffer-${f.id}`}>
                        {aufgabenTreffer[f.id]!.map((tr, i) => (
                          <li key={`${tr.quelle}-${tr.aufgabe.nr}-${i}`}>
                            <span className="plan-wizard-text">
                              <b>{t("Aufgabe", "Exercise")} {tr.aufgabe.nr}</b>
                              {tr.aufgabe.titel ? ` — ${tr.aufgabe.titel}` : ""}{" "}
                              <span className="klein gedaempft">
                                ({tr.quelle}, {t("S.", "p.")} {tr.aufgabe.seite}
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
          </section>
        )}
      </div>
    );
  }

  /** Everything from steps 1-3 as the tutor gets it. */
  function auftrag(
    art: Modus | "feinschliff",
    alle: Record<string, LernmittelZeile[]>,
    raenge: Record<string, QuellenRang>,
    z: Lernzeit | null,
    wuensche: readonly string[],
  ) {
    const kontext: Record<string, FachKontext> = Object.fromEntries(
      aktive.map((f) => [
        f.id,
        { regeln: regelnVon(f), quellen: alle[f.id] ?? [], hauptskriptum: raenge[f.id]?.hauptskriptum ?? null },
      ]),
    );
    return planAuftrag(art, daten!.faecher, budget, kontext, g?.profil_vorschau, [...planungsKontext, ...wuensche], z);
  }

  /** Asks the tutor for a proposal, or with `wunsch` for a changed version of the one on show. */
  async function vorschlagHolen(wunsch?: string) {
    const bisher = vorschlag;
    const seq = ++planSeqRef.current;
    planLaeuftRef.current = true;
    setPlanLaeuft(true);
    setAbgebrochen(false);
    setOhneNeuen(false);
    setAntwort(null);
    try {
      const [alle, raenge, gelesen] = await Promise.all([alleQuellenLaden(), alleRaengeLaden(), zeitLesen()]);
      if (!montiertRef.current || seq !== planSeqRef.current) return;
      const z = gelesen ?? zeit;
      setZeit(z);
      const angaben = auftrag("update", alle, raenge, z, feinschliffe);
      const text =
        wunsch && bisher
          ? feinschliffAuftrag(auftrag("feinschliff", alle, raenge, z, feinschliffe), bisher, wunsch, daten!.faecher, daten!.seite.titel)
          : auftrag(modus!, alle, raenge, z, feinschliffe);
      // Only call backend tutorAbbrechen while tutorFragen is actually in flight so unrelated background preparations stay untouched.
      tutorFrageAktivRef.current = true;
      let antwortText: string;
      try {
        antwortText = await api.tutorFragen(text);
      } finally {
        if (seq === planSeqRef.current) tutorFrageAktivRef.current = false;
      }
      if (!montiertRef.current || seq !== planSeqRef.current) return;
      planLaeuftRef.current = false;
      setPlanLaeuft(false);
      const neu = (await api.plan()).vorschlaege.at(-1);
      if (!montiertRef.current || seq !== planSeqRef.current) return;
      setAntwort(antwortText);
      if (inhaltRef.current) inhaltRef.current.scrollTop = 0; // answer and new proposal start at the top
      if (!neu || neu.id === bisher?.id) {
        setOhneNeuen(true);
        return;
      }
      // The wish stays part of the settings, so a later proposal does not forget it.
      const wuensche = wunsch ? [...feinschliffe, wunsch] : feinschliffe;
      setFeinschliffe(wuensche);
      if (wunsch) setFeinschliff("");
      setGeholt({ id: neu.id, angaben: wunsch ? auftrag("update", alle, raenge, z, wuensche) : angaben });
      // Replaced by its own successor; left open it would come back as a proposal after this one is taken.
      if (bisher && (wunsch || bisher.id === geholt?.id)) await api.entscheiden(bisher.id, false).catch(() => {});
    } catch (e) {
      if (seq !== planSeqRef.current) return;
      throw e;
    } finally {
      if (seq === planSeqRef.current) {
        planLaeuftRef.current = false;
        tutorFrageAktivRef.current = false;
        if (montiertRef.current) setPlanLaeuft(false);
      }
    }
  }

  function planungAbbrechen() {
    let etwasAbgebrochen = false;
    if (planLaeuftRef.current) {
      const frageLief = tutorFrageAktivRef.current;
      planSeqRef.current += 1;
      tueSeqRef.current += 1;
      planLaeuftRef.current = false;
      tutorFrageAktivRef.current = false;
      laeuftRef.current = false;
      setPlanLaeuft(false);
      setLaeuft(false);
      etwasAbgebrochen = true;
      if (frageLief) {
        void api.tutorAbbrechen().catch((e) => {
          if (montiertRef.current) setFehler(String(e));
        });
      }
    }
    if (tutorLaeuftRef.current) {
      tutorSeqRef.current += 1;
      tutorLaeuftRef.current = false;
      setTutorLaeuft(false);
      etwasAbgebrochen = true;
    }
    if (etwasAbgebrochen) setAbgebrochen(true);
  }

  function schrittVorschau() {
    const v = vorschlag;
    const fach = (id: string) => daten!.faecher.find((f) => f.id === id);
    const titel = daten!.seite.titel;
    const fachVon = (a: PostenAenderung) => fach(a.art === "verschoben" ? a.nach_fach : a.fach);
    const bloecke = (v && daten!.seite.begruendung?.[v.id]) ?? [];
    const posten = inLernreihenfolge(v?.vergleich.posten ?? [], bloecke).filter(({ a }) =>
      passt(fachVon(a)?.kurz, fachVon(a)?.titel, titel[postenVon(a).id], postenVon(a).text ?? "Posten"),
    );
    const jeWoche = new Map(gruppiere(posten, ({ a }) => wocheVon(a)));
    const wochenStand = new Map((v?.vergleich.wochen ?? []).map((w) => [w.ab, w]));
    // A week can change in its days alone, without any item.
    const wochen = [...new Set([...jeWoche.keys(), ...(suche ? [] : wochenStand.keys())])].sort();
    const veraltet =
      v &&
      v.quelle !== "app" &&
      (geholt?.id !== v.id ? "frueher" : geholt.angaben !== auftrag("update", quellen, quellenRaenge, zeit, feinschliffe) ? "geaendert" : null);
    return (
      <div className="plan-wizard-abschnitte">
        {kontextHinweis()}
        <div className="plan-wizard-zeile">
          <button type="button" disabled={laeuft} onClick={() => void tue(() => vorschlagHolen())}>
            {v ? t("Neuen Vorschlag holen", "Get a new proposal") : t("Vorschlag holen", "Get proposal")}
          </button>
          {modus === "update" && daten!.seite.rest?.verschieben != null && (
            <button type="button" disabled={laeuft} onClick={() => void tue(() => api.restVorschlagen())}>
              {t("Rest der Woche verschieben", "Move the rest of the week")}
            </button>
          )}
          {laeuft && <span className="dreht" aria-label={t("Läuft", "Running")} />}
        </div>
        {ohneNeuen && (
          <p className="plan-wizard-kontext klein" role="status">
            {t(
              "Der Tutor hat keinen neuen Vorschlag hinterlegt. Hol ihn noch einmal oder pass deine Angaben an.",
              "The tutor left no new proposal. Try again or adjust your settings.",
            )}
          </p>
        )}
        {antwort && (
          <div className="plan-wizard-blase plan-wizard-blase-tutor">
            <Markdown text={antwort} latexKlammern />
          </div>
        )}
        {!v ? (
          <p className="gedaempft">
            {t(
              "Noch kein Vorschlag. „Vorschlag holen“ fragt den Tutor mit allem aus den Schritten 1–3; geschrieben wird erst mit „Plan übernehmen“.",
              "No proposal yet. “Get proposal” asks the tutor with everything from steps 1–3; nothing is written before “Apply plan”.",
            )}
          </p>
        ) : (
          <section data-testid="plan-wizard-vorschlag">
            {veraltet && !planLaeuft && (
              <p className="plan-wizard-kontext klein" role="status" data-testid="plan-wizard-veraltet">
                {veraltet === "frueher"
                  ? t(
                      "Dieser Vorschlag lag schon vor und kennt deine Angaben aus den Schritten 1–3 noch nicht.",
                      "This proposal was already there and does not know your settings from steps 1–3 yet.",
                    )
                  : t(
                      "Du hast seit diesem Vorschlag etwas geändert. Hol einen neuen, damit es drin ist.",
                      "You changed something since this proposal. Get a new one to include it.",
                    )}
              </p>
            )}
            <p className="klein gedaempft">{v.quelle === "app" ? t("Vorschlag der App", "Proposal by the app") : t("Vorschlag des Tutors", "Proposal by the tutor")}</p>
            {v.grund && <p>{v.grund}</p>}
            {suche && v.vergleich.posten.length > 0 && posten.length === 0 && nichtsGefunden}
            {!suche && wochen.length === 0 && (
              <p className="gedaempft">{t("Dieser Vorschlag ändert keine Woche und keine Aufgabe.", "This proposal changes no week and no item.")}</p>
            )}
            {bloecke.length > 0 && (
              <p className="klein gedaempft">
                {t(
                  "Je Woche in Lernreihenfolge: nahe Prüfungen und Fälliges zuerst, Grundlagen vor Aufbau, dazwischen Abwechslung.",
                  "Each week in learning order: near exams and due items first, basics before advanced topics, with variety in between.",
                )}
              </p>
            )}
            {wochen.map((woche) => {
              const liste = jeWoche.get(woche) ?? [];
              const w = wochenStand.get(woche);
              return (
                <Gruppe key={`${woche}${suche && "*"}`} titel={`${t("Woche", "Week")} ${wochenText(woche, sprache)}`} zahl={liste.length} offen>
                  {w && (
                    <p className="klein gedaempft">
                      {w.nachher
                        ? t(
                            `${zahl(w.nachher.verplant)} von ${lerntageText(w.nachher.verfuegbar)} verplant${stunden(w.nachher.verplant)}`,
                            `${zahl(w.nachher.verplant)} of ${lerntageText(w.nachher.verfuegbar)} planned${stunden(w.nachher.verplant)}`,
                          )
                        : t("Diese Woche fällt aus dem Plan.", "This week drops out of the plan.")}
                    </p>
                  )}
                  <ul className="plan-wizard-liste">
                    {liste.map(({ a, gruende }, i) => {
                      const p = postenVon(a);
                      const f = fachVon(a);
                      const wieso = f ? wiesoText(gruende?.some((g) => g.startsWith("Prüfung")) ? { ...f, tage_bis: null } : f, modusVon(f), sprache) : "";
                      return (
                        <li key={i} className="plan-wizard-block">
                          <span>
                            {f && <b>{name(f)} </b>}
                            {titel[p.id] ?? p.text ?? t("Posten", "Item")}{" "}
                            <span className="klein gedaempft">
                              {
                                {
                                  hinzugefuegt: t("neu", "new"),
                                  entfernt: t("fällt weg", "removed"),
                                  geaendert: t("geändert", "changed"),
                                  verschoben: t("verschoben", "moved"),
                                }[a.art]
                              }
                            </span>
                          </span>
                          <GrundChips gruende={gruende} />
                          {wieso && (
                            <span className="klein">
                              {t("Wieso", "Why")}: {wieso}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </Gruppe>
              );
            })}
            {Boolean(v.bedacht?.length || v.nachteile?.length) && (
              <>
                <h3>{t("Wieso genau so?", "Why like this?")}</h3>
                <ul className="plan-wizard-liste">
                  {(v.bedacht ?? []).map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                  {(v.nachteile ?? []).map((x) => (
                    <li key={x}>
                      {t("Nachteil", "Downside")}: {x}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
        <section className="plan-wizard-getrennt" aria-label={t("Feinschliff", "Refine")}>
          <h3>{t("Feinschliff", "Refine")}</h3>
          {v && (
            <form
              className="plan-wizard-zeile"
              onKeyDown={ignoriereImeEnter}
              onSubmit={(e) => {
                e.preventDefault();
                const wunsch = feinschliff.trim();
                if (wunsch) void tue(() => vorschlagHolen(wunsch));
              }}
            >
              <input
                ref={feinschliffFeldRef}
                aria-label={t("Feinschliff-Wunsch an den Tutor", "Refinement for the tutor")}
                placeholder={t("z. B. Freitag frei, dafür Samstag länger", "e.g. Friday off, longer on Saturday instead")}
                value={feinschliff}
                disabled={laeuft}
                onChange={(e) => setFeinschliff(e.target.value)}
              />
              <FeldDiktat feld={feinschliffFeldRef} wert={feinschliff} onWert={setFeinschliff} deaktiviert={laeuft} />
              <button type="submit" disabled={laeuft || !feinschliff.trim()}>
                {t("Vorschlag anpassen", "Adjust proposal")}
              </button>
            </form>
          )}
          <div className="plan-wizard-zeile">
            <span className="klein gedaempft">{t("Angaben ändern, nichts geht verloren:", "Change your settings, nothing gets lost:")}</span>
            {SCHRITTE.slice(0, 3).map(([de, en], i) => (
              <button key={de} type="button" className="verweis" disabled={laeuft} onClick={() => schrittWechseln(i)}>
                {t(de, en)}
              </button>
            ))}
          </div>
        </section>
      </div>
    );
  }

  function tutorSeitenleiste() {
    return (
      <aside className="plan-wizard-tutor" aria-label={t("Tutor-Begleitung", "Tutor companion")}>
        <div className="plan-wizard-tutor-kopf">
          <h3>{t("Tutor-Begleitung", "Tutor companion")}</h3>
          <button type="button" className="verweis" onClick={() => setTutorOffen(false)}>
            {t("Ausblenden", "Hide")}
          </button>
        </div>
        {verlaufAnzeige()}
        {diffListe()}
        <form
          className="plan-wizard-tutor-form"
          onKeyDown={ignoriereImeEnter}
          onSubmit={(e) => {
            e.preventDefault();
            void nachrichtSenden(tutorEingabe, "leiste");
          }}
        >
          <input
            ref={tutorFeldRef}
            aria-label={t("Nachricht an Tutor-Begleitung", "Message to the tutor companion")}
            placeholder={t("Was anpassen?", "What should change?")}
            value={tutorEingabe}
            onChange={(e) => setTutorEingabe(e.target.value)}
            disabled={tutorLaeuft}
          />
          <FeldDiktat feld={tutorFeldRef} wert={tutorEingabe} onWert={setTutorEingabe} deaktiviert={tutorLaeuft} />
          <button type="submit" disabled={tutorLaeuft || !tutorEingabe.trim()}>
            {t("Fragen", "Ask")}
          </button>
        </form>
      </aside>
    );
  }

  let inhalt;
  if (fehler && !daten) {
    inhalt = <p className="fehler" role="alert">{t("Der Stand konnte nicht gelesen werden", "Your data could not be read")}: {fehler}</p>;
  } else if (!daten) {
    inhalt = <p className="gedaempft">{t("Dein Stand wird gelesen …", "Reading your data …")}</p>;
  } else if (!modus) {
    const hatPlan = Boolean(daten.seite.plan);
    inhalt = (
      <div className="plan-wizard-wahl">
        <p>{t("Willst du alles neu planen oder deinen bestehenden Stand gezielt anpassen?", "Plan everything anew or adjust your current plan?")}</p>
        <button type="button" className={hatPlan ? undefined : "primaer"} onClick={() => starte("neu")}>
          {t("Alles neu planen", "Plan everything anew")}
        </button>
        <button type="button" className={hatPlan ? "primaer" : undefined} onClick={() => starte("update")}>
          {t("Bestehenden Stand updaten", "Update current plan")}
        </button>
      </div>
    );
  } else {
    inhalt = (
      <>
        <div className="plan-wizard-kopf">
          <p className="klein gedaempft">
            {modus === "neu" ? t("Alles neu planen", "Plan everything anew") : t("Bestehenden Stand updaten", "Update current plan")} ·{" "}
            {t(`Schritt ${schritt + 1} von ${SCHRITTE.length}`, `Step ${schritt + 1} of ${SCHRITTE.length}`)}
          </p>
          <button
            type="button"
            className="verweis"
            aria-expanded={tutorOffen}
            data-testid="plan-wizard-tutor-knopf"
            onClick={() => setTutorOffen((an) => !an)}
          >
            {t("Tutor-Begleitung", "Tutor companion")}
          </button>
        </div>
        <nav className="plan-wizard-schritte" aria-label={t("Schritte im Plan-Assistenten", "Plan assistant steps")}>
          {SCHRITTE.map(([de, en], i) => {
            const sTitel = t(de, en);
            const aktuell = i === schritt;
            const erledigt = i < schritt;
            const geaendert = modus === "update" && markiert.has(i);
            const erreichbar = i <= maxSchritt || geaendert;
            const klassen = ["chip", aktuell && "aktiv", erledigt && "erledigt"].filter(Boolean).join(" ");
            return (
              <button
                key={de}
                type="button"
                className={klassen}
                aria-current={aktuell ? "step" : undefined}
                aria-label={`${t(`Schritt ${i + 1} von`, `Step ${i + 1} of`)} ${SCHRITTE.length}: ${sTitel}${geaendert ? t(" (geändert)", " (changed)") : ""}`}
                data-testid={`plan-wizard-schritt-${i}`}
                disabled={laeuft || !erreichbar}
                onClick={() => {
                  if (!aktuell && erreichbar) schrittWechseln(i);
                }}
              >
                <span className="plan-wizard-schritt-nr" aria-hidden="true">
                  {erledigt ? "✓" : i + 1}
                </span>
                <span>{sTitel}</span>
                {geaendert && (
                  <span className="plan-wizard-geaendert" data-testid={`plan-wizard-geaendert-${i}`}>
                    {t("geändert", "changed")}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="plan-wizard-kopf">
          <h2>{t(SCHRITTE[schritt][0], SCHRITTE[schritt][1])}</h2>
          {schritt !== 1 && (
            <input
              type="search"
              className="plan-wizard-filter"
              aria-label={t("Liste filtern", "Filter list")}
              placeholder={t("Filtern: Fach oder Text", "Filter: subject or text")}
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
          )}
        </div>
        {schritt === 0 && schrittStoff()}
        {schritt === 1 && schrittPlanungsChat()}
        {schritt === 2 && schrittZeit()}
        {schritt === 3 && schrittVorschau()}
      </>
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
      // The core may refuse because the plan changed meanwhile; then this proposal is no longer open.
      await laden().catch(() => {});
    } finally {
      laeuftRef.current = false;
      if (montiertRef.current) setLaeuft(false);
    }
  }

  if (!offen) return null;

  const beschaeftigt = laeuft || tutorLaeuft;
  const kannAbbrechen = planLaeuft || tutorLaeuft;
  const istBeschaeftigt = () => laeuftRef.current || tutorLaeuftRef.current;
  const hatTutorAntwort = tutorVerlauf.some((n) => n.von === "tutor");
  const chipStand = beschaeftigt
    ? "laeuft"
    : fehler
      ? "fehler"
      : abgebrochen
        ? "abgebrochen"
        : vorschlag || antwort || hatTutorAntwort
          ? "bereit"
          : "offen";
  const chipText = beschaeftigt
    ? t("Plan-Assistent denkt …", "Plan assistant is thinking …")
    : fehler
      ? t("Plan-Assistent: Fehler", "Plan assistant: error")
      : abgebrochen
        ? t("Planung abgebrochen", "Planning cancelled")
        : vorschlag || antwort
          ? t("Plan-Vorschlag bereit", "Plan proposal ready")
          : hatTutorAntwort
            ? t("Plan-Assistent bereit", "Plan assistant ready")
            : t("Plan-Assistent öffnen", "Open plan assistant");
  const chipArt = chipStand === "bereit" ? "bereit" : chipStand === "fehler" || chipStand === "abgebrochen" ? "wartet" : undefined;

  return (
    <>
      <Dialog
        portal
        fangTasten
        label={t("Plan-Assistent", "Plan assistant")}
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
        <div className={tutorOffen && modus ? "plan-wizard-raster" : "plan-wizard-koerper"}>
          <div className="plan-wizard-haupt">
            <div className="plan-wizard-inhalt" ref={inhaltRef}>{inhalt}</div>
          </div>
          {tutorOffen && modus && daten && tutorSeitenleiste()}
        </div>
        {fehler && daten && (
          <p className="klein fehler plan-wizard-fehler" role="alert">
            {fehler}
          </p>
        )}
        {/* Outside the scrolling part, so it also shows when a request was sent from the end of a long list or proposal. */}
        {modus && (kannAbbrechen || abgebrochen) && (
          <div className="plan-wizard-zeile" role="status">
            <span className="klein gedaempft">
              {planLaeuft
                ? t("Der Tutor plant …", "The tutor is planning …")
                : tutorLaeuft
                  ? t("Plan-Assistent denkt …", "Plan assistant is thinking …")
                  : t("Abgebrochen. Deine Angaben sind alle noch da.", "Cancelled. All your settings are still here.")}
            </span>
            {kannAbbrechen && (
              <button type="button" className="verweis" data-testid="plan-wizard-abbrechen" onClick={planungAbbrechen}>
                {t("Abbrechen", "Cancel")}
              </button>
            )}
          </div>
        )}
        {modus && (
          <div className="plan-wizard-fuss">
            <button
              type="button"
              className="plan-wizard-minimieren"
              data-testid="plan-wizard-minimieren"
              onClick={() => setMinimiert(true)}
            >
              {t("Minimieren", "Minimize")}
            </button>
            <button type="button" disabled={laeuft} onClick={schrittZurueck}>
              {t("Zurück", "Back")}
            </button>
            {schritt < SCHRITTE.length - 1 ? (
              <button type="button" className="primaer" disabled={laeuft} onClick={schrittWeiter}>
                {t("Weiter", "Next")}
              </button>
            ) : (
              <button type="button" className="primaer" disabled={!vorschlag || laeuft} onClick={() => void uebernehmen()}>
                {t("Plan übernehmen", "Apply plan")}
              </button>
            )}
          </div>
        )}
      </Dialog>
      {minimiert &&
        createPortal(
          <span className="kopf-lauf" data-art={chipArt} role="group" aria-label={t("Plan-Assistent", "Plan assistant")}>
            <button
              type="button"
              className="kopf-knopf"
              data-testid="plan-wizard-chip"
              data-stand={chipStand}
              aria-label={`${chipText} – ${t("Dialog wieder öffnen", "reopen dialog")}`}
              title={`${chipText} – ${t("Dialog wieder öffnen", "reopen dialog")}`}
              onClick={(e) => {
                setMinimiert(false);
                if (e.detail > 0) e.currentTarget.blur();
              }}
            >
              {beschaeftigt ? (
                <span className="dreht" aria-hidden="true" />
              ) : chipStand === "bereit" ? (
                <Haken />
              ) : chipStand === "fehler" ? (
                <span className="kopf-fehler" aria-hidden="true" />
              ) : null}
              <span role="status">{chipText}</span>
            </button>
            {kannAbbrechen && (
              <button
                type="button"
                className="kopf-knopf"
                data-testid="plan-wizard-status-abbrechen"
                aria-label={t("Planung abbrechen", "Cancel planning")}
                title={t("Planung abbrechen", "Cancel planning")}
                onClick={(e) => {
                  planungAbbrechen();
                  if (e.detail > 0) e.currentTarget.blur();
                }}
              >
                ×
              </button>
            )}
          </span>,
          statusZiel ?? document.body,
        )}
    </>
  );
}

/** The one way in, used by Home and Cortex alike (Einstiegsweg-Invarianz). Steps 1-3 save at once,
 *  so the caller reads anew on every close, not only after "Plan übernehmen". */
export function PlanWizardKnopf({ onGeschlossen }: { onGeschlossen?: () => void }) {
  const [sprache] = useAppSprache();
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button type="button" data-testid="plan-wizard-oeffnen" onClick={() => setOffen(true)}>
        {uebersetze(sprache, "Plan anpassen", "Adjust plan")}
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
