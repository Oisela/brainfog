import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { KnotenVorschlag } from "../../../typen/KnotenVorschlag";
import type { Koennen } from "../../../typen/Koennen";
import { tauriEingangApi } from "../eingang/api";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";
import { istImeKomposition } from "../layout/tastatur";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { useVault } from "../vault";
import {
  gebieteVon,
  istThemaStern,
  KOENNEN,
  KOENNEN_STUFEN,
  ortVon,
  STERN_FARBE,
  STERN_STUFEN,
  sternFarbeVon,
  themaIdVonStern,
  themaSternFarbe,
  themenWahlFuer,
  zaehleSterne,
  type SternFarbe,
} from "./darstellung";
import { einpassen, klemme, nachbar, zoome, zoomeMitte, type Kamera, type Richtung, type Sicht } from "./kamera";
import { legeHin, liesBesuch, liesLage, merkeBesuch, merkeLage, orteVon } from "./sternbild-lage";
import {
  aenderungenSatz,
  aenderungenSeit,
  besuchVon,
  heuteTag,
  KEINE_AENDERUNGEN,
  tageSeit,
  verblasst,
  verbindungenVon,
  vorschlaegeZu,
  type Aenderungen,
} from "./sternbild-regeln";
import { GEBIET_FARBEN, STANDARD_FARBEN, zeichneSternbild } from "./sternbild-zeichnen";
import { KnotenTafel, ThemaTafel, TrefferListe, VerblasstTafel, type Mehr } from "./SternbildTafel";
import { useStill } from "../heute-himmel/bewegung";
import { ALPHA_RUHE, ALPHA_WARM, baueWolke, beruhige, grenzenVon, positionen, ruht, schritt, trifft, type Wolke } from "./wolke-kraefte";
import { maleNebel, neuerNebel, type Nebel } from "./wolke-nebel";
import "./sternbild.css";

/** Before the first measurement, and in tests, which have no layout. */
const ERSATZ = { b: 900, h: 600 };
const ZOOM_SCHRITT = 1.25;
const ZIEHEN_AB = 4;
const TREFFER_RAND = 14;
/** The one who moves gets 30 pictures a second, what only breathes gets a few. */
const AKTIV_MS = 33;
const RUHIG_MS = 110;
/** So long something new lights up when the view opens. */
const LEUCHT_MS = 9000;
/** Dragged points stay near their place: a neighbour follows, the sky does not start over. */
const NACH_ZUG = 0.2;
const RING_TAKT_MS = 450;
const BLASS_TAGE = 60;
/** Below this a size is no view yet, only a window that is opening. */
const KLEINSTE_SICHT = 120;

/** The filter goes by the star color, so it names exactly what the picture shows. */
const STATUS_WORT: Record<SternFarbe, { de: string; en: string }> = {
  offen: { de: "Offen", en: "Open" },
  gefuehrt: { de: "Lücken", en: "Gaps" },
  allein: { de: "Sicher", en: "Solid" },
};
const STATUS_WAHL: readonly (SternFarbe | null)[] = [null, ...[...STERN_STUFEN].reverse()];

const KOENNEN_EN: Record<Koennen, string> = {
  kaum: "Barely seen",
  wackelig: "Shaky",
  sitzt: "Solid",
};

const STERN_FARBE_EN: Record<SternFarbe, string> = {
  allein: "solved solo",
  gefuehrt: "guided",
  offen: "still to learn",
};

function aenderungenSatzLokal(a: Aenderungen, sprache: AppSprache): string | null {
  if (sprache !== "en") return aenderungenSatz(a);
  const punkte = a.knoten.size === 1 ? "1 new node" : `${a.knoten.size} new nodes`;
  const linien = a.kanten.size === 1 ? "1 new connection" : `${a.kanten.size} new connections`;
  const teile = [a.knoten.size > 0 ? punkte : null, a.kanten.size > 0 ? linien : null].filter(Boolean);
  return teile.length > 0 ? `Since your last visit: ${teile.join(", ")}` : null;
}

const PFEILE: Record<string, Richtung> = {
  ArrowLeft: "links",
  ArrowRight: "rechts",
  ArrowUp: "hoch",
  ArrowDown: "runter",
};

/** Room the fitted picture leaves free for what lies on top of it, in pixels. */
export interface Rand {
  oben?: number;
  rechts?: number;
  unten?: number;
  links?: number;
}

type Modus = "ueberblick" | "verblasst";

interface Props {
  /** All of the brain: what is new and what a point links to do not depend on a filter. */
  daten: GehirnAnsicht;
  /** The statements to show. */
  knoten: readonly GehirnKnoten[];
  auswahl: string | null;
  onWaehle: (id: string | null) => void;
  /** On the sky of "Heute": with its heading, without zoom buttons, and it leaves the keyboard alone. */
  schlank?: boolean;
  rand?: Rand;
  /** For a view that draws its own panel instead. */
  ohneTafel?: boolean;
  mehr?: Mehr;
  /** Reassigns a whiteboard entry's topic (Testpunkt 15). */
  onThemaAendern?: (plan: string, thema: string | null) => void;
  themaFehler?: string | null;
  /** The focusable area, so a view can return the keyboard to it. */
  flaeche?: RefObject<HTMLDivElement | null>;
}

function useTutorDa(): boolean {
  const z = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
  useEffect(() => {
    if (!freiSteuerung.zustand().stand) void freiSteuerung.lade();
  }, []);
  return !!z.stand?.bereit;
}

/** Long unseen means fainter, down to a bit under half. */
function blassVon(k: GehirnKnoten, heute: string): number {
  const tag = k.stand.zuletzt ?? k.stand.seit;
  return tag ? 1 - 0.55 * Math.min(tageSeit(tag, heute) / BLASS_TAGE, 1) : 1;
}

/**
 * The brain as a constellation: what is known, its areas by name, how firmly it sits. The middle
 * stands, the picture is fitted to the area and only single points can be moved; they stay where
 * they are let go.
 */
export function Sternbild(props: Props) {
  const [sprache] = useAppSprache();
  if (props.knoten.length > 0) return <Himmel {...props} />;
  return (
    <div className="sternbild sternbild-leer" data-testid="sternbild-leer">
      {props.schlank && <h2>{uebersetze(sprache, "Dein Brain", "Your Brain")}</h2>}
      <p>
        {uebersetze(
          sprache,
          "Hier entsteht dein Sternbild, sobald es Knoten gibt.",
          "Your constellation will appear here as soon as there are nodes.",
        )}
      </p>
    </div>
  );
}

/** Everything that moves lives in refs, so a picture never goes through React; without movement nothing is drawn. */
function Himmel({
  daten,
  knoten,
  auswahl,
  onWaehle,
  schlank = false,
  rand,
  ohneTafel = false,
  mehr,
  onThemaAendern,
  themaFehler,
  flaeche,
}: Props) {
  const [sprache] = useAppSprache();
  const { vault } = useVault();
  const eigene = useRef<HTMLDivElement>(null);
  const feld = flaeche ?? eigene;
  const leinwand = useRef<HTMLCanvasElement>(null);
  const nebelLeinwand = useRef<HTMLCanvasElement>(null);
  const still = useStill();
  const tutorDa = useTutorDa();
  const [modus, setModus] = useState<Modus>("ueberblick");
  const [neu, setNeu] = useState<Aenderungen>(KEINE_AENDERUNGEN);
  const [griff, setGriff] = useState(false);
  const [vorschlaege, setVorschlaege] = useState<readonly KnotenVorschlag[]>([]);
  const [suche, setSuche] = useState("");
  const [status, setStatus] = useState<SternFarbe | null>(null);
  const sucheFeld = useRef<HTMLInputElement>(null);
  const filterZeile = useRef<HTMLDivElement>(null);

  const heute = heuteTag();
  const alle = useMemo(() => new Map(daten.knoten.map((k) => [k.id, k])), [daten]);
  const themenStand = useMemo(() => new Map(daten.themen.map((t) => [t.thema, t])), [daten.themen]);
  const wahlFuer = useMemo(() => (f: string | null) => themenWahlFuer(daten, f), [daten]);
  const gebiete = useMemo(() => gebieteVon(knoten, daten.faecher), [knoten, daten.faecher]);
  const liste = useMemo(() => verblasst(knoten.filter((k) => !istThemaStern(k.id)), heute), [knoten, heute]);
  const namen = useMemo(
    () =>
      knoten.map((k) => {
        if (istThemaStern(k.id)) {
          const f = themaSternFarbe(k.thema ? themenStand.get(k.thema) : null);
          return {
            id: k.id,
            themaId: themaIdVonStern(k.id),
            text: `${k.titel}, ${sprache === "en" ? STERN_FARBE_EN[f] : STERN_FARBE[f].wort}`,
          };
        }
        return {
          id: k.id,
          themaId: null as string | null,
          text: `${k.titel}, ${sprache === "en" ? KOENNEN_EN[k.stand.koennen] : KOENNEN[k.stand.koennen].wort}`,
        };
      }),
    [knoten, themenStand, sprache],
  );
  const farben = useMemo(() => {
    const von = (k: GehirnKnoten) => {
      const ts = k.thema ? themenStand.get(k.thema) : null;
      return istThemaStern(k.id) ? themaSternFarbe(ts) : sternFarbeVon(k, ts);
    };
    return new Map(knoten.map((k) => [k.id, von(k)]));
  }, [knoten, themenStand]);
  const q = normalisiere(suche.trim());
  /** What the search finds in the current view; a hit in the title comes first. */
  const gefunden = useMemo(() => {
    const basis = modus === "verblasst" ? liste.map((v) => v.knoten) : knoten;
    if (!q) return basis;
    const imTitel = (k: GehirnKnoten) => enthaelt(normalisiere(k.titel), q);
    const passt = (k: GehirnKnoten) => [...k.aliase, k.aussage, ortVon(k, daten)].some((t) => t && enthaelt(normalisiere(t), q));
    return [...basis.filter(imTitel), ...basis.filter((k) => !imTitel(k) && passt(k))];
  }, [modus, liste, knoten, q, daten]);
  const zahlen = useMemo(() => zaehleSterne(gefunden.map((k) => farben.get(k.id)!)), [gefunden, farben]);
  /** `null` without a filter: then nothing steps back. */
  const funde = useMemo(
    () => (q || status ? gefunden.filter((k) => !status || farben.get(k.id) === status) : null),
    [q, status, gefunden, farben],
  );
  const trefferIds = useMemo(() => funde && new Set(funde.map((k) => k.id)), [funde]);
  const verblasste = useMemo(() => liste.filter((v) => trefferIds?.has(v.knoten.id) ?? true), [liste, trefferIds]);
  const gewaehlt = auswahl ? (knoten.find((k) => k.id === auswahl) ?? null) : null;
  const gewaehltThemaStand = gewaehlt?.thema ? (themenStand.get(gewaehlt.thema) ?? null) : null;
  const gewaehltEintraege = useMemo(
    () => (gewaehlt?.thema ? daten.eintraege.filter((e) => e.thema === gewaehlt.thema) : []),
    [gewaehlt, daten.eintraege],
  );
  const verbindungen = useMemo(
    () => (gewaehlt && !istThemaStern(gewaehlt.id) ? verbindungenVon(gewaehlt.id, daten.kanten, alle) : []),
    [gewaehlt, daten.kanten, alle],
  );

  const stillRef = useRef(still);
  stillRef.current = still;
  const randRef = useRef(rand);
  randRef.current = rand;
  const sicht = useRef({ ...ERSATZ });
  const kamera = useRef<Kamera>({ dx: 0, dy: 0, k: 1 });
  const wolke = useRef<Wolke>(baueWolke([], []));
  const schrift = useRef<string | null>(null);
  const nebel = useRef<Nebel | null | undefined>(undefined);
  const nebelAlt = useRef(true);
  const blass = useRef<number[]>([]);
  const gezeigt = useRef({ modus, namen: gebiete.namen, trefferIds, verblasste });
  gezeigt.current = { modus, namen: gebiete.namen, trefferIds, verblasste };
  const ringe = useRef<ReadonlySet<number>>(new Set());
  const fokus = useRef<ReadonlySet<number> | null>(null);
  const neuPunkte = useRef<ReadonlySet<number>>(new Set());
  const neuLinien = useRef<ReadonlySet<number>>(new Set());
  /** When the light of what is new started, `null` while nothing is lit. */
  const leuchtStart = useRef<number | null>(null);
  const hover = useRef<number | null>(null);
  const index = useRef<number | null>(null);
  /** The pointer on a point, from the press on. */
  const zug = useRef<{ i: number; x: number; y: number; bewegt: boolean } | null>(null);
  const gezogen = useRef(false);
  const eingepasst = useRef(true);
  /** The camera went to a hit: clearing the search brings the whole picture back. */
  const gesprungen = useRef(false);
  const neuZeichnen = useRef(true);
  const frei = useRef(true);
  const bild = useRef<number | null>(null);
  const zuletzt = useRef(0);

  function glutBei(ms: number): number {
    if (leuchtStart.current === null) return 0;
    if (stillRef.current) return 1;
    return Math.max(0, 1 - (ms - leuchtStart.current) / LEUCHT_MS);
  }

  function canvasFarbe(c: CanvasRenderingContext2D, wert: string, ersatz: string): string {
    if (!wert) return ersatz;
    // Probe whether this Canvas engine parses CSS expressions like `color-mix(...)`.
    c.fillStyle = "#010203";
    c.fillStyle = wert;
    return c.fillStyle === "#010203" ? ersatz : wert;
  }

  function zeichne(ms: number) {
    const el = leinwand.current;
    const c = el?.getContext?.("2d");
    if (!c || !el) return;
    const stil = getComputedStyle(el);
    schrift.current ??= stil.getPropertyValue("--sans").trim() || "sans-serif";
    const farben = {
      allein: canvasFarbe(c, stil.getPropertyValue("--sb-allein").trim(), STANDARD_FARBEN.allein),
      gefuehrt: canvasFarbe(c, stil.getPropertyValue("--sb-gefuehrt").trim(), STANDARD_FARBEN.gefuehrt),
      offen: canvasFarbe(c, stil.getPropertyValue("--sb-offen").trim(), STANDARD_FARBEN.offen),
    };
    if (nebel.current === undefined && nebelLeinwand.current) nebel.current = neuerNebel(nebelLeinwand.current);
    if (nebel.current && nebelAlt.current) {
      nebelAlt.current = false;
      maleNebel(nebel.current, wolke.current, kamera.current, GEBIET_FARBEN, sicht.current.b, sicht.current.h);
    }
    zeichneSternbild(c, wolke.current, {
      b: sicht.current.b,
      h: sicht.current.h,
      dichte: Math.min(window.devicePixelRatio || 1, 2),
      kamera: kamera.current,
      auswahl: index.current,
      hover: hover.current,
      fokus: fokus.current,
      ringe: gezeigt.current.modus === "verblasst" ? ringe.current : new Set(),
      puls: stillRef.current ? 0 : Math.sin(ms / RING_TAKT_MS) * 2.5,
      neuPunkte: neuPunkte.current,
      neuLinien: neuLinien.current,
      glut: glutBei(ms),
      blass: blass.current,
      gebiete: gezeigt.current.namen,
      schrift: schrift.current,
      farben,
      schlank,
    });
  }

  function merkeOrte() {
    const orte = orteVon(vault.id);
    for (const [id, p] of positionen(wolke.current)) orte.set(id, p);
  }

  /** The one loop. It stops by itself when nothing moves, also while the view cannot be seen. */
  function lauf(ms: number) {
    bild.current = null;
    if (!frei.current) return;
    const w = wolke.current;
    const zieht = zug.current?.bewegt ?? false;
    const rechnet = zieht || (!stillRef.current && !ruht(w));
    const glueht = !stillRef.current && glutBei(ms) > 0;
    const pulst = !stillRef.current && gezeigt.current.modus === "verblasst" && ringe.current.size > 0;
    const faellig = ms - zuletzt.current >= (rechnet || glueht ? AKTIV_MS : RUHIG_MS);
    if (neuZeichnen.current || ((rechnet || glueht || pulst) && faellig)) {
      if (rechnet) {
        schritt(w);
        nebelAlt.current = true;
        if (ruht(w)) merkeOrte();
      }
      neuZeichnen.current = false;
      zuletzt.current = ms;
      zeichne(ms);
    }
    if (rechnet || glueht || pulst) bild.current = requestAnimationFrame(lauf);
  }

  function wecke() {
    neuZeichnen.current = true;
    if (frei.current) bild.current ??= requestAnimationFrame(lauf);
  }

  useEffect(() => {
    wecke();
    return () => {
      if (bild.current !== null) cancelAnimationFrame(bild.current);
      bild.current = null;
    };
  }, [still]);

  function setzeKamera(k: Kamera) {
    kamera.current = k;
    nebelAlt.current = true;
    wecke();
  }

  function freieSicht(): Sicht {
    const r = randRef.current;
    const f = filterZeile.current;
    return {
      b: sicht.current.b - (r?.rechts ?? 0),
      h: sicht.current.h - (r?.unten ?? 0),
      links: r?.links ?? 0,
      oben: r?.oben ?? Math.max(schlank ? 96 : 56, f ? f.offsetTop + f.offsetHeight + 24 : 0),
    };
  }

  /** The picture whole in the area, clear of what lies on top. The middle is its own, always. */
  function zeigeAlles() {
    eingepasst.current = true;
    gesprungen.current = false;
    setzeKamera(einpassen(grenzenVon(wolke.current), freieSicht()));
  }

  /** Selects a hit and brings it into view, above the middle: on narrow windows the panel lies below. */
  function springeZu(id: string) {
    const p = wolke.current.punkte[wolke.current.index.get(id) ?? -1];
    if (!p) return;
    const s = freieSicht();
    const k = Math.max(kamera.current.k, 1);
    eingepasst.current = false;
    gesprungen.current = true;
    setzeKamera({ k, dx: (s.links + s.b) / 2 - p.x * k, dy: s.oben + (s.h - s.oben) * 0.4 - p.y * k });
    onWaehle(id);
    // The list and its button go away: the keys belong to the sky again.
    feld.current?.focus({ preventScroll: true });
  }

  function zoomeUm(faktor: number) {
    eingepasst.current = false;
    setzeKamera(zoomeMitte(kamera.current, faktor, { ...sicht.current, links: 0, oben: 0 }));
  }

  function neuerFokus() {
    const i = index.current;
    const { modus, trefferIds, verblasste } = gezeigt.current;
    const stellen = (ids: Iterable<string>) => new Set([...ids].flatMap((id) => wolke.current.index.get(id) ?? []));
    ringe.current = stellen(verblasste.map((v) => v.knoten.id));
    const umfeld = i === null ? [] : [i, ...(wolke.current.nachbarn[i] ?? [])];
    // With a filter the hits stay lit beside the selection, so the next one is one click away.
    if (trefferIds) fokus.current = new Set([...stellen(trefferIds), ...umfeld]);
    else if (i !== null) fokus.current = new Set(umfeld);
    else fokus.current = modus === "verblasst" ? ringe.current : null;
    wecke();
  }

  function zeigeNeues(a: Aenderungen) {
    const w = wolke.current;
    neuPunkte.current = new Set([...a.knoten].flatMap((id) => w.index.get(id) ?? []));
    neuLinien.current = new Set(w.linien.flatMap((l, i) => (a.kanten.has(l.schluessel) ? [i] : [])));
    wecke();
  }

  useLayoutEffect(() => {
    const el = feld.current;
    const c = leinwand.current;
    if (!el || !c) return;
    const miss = () => {
      const r = el.getBoundingClientRect();
      const b = r.width || ERSATZ.b;
      const h = r.height || ERSATZ.h;
      // Measured while the view was still opening: what was fitted then fits nothing now.
      const zuKlein = sicht.current.b < KLEINSTE_SICHT || sicht.current.h < KLEINSTE_SICHT;
      sicht.current = { b, h };
      const dichte = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.round(b * dichte);
      c.height = Math.round(h * dichte);
      nebelAlt.current = true;
      if (eingepasst.current || zuKlein) zeigeAlles();
      else wecke();
    };
    miss();
    if (typeof ResizeObserver === "undefined") return;
    const beobachter = new ResizeObserver(miss);
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, [feld]);

  // Other nodes (a filter, a sync): those that stay keep their place, and what was known moves not
  // at all. New ones settle before the first picture, so the sky opens as it will stay.
  useLayoutEffect(() => {
    const bekannt = orteVon(vault.id);
    const alleBekannt = knoten.every((k) => bekannt.has(k.id));
    const w = baueWolke(knoten, daten.kanten, bekannt, gebiete.von, (k) => farben.get(k.id)!);
    legeHin(w, liesLage(vault.id));
    if (alleBekannt) w.alpha = ALPHA_RUHE;
    else {
      // Within a run a newcomer finds its place without shaking the sky.
      if (bekannt.size > 0) w.alpha = ALPHA_WARM;
      beruhige(w);
    }
    wolke.current = w;
    merkeOrte();
    blass.current = knoten.map((k) => blassVon(k, heute));
    hover.current = null;
    // An index of the old cloud must not move a node of the new one.
    zug.current = null;
    index.current = auswahl ? (w.index.get(auswahl) ?? null) : null;
    neuerFokus();
    zeigeAlles();
    zeigeNeues(neu);
  }, [knoten, daten.kanten]);

  useEffect(() => {
    index.current = auswahl ? (wolke.current.index.get(auswahl) ?? null) : null;
    neuerFokus();
  }, [auswahl, modus, funde]);

  // Once per load, also when React runs an effect twice: the second run would find nothing new.
  const verglichen = useRef<GehirnAnsicht | null>(null);
  useEffect(() => {
    if (verglichen.current === daten) return;
    verglichen.current = daten;
    const aussagen = daten.knoten.filter((k) => k.wissen);
    const kanten = daten.kanten;
    const a = aenderungenSeit(aussagen, kanten, liesBesuch(vault.id));
    merkeBesuch(vault.id, besuchVon(aussagen, kanten, heuteTag()));
    if (a.knoten.size + a.kanten.size === 0) return;
    setNeu(a);
    leuchtStart.current = performance.now();
    zeigeNeues(a);
  }, [daten, vault.id]);

  // Only that long: the light ends by itself, also where nothing is animated.
  useEffect(() => {
    if (neu === KEINE_AENDERUNGEN) return;
    const uhr = setTimeout(() => {
      leuchtStart.current = null;
      setNeu(KEINE_AENDERUNGEN);
      zeigeNeues(KEINE_AENDERUNGEN);
    }, LEUCHT_MS);
    return () => clearTimeout(uhr);
  }, [neu]);

  // An extra: without the inbox a point only names no proposals.
  useEffect(() => {
    let aktuell = true;
    tauriEingangApi.stand().then(
      (s) => aktuell && setVorschlaege(s.vorschlaege),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [daten]);

  // Not visible, not running: a covered window or another view costs nothing.
  useEffect(() => {
    const el = feld.current;
    let imBild = true;
    const pruefe = () => {
      frei.current = imBild && !document.hidden;
      if (frei.current) wecke();
    };
    document.addEventListener("visibilitychange", pruefe);
    const beobachter =
      el && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((e) => {
            imBild = e.some((x) => x.isIntersecting);
            pruefe();
          })
        : null;
    if (el) beobachter?.observe(el);
    return () => {
      document.removeEventListener("visibilitychange", pruefe);
      beobachter?.disconnect();
    };
  }, [feld]);

  // Keys work at once after opening the view, without a click first. On "Heute" they stay where they are.
  useEffect(() => {
    if (!schlank) feld.current?.focus({ preventScroll: true });
  }, [feld, schlank]);

  // React registers wheel listeners as passive, which cannot stop the page from scrolling.
  useEffect(() => {
    const el = leinwand.current;
    if (!el) return;
    const onRad = (e: WheelEvent) => {
      e.preventDefault();
      eingepasst.current = false;
      const { b, h } = sicht.current;
      setzeKamera(zoome(kamera.current, Math.exp(-e.deltaY * 0.0015), b / 2, h / 2));
    };
    el.addEventListener("wheel", onRad, { passive: false });
    return () => el.removeEventListener("wheel", onRad);
  }, []);

  function welt(e: MouseEvent<HTMLCanvasElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect();
    const { k, dx, dy } = kamera.current;
    return [(e.clientX - r.left - dx) / k, (e.clientY - r.top - dy) / k];
  }

  function treffer(e: MouseEvent<HTMLCanvasElement>): number | null {
    const [x, y] = welt(e);
    return trifft(wolke.current, x, y, TREFFER_RAND / kamera.current.k);
  }

  function onDruck(e: PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0) return;
    // After a drag not every device sends a click: it must not swallow the next real one.
    gezogen.current = false;
    const i = treffer(e);
    zug.current = i !== null ? { i, x: e.clientX, y: e.clientY, bewegt: false } : null;
  }

  function onZug(e: PointerEvent<HTMLCanvasElement>) {
    const z = zug.current;
    if (!z) {
      const i = treffer(e);
      if (i !== hover.current) {
        hover.current = i;
        setGriff(i !== null);
        wecke();
      }
      return;
    }
    if (!z.bewegt && Math.hypot(e.clientX - z.x, e.clientY - z.y) < ZIEHEN_AB) return;
    // Only now: captured from the start, a click would get lost on some devices.
    if (!z.bewegt) e.currentTarget.setPointerCapture?.(e.pointerId);
    z.bewegt = true;
    const p = wolke.current.punkte[z.i];
    if (!p) return;
    const [x, y] = welt(e);
    const { k, dx, dy } = kamera.current;
    // Not out of the picture: nothing could bring it back, the background does not move.
    p.x = klemme(x, (8 - dx) / k, (sicht.current.b - 8 - dx) / k);
    p.y = klemme(y, (8 - dy) / k, (sicht.current.h - 8 - dy) / k);
    p.fest = true;
    wolke.current.alpha = Math.max(wolke.current.alpha, ALPHA_WARM);
    nebelAlt.current = true;
    wecke();
  }

  function onLos() {
    const z = zug.current;
    gezogen.current = z?.bewegt ?? false;
    if (z?.bewegt) {
      const p = wolke.current.punkte[z.i];
      if (p) merkeLage(vault.id, p.id, { x: p.x, y: p.y });
      wolke.current.alpha = Math.max(wolke.current.alpha, NACH_ZUG);
      merkeOrte();
    }
    zug.current = null;
  }

  function onKlick(e: MouseEvent<HTMLCanvasElement>) {
    if (gezogen.current) {
      gezogen.current = false;
      return;
    }
    // Clicks on the list inside the canvas (for screen readers) go to their own button.
    if (e.target !== e.currentTarget) return;
    const i = treffer(e);
    onWaehle(i === null ? null : wolke.current.punkte[i].id);
  }

  function onTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (istImeKomposition(e)) {
      if (e.key === "Escape") e.stopPropagation();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // In the search field signs and arrows belong to the text.
    if (e.target === sucheFeld.current && e.key !== "Escape") return;
    const richtung = PFEILE[e.key];
    if (e.key === "Escape" && auswahl) {
      // Taken here, or the shell would also end the focus mode.
      e.preventDefault();
      onWaehle(null);
    } else if (richtung) {
      e.preventDefault();
      const punkte = positionen(wolke.current);
      if (trefferIds) for (const id of punkte.keys()) if (id !== auswahl && !trefferIds.has(id)) punkte.delete(id);
      const start = auswahl && punkte.has(auswahl) ? nachbar(punkte, auswahl, richtung) : punkte.keys().next().value;
      if (start) onWaehle(start);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomeUm(ZOOM_SCHRITT);
    } else if (e.key === "-") {
      e.preventDefault();
      zoomeUm(1 / ZOOM_SCHRITT);
    } else if (e.key === "0") {
      e.preventDefault();
      zeigeAlles();
    }
  }

  function waehleModus(m: Modus) {
    setModus(m);
    onWaehle(null);
  }

  /** A new search starts from the hits: an open panel would hide them. */
  function sucheNach(text: string) {
    setSuche(text);
    if (text.trim() && auswahl) onWaehle(null);
    if (!text && gesprungen.current) zeigeAlles();
  }

  function waehleStatus(s: SternFarbe | null) {
    setStatus(s);
    if (s && auswahl && farben.get(auswahl) !== s) onWaehle(null);
    if (!s && !suche && gesprungen.current) zeigeAlles();
  }

  function setzeZurueck() {
    setStatus(null);
    sucheNach("");
    sucheFeld.current?.focus();
  }

  const satz = aenderungenSatzLokal(neu, sprache);
  return (
    <div
      className="sternbild"
      ref={feld}
      tabIndex={0}
      role="application"
      aria-label={uebersetze(
        sprache,
        "Sternbild deines Wissens. Plus und Minus zoomen, Null zeigt alles, die Pfeile gehen von Punkt zu Punkt.",
        "Constellation of your knowledge. Plus and minus zoom, zero fits all, arrow keys move from node to node.",
      )}
      onKeyDown={onTaste}
      data-testid="sternbild-flaeche"
    >
      <canvas ref={nebelLeinwand} className="sternbild-nebel" aria-hidden="true" />
      <canvas
        ref={leinwand}
        className={griff ? "sternbild-leinwand griff" : "sternbild-leinwand"}
        data-testid="sternbild-leinwand"
        onPointerDown={onDruck}
        onPointerMove={onZug}
        onPointerUp={onLos}
        onPointerCancel={() => {
          onLos();
          gezogen.current = false;
        }}
        onPointerLeave={() => {
          if (hover.current !== null && !zug.current) {
            hover.current = null;
            setGriff(false);
            wecke();
          }
        }}
        onClick={onKlick}
      >
        {/* What a screen reader gets instead of the picture. */}
        <ul>
          {namen.filter((n) => trefferIds?.has(n.id) ?? true).map((n) => (
            <li key={n.id}>
              <button
                tabIndex={-1}
                data-knoten={n.themaId ? undefined : n.id}
                data-thema-stern={n.themaId ?? undefined}
                aria-pressed={n.id === auswahl}
                onClick={() => onWaehle(n.id)}
              >
                {n.text}
              </button>
            </li>
          ))}
        </ul>
      </canvas>
      <div className="sternbild-kopf">
        {schlank && <h2>{uebersetze(sprache, "Dein Brain", "Your Brain")}</h2>}
        <div className="sternbild-modi" role="group" aria-label={uebersetze(sprache, "Ansicht", "View")}>
          <button className="sternbild-chip" aria-pressed={modus === "ueberblick"} onClick={() => waehleModus("ueberblick")}>
            {uebersetze(sprache, "Überblick", "Overview")}
          </button>
          <button className="sternbild-chip" aria-pressed={modus === "verblasst"} onClick={() => waehleModus("verblasst")}>
            {uebersetze(sprache, "Was verblasst", "Fading")}
          </button>
        </div>
        <div className="sternbild-filter" ref={filterZeile}>
          <div className="sternbild-suche">
            <input
              ref={sucheFeld}
              type="search"
              data-testid="sternbild-suche"
              aria-label={uebersetze(sprache, "Knoten suchen", "Search nodes")}
              placeholder={uebersetze(sprache, "Knoten suchen …", "Search nodes …")}
              autoComplete="off"
              value={suche}
              onChange={(e) => sucheNach(e.target.value)}
              onKeyDown={(e) => {
                if (istImeKomposition(e)) {
                  if (e.key === "Escape") e.stopPropagation();
                  return;
                }
                if (e.key === "Escape" && suche) {
                  // Only the text goes: an empty field leaves Esc to the panel and the shell.
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopPropagation();
                  sucheNach("");
                } else if (e.key === "Enter" && funde?.[0]) {
                  e.preventDefault();
                  springeZu(funde[0].id);
                }
              }}
            />
            {suche && (
              <button
                className="sternbild-suche-leeren"
                data-testid="sternbild-suche-leeren"
                aria-label={uebersetze(sprache, "Suche leeren", "Clear search")}
                onClick={() => {
                  sucheNach("");
                  sucheFeld.current?.focus();
                }}
              >
                ×
              </button>
            )}
          </div>
          <div className="sternbild-modi" role="group" aria-label={uebersetze(sprache, "Nach Stand filtern", "Filter by status")}>
            {STATUS_WAHL.map((s) => (
              <button
                key={s ?? "alle"}
                className="sternbild-chip"
                data-testid={`sternbild-status-${s ?? "alle"}`}
                aria-pressed={status === s}
                onClick={() => waehleStatus(s)}
              >
                {s && <i className={`farbe-${s}`} aria-hidden="true" />}
                {s ? uebersetze(sprache, STATUS_WORT[s].de, STATUS_WORT[s].en) : uebersetze(sprache, "Alle", "All")}{" "}
                <span className="sternbild-zahl">{s ? zahlen[s] : gefunden.length}</span>
              </button>
            ))}
          </div>
          <span className="sternbild-treffer" role="status" data-testid="sternbild-treffer">
            {funde &&
              funde.length > 0 &&
              (sprache === "en"
                ? funde.length === 1
                  ? "1 match"
                  : `${funde.length} matches`
                : funde.length === 1
                  ? "1 Treffer"
                  : `${funde.length} Treffer`)}
          </span>
        </div>
        {schlank && (
          <ul className="sternbild-legende" aria-label={uebersetze(sprache, "Können", "Proficiency")}>
            {KOENNEN_STUFEN.map((s) => (
              <li key={s}>
                <i className={`stufe-${s}`} />
                {sprache === "en" ? KOENNEN_EN[s] : KOENNEN[s].wort}
              </li>
            ))}
          </ul>
        )}
        {satz && (
          <p className="sternbild-neu" role="status" data-testid="sternbild-neu">
            {satz}
          </p>
        )}
        {funde?.length === 0 && (
          <div className="sternbild-fund" role="status" data-testid="sternbild-keine-treffer">
            <p>
              {uebersetze(sprache, "Keine Treffer", "No matches")}
              {q && (sprache === "en" ? ` for "${suche.trim()}"` : ` für „${suche.trim()}“`)}
              {status && ` in ${uebersetze(sprache, STATUS_WORT[status].de, STATUS_WORT[status].en)}`}.
            </p>
            <button className="sternbild-knopf" onClick={setzeZurueck}>
              {uebersetze(sprache, "Filter zurücksetzen", "Reset filters")}
            </button>
          </div>
        )}
        {funde && funde.length > 0 && !gewaehlt && modus === "ueberblick" && (
          <TrefferListe treffer={funde} ortVon={(k) => ortVon(k, daten)} onWaehle={springeZu} />
        )}
      </div>
      {!schlank && (
        <div className="sternbild-zoom">
          <button
            onClick={() => zoomeUm(1 / ZOOM_SCHRITT)}
            title={uebersetze(sprache, "Kleiner (−)", "Zoom out (−)")}
            aria-label={uebersetze(sprache, "Kleiner", "Zoom out")}
          >
            −
          </button>
          <button
            onClick={() => zoomeUm(ZOOM_SCHRITT)}
            title={uebersetze(sprache, "Größer (+)", "Zoom in (+)")}
            aria-label={uebersetze(sprache, "Größer", "Zoom in")}
          >
            +
          </button>
          <button onClick={zeigeAlles} title={uebersetze(sprache, "Alles zeigen (0)", "Fit all (0)")}>
            {uebersetze(sprache, "Alles", "Fit")}
          </button>
        </div>
      )}
      {!ohneTafel && gewaehlt && istThemaStern(gewaehlt.id) && (
        <ThemaTafel
          key={gewaehlt.id}
          titel={gewaehlt.titel}
          ort={ortVon(gewaehlt, daten)}
          themaStand={gewaehltThemaStand}
          eintraege={gewaehltEintraege}
          themenWahlFuer={wahlFuer}
          onThemaAendern={onThemaAendern}
          fehler={themaFehler}
          onSchliesse={() => onWaehle(null)}
        />
      )}
      {!ohneTafel && gewaehlt && !istThemaStern(gewaehlt.id) && (
        <KnotenTafel
          key={gewaehlt.id}
          knoten={gewaehlt}
          ort={ortVon(gewaehlt, daten)}
          verbindungen={verbindungen}
          vorschlaege={vorschlaegeZu(gewaehlt, vorschlaege)}
          themaStand={gewaehltThemaStand}
          eintraege={gewaehltEintraege}
          themenWahlFuer={wahlFuer}
          onThemaAendern={onThemaAendern}
          themaFehler={themaFehler}
          heute={heute}
          tutorDa={tutorDa}
          mehr={mehr}
          onWaehle={onWaehle}
        />
      )}
      {!ohneTafel && !gewaehlt && modus === "verblasst" && funde?.length !== 0 && (
        <VerblasstTafel liste={verblasste} onWaehle={onWaehle} />
      )}
    </div>
  );
}

