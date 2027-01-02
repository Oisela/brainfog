import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useNachVerlauf } from "./nachVerlauf";
import { istAltGr } from "../layout/tastatur";
import {
  altpruefungen,
  blaetter as blaetterLesen,
  fachJetzt,
  kiProbeStand,
  leseplan,
  notizenListe,
  prioSetzen,
  pruefbereich,
  anschauen as anschauenListe,
  appletsListe,
  faecherUebersicht,
  kapitelTitelSetzen,
  themaVerschieben,
  themenTauschen,
  titelSetzen,
  wirkungen,
  type Altpruefungen as AltpruefungenDaten,
  type AnschauenThema,
  type AppletZeile,
  type Blatt,
  type FachJetzt,
  type FachZeile,
  type KapitelWahl,
  type Leseplan,
  type Prio,
  type ThemaZeile,
  type Uebersicht,
  type Wirkung,
  vorlesungenListe,
} from "../api";
import type { LektionKapitel } from "../../../typen/LektionKapitel";
import type { VorlesungZeile } from "../../../typen/VorlesungZeile";
import type { AnlegeArt } from "../anlegen/ablauf";
import { Abdeckung } from "../anlegen/Abdeckung";
import { Bestand } from "../anlegen/Bestand";
import { obersterDialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import { ansichtCache } from "../layout/ansichtCache";
import { FACH_REITER, MEHR_REITER, useNavigation, type FachReiter, type FachZiel, type LernZiel } from "../layout/navigation";
import { oeffneLektionEinstieg, oeffneUebungEinstieg } from "../tutor/einstieg";
import { steuerungLage, type SteuerLage } from "../steuerung/api";
import { useVault } from "../vault";
import type { ProbeZiel } from "./Altpruefungen";
import { FachKarten } from "../cortex/FachKarten";
import { FachPruefung } from "../cortex/FachPruefung";
import { AnschauenListe } from "./Anschauen";
import { Applets } from "./Applets";
import { Aufgaben } from "./Aufgaben";
import { Blaetter, BlattNeu, FachSchalter } from "./Blaetter";
import { JetztZeile } from "./JetztZeile";
import { LeseplanListe } from "./Leseplan";
import { Vorlesungen } from "./Vorlesungen";
import { PodcastMediathek } from "../podcast/PodcastMediathek";
import type { LektionKurz } from "../lernen/typen";
import { Bearbeitfeld } from "./Bearbeiten";
import { AppletBuehne } from "../lernen/AppletBuehne";
import { tauriLernApi } from "../lernen/api";
import { Probepruefung } from "./Probepruefung";
import { DateiKnopf, DateiMeldung, useVorlesungAusDatei } from "../vorlesung/DateiQuelle";
import { AngabenZeile, Pruefungsangaben } from "./Pruefungsangaben";
import { kartenListe, type KartenZeile } from "../wiederholen/api";
import { KapitelOptionen, kapitelWahl, ThemaNeu } from "./ThemaNeu";
import { ThemaEinstufung } from "./ThemaEinstufung";
import { ThemaNotiz } from "./ThemaNotiz";
import { useThemenZiehen, type Abwurf } from "./themen-ziehen";
import { StufenBalken, StufenMarke } from "./Stufen";
import { CortexThemen } from "../cortex/CortexThemen";
import { QuellenPriorisierung } from "../cortex/CortexEinstellungen";
import { blattKapitel } from "../cortex/aufgaben";
import { quellenRang, skriptCacheLesen } from "../cortex/befehle";
import { CortexDetailAnsicht, CortexZentrale, type VorabLektionAktion } from "../cortex/CortexDetailAnsicht";
import {
  findePassendenOrdner,
  passtCortexName,
  type CortexAufgabeEintrag,
  type CortexLektionRef,
  type CortexPruefungEintrag,
  type CortexThemaPunkt,
  type CortexWhiteboardRef,
  type MultiNotizEingabe,
} from "../cortex/cortexZentrale";
import { SteckbriefAssistent } from "../cortex/SteckbriefAssistent";
import { CortexUebersicht, type OrdnerCortex } from "../cortex/CortexUebersicht";
import { PlanWizardKnopf } from "../plan-wizard/PlanWizard";
import { DATEIEN_GEAENDERT, explorerApi } from "../explorer/api";
import { whiteboardsListe } from "../brett/api";
import { lektionFenster, vorbereitungApi } from "../brett/lektion";
import { FachKopf, FachThemen } from "../cortex/FachThemen";
import { LektionenArchiv } from "../cortex/LektionenArchiv";
import { fachPauseSetzen, themenBloecke, type ThemenBlock } from "../cortex/fachApi";
import {
  hatFortschritt,
  kapitelVon,
  naechsterIndex,
  naechstesThema,
  stufenWort,
  themaNummer,
  wirkungSatz,
} from "./faecher-darstellung";
import { VorlesungAufnehmen } from "../vorlesung/VorlesungAufnehmen";
import { appLocale, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fachFarbe } from "./faecherHelfer";
import "./faecher.css";

export { fachFarbe };

/** The "what moved" section looks back one week. */
const WIRKUNG_TAGE = 7;

function themaZiel(t: ThemaZeile): LernZiel {
  return { thema: t.id, titel: t.titel };
}

function kapitelSchluessel(t: ThemaZeile): string {
  return t.kapitel === null ? "ohne" : String(t.kapitel);
}

/**
 * The priority of a subject. The date decides until someone sets it, so the field stays out of the
 * way of fields and of exams that are over, unless a value is there to be taken back.
 */
function PrioWahl({ fach, onGeaendert }: { fach: FachZeile; onGeaendert: () => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [fehler, setFehler] = useState<string | null>(null);
  const wirkt = !fach.gebiet && (fach.tage_bis === null || fach.tage_bis >= 0);
  if (!wirkt && !fach.prio) return null;

  async function setze(wert: string) {
    try {
      await prioSetzen(fach.id, (wert || null) as Prio | null);
      setFehler(null);
      onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  return (
    <span className="prio-wahl klein">
      {fach.prio && <span className="status status-laeuft">{t("von Hand", "manual")}</span>}
      <select aria-label={t(`Priorität von ${fach.titel}`, `Priority of ${fach.titel}`)} value={fach.prio ?? ""} onChange={(e) => void setze(e.target.value)}>
        <option value="">{t("Aus dem Termin", "From exam date")}</option>
        <option value="hoch">{t("Hoch", "High")}</option>
        <option value="mittel">{t("Mittel", "Medium")}</option>
        <option value="niedrig">{t("Niedrig", "Low")}</option>
      </select>
      {fehler && (
        <span className="fehler" role="alert">
          {fehler}
        </span>
      )}
    </span>
  );
}

interface AnsichtProps {
  fach: FachZeile;
  index: number;
  start: FachZiel;
  onZurueck: () => void;
  onLernpfad: (ziel: LernZiel) => void;
  onProbe: (ziel: ProbeZiel) => void;
  version: number;
  /** After an edit: read the overview again. */
  onGeaendert?: () => void;
  /** All lessons of the vault: applet keys and the tasks (`rolle`) of each topic. */
  lektionen?: readonly LektionKurz[];
  /** A view lies over this one and owns the keyboard. */
  ruht?: boolean;
  cortexWahl?: (reiter: FachReiter) => ReactNode;
  dateiVault?: string;
  cortexOrdner?: string;
  ordnerCortex?: OrdnerCortex;
}

const AUFGABEN_ROLLEN = new Set(["uebung", "altaufgabe"]);

/** Keys typed into a field stay text. */
function schreibtGerade(ziel: EventTarget | null): boolean {
  return ziel instanceof HTMLElement && (ziel.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ziel.tagName));
}

/** A subject: the tabs under its title, in Themen the chapters as tabs. */
export function FachAnsicht({
  fach,
  index,
  start,
  onZurueck,
  onLernpfad,
  onProbe,
  version,
  onGeaendert = () => {},
  lektionen = [],
  ruht = false,
  cortexWahl,
  dateiVault,
  cortexOrdner,
  ordnerCortex,
}: AnsichtProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { meldeFachOffen, geheZu } = useNavigation();
  const [bearbeiten, setBearbeiten] = useState(false);
  const [buehne, setBuehne] = useState<{ key: string; titel: string } | null>(null);
  const [fachReiter, setFachReiter] = useState<FachReiter>(start.reiter ?? "themen");
  const [alt, setAlt] = useState<AltpruefungenDaten | null>(null);
  const [pruefenMoeglich, setPruefenMoeglich] = useState(false);
  const [appletListe, setAppletListe] = useState<AppletZeile[]>([]);
  const [anschauen, setAnschauen] = useState<AnschauenThema[]>([]);
  const [anschauenVon, setAnschauenVon] = useState<string | null>(null);
  const [karten, setKarten] = useState<KartenZeile[]>([]);
  const [kartenStand, setKartenStand] = useState(0);
  const [kopfStand, setKopfStand] = useState(0);
  const [bestandOffen, setBestandOffen] = useState(false);
  const [abdeckungOffen, setAbdeckungOffen] = useState(false);
  const [offen, setOffen] = useState<ReadonlySet<string>>(new Set());
  const [notizVon, setNotizVon] = useState<string | null>(null);
  const [einstufungVon, setEinstufungVon] = useState<string | null>(null);
  const [lage, setLage] = useState<SteuerLage | null>(null);
  const [jetzt, setJetzt] = useState<FachJetzt | null>(null);
  const [blaetter, setBlaetter] = useState<Blatt[]>([]);
  const [blattStand, setBlattStand] = useState(0);
  const [blattOffen, setBlattOffen] = useState<string | null>(start.blatt ?? null);
  // The part a jump named; any later choice of a sheet by hand drops it.
  const [teilZiel, setTeilZiel] = useState<string | null>(start.nr ?? null);
  const [zielTick, setZielTick] = useState(() => (start.blatt ? 1 : 0));
  const pruefeBlattReiter = useRef(Boolean(start.blatt && start.reiter === "aufgaben"));
  const [blattNeu, setBlattNeu] = useState(false);
  const [plan, setPlan] = useState<Leseplan | null>(null);
  // VL6: lectures of the subject; the tab shows only with some, and Cortex v2 lists them as audio sources.
  const [vorlesungListe, setVorlesungListe] = useState<VorlesungZeile[]>([]);
  const [fachNotizen, setFachNotizen] = useState<MultiNotizEingabe[]>([]);
  const [geladeneWhiteboards, setGeladeneWhiteboards] = useState<CortexWhiteboardRef[]>([]);
  const [vorbereiteteLektionen, setVorbereiteteLektionen] = useState<CortexLektionRef[]>([]);
  const [hauptskriptPfad, setHauptskriptPfad] = useState<string | null>(null);
  const [skriptToc, setSkriptToc] = useState<LektionKapitel[]>([]);
  const [wbOeffnet, setWbOeffnet] = useState<string | null>(null);
  const [wbFehler, setWbFehler] = useState<string | null>(null);
  const wbSperreRef = useRef(false);
  const [planFehler, setPlanFehler] = useState<string | null>(null);
  const [leseStand, setLeseStand] = useState(0);
  const [bloecke, setBloecke] = useState<ThemenBlock[] | null>(null);
  const [bloeckeFehler, setBloeckeFehler] = useState<string | null>(null);
  const [pauseFehler, setPauseFehler] = useState<string | null>(null);
  const kapitel = kapitelVon(fach.themen);
  const naechstes = naechstesThema(fach.themen);
  const mitStufen = hatFortschritt(fach.themen);
  const erstes = start.kapitel ?? (naechstes ? kapitelSchluessel(naechstes) : kapitel[0]?.schluessel);
  const [gewaehlt, setReiter] = useState<string>(erstes ?? "");
  // A chapter can vanish while editing (its last topic moved away): then the first one counts.
  const reiter = kapitel.some((k) => k.schluessel === gewaehlt) ? gewaehlt : (kapitel[0]?.schluessel ?? "");
  const [markiert, setMarkiert] = useState<string | null>(start.thema ?? null);
  const listeRef = useRef<HTMLOListElement>(null);
  const aktuell = kapitel.find((k) => k.schluessel === reiter);
  // Moving a topic: busy while the core writes, the error stays until the next move.
  const [tauscht, setTauscht] = useState(false);
  const tauschtRef = useRef(false);
  const [reihenFehler, setReihenFehler] = useState<string | null>(null);
  // After a move the focus follows the topic to its new place (the list is read again).
  const folgen = useRef<{ thema: string; richtung: -1 | 1 } | null>(null);

  useEffect(() => {
    const f = folgen.current;
    if (!f) return;
    const zeile = listeRef.current?.querySelector<HTMLElement>(`[data-thema="${f.thema}"]`);
    if (!zeile) return;
    folgen.current = null;
    const knoepfe = [...zeile.querySelectorAll<HTMLButtonElement>("button.verschieben")];
    const ziel = knoepfe.find((b) => b.dataset.richtung === String(f.richtung) && !b.disabled) ?? knoepfe.find((b) => !b.disabled);
    ziel?.focus();
  }, [fach.themen]);

  async function verschiebe(themen: readonly ThemaZeile[], i: number, richtung: -1 | 1) {
    const nachbar = themen[i + richtung];
    if (!nachbar || tauschtRef.current) return;
    tauschtRef.current = true;
    setTauscht(true);
    try {
      await themenTauschen(themen[i].id, nachbar.id);
      setReihenFehler(null);
      folgen.current = { thema: themen[i].id, richtung };
      onGeaendert();
    } catch (e) {
      setReihenFehler(String(e));
    } finally {
      tauschtRef.current = false;
      setTauscht(false);
    }
  }

  /** The drag and the chapter choice: to another chapter, or within this one to any place. */
  async function bringe(themaId: string, ziel: KapitelWahl, vor: string | null) {
    if (tauschtRef.current) return;
    tauschtRef.current = true;
    setTauscht(true);
    try {
      await themaVerschieben(themaId, ziel, vor);
      setReihenFehler(null);
      onGeaendert();
    } catch (e) {
      setReihenFehler(String(e));
    } finally {
      tauschtRef.current = false;
      setTauscht(false);
    }
  }

  const ziehen = useThemenZiehen(reiter, (thema: string, a: Abwurf) => {
    void bringe(thema, kapitelWahl(a.kapitel), a.vor);
  });

  useEffect(() => {
    let lebt = true;
    // Without the blocks the tab says why; "Mehr" still has the list of topics.
    themenBloecke(fach.id).then(
      (b) => {
        if (!lebt) return;
        setBloecke(b);
        setBloeckeFehler(null);
      },
      (e) => lebt && setBloeckeFehler(String(e)),
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version, blattStand, fach.themen]);

  useEffect(() => {
    let lebt = true;
    altpruefungen(fach.id).then(
      (d) => lebt && setAlt(d),
      () => {},
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version]);

  useEffect(() => {
    let lebt = true;
    // Without an answer the tab follows the past exams alone, as it always did.
    Promise.allSettled([pruefbereich(fach.id), kiProbeStand(fach.id)]).then(([b, k]) => {
      if (!lebt) return;
      const mini = b.status === "fulfilled" && b.value.mini.frei.length + b.value.mini.warten.length > 0;
      setPruefenMoeglich(mini || (k.status === "fulfilled" && k.value.key_da && k.value.plan !== null));
    });
    return () => {
      lebt = false;
    };
  }, [fach.id, version]);

  useEffect(() => {
    let lebt = true;
    // Without the list the tab stays hidden; the rest of the subject works as before.
    appletsListe(fach.id).then(
      (d) => lebt && setAppletListe(d),
      () => {},
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version]);

  useEffect(() => {
    let lebt = true;
    // Without the list the topics show no "Anschauen"; the rest of the subject works as before.
    // Opening a topic's list reads it again, so a tafel the tutor just built is there.
    anschauenListe(fach.id).then(
      (d) => lebt && setAnschauen(d),
      () => {},
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version, anschauenVon]);

  useEffect(() => {
    let lebt = true;
    // Without the list the tab stays hidden; the rest of the subject works as before.
    kartenListe(fach.id).then(
      (d) => lebt && setKarten(d),
      () => {},
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version, kartenStand]);

  useEffect(() => {
    let lebt = true;
    // Without it the subject shows what it always showed, in the order of the list.
    steuerungLage(fach.id).then(
      (l) => lebt && setLage(l),
      () => {},
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version, blattStand]);

  useEffect(() => {
    let lebt = true;
    // Without these the subject has no button and no sheets; everything else works as before.
    fachJetzt(fach.id).then(
      (j) => lebt && setJetzt(j),
      () => {},
    );
    blaetterLesen(fach.id).then(
      (b) => lebt && setBlaetter(b),
      () => {},
    );
    vorlesungenListe(fach.id).then(
      (l) => lebt && setVorlesungListe(l),
      () => {},
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version, blattStand, fach.themen]);

  // Cortex v2: load subject notes, whiteboards, prepared lessons & main-script TOC gracefully.
  useEffect(() => {
    let lebt = true;
    const themenIds = new Set(fach.themen.map((th) => th.id));
    const kandidaten = [fach.titel, fach.kurz, fach.id, cortexOrdner, ordnerCortex?.ordner];

    notizenListe()
      .then((nl) => {
        if (!lebt) return;
        const passend: MultiNotizEingabe[] = nl.notizen
          .filter(
            (n) =>
              n.fach === fach.id ||
              n.themen.some((tid) => themenIds.has(tid)) ||
              (ordnerCortex ? n.pfad.toLowerCase().includes(ordnerCortex.ordner.toLowerCase()) : false),
          )
          .map((n) => ({ id: n.id, titel: n.titel, pfad: n.pfad, gedanke: n.gedanke }));
        setFachNotizen(passend);
      })
      .catch(() => {});

    whiteboardsListe()
      .then((liste) => {
        if (!lebt) return;
        const passend: CortexWhiteboardRef[] = liste
          .filter((w) => passtCortexName(w.cortex, kandidaten))
          .map((w) => ({ id: w.id, titel: w.titel, cortex: w.cortex, zuletzt: w.zuletzt }));
        setGeladeneWhiteboards(passend);
      })
      .catch(() => {});

    if (typeof vorbereitungApi?.offene === "function") {
      vorbereitungApi
        .offene()
        .then((liste) => {
          if (!lebt) return;
          const passend: CortexLektionRef[] = [];
          for (const v of liste) {
            const wunsch = (v.wunsch ?? {}) as { cortex?: string | null; was?: string; datei?: string | null };
            if (!passtCortexName(wunsch.cortex, kandidaten)) continue;
            passend.push({
              id: v.id,
              titel: (typeof wunsch.was === "string" && wunsch.was.trim()) || v.id,
              status: v.fehler ? "fehler" : v.ergebnis ? "bereit" : "laeuft",
              datei: typeof wunsch.datei === "string" ? wunsch.datei : null,
            });
          }
          setVorbereiteteLektionen(passend);
        })
        .catch(() => {});
    }

    quellenRang(fach.id)
      .catch(() => ({ hauptskriptum: null }))
      .then(async (rang) => {
        if (!lebt) return;
        const fallbackPdf =
          ordnerCortex?.dateien.find((d) => d.art === "skript")?.pfad ??
          ordnerCortex?.dateien.find((d) => /\.pdf$/i.test(d.pfad))?.pfad ??
          null;
        const skript = rang.hauptskriptum ?? fallbackPdf;
        setHauptskriptPfad(skript);
        if (!skript) {
          setSkriptToc([]);
          return;
        }
        const cache = await skriptCacheLesen(skript).catch(() => null);
        if (lebt) setSkriptToc(cache?.toc ?? []);
      })
      .catch(() => {});

    return () => {
      lebt = false;
    };
  }, [fach.id, fach.titel, fach.kurz, fach.themen, cortexOrdner, ordnerCortex, version, blattStand]);

  useEffect(() => {
    let lebt = true;
    // A subject without a plan has no tab; a file that cannot be read says so there.
    leseplan(fach.id).then(
      (p) => {
        if (!lebt) return;
        setPlan(p);
        setPlanFehler(null);
      },
      (e) => {
        if (!lebt) return;
        setPlan(null);
        setPlanFehler(String(e));
      },
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, version, leseStand, fach.themen]);

  // A jump inside the open subject brings the same `start` key along, so only a new target moves.
  useEffect(() => {
    if (start.reiter) setFachReiter(start.reiter);
    if (start.blatt) {
      setBlattOffen(start.blatt);
      setZielTick((n) => n + 1);
      pruefeBlattReiter.current = start.reiter === "aufgaben";
    } else {
      pruefeBlattReiter.current = false;
    }
    setTeilZiel(start.nr ?? null);
  }, [start]);

  // If a jump targeted a held-back (`unberuehrt`) past exam that has no parts under "Aufgaben",
  // show it directly under "Prüfung" instead of landing at the top of "Blätter".
  useEffect(() => {
    if (!pruefeBlattReiter.current || !alt || !blattOffen || fachReiter !== "aufgaben") return;
    const pruefung = alt.pruefungen.find((p) => p.id === blattOffen);
    if (!pruefung) return;
    pruefeBlattReiter.current = false;
    if (pruefung.art !== "uebung" && !(pruefung.teilaufgaben && pruefung.teilaufgaben.length > 0)) {
      setFachReiter("probe");
    }
  }, [alt, blattOffen, fachReiter]);

  const applets = new Map<string, string>();
  const aufgabenVon = new Map<string, LektionKurz[]>();
  for (const l of lektionen) {
    if (!l.thema) continue;
    if (l.applet && !applets.has(l.thema)) applets.set(l.thema, l.applet);
    if (l.rolle && AUFGABEN_ROLLEN.has(l.rolle)) {
      aufgabenVon.set(l.thema, [...(aufgabenVon.get(l.thema) ?? []), l]);
    }
  }
  const mitAufgaben = fach.themen.some((t) => aufgabenVon.has(t.id));
  const anschauenBei = new Map(anschauen.map((g) => [g.thema, g.eintraege]));
  const ohneThema = anschauenBei.get(null) ?? [];
  // The order of practice comes from the core: what a result moved up stands first.
  const stand = new Map((lage?.uebungen ?? []).map((u, i) => [u.lektion, { ...u, platz: i }]));
  for (const liste of aufgabenVon.values()) {
    const platz = (l: LektionKurz) => stand.get(l.id)?.platz ?? Number.MAX_SAFE_INTEGER;
    liste.sort((a, b) => platz(a) - platz(b));
  }

  const cortexThemen = useMemo<CortexThemaPunkt[]>(() => {
    const blockNachId = new Map((bloecke ?? []).map((b) => [b.id, b]));
    const punkte: CortexThemaPunkt[] = fach.themen.map((th) => {
      const b = blockNachId.get(th.id);
      return {
        id: th.id,
        titel: th.titel,
        kapitel: th.kapitel,
        kapitelTitel: th.kapitel_titel,
        erledigt: th.stufe === "A" || b?.kaestchen === "sitzt" || b?.stand === "allein",
        stand: b?.stand,
        kaestchen: b?.kaestchen,
      };
    });
    const bekannt = new Set(punkte.map((p) => p.id));
    for (const b of bloecke ?? []) {
      if (bekannt.has(b.id)) continue;
      punkte.push({
        id: b.id,
        titel: b.titel,
        kapitel: b.kapitel,
        kapitelTitel: b.kapitel_titel,
        erledigt: b.kaestchen === "sitzt" || b.stand === "allein",
        stand: b.stand,
        kaestchen: b.kaestchen,
      });
    }
    return punkte;
  }, [fach.themen, bloecke]);

  const cortexAufgaben = useMemo<CortexAufgabeEintrag[]>(() => {
    const liste: CortexAufgabeEintrag[] = [];
    const gesehen = new Set<string>();
    for (const b of bloecke ?? []) {
      for (const a of b.aufgaben) {
        const key = `${b.id}:${a.lektion ?? a.pruefung ?? ""}:${a.nr ?? ""}:${a.titel}`;
        if (gesehen.has(key)) continue;
        gesehen.add(key);
        liste.push({
          id: a.lektion ?? (a.pruefung ? `${a.pruefung}-${a.nr ?? a.titel}` : `${b.id}-${a.titel}`),
          titel: a.titel,
          pruefung: a.pruefung,
          themaId: b.id,
          themaTitel: b.titel,
          nr: a.nr,
          lektion: a.lektion,
          stand: a.stand,
          uebung: a.uebung,
        });
      }
    }
    for (const bl of blaetter) {
      for (const teil of bl.teile) {
        const key = `blatt:${bl.id}:${teil.nr}`;
        if (gesehen.has(key)) continue;
        const schonDa = liste.some((a) => a.pruefung === bl.id && a.nr === teil.nr);
        if (schonDa) continue;
        gesehen.add(key);
        liste.push({
          id: `${bl.id}-${teil.nr}`,
          titel: teil.titel ? `${bl.titel} · ${teil.nr} ${teil.titel}` : `${bl.titel}, ${teil.nr}`,
          pruefung: bl.id,
          themaId: teil.themen[0] ?? null,
          nr: teil.nr,
          stand: teil.stand === "hilfe" ? "mit_hilfe" : teil.stand,
          uebung: teil.uebung ?? null,
        });
      }
    }
    return liste;
  }, [bloecke, blaetter]);

  const cortexPruefungen = useMemo<CortexPruefungEintrag[]>(() => {
    const liste: CortexPruefungEintrag[] = [];
    const ids = new Set<string>();
    for (const p of alt?.pruefungen ?? []) {
      ids.add(p.id);
      const themenIds = [...new Set((p.teilaufgaben ?? []).flatMap((ta) => ta.themen ?? []))];
      liste.push({
        id: p.id,
        titel: p.titel ?? p.id,
        art: p.art === "ki_probe" ? "probepruefung" : p.art === "uebung" ? "uebung" : "altpruefung",
        aufgespart: Boolean(p.unberuehrt),
        themenIds,
      });
    }
    for (const bl of blaetter) {
      if (ids.has(bl.id)) continue;
      ids.add(bl.id);
      const themenIds = [...new Set(bl.teile.flatMap((teil) => teil.themen ?? []))];
      liste.push({
        id: bl.id,
        titel: bl.titel,
        art: "blatt",
        aufgespart: false,
        themenIds,
      });
    }
    return liste;
  }, [alt, blaetter]);

  const cortexWhiteboards = useMemo<CortexWhiteboardRef[]>(() => {
    const gesehen = new Set<string>();
    const liste: CortexWhiteboardRef[] = [];
    for (const b of bloecke ?? []) {
      for (const w of b.whiteboards) {
        if (gesehen.has(w.id)) continue;
        gesehen.add(w.id);
        liste.push({ id: w.id, titel: w.titel, themaId: b.id, themaTitel: b.titel, cortex: fach.titel });
      }
    }
    for (const w of geladeneWhiteboards) {
      if (gesehen.has(w.id)) continue;
      gesehen.add(w.id);
      liste.push(w);
    }
    return liste;
  }, [bloecke, geladeneWhiteboards, fach.titel]);

  const cortexLektionen = useMemo<CortexLektionRef[]>(() => {
    const themenIds = new Set(fach.themen.map((th) => th.id));
    const gesehen = new Set<string>();
    const liste: CortexLektionRef[] = [];
    for (const l of lektionen) {
      if (l.rolle && AUFGABEN_ROLLEN.has(l.rolle)) continue;
      if (l.fach !== fach.id && (!l.thema || !themenIds.has(l.thema))) continue;
      if (gesehen.has(l.id)) continue;
      gesehen.add(l.id);
      liste.push({
        id: l.id,
        titel: l.titel,
        themaId: l.thema,
        status: l.abgeschlossen ? "erledigt" : "bereit",
        erledigt: l.abgeschlossen,
      });
    }
    for (const v of vorbereiteteLektionen) {
      if (gesehen.has(v.id)) continue;
      gesehen.add(v.id);
      liste.push(v);
    }
    return liste;
  }, [lektionen, fach.id, fach.themen, vorbereiteteLektionen]);

  const cortexVorlesungen = useMemo(
    () => vorlesungListe.map((v) => ({ id: v.id, titel: v.titel })),
    [vorlesungListe],
  );

  function vorabStarten(aktion: VorabLektionAktion) {
    lektionFenster.oeffne({
      cortex: cortexOrdner ?? fach.titel,
      datei: aktion.datei ?? hauptskriptPfad ?? undefined,
      was: aktion.istUpdate
        ? t(`Lektion aktualisieren: ${aktion.titel}`, `Update lesson: ${aktion.titel}`)
        : aktion.titel,
    });
    geheZu("tutor");
  }

  async function oeffneWhiteboard(id: string) {
    if (wbSperreRef.current) return;
    wbSperreRef.current = true;
    setWbOeffnet(id);
    setWbFehler(null);
    try {
      await explorerApi.brettOeffnen(id);
      geheZu("tutor");
    } catch (e) {
      setWbFehler(String(e));
    } finally {
      wbSperreRef.current = false;
      setWbOeffnet(null);
    }
  }

  const echte = alt?.pruefungen.filter((p) => p.art !== "ki_probe" && p.art !== "uebung") ?? [];
  const altMitTeilen = echte.some((p) => p.teilaufgaben && p.teilaufgaben.length > 0);
  const uebungen = lage?.uebungen ?? [];
  const belegt: Record<FachReiter, boolean> = {
    themen: true,
    stufen: true,
    aufgaben: altMitTeilen || blaetter.length > 0 || uebungen.length > 0 || blattNeu,
    // Nothing here needs an exam: mini-tests and generated exams carry the tab on their own.
    // Every exam subject: the tab holds what is decided about it (0.8.20, S5).
    probe: !fach.gebiet || echte.length > 0 || (alt?.pruefungen.some((p) => p.art === "ki_probe") ?? false) || pruefenMoeglich,
    karten: karten.length > 0,
    applets: appletListe.length > 0,
    lesen: (plan?.abschnitte.length ?? 0) > 0 || planFehler !== null,
    vorlesungen: vorlesungListe.length > 0,
    podcasts: true,
  };
  const sichtbar = FACH_REITER.filter((r) => belegt[r.id]);
  const zeigeReiter = belegt[fachReiter] ? fachReiter : "themen";
  const imMehr = MEHR_REITER.some((r) => r.id === zeigeReiter);
  const datei = useVorlesungAusDatei(fach.id);
  const sichtbarSchluessel = sichtbar.map((r) => r.id).join(" ");

  // The sidebar shows the tabs of the open subject.
  useEffect(() => {
    meldeFachOffen?.({ fach: fach.id, reiter: sichtbarSchluessel.split(" ") as FachReiter[], aktuell: zeigeReiter, blatt: blattOffen });
    return () => meldeFachOffen?.(null);
  }, [fach.id, sichtbarSchluessel, zeigeReiter, blattOffen, meldeFachOffen]);

  // The digits go to the tabs. A hidden tab keeps its digit, so the same key always means the same.
  useEffect(() => {
    if (ruht || bearbeiten || buehne) return;
    function onTaste(e: globalThis.KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || obersterDialog()) return;
      if (schreibtGerade(e.target)) return;
      const r = FACH_REITER.find((x) => x.taste === e.key);
      if (r && sichtbarSchluessel.split(" ").includes(r.id)) setFachReiter(r.id);
    }
    window.addEventListener("keydown", onTaste);
    return () => window.removeEventListener("keydown", onTaste);
  }, [ruht, bearbeiten, buehne, sichtbarSchluessel]);

  // A grid cell opened this view: bring that topic into sight and onto the keyboard.
  useEffect(() => {
    if (!markiert) return;
    const zeile = listeRef.current?.querySelector<HTMLElement>(`[data-thema="${markiert}"]`);
    zeile?.scrollIntoView?.({ block: "nearest" });
    zeile?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [markiert]);

  /** From a section of the reading plan to its topic. */
  function zeigeThema(id: string) {
    const t = fach.themen.find((x) => x.id === id);
    if (!t) return;
    setFachReiter("stufen");
    setReiter(kapitelSchluessel(t));
    setMarkiert(id);
  }

  function waehle(schluessel: string) {
    setReiter(schluessel);
    setMarkiert(null);
  }

  function umschalten(id: string) {
    setOffen((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  function onReiterTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const schluessel = kapitel.map((k) => k.schluessel);
    const i = schluessel.indexOf(reiter);
    const neu = schluessel[naechsterIndex(i, e.key === "ArrowLeft" ? -1 : 1, schluessel.length)];
    waehle(neu);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-reiter="${neu}"]`)?.focus();
    e.preventDefault();
  }

  function onListeTaste(e: KeyboardEvent<HTMLOListElement>) {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (bearbeiten) {
      // Alt+↑/↓ moves the topic of the focused row; plain arrows stay with the text fields.
      if (!e.altKey || istAltGr(e) || !aktuell) return;
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-thema]")?.dataset.thema;
      const i = aktuell.themen.findIndex((t) => t.id === id);
      if (i < 0) return;
      e.preventDefault();
      void verschiebe(aktuell.themen, i, e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    const knoepfe = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button.lernpfad")];
    const i = knoepfe.findIndex((b) => b === document.activeElement);
    const ziel = i < 0 ? 0 : naechsterIndex(i, e.key === "ArrowUp" ? -1 : 1, knoepfe.length);
    knoepfe[ziel]?.focus();
    e.preventDefault();
  }

  const aufA = aktuell ? aktuell.themen.filter((t) => t.stufe === "A").length : 0;

  if (buehne) {
    return <AppletBuehne appletKey={buehne.key} titel={buehne.titel} onSchliessen={() => setBuehne(null)} />;
  }

  return (
    <section className="ansicht fach-ansicht" data-testid="fach-ansicht" style={{ ["--fach" as string]: fachFarbe(index, fach.farbe) }}>
      <nav className="brotkrumen klein" aria-label="Pfad">
        <button className="verweis" onClick={onZurueck}>
          Übersicht
        </button>
        <span aria-hidden="true">/</span>
        {cortexWahl ? cortexWahl(zeigeReiter) : <span aria-current="page">{fach.titel}</span>}
        {!bearbeiten && (
          <button
            className="verweis brotkrumen-aktion"
            onClick={() => {
              setBearbeiten(true);
              setFachReiter("stufen");
            }}
          >
            Bearbeiten
          </button>
        )}
      </nav>

      {!bearbeiten && !fach.gebiet && <VorlesungAufnehmen fach={fach.id} fachTitel={fach.titel} onDatei={() => void datei.waehle()} />}

      {bearbeiten ? (
        <div className="fach-bearbeiten">
          <label>
            <span className="etikett">{fach.gebiet ? "Name des Bereichs" : "Name des Fachs"}</span>
            <Bearbeitfeld
              name={fach.gebiet ? "Name des Bereichs" : "Name des Fachs"}
              wert={fach.titel}
              className="gross"
              onSpeichern={async (t) => {
                await titelSetzen("fach", fach.id, t);
                onGeaendert();
              }}
            />
          </label>
          <button className="primaer" onClick={() => setBearbeiten(false)}>
            Fertig
          </button>
          <PrioWahl fach={fach} onGeaendert={onGeaendert} />
          <Pruefungsangaben fach={fach} onGeaendert={onGeaendert} />
          <QuellenPriorisierung fachId={fach.id} dateiVault={dateiVault} cortexOrdner={cortexOrdner} onGeaendert={onGeaendert} />
          <p>
            <button
              data-testid="fach-pause"
              onClick={async () => {
                try {
                  await fachPauseSetzen(fach.id, !fach.pausiert);
                  setPauseFehler(null);
                  onGeaendert();
                } catch (e) {
                  setPauseFehler(String(e));
                }
              }}
            >
              {fach.pausiert ? t("Pause beenden", "Resume") : t("Fach pausieren", "Pause subject")}
            </button>
            {pauseFehler && (
              <span className="klein fehler" role="alert">
                {" "}
                {pauseFehler}
              </span>
            )}
          </p>
          <details className="bestand-klappe" onToggle={(e) => setBestandOffen(e.currentTarget.open)}>
            <summary>{t("Bestand und Auftrag für eine KI", "Inventory & AI prompt")}</summary>
            {bestandOffen && <Bestand fachId={fach.id} pruefung={!fach.gebiet} />}
          </details>
          <details className="bestand-klappe" onToggle={(e) => setAbdeckungOffen(e.currentTarget.open)}>
            <summary>{t("Abdeckung der Lernpfade", "Learning path coverage")}</summary>
            {abdeckungOffen && <Abdeckung fachId={fach.id} />}
          </details>
        </div>
      ) : (
        <header>
          <h1>{fach.titel}</h1>
          {fach.pausiert && <p className="klein gedaempft">{t("pausiert", "paused")}</p>}
          <FachKopf fach={fach} version={version + blattStand + kopfStand} />
        </header>
      )}

      <div className="fach-reiter" role="tablist" aria-label={t("Reiter des Fachs", "Subject tabs")}>
        {sichtbar.map((r) => {
          const rTitel = sprache === "en" ? r.titelEn : r.titel;
          return (
            <button
              key={r.id}
              role="tab"
              data-testid={`fach-reiter-${r.id}`}
              aria-label={rTitel}
              aria-keyshortcuts={r.taste}
              aria-selected={r.id === "stufen" ? imMehr : zeigeReiter === r.id}
              onClick={() => {
                pruefeBlattReiter.current = false;
                setFachReiter(r.id);
              }}
            >
              <SymbolBild name={r.symbol} groesse={16} />
              {rTitel}
              <kbd>{r.taste}</kbd>
            </button>
          );
        })}
        {!bearbeiten && (
          <button
            className="fach-reiter-neu klein"
            data-testid="blatt-anlegen"
            onClick={() => {
              setBlattNeu(true);
              setFachReiter("aufgaben");
            }}
          >
            {t("Blatt anlegen", "Add sheet")}
          </button>
        )}
        {!bearbeiten && <DateiKnopf stand={datei} onWaehlen={() => void datei.waehle()} />}
      </div>
      <DateiMeldung stand={datei} />
      {wbFehler && (
        <p className="klein fehler" role="alert" data-testid="fach-wb-fehler">
          {wbFehler}
        </p>
      )}

      {!bearbeiten && (
        <JetztZeile
          schritt={jetzt?.jetzt ?? null}
          onImFach={(z) => {
            pruefeBlattReiter.current = false;
            if (z.art === "blatt") {
              setBlattOffen(z.blatt);
              setTeilZiel(null);
              setZielTick((n) => n + 1);
            }
            setFachReiter(z.art === "blatt" ? "aufgaben" : "probe");
          }}
        />
      )}

      {imMehr && !bearbeiten && (
        <div className="reiter" role="tablist" aria-label={t("Mehr", "More")}>
          {MEHR_REITER.filter((r) => belegt[r.id]).map((r) => (
            <button
              key={r.id}
              role="tab"
              aria-selected={zeigeReiter === r.id}
              onClick={() => {
                pruefeBlattReiter.current = false;
                setFachReiter(r.id);
              }}
            >
              {sprache === "en" ? r.titelEn : r.titel}
            </button>
          ))}
        </div>
      )}
      {zeigeReiter === "stufen" && !bearbeiten && <AngabenZeile angaben={fach.angaben} />}
      {zeigeReiter === "stufen" && !bearbeiten && (
        <CortexThemen
          fach={fach}
          onGeaendert={onGeaendert}
          onThema={(id, titel) => onLernpfad({ thema: id, titel })}
          version={blattStand}
          whiteboards={cortexWhiteboards}
          lektionen={cortexLektionen}
          onVorabGenerieren={(aktion) => vorabStarten(aktion)}
          onWhiteboardOeffnen={(id) => void oeffneWhiteboard(id)}
        />
      )}
      {zeigeReiter === "stufen" && mitStufen && <StufenBalken themen={fach.themen} />}

      {zeigeReiter === "themen" ? (
        <>
          {!bearbeiten && (
            <CortexZentrale
              cortexName={fach.titel}
              hauptskriptPfad={hauptskriptPfad}
              quellen={ordnerCortex?.dateien ?? []}
              themen={cortexThemen}
              aufgaben={cortexAufgaben}
              pruefungen={cortexPruefungen}
              whiteboards={cortexWhiteboards}
              lektionen={cortexLektionen}
              notizen={fachNotizen}
              vorlesungen={cortexVorlesungen}
              skriptToc={skriptToc}
              wbOeffnet={wbOeffnet}
              onVorabGenerieren={vorabStarten}
              onWhiteboardOeffnen={(id) => void oeffneWhiteboard(id)}
              onThemaOeffnen={(id, titel) => onLernpfad({ thema: id, titel })}
              onAufgabeOeffnen={(a) => {
                if (a.lektion) {
                  onLernpfad({ thema: a.themaId ?? "", titel: a.titel, lektion: a.lektion });
                  return;
                }
                if (a.pruefung) {
                  void oeffneUebungEinstieg({
                    titel: a.nr ? `${fach.titel} · Aufgabe ${a.nr}` : a.titel,
                    fachId: fach.id,
                    cortex: fach.titel,
                    pruefung: a.pruefung,
                    nr: a.nr ?? null,
                    geheZu,
                  });
                  return;
                }
                lektionFenster.oeffne({ uebung: true, cortex: fach.titel, was: a.titel });
                geheZu("tutor");
              }}
              onLektionOeffnen={(l, themaId) =>
                onLernpfad({ thema: themaId ?? l.themaId ?? "", titel: l.titel, lektion: l.id })
              }
              onPruefungStarten={(eintrag, istProbe) => {
                if (istProbe) {
                  window.dispatchEvent(
                    new CustomEvent("brainfog:probepruefung-starten", {
                      detail: { cortex: cortexOrdner ?? fach.titel },
                    }),
                  );
                  geheZu("tutor");
                  return;
                }
                void oeffneUebungEinstieg({
                  titel: eintrag.titel,
                  fachId: fach.id,
                  cortex: fach.titel,
                  pruefung: eintrag.id === "__weitere_aufgaben__" ? undefined : eintrag.id,
                  nr: null,
                  geheZu,
                });
              }}
            />
          )}
          {bloecke ? (
            <>
              <FachThemen
                bloecke={bloecke}
                start={start.thema}
                onLernpfad={onLernpfad}
                onAufgabe={(pruefung, nr) => {
                  void oeffneUebungEinstieg({
                    titel: nr ? `${fach.titel} · Aufgabe ${nr}` : fach.titel,
                    fachId: fach.id,
                    cortex: fach.titel,
                    pruefung,
                    nr,
                    geheZu,
                  });
                }}
                onBlatt={(pruefung) => {
                  pruefeBlattReiter.current = false;
                  setBlattOffen(pruefung);
                  setTeilZiel(null);
                  setZielTick((n) => n + 1);
                  setFachReiter("aufgaben");
                }}
                onLesen={() => setFachReiter("lesen")}
                onKarten={() => setFachReiter("karten")}
                onWhiteboard={(id) => void oeffneWhiteboard(id)}
              />
              {/* UI3: the archive is the rarest step, so it comes after the topics. */}
              <LektionenArchiv fach={fach.id} themen={bloecke} onGeaendert={() => setBlattStand((n) => n + 1)} />
            </>
          ) : bloeckeFehler ? (
            <p className="klein fehler" role="alert">
              {t(`Die Themen konnten nicht gelesen werden: ${bloeckeFehler}`, `Could not load topics: ${bloeckeFehler}`)}
            </p>
          ) : (
            <p className="gedaempft">{t("Themen werden gelesen …", "Loading topics …")}</p>
          )}
        </>
      ) : zeigeReiter === "karten" ? (
        <FachKarten fachId={fach.id} alle={karten} onGeaendert={() => setKartenStand((n) => n + 1)} />
      ) : zeigeReiter === "lesen" ? (
        <div role="tabpanel" aria-label={t("Lesen", "Reading")}>
          {planFehler && (
            <p className="klein fehler" role="alert">
              {t(`Der Leseplan konnte nicht gelesen werden: ${planFehler}`, `Could not load reading plan: ${planFehler}`)}
            </p>
          )}
          {plan && <LeseplanListe plan={plan} onThema={zeigeThema} onGeaendert={() => setLeseStand((n) => n + 1)} />}
        </div>
      ) : zeigeReiter === "vorlesungen" ? (
        <Vorlesungen fachId={fach.id} />
      ) : zeigeReiter === "podcasts" ? (
        <PodcastMediathek fachId={fach.id} fachTitel={fach.titel} startSlug={start.podcastSlug ?? null} />
      ) : zeigeReiter === "aufgaben" ? (
        <div role="tabpanel" aria-label={t("Aufgaben", "Tasks")} className="stapel">
          {!fach.gebiet && (
            <FachSchalter
              fach={fach}
              onGeaendert={() => {
                onGeaendert();
                setBlattStand((n) => n + 1);
              }}
            />
          )}
          {blattNeu && (
            <BlattNeu
              fachId={fach.id}
              onAbbrechen={() => setBlattNeu(false)}
              onFertig={(id) => {
                setBlattNeu(false);
                setBlattOffen(id);
                setBlattStand((n) => n + 1);
              }}
            />
          )}
          {blaetter.length > 0 && (
            <Blaetter
              blaetter={blaetter}
              themen={fach.themen}
              kapitel={blattKapitel(kapitel, blaetter, alt?.pruefungen ?? [])}
              offen={blattOffen}
              onOffen={(id) => {
                setBlattOffen(id);
                setTeilZiel(null);
              }}
              teil={teilZiel}
              teilTick={zielTick}
              onLektion={(lektion, titel) => onLernpfad({ thema: lektionen.find((l) => l.id === lektion)?.thema ?? "", titel, lektion })}
              onGeaendert={() => setBlattStand((n) => n + 1)}
            />
          )}
          <Aufgaben
            fach={fach}
            daten={alt}
            blaetter={[]}
            blattOffen={blattOffen}
            teilZiel={teilZiel}
            teilTick={zielTick}
            onBlattOffen={setBlattOffen}
            onBlattGeaendert={() => setBlattStand((n) => n + 1)}
            uebungen={uebungen}
            gemischt={jetzt?.gemischt ?? []}
            onLektion={(lektion, titel, thema) => onLernpfad({ thema: thema ?? "", titel, lektion })}
          />
        </div>
      ) : zeigeReiter === "probe" ? (
        <FachPruefung
          fach={fach}
          blattZiel={blattOffen}
          zielTick={zielTick}
          onGeaendert={() => {
            setKopfStand((k) => k + 1);
            onGeaendert();
          }}
          onProbe={onProbe}
          version={version}
        />
      ) : zeigeReiter === "applets" ? (
        <div role="tabpanel" aria-label="Applets">
          <Applets fach={fach} applets={appletListe} onOeffne={(a) => setBuehne({ key: a.key, titel: a.titel })} />
        </div>
      ) : (
        <>
          {kapitel.length > 0 && (
            <div className="reiter" role="tablist" aria-label={t("Kapitel", "Chapters")} onKeyDown={onReiterTaste}>
              {kapitel.map((k) => (
                <button
                  key={k.schluessel}
                  role="tab"
                  data-reiter={k.schluessel}
                  className={ziehen.abwurf?.kapitel === k.schluessel && reiter !== k.schluessel ? "abwurf" : undefined}
                  aria-selected={reiter === k.schluessel}
                  tabIndex={reiter === k.schluessel ? 0 : -1}
                  onClick={() => waehle(k.schluessel)}
                >
                  {k.nr !== null && <span className="nr">{k.nr}</span>}
                  {k.titel}
                  <span className="anzahl">{k.themen.length}</span>
                </button>
              ))}
            </div>
          )}
          {aktuell ? (
            <div role="tabpanel" aria-label={aktuell.titel} className="kapitel">
              <h2 className="kapitel-titel">
                {aktuell.nr !== null && <span className="nr">{aktuell.nr}</span>}
                {bearbeiten && aktuell.nr !== null ? (
                  <Bearbeitfeld
                    name={t(`Name von Kapitel ${aktuell.nr}`, `Name of chapter ${aktuell.nr}`)}
                    wert={aktuell.themen.find((th) => th.kapitel_titel)?.kapitel_titel ?? ""}
                    platzhalter={t(`Kapitel ${aktuell.nr}`, `Chapter ${aktuell.nr}`)}
                    onSpeichern={async (neu) => {
                      await kapitelTitelSetzen(fach.id, aktuell.nr!, neu);
                      onGeaendert();
                    }}
                  />
                ) : (
                  aktuell.titel
                )}
                <span className="kapitel-stand klein gedaempft">
                  {mitStufen
                    ? t(`${aufA} von ${aktuell.themen.length} auf A`, `${aufA} of ${aktuell.themen.length} at A`)
                    : t(
                        `${aktuell.themen.length} ${aktuell.themen.length === 1 ? "Thema" : "Themen"}`,
                        `${aktuell.themen.length} ${aktuell.themen.length === 1 ? "topic" : "topics"}`,
                      )}
                </span>
                {bearbeiten ? (
                  <Hilfe
                    name={t("Themen ordnen", "Reorder topics")}
                    text={
                      sprache === "en" ? (
                        <>
                          Names save on blur or Enter. Drag a topic by its handle into place or onto a chapter tab.
                          Without a mouse: the arrows swap it with its neighbor, also with <kbd>Alt+↑</kbd> and{" "}
                          <kbd>Alt+↓</kbd>; the dropdown below moves it to another chapter. Numbers, progress, and
                          notes stay with the topic. Content is edited by the AI via MCP.
                        </>
                      ) : (
                        <>
                          Namen ändern sich beim Verlassen des Felds oder mit Enter. Zieh ein Thema am Griff an seinen Platz
                          oder auf einen Kapitel-Reiter. Ohne Maus: Die Pfeile tauschen es mit seinem Nachbarn, auch mit{" "}
                          <kbd>Alt+↑</kbd> und <kbd>Alt+↓</kbd>, die Auswahl darunter bringt es in ein anderes Kapitel.
                          Nummern, Fortschritt und Notizen bleiben beim Thema. Inhalte ändert die KI über den MCP.
                        </>
                      )
                    }
                  />
                ) : (
                  !mitAufgaben && (
                    <Hilfe
                      name={t("Themen", "Topics")}
                      text={t(
                        "Ein Klick auf ein Thema startet seinen Lernpfad. Übungs- und Altaufgaben erscheinen hier beim Thema, sobald sie im Vault sind.",
                        "Clicking a topic starts its learning path. Exercise and past-exam problems appear under the topic once they are in the vault.",
                      )}
                    />
                  )
                )}
              </h2>
              <ol
                className={
                  ziehen.abwurf?.kapitel === reiter && ziehen.abwurf.vor === null
                    ? "themen-liste abwurf-ende"
                    : "themen-liste"
                }
                ref={listeRef}
                onKeyDown={onListeTaste}
              >
                {aktuell.themen.map((thema, i) => {
                  const aufgaben = aufgabenVon.get(thema.id) ?? [];
                  const auf = offen.has(thema.id);
                  return (
                    <li
                      key={thema.id}
                      data-thema={thema.id}
                      className={[
                        "thema-zeile",
                        thema.id === markiert ? "bestaetigt markiert" : "",
                        thema.id === naechstes?.id ? "ist-naechstes" : "",
                        ziehen.zieht === thema.id ? "zieht" : "",
                        ziehen.abwurf?.kapitel === reiter && ziehen.abwurf.vor === thema.id ? "abwurf-vor" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <span className="nr">
                        {bearbeiten && (
                          // No tab stop: the arrows and the chapter choice are the way without a mouse.
                          <button
                            className="griff"
                            tabIndex={-1}
                            aria-hidden="true"
                            title={t("Ziehen, um das Thema zu verschieben", "Drag to reorder topic")}
                            disabled={tauscht}
                            {...ziehen.griff(thema.id)}
                          >
                            <SymbolBild name="griff" groesse={16} />
                          </button>
                        )}
                        {themaNummer(thema)}
                      </span>
                      <span className="thema-text">
                        {bearbeiten ? (
                          <>
                            <Bearbeitfeld
                              name={t(`Titel von ${themaNummer(thema)}`, `Title of ${themaNummer(thema)}`)}
                              wert={thema.titel}
                              onSpeichern={async (neu) => {
                                await titelSetzen("thema", thema.id, neu);
                                onGeaendert();
                              }}
                            />
                            <select
                              className="thema-kapitel"
                              aria-label={t(`Kapitel von ${thema.titel}`, `Chapter of ${thema.titel}`)}
                              value={aktuell.schluessel}
                              disabled={tauscht}
                              onChange={(e) => void bringe(thema.id, kapitelWahl(e.target.value), null)}
                            >
                              <KapitelOptionen kapitel={kapitel} />
                            </select>
                          </>
                        ) : (
                          <button
                            className="thema-titel lernpfad"
                            data-testid="thema-lernpfad"
                            title={t("Lernpfad starten", "Start learning path")}
                            onClick={() => onLernpfad(themaZiel(thema))}
                          >
                            {thema.titel}
                          </button>
                        )}
                        {mitStufen && <span className="klein gedaempft">{stufenWort(thema.stufe)}</span>}
                      </span>
                      {mitStufen ? <StufenMarke stufe={thema.stufe} /> : <span />}
                      {bearbeiten ? (
                        <span className="thema-knoepfe" role="group" aria-label={t(`Reihenfolge von ${thema.titel}`, `Order of ${thema.titel}`)}>
                          {([-1, 1] as const).map((richtung) => (
                            <button
                              key={richtung}
                              className="verschieben"
                              data-richtung={richtung}
                              aria-label={
                                richtung < 0
                                  ? t(`${thema.titel} nach oben`, `Move ${thema.titel} up`)
                                  : t(`${thema.titel} nach unten`, `Move ${thema.titel} down`)
                              }
                              title={richtung < 0 ? t("Nach oben (Alt+↑)", "Move up (Alt+↑)") : t("Nach unten (Alt+↓)", "Move down (Alt+↓)")}
                              disabled={tauscht || !aktuell.themen[i + richtung]}
                              onClick={() => void verschiebe(aktuell.themen, i, richtung)}
                            >
                              {richtung < 0 ? "↑" : "↓"}
                            </button>
                          ))}
                        </span>
                      ) : (
                        <span className="thema-knoepfe">
                          {applets.has(thema.id) && (
                            <button
                              className="applet-knopf"
                              title={t("Das Applet ohne Lektion öffnen", "Open applet without lesson")}
                              onClick={() => setBuehne({ key: applets.get(thema.id)!, titel: thema.titel })}
                            >
                              Applet
                            </button>
                          )}
                          {anschauenBei.has(thema.id) && (
                            <button
                              className="aufgaben-knopf"
                              data-testid="anschauen-knopf"
                              title={t("Tafeln und Applets zu diesem Thema", "Boards and applets for this topic")}
                              aria-expanded={anschauenVon === thema.id}
                              onClick={() => setAnschauenVon((n) => (n === thema.id ? null : thema.id))}
                            >
                              {t("Anschauen", "Explore")} <span className="anzahl">{anschauenBei.get(thema.id)!.length}</span>
                            </button>
                          )}
                          {mitAufgaben && (
                            <button
                              className="aufgaben-knopf"
                              aria-expanded={auf}
                              onClick={() => umschalten(thema.id)}
                              disabled={aufgaben.length === 0}
                            >
                              {t("Aufgaben", "Tasks")} <span className="anzahl">{aufgaben.length}</span>
                            </button>
                          )}
                          <button
                            className="notiz-knopf"
                            data-testid="notiz-knopf"
                            aria-expanded={notizVon === thema.id}
                            onClick={() => setNotizVon((n) => (n === thema.id ? null : thema.id))}
                          >
                            {t("Notiz", "Note")}
                          </button>
                          <button
                            className="einstufen-knopf"
                            data-testid="einstufen-knopf"
                            aria-expanded={einstufungVon === thema.id}
                            onClick={() => setEinstufungVon((n) => (n === thema.id ? null : thema.id))}
                          >
                            {t("Einstufen", "Rate")}
                          </button>
                        </span>
                      )}
                      {auf && !bearbeiten && (
                        <ul className="thema-aufgaben">
                          {aufgaben.map((l) => (
                            <li key={l.id}>
                              <button className="verweis" onClick={() => onLernpfad({ thema: thema.id, titel: l.titel, lektion: l.id })}>
                                {l.titel}
                              </button>
                              <span className="klein gedaempft">
                                {l.rolle === "altaufgabe" ? t("Altaufgabe", "Past exam") : t("Übung", "Exercise")}
                                {stand.get(l.id)?.warum && ` · ${stand.get(l.id)?.warum}`}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {anschauenVon === thema.id && !bearbeiten && <AnschauenListe eintraege={anschauenBei.get(thema.id) ?? []} />}
                      {notizVon === thema.id && <ThemaNotiz themaId={thema.id} titel={thema.titel} />}
                      {einstufungVon === thema.id && !bearbeiten && (
                        <ThemaEinstufung
                          themaId={thema.id}
                          titel={thema.titel}
                          // A premise's path belongs to another topic: the lesson knows which.
                          onLernpfad={(p) =>
                            onLernpfad({
                              thema: lektionen.find((l) => l.id === p.id)?.thema ?? thema.id,
                              titel: p.titel,
                              lektion: p.id,
                            })
                          }
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
              {bearbeiten && reihenFehler && (
                <p className="klein fehler" role="alert">
                  {reihenFehler}
                </p>
              )}
            </div>
          ) : zeigeReiter !== "stufen" || bearbeiten ? (
            <p className="gedaempft">{t("In diesem Fach gibt es noch keine Themen.", "There are no topics in this subject yet.")}</p>
          ) : null}
          {!bearbeiten && ohneThema.length > 0 && (
            <section className="anschauen-ohne" aria-label={t("Anschauen ohne Thema", "Explore without topic")}>
              <h3 className="etikett">{t("Anschauen · Ohne Thema", "Explore · No topic")}</h3>
              <AnschauenListe eintraege={ohneThema} />
            </section>
          )}
          {bearbeiten && (
            <ThemaNeu
              fachId={fach.id}
              kapitel={kapitel}
              vorgabe={aktuell?.schluessel ?? ""}
              onAngelegt={(k) => {
                setReiter(k === null ? "ohne" : String(k));
                onGeaendert();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

async function ladeOrdnerCortexe(): Promise<OrdnerCortex[]> {
  const vaults = await explorerApi.vaults().catch(() => []);
  const aktive = vaults.filter((v) => v.pfad);
  const gruppen = await Promise.all(
    aktive.map(async (v) => {
      const baum = await explorerApi.baum(v.id).catch(() => null);
      if (!baum) return [];
      return [...new Set(baum.cortex)].map((ordner) => ({
        id: `ordner-cortex:${v.id}:${ordner}`,
        vaultId: v.id,
        ordner,
        dateien: baum.dateien.filter((d) => d.da && (d.cortex === ordner || d.pfad.startsWith(`${ordner}/`))),
      }));
    }),
  );
  return gruppen.flat().sort((a, b) => a.ordner.localeCompare(b.ordner, appLocale()));
}

interface FaecherCacheEintrag {
  daten: Uebersicht;
  bewegt: Wirkung[];
  ordnerCortexe: OrdnerCortex[];
}

export function Faecher() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { vault } = useVault();
  const cacheKey = `faecher:${vault.root}`;
  const lektionenKey = `faecher-lektionen:${vault.root}`;
  const startCache = ansichtCache.lies<FaecherCacheEintrag>(cacheKey);
  const [daten, setDaten] = useState<Uebersicht | null>(() => startCache?.daten ?? null);
  const [ordnerCortexe, setOrdnerCortexe] = useState<OrdnerCortex[]>(() => startCache?.ordnerCortexe ?? []);
  const [bewegt, setBewegt] = useState<Wirkung[]>(() => startCache?.bewegt ?? []);
  const [fehler, setFehler] = useState<string | null>(null);
  const [probeZiel, setProbeZiel] = useState<ProbeZiel | null>(null);
  const [probeVersion, setProbeVersion] = useState(0);
  const [anlegen, setAnlegen] = useState<AnlegeArt | null>(null);
  const { fachZiel, leistenKlick, geheZu } = useNavigation();
  const [offen, setOffen] = useState<FachZiel | null>(fachZiel);
  const titelRef = useRef<HTMLHeadingElement>(null);
  const cortexRef = useRef<HTMLSelectElement>(null);
  const [stand, setStand] = useState(0);
  // The numbers follow what is learned beside the subject list, not only the next visit (PF1).
  useNachVerlauf(() => setStand((n) => n + 1));
  const [lektionen, setLektionen] = useState<readonly LektionKurz[]>(() => ansichtCache.lies<readonly LektionKurz[]>(lektionenKey) ?? []);
  const letzterVault = useRef(vault.root);

  useEffect(() => {
    let aktuell = true;
    // For "Applet" and the tasks of a topic; without the list the rest works as before.
    tauriLernApi.lektionen().then(
      (liste) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere(lektionenKey, liste);
        setLektionen((alt) => (alt === wert ? alt : wert));
      },
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [lektionenKey]);
  const ersterKlick = useRef(leistenKlick);

  useEffect(() => {
    if (fachZiel) setOffen(fachZiel);
  }, [fachZiel]);
  // "Fächer" in the sidebar while a subject is open leads back to the overview.
  useEffect(() => {
    if (leistenKlick !== ersterKlick.current) {
      setOffen(null);
      setAnlegen(null);
    }
  }, [leistenKlick]);

  useEffect(() => {
    const neu = () => setStand((n) => n + 1);
    window.addEventListener(DATEIEN_GEAENDERT, neu);
    return () => window.removeEventListener(DATEIEN_GEAENDERT, neu);
  }, []);

  useEffect(() => {
    let aktuell = true;
    const gecacht = ansichtCache.lies<FaecherCacheEintrag>(cacheKey);
    if (letzterVault.current !== vault.root) {
      letzterVault.current = vault.root;
      setDaten(gecacht?.daten ?? null);
      setBewegt(gecacht?.bewegt ?? []);
      setOrdnerCortexe(gecacht?.ordnerCortexe ?? []);
      setLektionen(ansichtCache.lies<readonly LektionKurz[]>(lektionenKey) ?? []);
    }
    setFehler(null);
    const hatStartDaten = gecacht !== undefined;
    Promise.all([
      faecherUebersicht(),
      wirkungen(WIRKUNG_TAGE).catch(() => []),
      ladeOrdnerCortexe().catch(() => []),
    ])
      .then(([u, w, o]) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere<FaecherCacheEintrag>(cacheKey, {
          daten: u,
          bewegt: w,
          ordnerCortexe: o,
        });
        setDaten((alt) => (alt === wert.daten ? alt : wert.daten));
        setBewegt((alt) => (alt === wert.bewegt ? alt : wert.bewegt));
        setOrdnerCortexe((alt) => (alt === wert.ordnerCortexe ? alt : wert.ordnerCortexe));
      })
      .catch((e) => {
        if (aktuell && !hatStartDaten) setFehler(String(e));
      });
    return () => {
      aktuell = false;
    };
  }, [vault.root, cacheKey, lektionenKey, stand]);

  const probe = probeZiel && (
    <Probepruefung
      ziel={probeZiel}
      onEnde={() => {
        setProbeZiel(null);
        setProbeVersion((v) => v + 1);
      }}
    />
  );

  if (fehler) {
    return (
      <section className="ansicht">
        <h1>Cortex</h1>
        <p className="fehler">{t(`Die Fächer konnten nicht gelesen werden: ${fehler}`, `Could not load subjects: ${fehler}`)}</p>
        <button type="button" onClick={() => setStand((n) => n + 1)}>
          {t("Erneut versuchen", "Try again")}
        </button>
      </section>
    );
  }
  if (!daten) {
    return (
      <section className="ansicht">
        <h1>Cortex</h1>
        <p className="gedaempft">{t("Fächer werden gelesen …", "Loading subjects …")}</p>
      </section>
    );
  }

  if (anlegen) {
    return (
      <section className="ansicht faecher cortex-seite">
        <SteckbriefAssistent
          api={explorerApi}
          startArt={anlegen === "pruefung" ? "fach" : "projekt"}
          ordnerOptionen={ordnerCortexe.map((c) => ({ vaultId: c.vaultId, ordner: c.ordner }))}
          onSchliessen={() => setAnlegen(null)}
          onFertig={({ fachId, ordner }) => {
            setAnlegen(null);
            if (fachId) setOffen({ fach: fachId });
            else if (ordner) {
              const passend = ordnerCortexe.find((c) => c.ordner === ordner);
              if (passend) setOffen({ fach: passend.id });
            }
            setStand((n) => n + 1);
          }}
          onDirektStart={(ziel, cortexName, hilfsmittel, hilfsmittelText) => {
            setAnlegen(null);
            if (ziel === "lektion") {
              lektionFenster.oeffne({ cortex: cortexName });
            } else if (ziel === "uebung") {
              lektionFenster.oeffne({ uebung: true, cortex: cortexName });
            } else {
              window.dispatchEvent(
                new CustomEvent("brainfog:probepruefung-starten", {
                  detail: { cortex: cortexName, hilfsmittel, hilfsmittelText },
                }),
              );
            }
            geheZu("tutor");
          }}
        />
      </section>
    );
  }

  const bekannteNamen = new Set<string>();
  const zugeordneteOrdner = new Set<string>();
  for (const f of daten.faecher) {
    bekannteNamen.add(f.titel.trim().toLowerCase());
    if (f.kurz) bekannteNamen.add(f.kurz.trim().toLowerCase());
    bekannteNamen.add(f.id.trim().toLowerCase());
    const treffer = findePassendenOrdner(f, ordnerCortexe);
    if (treffer) zugeordneteOrdner.add(treffer.id);
  }
  const extraCortexe = ordnerCortexe.filter(
    (c) => !bekannteNamen.has(c.ordner.trim().toLowerCase()) && !zugeordneteOrdner.has(c.id),
  );

  const offenNorm = offen?.fach.trim().toLowerCase() ?? "";
  const index = offen
    ? daten.faecher.findIndex(
        (f) =>
          f.id === offen.fach ||
          f.id.trim().toLowerCase() === offenNorm ||
          f.titel.trim().toLowerCase() === offenNorm ||
          (f.kurz ? f.kurz.trim().toLowerCase() === offenNorm : false),
      )
    : -1;
  const offenOrdner =
    offen && index < 0
      ? (extraCortexe.find((c) => c.id === offen.fach || c.ordner.trim().toLowerCase() === offenNorm) ??
        ordnerCortexe.find((c) => c.id === offen.fach || c.ordner.trim().toLowerCase() === offenNorm) ??
        null)
      : null;
  const gewaehltId = index >= 0 ? daten.faecher[index].id : offenOrdner ? offenOrdner.id : "";
  const cortexWahl = (reiter?: FachReiter) => (
    <select
      ref={cortexRef}
      aria-label={t("Cortex wählen", "Choose Cortex")}
      value={gewaehltId}
      onChange={(e) => {
        const fokussiert = document.activeElement === e.currentTarget;
        setOffen({ fach: e.target.value, reiter });
        if (fokussiert) requestAnimationFrame(() => cortexRef.current?.focus());
      }}
    >
      {!gewaehltId && <option value="" disabled>{t("Cortex wählen", "Choose Cortex")}</option>}
      {daten.faecher.map((f) => <option key={f.id} value={f.id}>{f.titel}</option>)}
      {extraCortexe.map((c) => <option key={c.id} value={c.id}>{c.ordner}</option>)}
    </select>
  );
  if (offenOrdner) {
    const ordnerLektionen: CortexLektionRef[] = lektionen
      .filter((l) => (!l.rolle || !AUFGABEN_ROLLEN.has(l.rolle)) && passtCortexName(l.fach, [offenOrdner.ordner]))
      .map((l) => ({
        id: l.id,
        titel: l.titel,
        themaId: l.thema,
        status: l.abgeschlossen ? "erledigt" : "bereit",
        erledigt: l.abgeschlossen,
      }));
    return (
      <CortexDetailAnsicht
        key={offenOrdner.id}
        cortex={offenOrdner}
        startSchritt={offen?.steckbriefSchritt}
        lektionen={ordnerLektionen.length > 0 ? ordnerLektionen : undefined}
        onZurueck={() => {
          setOffen(null);
          requestAnimationFrame(() => titelRef.current?.focus());
        }}
        cortexWahl={() => cortexWahl()}
        onGeaendert={() => setStand((n) => n + 1)}
      />
    );
  }
  if (offen && index >= 0) {
    const zielFach = daten.faecher[index];
    const passenderOrdner = findePassendenOrdner(zielFach, ordnerCortexe);
    if (offen.steckbriefSchritt) {
      return (
        <section className="ansicht faecher cortex-seite">
          <SteckbriefAssistent
            api={explorerApi}
            vault={passenderOrdner?.vaultId}
            ordner={passenderOrdner?.ordner}
            fachId={zielFach.id}
            startName={zielFach.titel}
            startArt={zielFach.gebiet ? "projekt" : "fach"}
            startSchritt={offen.steckbriefSchritt}
            onSchliessen={() => setOffen({ fach: zielFach.id })}
            onFertig={() => {
              setOffen({ fach: zielFach.id });
              setStand((n) => n + 1);
            }}
          />
        </section>
      );
    }
    return (
      <>
        <FachAnsicht
          key={`${offen.fach}-${offen.kapitel ?? ""}-${offen.thema ?? ""}-${offen.reiter ?? ""}`}
          fach={zielFach}
          index={index}
          start={offen}
          onZurueck={() => {
            setOffen(null);
            requestAnimationFrame(() => titelRef.current?.focus());
          }}
          onLernpfad={(ziel) =>
            void oeffneLektionEinstieg({
              titel: ziel.titel,
              cortex: zielFach.titel,
              thema: ziel.thema,
              lektion: ziel.lektion,
              geheZu,
            })
          }
          onProbe={setProbeZiel}
          version={probeVersion}
          onGeaendert={() => setStand((n) => n + 1)}
          lektionen={lektionen}
          ruht={probeZiel !== null}
          cortexWahl={cortexWahl}
          dateiVault={passenderOrdner?.vaultId}
          cortexOrdner={passenderOrdner?.ordner}
          ordnerCortex={passenderOrdner ?? undefined}
        />
        {probe}
      </>
    );
  }

  const fachTitel = (id: string) => daten.faecher.find((f) => f.id === id)?.titel;
  const uni = daten.faecher.filter((f) => !f.gebiet);
  const gebiete = daten.faecher.filter((f) => f.gebiet);
  const gesamtAnzahl = daten.faecher.length + extraCortexe.length;
  const zeilen = (faecher: FachZeile[], extra: readonly OrdnerCortex[] = []) => (
    <CortexUebersicht
      faecher={faecher}
      alle={daten.faecher}
      ordnerCortexe={extra}
      cacheSchluessel={vault.root}
      onOeffne={setOffen}
      onGeaendert={() => setStand((n) => n + 1)}
    />
  );

  return (
    <section className="ansicht faecher">
      <header className="ansicht-kopf">
        <h1 ref={titelRef} tabIndex={-1}>
          Cortex
        </h1>
        <div className="faecher-neu">
          {gesamtAnzahl > 0 && cortexWahl()}
          {/* P1 (0.8.56): the plan wizard, the same one Home opens. */}
          <PlanWizardKnopf onGeschlossen={() => setStand((n) => n + 1)} />
          <button
            type="button"
            data-testid="neue-pruefung"
            aria-label={t("Neuen Cortex (Prüfung) anlegen", "Add new Cortex (exam)")}
            title={t("Neuen Cortex mit 5-Schritt-Steckbrief anlegen", "Create new Cortex with 5-step wizard")}
            onClick={() => setAnlegen("pruefung")}
          >
            {t("+ Neuer Cortex", "+ New Cortex")}
          </button>
          <button
            type="button"
            data-testid="neues-gebiet"
            aria-label={t("Neuen Bereich anlegen", "Add new area")}
            title={t("Neuen Bereich ohne Prüfung anlegen", "Add new area without exam")}
            onClick={() => setAnlegen("gebiet")}
          >
            {t("+ Bereich", "+ Area")}
          </button>
        </div>
      </header>

      {gesamtAnzahl === 0 ? (
        <p className="gedaempft">
          {t("Noch keine Fächer im Vault. Ein Fach ist ein Ordner unter ", "No subjects in the vault yet. A subject is a folder under ")}
          <span className="mono">faecher/</span>
          {t(" mit einer Datei ", " with a ")}
          <span className="mono">fach.md</span>
          {t(".", " file.")}
        </p>
      ) : (
        (uni.length > 0 || extraCortexe.length > 0) && zeilen(uni, extraCortexe)
      )}

      {gebiete.length > 0 && (
        <section className="gebiete-block" aria-labelledby="gebiete-titel" data-testid="gebiete">
          <h2 id="gebiete-titel">
            <Hilfe name={t("Bereiche", "Areas")} text={t("Ohne Prüfung, einfach weil es dich interessiert. Die Uni geht vor.", "Without an exam, just because it interests you. University comes first.")}>
              {t("Bereiche", "Areas")}
            </Hilfe>
          </h2>
          {zeilen(gebiete)}
        </section>
      )}

      {bewegt.length > 0 && (
        <section className="bewegt-block" aria-labelledby="bewegt-titel">
          <h2 id="bewegt-titel">{t("Was sich bewegt hat", "Recent progress")}</h2>
          <ul className="bewegt">
            {bewegt.map((w) => (
              <li key={`${w.t}-${w.thema}-${w.nach}`}>
                {wirkungSatz(w.titel, w.nach)}
                {fachTitel(w.fach) && <span className="gedaempft">, {fachTitel(w.fach)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {daten.kaputt.length > 0 && (
        <details className="gedaempft kaputt">
          <summary>
            {daten.kaputt.length === 1
              ? t("Eine Datei konnte nicht gelesen werden.", "One file could not be read.")
              : t(`${daten.kaputt.length} Dateien konnten nicht gelesen werden.`, `${daten.kaputt.length} files could not be read.`)}
          </summary>
          <ul>
            {daten.kaputt.map((k) => (
              <li key={k.pfad} className="mono">
                {k.pfad}
              </li>
            ))}
          </ul>
        </details>
      )}
      {probe}
    </section>
  );
}
