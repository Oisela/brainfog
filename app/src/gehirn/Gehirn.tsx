import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { ChronikEintrag } from "../../../typen/ChronikEintrag";
import type { ChronikZiel } from "../../../typen/ChronikZiel";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import { gehirnAnsicht, gehirnChronik, gehirnThemaAendern, tutorBrainUebersicht, type TutorBrainUebersicht } from "../api";
import { naechsterIndex, themaNummer } from "../ansichten/faecher-darstellung";
import { Hilfe } from "../design/Hilfe";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { hashFuer } from "../einstellungen/seiten";
import { lies, schreib } from "../einstellungen/speicher";
import { ansichtCache } from "../layout/ansichtCache";
import { useNavigation, useNotizNavigation } from "../layout/navigation";
import { useVault } from "../vault";
import { abschlussBus } from "./abschlussBus";
import { Chronik } from "./Chronik";
import {
  BEHERRSCHUNG,
  ortVon,
  STUFEN,
  themaSterneVon,
  themenWahlFuer,
  umfeldVon,
  zaehle,
} from "./darstellung";
import { GehirnDetails } from "./GehirnDetails";
import { GehirnGraph } from "./GehirnGraph";
import {
  berechneGraphStatistik,
  filtereGraphKnoten,
  type KoennenFilter,
  type VernetzungFilter,
} from "./graphFilter";
import { ALLE, OHNE_FACH, rechneLayout } from "./layout";
import { waehleNeugierKnoten } from "./neugier";
import { NeugierLeiste } from "./NeugierLeiste";
import { useSprung } from "./sprung";
import { Sternbild } from "./Sternbild";
import { OhneThemaTafel } from "./SternbildTafel";
import { GehirnVisualTab, istGehirnLeer } from "./werkstatt/GehirnVisualTab";
import "./werkstatt/cortex-werkstatt.css";
import "./gehirn.css";

const FACH_KEY = "lern.gehirn.fach";
const REITER_KEY = "lern.gehirn.reiter";

type Reiter = "3d" | "liste" | "zuletzt" | "sternbild";

const REITER: readonly { id: Reiter; de: string; en: string }[] = [
  { id: "3d", de: "3D-Gehirn", en: "3D Brain" },
  { id: "liste", de: "Liste", en: "List" },
  { id: "zuletzt", de: "Was ist passiert", en: "Activity" },
  { id: "sternbild", de: "Sternbild", en: "Constellation" },
];

const BEHERRSCHUNG_EN: Record<(typeof STUFEN)[number], string> = {
  neu: "New",
  gesehen: "Seen",
  mit_hilfe: "Guided",
  allein: "Solo",
};

function gemerkterReiter(): Reiter {
  return REITER.find((r) => r.id === lies(REITER_KEY))?.id ?? "3d";
}

interface FachWahl {
  id: string;
  name: string;
}

/** Only subjects that have nodes or topics: an empty one would show an empty graph. */
function fachWahl(a: GehirnAnsicht, sprache: AppSprache): FachWahl[] {
  const da = new Set(a.knoten.map((k) => k.fach ?? OHNE_FACH));
  const liste = a.faecher.filter((f) => da.has(f.id) || f.themen.length > 0).map((f) => ({ id: f.id, name: f.kurz ?? f.titel }));
  return da.has(OHNE_FACH) ? [...liste, { id: OHNE_FACH, name: uebersetze(sprache, "Ohne Fach", "No subject") }] : liste;
}

interface ThemaWahl {
  id: string;
  name: string;
}

/** The topics that have statements, in the order of the overview. */
function themaWahl(a: GehirnAnsicht, fach: string): ThemaWahl[] {
  const da = new Set(a.knoten.map((k) => k.thema));
  const mehrere = fach === ALLE && a.faecher.length > 1;
  return a.faecher
    .filter((f) => fach === ALLE || f.id === fach)
    .flatMap((f) =>
      f.themen
        .filter((t) => da.has(t.id))
        .map((t) => {
          const name = `${themaNummer(t)} ${t.titel}`.trim();
          return { id: t.id, name: mehrere ? `${f.kurz ?? f.titel} · ${name}` : name };
        }),
    );
}

/**
 * "Gehirn": 3D volume brain (`GehirnVisualTab`), graph list, chronicle and constellation backed 100% by real
 * vault data (`gehirnAnsicht`, `tutorBrainUebersicht`, `gehirnChronik`, `abschlussBus`) and direct
 * node navigation (`knotenZiel`).
 */
export function Gehirn() {
  const [sprache] = useAppSprache();
  const { vault } = useVault();
  const cacheKey = `gehirn:${vault.id}:${vault.root}`;
  const brainCacheKey = `gehirn-brain:${vault.id}:${vault.root}`;
  const chronikCacheKey = `gehirn-chronik:${vault.root}`;
  const { lernpfad, geheZu, knotenZiel, oeffneFach } = useNavigation();
  const { oeffneNotiz } = useNotizNavigation();
  const { springe, fehler: sprungFehler, setFehler: setSprungFehler } = useSprung();
  const [daten, setDaten] = useState<GehirnAnsicht | null>(() => ansichtCache.lies<GehirnAnsicht>(cacheKey) ?? null);
  const [brainDaten, setBrainDaten] = useState<TutorBrainUebersicht | null>(
    () => ansichtCache.lies<TutorBrainUebersicht>(brainCacheKey) ?? null,
  );
  const [chronikDaten, setChronikDaten] = useState<ChronikEintrag[]>(
    () => ansichtCache.lies<ChronikEintrag[]>(chronikCacheKey) ?? [],
  );
  const echteAbschluesse = useSyncExternalStore(abschlussBus.abonniere, abschlussBus.liste, abschlussBus.liste);
  const [fehler, setFehler] = useState<string | null>(null);
  const [gemerkt, setGemerkt] = useState(() => lies(FACH_KEY) ?? ALLE);
  const [thema, setThema] = useState(ALLE);
  const [vernetzung, setVernetzung] = useState<VernetzungFilter>("alle");
  const [koennenFilter, setKoennenFilter] = useState<KoennenFilter>("alle");
  const [reiter, setReiter] = useState<Reiter>(gemerkterReiter);
  const [auswahl, setAuswahl] = useState<string | null>(null);
  /** Full node drawer (`GehirnDetails`) opened over 3D-Gehirn when requested or via `knotenZiel`. */
  const [alles, setAlles] = useState(false);
  const [ohneThemaOffen, setOhneThemaOffen] = useState(false);
  const [filterOffen, setFilterOffen] = useState(false);
  const [themaFehler, setThemaFehler] = useState<string | null>(null);
  const [verlauf, setVerlauf] = useState<string[]>([]);
  const [besuchtIds, setBesuchtIds] = useState<string[]>([]);
  const [neugierSchritt, setNeugierSchritt] = useState(0);
  const flaeche = useRef<HTMLDivElement>(null);
  const filterWrap = useRef<HTMLDivElement>(null);
  const reiterLeiste = useRef<HTMLDivElement>(null);
  const reiterPerTaste = useRef(false);
  const letzterKey = useRef(cacheKey);
  const verbrauchtRef = useRef<string | null>(null);

  const ladeBrain = useCallback(() => {
    void tutorBrainUebersicht()
      .then((b) => {
        const { wert } = ansichtCache.speichere(brainCacheKey, b);
        setBrainDaten((alt) => (alt === wert ? alt : wert));
      })
      .catch(() => {});
  }, [brainCacheKey]);

  useEffect(() => {
    if (!filterOffen) return;
    const zu = (e: PointerEvent) => {
      if (!filterWrap.current?.contains(e.target as Node)) setFilterOffen(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      // The tab "Was ist passiert" has no filter: an open one must not take the key unseen.
      if (!filterWrap.current) return;
      e.preventDefault();
      e.stopPropagation();
      setFilterOffen(false);
      // Hiding a focused field drops the focus to <body>, where onTaste would miss the next Esc.
      filterWrap.current.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", zu, true);
    // Capture: React's handlers sit below document and would close the selection first.
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", zu, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [filterOffen]);

  // List and Sternbild take the focus when they open: whoever walks the tabs with the arrows stays on them.
  useEffect(() => {
    if (!reiterPerTaste.current) return;
    reiterPerTaste.current = false;
    reiterLeiste.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [reiter]);

  useEffect(() => {
    let aktuell = true;
    const gecacht = ansichtCache.lies<GehirnAnsicht>(cacheKey) ?? null;
    const gecachtBrain = ansichtCache.lies<TutorBrainUebersicht>(brainCacheKey) ?? null;
    const gecachtChronik = ansichtCache.lies<ChronikEintrag[]>(chronikCacheKey) ?? [];
    if (letzterKey.current !== cacheKey) {
      letzterKey.current = cacheKey;
      setDaten(gecacht);
      setBrainDaten(gecachtBrain);
      setChronikDaten(gecachtChronik);
      setAuswahl(null);
      setOhneThemaOffen(false);
      setThemaFehler(null);
      setVernetzung("alle");
      setKoennenFilter("alle");
      setVerlauf([]);
      setBesuchtIds([]);
      setNeugierSchritt(0);
    }
    setFehler(null);
    const hatStartDaten = gecacht !== null;
    gehirnAnsicht().then(
      (a) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere(cacheKey, a);
        setDaten((alt) => (alt === wert ? alt : wert));
      },
      (e) => {
        if (aktuell && !hatStartDaten) setFehler(String(e));
      },
    );
    tutorBrainUebersicht().then(
      (b) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere(brainCacheKey, b);
        setBrainDaten((alt) => (alt === wert ? alt : wert));
      },
      () => {},
    );
    gehirnChronik().then(
      (l) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere(chronikCacheKey, l);
        setChronikDaten((alt) => (alt === wert ? alt : wert));
      },
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [cacheKey, brainCacheKey, chronikCacheKey]);

  // Opened for one node (a link in a note): no filter may hide it, and exercises live in the list.
  // Consume each knotenZiel once so background refreshes of `daten` do not jump back or reopen details.
  useEffect(() => {
    if (!knotenZiel) {
      verbrauchtRef.current = null;
      return;
    }
    if (verbrauchtRef.current === knotenZiel) return;
    verbrauchtRef.current = null;
    const k = daten?.knoten.find((k) => k.id.toUpperCase() === knotenZiel.toUpperCase());
    if (!k) return;
    verbrauchtRef.current = knotenZiel;
    zeigeKnoten(k, true);
  }, [daten, knotenZiel]);

  function zeigeKnoten(k: GehirnKnoten, zeigeDetails = false) {
    setGemerkt((g) => (g === ALLE || g === (k.fach ?? OHNE_FACH) ? g : ALLE));
    setThema(ALLE);
    setVernetzung("alle");
    setKoennenFilter("alle");
    setReiter((r) => (!k.wissen ? "liste" : r === "zuletzt" ? "3d" : r));
    waehle(k.id);
    if (zeigeDetails) setAlles(true);
  }

  function springeZuNeugier(id: string) {
    const k = alle.get(id);
    if (!k) return;
    zeigeKnoten(k, true);
    setVerlauf((alt) => [...alt.filter((x) => x !== k.id), k.id].slice(-6));
    setBesuchtIds((alt) => (alt.includes(k.id) ? alt : [...alt, k.id]));
  }

  function ueberraschMich() {
    if (!daten) return;
    const ziel = waehleNeugierKnoten(daten.knoten, daten.kanten, besuchtIds, auswahl, neugierSchritt);
    if (!ziel) return;
    const alleAndereBesucht = daten.knoten.every((k) => k.id === auswahl || besuchtIds.includes(k.id));
    if (alleAndereBesucht) setBesuchtIds(auswahl ? [auswahl, ziel.id] : [ziel.id]);
    else setBesuchtIds((alt) => (alt.includes(ziel.id) ? alt : [...alt, ziel.id]));
    setNeugierSchritt((n) => n + 1);
    zeigeKnoten(ziel, true);
    setVerlauf((alt) => [...alt.filter((x) => x !== ziel.id), ziel.id].slice(-6));
  }

  const faecher = useMemo(() => (daten ? fachWahl(daten, sprache) : []), [daten, sprache]);
  // A subject remembered from another vault, or one without nodes by now, filters nothing.
  const fach = faecher.some((f) => f.id === gemerkt) ? gemerkt : ALLE;
  const themen = useMemo(() => (daten ? themaWahl(daten, fach) : []), [daten, fach]);
  // A topic of another subject, or one without statements by now, filters nothing.
  const themaFilter = themen.some((t) => t.id === thema) ? thema : ALLE;
  const knotenImBereich = useMemo(() => {
    if (!daten) return [];
    return daten.knoten.filter((k) => {
      const fMatch = fach === ALLE || (k.fach ?? OHNE_FACH) === fach;
      const tMatch = themaFilter === ALLE || k.thema === themaFilter;
      return fMatch && tMatch;
    });
  }, [daten, fach, themaFilter]);
  const graphStat = useMemo(
    () => berechneGraphStatistik(knotenImBereich, daten?.kanten ?? []),
    [knotenImBereich, daten],
  );
  const layout = useMemo(() => {
    if (!daten || reiter !== "liste") return null;
    const nachThema = daten.knoten.filter((k) => themaFilter === ALLE || k.thema === themaFilter);
    const knoten = filtereGraphKnoten(nachThema, daten.kanten, vernetzung, koennenFilter);
    return rechneLayout({ ...daten, knoten }, fach);
  }, [daten, fach, themaFilter, vernetzung, koennenFilter, reiter]);
  const alle = useMemo(() => new Map(daten?.knoten.map((k) => [k.id, k])), [daten]);
  const sichtbar = useMemo(
    () => (reiter === "liste" && layout ? (daten?.knoten.filter((k) => layout.punkte.has(k.id)) ?? []) : []),
    [daten, layout, reiter],
  );
  const zahlen = useMemo(() => zaehle(sichtbar), [sichtbar]);
  const themenStand = useMemo(() => new Map(daten?.themen.map((t) => [t.thema, t])), [daten]);
  const datenFuer3d = useMemo<GehirnAnsicht | null>(() => {
    if (!daten) return null;
    if (fach === ALLE && themaFilter === ALLE && vernetzung === "alle" && koennenFilter === "alle") return daten;
    const knoten = filtereGraphKnoten(knotenImBereich, daten.kanten, vernetzung, koennenFilter);
    const knotenIds = new Set(knoten.map((k) => k.id));
    const faecher = daten.faecher
      .filter((f) => fach === ALLE || f.id === fach)
      .map((f) => (themaFilter === ALLE ? f : { ...f, themen: f.themen.filter((t) => t.id === themaFilter) }));
    const themaIds = new Set(faecher.flatMap((f) => f.themen.map((t) => t.id)));
    return {
      ...daten,
      faecher,
      knoten,
      kanten: daten.kanten.filter((l) => knotenIds.has(l.von) && knotenIds.has(l.nach)),
      themen: daten.themen.filter((t) => themaIds.has(t.thema)),
      eintraege: daten.eintraege.filter((e) => (fach === ALLE || e.fach === fach) && (themaFilter === ALLE || e.thema === themaFilter)),
    };
  }, [daten, fach, themaFilter, knotenImBereich, vernetzung, koennenFilter]);
  const sterne = useMemo(() => {
    if (!datenFuer3d || reiter !== "sternbild") return [];
    const aussagen = datenFuer3d.knoten.filter((k) => k.wissen);
    if (vernetzung !== "alle" || koennenFilter !== "alle") return aussagen;
    const belegt = new Set(aussagen.flatMap((k) => k.thema ?? []));
    return [...aussagen, ...themaSterneVon(datenFuer3d, ALLE, ALLE, belegt, ALLE)];
  }, [datenFuer3d, reiter, vernetzung, koennenFilter]);
  const wahlFuer = useMemo(() => (f: string | null) => (daten ? themenWahlFuer(daten, f) : []), [daten]);
  const ohneThema = useMemo(() => daten?.eintraege.filter((e) => !e.thema) ?? [], [daten]);
  const gewaehlt = auswahl ? (alle.get(auswahl) ?? null) : null;
  const gewaehltThemaStand = gewaehlt?.thema ? (themenStand.get(gewaehlt.thema) ?? null) : null;
  const gewaehltEintraege = useMemo(
    () => (gewaehlt?.thema ? (daten?.eintraege.filter((e) => e.thema === gewaehlt.thema) ?? []) : []),
    [daten, gewaehlt],
  );
  const umfeld = useMemo(() => (gewaehlt ? umfeldVon(gewaehlt) : null), [gewaehlt]);
  const verbindungen = useMemo(
    () => (auswahl ? (daten?.kanten.filter((l) => l.von === auswahl || l.nach === auswahl) ?? []) : []),
    [daten, auswahl],
  );

  function waehle(id: string | null) {
    setSprungFehler(null);
    setThemaFehler(null);
    setAlles(false);
    if (id) setOhneThemaOffen(false);
    setAuswahl(id);
  }

  /** A link in the panel may name a node that the filter hides, or an exercise, which is no star. */
  function waehleStern(id: string | null) {
    const k = id && !sterne.some((s) => s.id === id) ? alle.get(id) : null;
    if (k) zeigeKnoten(k);
    else waehle(id);
  }

  async function aendereThema(plan: string, neuesThema: string | null) {
    setThemaFehler(null);
    try {
      await gehirnThemaAendern(plan, neuesThema);
      const neu = await gehirnAnsicht();
      ansichtCache.speichere(cacheKey, neu);
      setDaten(neu);
      if (neu.eintraege.every((e) => e.thema !== null)) setOhneThemaOffen(false);
    } catch (e) {
      setThemaFehler(String(e));
    }
  }

  /** The panel goes away with the focus in it: the keyboard returns to the graph. */
  function schliesse() {
    waehle(null);
    flaeche.current?.focus({ preventScroll: true });
  }

  function waehleFach(id: string) {
    setGemerkt(id);
    setThema(ALLE);
    schreib(FACH_KEY, id);
    const k = auswahl ? alle.get(auswahl) : null;
    // Without a node it is the star of a topic, which only the constellation knows.
    if (auswahl && id !== ALLE && (!k || (k.fach ?? OHNE_FACH) !== id)) waehle(null);
  }

  function waehleThema(id: string) {
    setThema(id);
    const k = auswahl ? alle.get(auswahl) : null;
    if (auswahl && id !== ALLE && k?.thema !== id) waehle(null);
  }

  function pruefeAuswahlNachSecondBrainFilter(neuVernetzung: VernetzungFilter, neuKoennen: KoennenFilter) {
    if (!auswahl || !daten) return;
    const aktiv = neuVernetzung !== "alle" || neuKoennen !== "alle";
    const k = alle.get(auswahl);
    if (!k) {
      if (aktiv) waehle(null);
      return;
    }
    if (filtereGraphKnoten([k], daten.kanten, neuVernetzung, neuKoennen).length === 0) waehle(null);
  }

  function waehleVernetzung(neu: VernetzungFilter) {
    setVernetzung(neu);
    pruefeAuswahlNachSecondBrainFilter(neu, koennenFilter);
  }

  function waehleKoennen(neu: KoennenFilter) {
    setKoennenFilter(neu);
    pruefeAuswahlNachSecondBrainFilter(vernetzung, neu);
  }

  function waehleReiter(r: Reiter) {
    setReiter(r);
    schreib(REITER_KEY, r);
    setAlles(false);
    if (auswahl && (!gewaehlt || ((r === "3d" || r === "sternbild") && !gewaehlt.wissen))) waehle(null);
  }

  function onReiterTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const neu = REITER[naechsterIndex(REITER.findIndex((r) => r.id === reiter), e.key === "ArrowLeft" ? -1 : 1, REITER.length)].id;
    if (neu === reiter) return;
    reiterPerTaste.current = true;
    waehleReiter(neu);
  }

  /** A click in "Was ist passiert" or the 3D inspector: leads to the real vault destination. */
  function folge(z: ChronikZiel) {
    if (z.art === "knoten") {
      const k = alle.get(z.id);
      if (k) zeigeKnoten(k, true);
    } else if (z.art === "lektion") lernpfad({ thema: z.thema ?? "", titel: z.titel, lektion: z.lektion });
    else if (z.art === "notiz") oeffneNotiz(z.id);
    else if (z.art === "fach") {
      oeffneFach({ fach: z.fach, thema: z.thema ?? undefined, reiter: z.probe ? "probe" : undefined });
    } else if (z.art === "karten") geheZu("wiederholen");
    else if (z.art === "tutor") geheZu("tutor");
    else if (z.art === "eingang") geheZu("eingang");
  }

  function onTaste(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Escape" && auswahl) {
      // Taken here, or the shell would also end the focus mode.
      e.preventDefault();
      e.stopPropagation();
      schliesse();
    }
  }

  const titel = uebersetze(sprache, "Gehirn", "Brain");
  const feeds = (
    <button type="button" className="gehirn-feeds" onClick={() => geheZu("rss")}>
      {uebersetze(sprache, "Feeds lesen", "Read feeds")}
    </button>
  );

  if (fehler) {
    return (
      <section className="ansicht">
        <header className="ansicht-kopf">
          <h1>{titel}</h1>
        </header>
        <p className="fehler" role="alert">
          {fehler}
        </p>
      </section>
    );
  }
  if (!daten || (reiter === "liste" && !layout)) {
    return (
      <section className="ansicht">
        <header className="ansicht-kopf">
          <h1>{titel}</h1>
        </header>
        <p className="gedaempft" role="status">
          {uebersetze(sprache, "Gehirn wird geladen …", "Loading Brain …")}
        </p>
      </section>
    );
  }
  if (istGehirnLeer(daten, brainDaten, chronikDaten, echteAbschluesse)) {
    return (
      <section className="ansicht" data-testid="gehirn-leer">
        <header className="ansicht-kopf">
          <h1>{titel}</h1>
          {feeds}
        </header>
        <div className="karte stapel gehirn-leer-karte">
          <p>
            {uebersetze(
              sprache,
              "Hier wächst dein Wissensgraph, sobald es Knoten gibt.",
              "Your knowledge graph grows here as soon as there are nodes.",
            )}
          </p>
          <p className="klein gedaempft">
            {uebersetze(
              sprache,
              "Dieser Vault hat noch keine Inhalte. Lege ein Fach an oder starte eine Lektion — Knoten, Lernregeln und Sitzungen erscheinen dann automatisch hier.",
              "This vault has no content yet. Create a subject or start a lesson — nodes, learning rules, and sessions will appear here automatically.",
            )}
          </p>
        </div>
      </section>
    );
  }

  const hatSecondBrainFilter = vernetzung !== "alle" || koennenFilter !== "alle";
  const aktiverFilter =
    fach !== ALLE
      ? faecher.find((f) => f.id === fach)?.name ?? null
      : themaFilter !== ALLE
        ? themen.find((t) => t.id === themaFilter)?.name ?? null
        : null;
  const hatFilter = fach !== ALLE || themaFilter !== ALLE || hatSecondBrainFilter;

  return (
    <section className="gehirn" onKeyDown={onTaste}>
      <header className="gehirn-kopf">
        <div className="gehirn-kopf-links">
          <h1 className="gehirn-titel">{titel}</h1>
          <div
            className="reiter gehirn-reiter"
            role="tablist"
            aria-label={uebersetze(sprache, "Darstellung", "View")}
            ref={reiterLeiste}
            onKeyDown={onReiterTaste}
          >
            {REITER.map((r) => (
              <button
                key={r.id}
                role="tab"
                aria-selected={reiter === r.id}
                tabIndex={reiter === r.id ? 0 : -1}
                onClick={() => waehleReiter(r.id)}
              >
                {uebersetze(sprache, r.de, r.en)}
              </button>
            ))}
          </div>
        </div>

        <div className="gehirn-kopf-rechts">
          {feeds}
          {ohneThema.length > 0 && (
            <button
              type="button"
              className="gehirn-ohne-thema"
              aria-pressed={ohneThemaOffen}
              data-testid="gehirn-ohne-thema"
              onClick={() => {
                setAuswahl(null);
                setOhneThemaOffen((o) => !o);
              }}
            >
              {uebersetze(sprache, "Ohne Thema", "No topic")} ({ohneThema.length})
            </button>
          )}

          {reiter !== "zuletzt" && (
            <div className="gehirn-filter-anker" ref={filterWrap}>
              <button
                type="button"
                className={`gehirn-filter-knopf${hatFilter ? " aktiv" : ""}`}
                aria-expanded={filterOffen}
                aria-haspopup="dialog"
                data-testid="gehirn-filter-knopf"
                onClick={() => setFilterOffen((o) => !o)}
              >
                <span className="gehirn-filter-icon" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{uebersetze(sprache, "Filter", "Filter")}</span>
                {aktiverFilter && <span className="gehirn-filter-marke">{aktiverFilter}</span>}
              </button>

              <div className="gehirn-filter-feld" role="region" aria-label={uebersetze(sprache, "Filter", "Filter")} hidden={!filterOffen}>
                <div className="gehirn-filter-kopf">
                  <span className="klein gedaempft">{uebersetze(sprache, "Fach", "Subject")}</span>
                  {hatFilter && (
                    <button
                      type="button"
                      className="verweis klein"
                      onClick={() => {
                        waehleFach(ALLE);
                        waehleThema(ALLE);
                        setVernetzung("alle");
                        setKoennenFilter("alle");
                      }}
                    >
                      {uebersetze(sprache, "Zurücksetzen", "Reset")}
                    </button>
                  )}
                </div>
                <div className="auswahl" role="group" aria-label={uebersetze(sprache, "Fach", "Subject")}>
                  <button aria-pressed={fach === ALLE} onClick={() => waehleFach(ALLE)}>
                    {uebersetze(sprache, "Alle", "All")}
                  </button>
                  {faecher.map((f) => (
                    <button key={f.id} aria-pressed={fach === f.id} onClick={() => waehleFach(f.id)}>
                      {f.name}
                    </button>
                  ))}
                </div>
                {themen.length > 0 && (
                  <label className="gehirn-filter-thema">
                    <span className="klein gedaempft">{uebersetze(sprache, "Thema", "Topic")}</span>
                    <select
                      aria-label={uebersetze(sprache, "Thema", "Topic")}
                      value={themaFilter}
                      onChange={(e) => waehleThema(e.target.value)}
                    >
                      <option value={ALLE}>{uebersetze(sprache, "Alle Themen", "All topics")}</option>
                      {themen.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {daten.zirkel.length > 0 && (
                  <p className="klein gehirn-zirkel">
                    {sprache === "en"
                      ? `${daten.zirkel.length} ${daten.zirkel.length === 1 ? "cycle" : "cycles"} in dependencies`
                      : `${daten.zirkel.length === 1 ? "1 Zirkel" : `${daten.zirkel.length} Zirkel`} in den Begründungen`}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      {daten.knoten.length > 0 && (
        <NeugierLeiste
          daten={daten}
          alle={alle}
          auswahl={auswahl}
          verlauf={verlauf}
          onWaehle={springeZuNeugier}
          onUeberraschMich={ueberraschMich}
        />
      )}

      {reiter !== "zuletzt" && daten.knoten.length > 0 && (
        <div
          className="gehirn-sb-leiste"
          role="region"
          aria-label={uebersetze(sprache, "Wissensgraph-Filter", "Knowledge graph filters")}
          data-testid="gehirn-sb-leiste"
        >
          <div className="gehirn-sb-gruppe" role="group" aria-label={uebersetze(sprache, "Vernetzung", "Connectivity")}>
            <button
              type="button"
              className="gehirn-sb-chip"
              aria-pressed={vernetzung === "alle"}
              data-testid="sb-vernetzung-alle"
              onClick={() => waehleVernetzung("alle")}
            >
              {uebersetze(sprache, "Alle", "All")} ({graphStat.gesamt})
            </button>
            <button
              type="button"
              className="gehirn-sb-chip"
              aria-pressed={vernetzung === "hubs"}
              data-testid="sb-vernetzung-hubs"
              onClick={() => waehleVernetzung(vernetzung === "hubs" ? "alle" : "hubs")}
            >
              {uebersetze(sprache, "Hubs", "Hubs")} ({graphStat.hubs})
            </button>
            <button
              type="button"
              className="gehirn-sb-chip"
              aria-pressed={vernetzung === "isoliert"}
              data-testid="sb-vernetzung-isoliert"
              onClick={() => waehleVernetzung(vernetzung === "isoliert" ? "alle" : "isoliert")}
            >
              {uebersetze(sprache, "Isoliert", "Isolated")} ({graphStat.isoliert})
            </button>
          </div>

          <div className="gehirn-sb-gruppe" role="group" aria-label={uebersetze(sprache, "Können", "Proficiency")}>
            <button
              type="button"
              className="gehirn-sb-chip"
              aria-pressed={koennenFilter === "kaum"}
              data-testid="sb-koennen-kaum"
              onClick={() => waehleKoennen(koennenFilter === "kaum" ? "alle" : "kaum")}
            >
              {uebersetze(sprache, "Kaum", "Barely seen")} ({graphStat.nachKoennen.kaum})
            </button>
            <button
              type="button"
              className="gehirn-sb-chip"
              aria-pressed={koennenFilter === "wackelig"}
              data-testid="sb-koennen-wackelig"
              onClick={() => waehleKoennen(koennenFilter === "wackelig" ? "alle" : "wackelig")}
            >
              {uebersetze(sprache, "Wackelig", "Shaky")} ({graphStat.nachKoennen.wackelig})
            </button>
            <button
              type="button"
              className="gehirn-sb-chip"
              aria-pressed={koennenFilter === "sitzt"}
              data-testid="sb-koennen-sitzt"
              onClick={() => waehleKoennen(koennenFilter === "sitzt" ? "alle" : "sitzt")}
            >
              {uebersetze(sprache, "Sitzt", "Solid")} ({graphStat.nachKoennen.sitzt})
            </button>
          </div>

          {hatSecondBrainFilter && (
            <button
              type="button"
              className="verweis klein gehirn-sb-reset"
              data-testid="sb-filter-reset"
              onClick={() => {
                setVernetzung("alle");
                setKoennenFilter("alle");
              }}
            >
              {uebersetze(sprache, "Filter zurücksetzen", "Reset filters")}
            </button>
          )}
        </div>
      )}

      <div className="gehirn-koerper">
        {reiter === "zuletzt" ? (
          <Chronik onZiel={folge} />
        ) : reiter === "liste" && layout ? (
          <GehirnGraph layout={layout} alle={alle} auswahl={auswahl} umfeld={umfeld} onWaehle={waehle} flaeche={flaeche} />
        ) : reiter === "sternbild" ? (
          <div
            className="gehirn-himmel"
            onKeyDownCapture={(e) => {
              // The sky takes the arrows for its stars; in the topic choice of a panel they pick the topic.
              if (e.target instanceof HTMLSelectElement && e.key !== "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
            }}
          >
            <Sternbild
              daten={daten}
              knoten={sterne}
              auswahl={auswahl}
              onWaehle={waehleStern}
              ohneTafel={alles}
              mehr={{ text: uebersetze(sprache, "Alle Details", "All details"), onKlick: () => setAlles(true) }}
              onThemaAendern={(plan, t) => void aendereThema(plan, t)}
              themaFehler={themaFehler}
              flaeche={flaeche}
            />
          </div>
        ) : (
          <div className="gehirn-3d-scroll" ref={flaeche} tabIndex={-1}>
            <GehirnVisualTab
              gehirnDaten={datenFuer3d}
              brainDaten={brainDaten}
              chronikDaten={chronikDaten}
              auswahlId={auswahl}
              onWaehleKnoten={(id) => {
                setSprungFehler(null);
                setThemaFehler(null);
                setOhneThemaOffen(false);
                setAuswahl(id);
              }}
              onOeffneFach={oeffneFach}
              onOeffneNotiz={oeffneNotiz}
              onSpringe={(v) => void springe(v)}
              onAlleDetails={(id) => {
                setAuswahl(id);
                setAlles(true);
              }}
              onChronikZiel={folge}
              onOeffneListe={() => waehleReiter("liste")}
              onOeffneChronik={() => waehleReiter("zuletzt")}
              onOeffneWerkstatt={() => {
                if (typeof window !== "undefined") window.location.hash = hashFuer("werkstatt");
              }}
              onBrainGeaendert={ladeBrain}
            />
          </div>
        )}
        {ohneThemaOffen && ohneThema.length > 0 && (
          <OhneThemaTafel
            eintraege={ohneThema}
            themenWahlFuer={wahlFuer}
            onThemaAendern={(plan, t) => void aendereThema(plan, t)}
            fehler={themaFehler}
            onSchliesse={() => setOhneThemaOffen(false)}
          />
        )}
        {gewaehlt && ((reiter !== "3d" && reiter !== "sternbild") || alles) && (
          <GehirnDetails
            knoten={gewaehlt}
            ort={ortVon(gewaehlt, daten)}
            alle={alle}
            kanten={verbindungen}
            alleKanten={daten.kanten}
            themaStand={gewaehltThemaStand}
            eintraege={gewaehltEintraege}
            themenWahlFuer={wahlFuer}
            onThemaAendern={(plan, t) => void aendereThema(plan, t)}
            themaFehler={themaFehler}
            fehler={sprungFehler}
            onWaehle={waehle}
            onSpringe={(v) => void springe(v)}
            onNotiz={oeffneNotiz}
            onSchliesse={schliesse}
          />
        )}
      </div>

      {/* Floating bottom-right legend + help for the list graph. */}
      {reiter === "liste" && (
        <div className="gehirn-legende-schwebend">
          <ul className="gehirn-legende" aria-label={uebersetze(sprache, "Beherrschung", "Mastery")}>
            {STUFEN.map((s) => (
              <li key={s} className={`status ${BEHERRSCHUNG[s].status}`} data-testid={`legende-${s}`}>
                {sprache === "en" ? BEHERRSCHUNG_EN[s] : BEHERRSCHUNG[s].wort} <b>{zahlen[s]}</b>
              </li>
            ))}
          </ul>
          <Hilfe
            name={uebersetze(sprache, "Bedienung", "Controls")}
            text={
              sprache === "en" ? (
                <>
                  Drag or <kbd>Arrows</kbd> to pan · Wheel or <kbd>+</kbd> <kbd>−</kbd> to zoom · <kbd>0</kbd> fit all ·{" "}
                  <kbd>Shift</kbd>+<kbd>Arrows</kbd> jump between nodes
                </>
              ) : (
                <>
                  Ziehen oder <kbd>Pfeile</kbd> verschieben · Rad oder <kbd>+</kbd> <kbd>−</kbd> zoomen · <kbd>0</kbd> alles ·{" "}
                  <kbd>Umschalt</kbd>+<kbd>Pfeile</kbd> von Knoten zu Knoten
                </>
              )
            }
          >
            <span className="unsichtbar">{uebersetze(sprache, "Bedienung", "Controls")}</span>
          </Hilfe>
        </div>
      )}
    </section>
  );
}
