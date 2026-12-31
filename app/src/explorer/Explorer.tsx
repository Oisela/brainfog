import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type KeyboardEvent, type RefObject } from "react";
import { DATEI_OEFFNEN, EXPLORER_GEMERKT, ohnePfad } from "./oeffnen";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import type { AbgleichFehler } from "../../../typen/AbgleichFehler";
import type { CortexLage } from "../../../typen/CortexLage";
import type { Datei } from "../../../typen/Datei";
import type { DateiVault } from "../../../typen/DateiVault";
import type { QuellenRang } from "../../../typen/QuellenRang";
import type { Vorschlag } from "../../../typen/Vorschlag";
import { PdfFenster } from "../ansichten/PdfFenster";
import { lektionFenster } from "../brett/lektion";
import { istNotiz, oeffneBegleitBoard } from "../tutor/begleit";
import { meldeOffeneDatei } from "../tutor/frei/api";
import { SymbolBild } from "../design/SymbolBild";
import { useNavigation } from "../layout/navigation";
import { useZiehBreite } from "../layout/ziehbreite";
import { NameFeld } from "../notizen/NotizBaum";
import { Zeichen } from "../notizen/Zeichen";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { hashFuer } from "../einstellungen/seiten";
import { detectPlatform } from "../update/release";
import { abgleichen, abgleichStand, abgleichText, ARTEN, beiAbgleich, einstellungenZiel } from "./abgleich";
import { appOrdnerArt, ArtZeichen, artWort } from "./ArtZeichen";
import { DATEIEN_GEAENDERT, explorerApi, type Baum, type ExplorerApi } from "./api";
import {
  baueBaum,
  DATEI_TYP_REIHENFOLGE,
  ordnerVon,
  passtZuExplorerFilter,
  zaehleDateiTypen,
  type DateiTypFilter,
  type Knoten,
} from "./baum";
import { BildDatei, istBildEndung, istVisionBildEndung } from "./BildDatei";
import { pruefeDateiname } from "./dateinamePruefen";
import { DokumentDatei, dokumentTypLabel, endung, istOfficeEndung, istTextEndung } from "./DokumentDatei";

export { endung };
export const EXPLORER_SUCH_DEBOUNCE_MS = 120;
import { LektionDatei } from "./LektionDatei";
import { CortexEinrichten } from "./CortexEinrichten";
import { KontextMenue } from "./KontextMenue";
import { MdDatei } from "./MdDatei";
import { dateiEditApi, holeWartendesOeffnen, type OffenesZiel } from "./dateiEdit";
import { TexDatei } from "./TexDatei";
import { AufraeumAnsicht, type UndoStand } from "./sortieren/AufraeumAnsicht";
import { latexApi, type VorlageArt } from "../schreiben/latex/api";
import { LatexLeer, LatexNeuDialog } from "../schreiben/latex/LatexNeuDialog";
import { brettId, WhiteboardDatei } from "./WhiteboardDatei";
import "../notizen/notizen.css";
import "../ansichten/probepruefung.css";
import "./explorer.css";

/** A folder or file of one Datei-Vault. */
interface Ort {
  vault: string;
  pfad: string;
}

type Neu = Ort & { art: "notiz" | "ordner" };

/** A proposal being changed before it is filed. */
interface Aenderung {
  kennung: string;
  art: string;
  cortex: string | null;
}

interface Offen {
  vault: string;
  datei: Datei;
}

/** One column of the split view; the ID (0 or 1) keeps its viewer mounted when the other one closes. */
interface Spalte {
  id: number;
  offen: Offen | null;
}

/** What stays over a change of page: the open folders and the open file. */
interface Gemerkt {
  auf: string[];
  /** The file of the active column; the tutor reads it, too (`offeneTexDatei`). */
  offen: Offen | null;
  hier: Ort | null;
  /** The other column of the split view, if there is one, and whether it stands on the left. */
  neben?: { offen: Offen | null; links: boolean };
}

/** Below this width of the file side the two columns stand one above the other. */
const SPALTEN_MIN_BREITE = 640;
/** Maximum share of `.explorer` width the file tree may take (matches `min(..., 45%)` in `explorer.css`). */
const BAUM_MAX_ANTEIL = 0.45;

const gleicheDatei = (o: Offen | null, vault: string, kennung: string) => o?.vault === vault && o.datei.kennung === kennung;

// Per session: the tree on disk may be different when the app starts again.
const GEMERKT_KEY = EXPLORER_GEMERKT;

function gemerkt(): Gemerkt {
  const leer: Gemerkt = { auf: [], offen: null, hier: null };
  try {
    return { ...leer, ...JSON.parse(sessionStorage.getItem(GEMERKT_KEY) ?? "{}") };
  } catch {
    return leer;
  }
}

const schluessel = (o: Ort) => `${o.vault}\0${o.pfad}`;
const verbinde = (ordner: string, name: string) => (ordner ? `${ordner}/${name}` : name);
const nameVon = (pfad: string) => pfad.slice(pfad.lastIndexOf("/") + 1);
const mitMd = (name: string) => (endung(name) === "md" ? name : `${name}.md`);
const APP_DATEI_ARTEN = new Set(["whiteboard", "applet", "lektion"]);
const cortexFuerDatei = (d: Datei, cortexe: readonly string[]): string | null => {
  if (d.cortex && cortexe.includes(d.cortex)) return d.cortex;
  const i = d.pfad.indexOf("/");
  if (i <= 0) return null;
  const oben = d.pfad.slice(0, i);
  return cortexe.includes(oben) ? oben : null;
};
const kurzQuelle = (pfad: string) =>
  (pfad.split("#")[0] ?? "")
    .split(/[/\\]/)
    .pop()
    ?.trim()
    .toLowerCase() ?? "";
const rangFuerPdf = (d: Datei, baum: Baum | undefined) => {
  if (!baum || !d.da || endung(d.pfad) !== "pdf" || APP_DATEI_ARTEN.has(d.art ?? "")) return null;
  if (d.pfad.toLowerCase().endsWith(".original.pdf")) return null;
  const cortex = cortexFuerDatei(d, baum.cortex);
  if (!cortex) return null;
  const rang: QuellenRang = baum.quellen_rang?.[cortex] ?? {
    fach: "",
    hauptskriptum: null,
    hat_leseplan: false,
    quellen: [],
  };
  const k = kurzQuelle(d.pfad);
  const index = rang.quellen.findIndex((q) => kurzQuelle(q) === k);
  const istHaupt = rang.hauptskriptum !== null && kurzQuelle(rang.hauptskriptum) === k;
  return { cortex, rang, index, istHaupt };
};
const GOOGLE_DOKUMENTE = new Set(["gdoc", "gsheet", "gslides"]);
const istGoogleDokument = (pfad: string) => GOOGLE_DOKUMENTE.has(endung(pfad));

interface LadeFehler {
  grund: string;
  schritt?: string;
  einstellungen?: "dateien" | "daten";
  details?: string;
}

function ladeFehlerAus(e: unknown): LadeFehler {
  if (e && typeof e === "object" && "grund" in e && typeof (e as AbgleichFehler).grund === "string") {
    const f = e as AbgleichFehler;
    return {
      grund: f.grund,
      schritt: f.schritt_danach || undefined,
      einstellungen: einstellungenZiel([f]),
      details: f.text?.trim() || undefined,
    };
  }
  return { grund: e instanceof Error ? e.message : String(e) };
}

/** The folder a row of the tree stands for, from its `data-ablage-*` (a file: the folder it lies in). */
function ablageVon(el: Element | null): Ort | null {
  const z = el?.closest("[data-ablage-pfad]");
  return z ? { vault: z.getAttribute("data-ablage-vault")!, pfad: z.getAttribute("data-ablage-pfad")! } : null;
}

/** Fixed row height for tree virtualization (matches `.baum-zeile > button` min-height + row spacing). */
const BAUM_ZEILEN_HOEHE = 30;
const BAUM_OVERSCAN = 15;
/** Render small trees directly so tests with `clientHeight === 0` see every row of typical vaults. */
const BAUM_VIRTUAL_SCHWELLE = 60;
const BAUM_FALLBACK_HOEHE = 600;
/** Proposals shown per page in the "Neu" dialog (analogous to `KartenListe` `STUECK`). */
const NEU_STUECK = 60;

/** Groups proposals by vault and folder in input order in O(N). */
export function gruppiereVorschlaege(vorschlaege: readonly Vorschlag[]): [string, Vorschlag[]][] {
  const out = new Map<string, Vorschlag[]>();
  for (const p of vorschlaege) {
    const k = schluessel({ vault: p.vault, pfad: ordnerVon(p.pfad) });
    let arr = out.get(k);
    if (!arr) {
      arr = [];
      out.set(k, arr);
    }
    arr.push(p);
  }
  return [...out.entries()];
}

/** Keeps loaded trees across view switches so returning to Dateien renders without a loading flash (#2406). */
interface ExplorerCache {
  vaults: DateiVault[];
  baeume: Record<string, Baum>;
  vorschlaege: Vorschlag[];
}
let baumCache = new WeakMap<ExplorerApi, ExplorerCache>();
let eigenesAenderungsEvent = false;
if (typeof window !== "undefined") {
  window.addEventListener(DATEIEN_GEAENDERT, () => {
    if (!eigenesAenderungsEvent) baumCache = new WeakMap();
  });
}
function meldeDateienGeaendert() {
  // Explorer updates its own tree directly; skip its self-listener and cache clear (#3030).
  eigenesAenderungsEvent = true;
  try {
    window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
  } finally {
    eigenesAenderungsEvent = false;
  }
}
/** How far down the tree he was; it comes back there with the cached tree (3051). */
const baumScroll = new WeakMap<ExplorerApi, number>();

const gleicheStrings = (a: readonly string[], b: readonly string[]) =>
  a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

const gleicheDateiDaten = (a: Datei, b: Datei) =>
  a === b ||
  (a.kennung === b.kennung &&
    a.pfad === b.pfad &&
    a.art === b.art &&
    a.cortex === b.cortex &&
    a.herkunft === b.herkunft &&
    a.da === b.da);

const gleicherQuellenRang = (a: QuellenRang | undefined, b: QuellenRang | undefined) =>
  a === b ||
  (Boolean(a) &&
    Boolean(b) &&
    a!.fach === b!.fach &&
    a!.hauptskriptum === b!.hauptskriptum &&
    a!.hat_leseplan === b!.hat_leseplan &&
    gleicheStrings(a!.quellen, b!.quellen));

function gleicherQuellenRangRecord(a?: Record<string, QuellenRang>, b?: Record<string, QuellenRang>): boolean {
  if (a === b) return true;
  const ak = a ? Object.keys(a) : [];
  const bk = b ? Object.keys(b) : [];
  if (ak.length !== bk.length) return false;
  return ak.every((k) => Object.prototype.hasOwnProperty.call(b, k) && gleicherQuellenRang(a![k], b![k]));
}

function gleicherBaum(a: Baum | undefined, b: Baum | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.dateien.length !== b.dateien.length) return false;
  if (!gleicheStrings(a.ordner, b.ordner)) return false;
  if (!gleicheStrings(a.cortex, b.cortex)) return false;
  if (!gleicheStrings(a.verschieben, b.verschieben)) return false;
  if (!gleicherQuellenRangRecord(a.quellen_rang, b.quellen_rang)) return false;
  for (let i = 0; i < a.dateien.length; i++) {
    if (!gleicheDateiDaten(a.dateien[i], b.dateien[i])) return false;
  }
  return true;
}

/** Shallow-snapshots the tree arrays so callers/mocks mutating their source arrays cannot corrupt cached comparisons. */
function kopiereBaum(b: Baum): Baum {
  return {
    ...b,
    dateien: b.dateien.slice(),
    ordner: b.ordner.slice(),
    cortex: b.cortex.slice(),
    verschieben: b.verschieben.slice(),
  };
}

const gleicheVaults = (a: readonly DateiVault[] | null, b: readonly DateiVault[]) =>
  Boolean(a) &&
  a!.length === b.length &&
  a!.every((v, i) => v.id === b[i].id && v.name === b[i].name && v.pfad === b[i].pfad);

const gleicheVorschlaege = (a: readonly Vorschlag[], b: readonly Vorschlag[]) =>
  a === b ||
  (a.length === b.length &&
    a.every(
      (p, i) =>
        p.vault === b[i].vault &&
        p.kennung === b[i].kennung &&
        p.pfad === b[i].pfad &&
        p.art === b[i].art &&
        p.cortex === b[i].cortex,
    ));

/** Reuses unchanged vault trees by reference so silent background refreshes do not re-render or reset UI (#2406). */
function mischeBaeume(alt: Record<string, Baum>, neu: Record<string, Baum>): Record<string, Baum> {
  const neuKeys = Object.keys(neu);
  let geaendert = Object.keys(alt).length !== neuKeys.length;
  const gemischt: Record<string, Baum> = {};
  for (const id of neuKeys) {
    if (alt[id] && gleicherBaum(alt[id], neu[id])) {
      gemischt[id] = alt[id];
    } else {
      gemischt[id] = kopiereBaum(neu[id]);
      geaendert = true;
    }
  }
  return geaendert ? gemischt : alt;
}

/**
 * "Dateien" (0.5, D5): every Datei-Vault as a plain tree on the left, the file clicked on the right,
 * a PDF in `PdfFenster`, a Markdown file in the notes' editor. Replaces Ablage and Notizen.
 */
export function Explorer({ api = explorerApi }: { api?: ExplorerApi }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  /** "Mit Tutor durchgehen" (WBB3): the file beside its one companion board. */
  const begleite = (vault: string, d: Datei) => {
    setAnzeigeFehler(null);
    void oeffneBegleitBoard({ pfad: d.pfad, kennung: d.kennung, cortex: d.cortex, notiz: istNotiz(d.pfad) ? { vault, datei: d } : undefined }, () => geheZu("tutor")).catch((e) =>
      setAnzeigeFehler(String(e)),
    );
  };
  const gecacht = baumCache.get(api);
  const [vaults, setVaults] = useState<DateiVault[] | null>(() => gecacht?.vaults ?? null);
  const vaultsRef = useRef(vaults);
  vaultsRef.current = vaults;
  const [baeume, setBaeume] = useState<Record<string, Baum>>(() => gecacht?.baeume ?? {});
  const baeumeRef = useRef(baeume);
  baeumeRef.current = baeume;
  const [fehler, setFehler] = useState<string | null>(null);
  const [langsam, setLangsam] = useState(false);
  const [start] = useState(gemerkt);
  const ausArbeitsortRef = useRef(false);
  const startRestoreRef = useRef(false);
  const [auf, setAuf] = useState<Set<string>>(() => new Set(start.auf));
  const [ansicht, setAnsicht] = useState<{ spalten: Spalte[]; aktiv: number }>(() => {
    const erste = { id: 0, offen: startDatei() };
    const n = start.neben;
    if (!n) return { spalten: [erste], aktiv: 0 };
    // `oeffneInDateien` may have put the other column's file into the active one: it is shown once.
    const doppelt = n.offen && gleicheDatei(erste.offen, n.offen.vault, n.offen.datei.kennung);
    const andere = { id: 1, offen: doppelt ? null : n.offen };
    return { spalten: n.links ? [andere, erste] : [erste, andere], aktiv: 0 };
  });
  const { spalten, aktiv } = ansicht;
  const geteilt = spalten.length > 1;
  const offen = spalten.find((s) => s.id === aktiv)!.offen;
  function startDatei(): Offen | null {
    const o = start.offen;
    if (o) {
      if (o.datei.pfad || !gecacht) return o;
      const frisch = gecacht.baeume[o.vault]?.dateien.find((d) => d.kennung === o.datei.kennung);
      return frisch ? { vault: o.vault, datei: frisch } : o;
    }
    if (arbeitsort.sollWiederherstellen("datei")) {
      const d = arbeitsort.lese()?.datei;
      if (d) {
        ausArbeitsortRef.current = true;
        startRestoreRef.current = arbeitsort.istStartWiederherstellung("datei");
        const frisch = gecacht?.baeume[d.vault]?.dateien.find((x) => x.kennung === d.kennung);
        return { vault: d.vault, datei: frisch ?? { ...ohnePfad(d.kennung), pfad: d.pfad ?? "" } };
      }
    }
    return null;
  }
  /** Opens a file in the active column; one that is open already only makes its column active. */
  const setOffen = useCallback((neu: Offen) => {
    setAnsicht((a) => {
      const ziel = a.spalten.find((s) => gleicheDatei(s.offen, neu.vault, neu.datei.kennung))?.id ?? a.aktiv;
      return { aktiv: ziel, spalten: a.spalten.map((s) => (s.id === ziel ? { ...s, offen: neu } : s)) };
    });
  }, []);
  /** Changes the open file of every column in place; unchanged ones keep their reference. */
  const aendereOffene = useCallback((f: (o: Offen, istAktiv: boolean) => Offen | null) => {
    setAnsicht((a) => {
      const neu = a.spalten.map((s) => {
        const o = s.offen && f(s.offen, s.id === a.aktiv);
        return o === s.offen ? s : { ...s, offen: o };
      });
      return neu.some((s, i) => s !== a.spalten[i]) ? { ...a, spalten: neu } : a;
    });
  }, []);
  const aktiviere = (id: number) => setAnsicht((a) => (a.aktiv === id ? a : { ...a, aktiv: id }));
  /** To the other column; without one an empty column opens on the right. */
  const zurAnderenSpalte = () =>
    setAnsicht((a) => {
      const id = 1 - a.aktiv;
      return { aktiv: id, spalten: a.spalten.length > 1 ? a.spalten : [...a.spalten, { id, offen: null }] };
    });
  const schliesseSpalte = (id: number) => setAnsicht((a) => ({ aktiv: 1 - id, spalten: a.spalten.filter((s) => s.id !== id) }));
  const inhaltRef = useRef<HTMLDivElement>(null);
  const baumRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (baumRef.current) baumRef.current.scrollTop = baumScroll.get(api) ?? 0;
  }, [api]);
  const scrollWiederhergestelltRef = useRef<string | null>(null);
  const wiederherstellungAktivRef = useRef<string | null>(null);
  const { geheZu } = useNavigation();
  // Where the three symbols at the top create something: the folder clicked last.
  const [hier, setHier] = useState(start.hier);
  const [plus, setPlus] = useState<string | null>(null);
  const [neu, setNeu] = useState<Neu | null>(null);
  const [anzeigeFehler, setAnzeigeFehler] = useState<string | null>(null);
  const [laedtDatei, setLaedtDatei] = useState<string | null>(null);
  const [ladeFehler, setLadeFehler] = useState<LadeFehler | null>(null);
  const [lektionAlsMd, setLektionAlsMd] = useState<Set<string>>(() => new Set());
  const [alleVorschlaege, setVorschlaege] = useState<Vorschlag[]>(() => gecacht?.vorschlaege ?? []);
  const vorschlaegeRef = useRef(alleVorschlaege);
  vorschlaegeRef.current = alleVorschlaege;
  // Proposals being filed right now: hidden from the click on, the core can take seconds on a big folder (FB2737).
  const [unterwegs, setUnterwegs] = useState<ReadonlySet<string>>(() => new Set());
  const vorschlaege = useMemo(() => alleVorschlaege.filter((p) => !unterwegs.has(p.kennung)), [alleVorschlaege, unterwegs]);
  const [zeigeNeu, setZeigeNeu] = useState(false);
  const [neuGrenze, setNeuGrenze] = useState(NEU_STUECK);
  // Filters the tree by file name and file type; while active every folder with a hit stands open.
  const [suche, setSuche] = useState("");
  const [gefilterteSuche, setGefilterteSuche] = useState("");
  const [typFilter, setTypFilter] = useState<DateiTypFilter>("alle");
  const sucheRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const trim = suche.trim().toLowerCase();
    if (!trim) {
      setGefilterteSuche("");
      return;
    }
    const timer = setTimeout(() => setGefilterteSuche(trim), EXPLORER_SUCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [suche]);
  const [aenderung, setAenderung] = useState<Aenderung | null>(null);
  // The right-click menu of a file or folder (7. 12.), like Obsidian's: where it stands and for what.
  const [kontext, setKontext] = useState<({ vault: string; x: number; y: number } & ({ d: Datei } | { k: Knoten; lage?: CortexLage })) | null>(null);
  // NO6: the folder whose Cortex is being set up in the window.
  const [einrichten, setEinrichten] = useState<Ort | null>(null);
  // L3: the folder a new LaTeX project is being made in.
  const [latexNeu, setLatexNeu] = useState<Ort | null>(null);
  // D2: the folder currently open in the cleanup view on the right.
  const [aufraeumen, setAufraeumen] = useState<Ort | null>(null);
  // D2: keep the last applied sorting run here so undo survives opening files or switching folders.
  const [letzterSortierLauf, setLetzterSortierLauf] = useState<UndoStand | null>(null);
  // The file being renamed in the tree.
  const [umbenannt, setUmbenannt] = useState<string | null>(null);
  // The file dragged inside the tree, and the folder it would land in.
  const gezogen = useRef<{ vault: string; datei: Datei } | null>(null);
  const [ueber, setUeber] = useState<string | null>(null);
  const neuRef = useRef<HTMLDivElement>(null);
  const neuDialogRef = useRef<HTMLElement>(null);
  const abgleich = useSyncExternalStore(beiAbgleich, abgleichStand);
  const explorerRef = useRef<HTMLDivElement>(null);
  // The handle stands on the tree's right edge: -1 turns the hook's direction (made for a left edge) around.
  // Match CSS `min(var(--baum-breite), 45%)` against `.explorer` (not `window.innerWidth`), so dragging on a
  // narrower window or with sidebars open never builds a dead zone past the rendered 45% cap (Karte 3442).
  const { breite, griff } = useZiehBreite({
    key: "lern.explorerBaumBreite",
    standard: 320,
    min: 200,
    max: 640,
    schritt: -20,
    proPx: () => -1,
    grenze: () => Math.floor((explorerRef.current?.clientWidth || window.innerWidth) * BAUM_MAX_ANTEIL),
  });

  // The right column in percent of the file side; its handle stands on its left edge.
  const spaltenRef = useRef<HTMLDivElement>(null);
  const { breite: splitRechts, griff: splitGriff } = useZiehBreite({
    key: "lern.explorerSplit",
    standard: 50,
    min: 25,
    max: 75,
    schritt: 5,
    proPx: () => (spaltenRef.current?.clientWidth || 100) / 100,
  });
  // Measured, not a media query: tree and tutor bar take their share of the window, too.
  const [gestapelt, setGestapelt] = useState(false);
  useEffect(() => {
    const el = spaltenRef.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const beob = new ResizeObserver(() => setGestapelt(el.clientWidth < SPALTEN_MIN_BREITE));
    beob.observe(el);
    return () => beob.disconnect();
  }, []);

  useEffect(() => {
    const oeffne = (e: Event) => {
      const { vault, kennung } = (e as CustomEvent<{ vault: string; kennung: string }>).detail;
      // Looked up by ID, so a file renamed since it was remembered opens under its new name.
      const datei = baeumeRef.current[vault]?.dateien.find((d) => d.kennung === kennung) ?? ohnePfad(kennung);
      setOffen({ vault, datei });
    };
    window.addEventListener(DATEI_OEFFNEN, oeffne);
    return () => window.removeEventListener(DATEI_OEFFNEN, oeffne);
  }, []);

  const oeffneAusEreignis = useCallback(
    async (ev: OffenesZiel) => {
      const finde = (quelle: Record<string, Baum>): { vault: string; datei: Datei } | null => {
        if (ev.datei_vault && ev.kennung) {
          const d = quelle[ev.datei_vault]?.dateien.find((x) => x.kennung === ev.kennung);
          if (d) return { vault: ev.datei_vault, datei: d };
        }
        for (const [vId, baum] of Object.entries(quelle)) {
          if (ev.datei_vault && vId !== ev.datei_vault) continue;
          const d =
            (ev.kennung ? baum.dateien.find((x) => x.kennung === ev.kennung) : undefined) ??
            baum.dateien.find((x) => x.pfad === ev.pfad);
          if (d) return { vault: vId, datei: d };
        }
        return null;
      };

      const direkt = finde(baeumeRef.current);
      if (direkt) {
        setOffen(direkt);
        return;
      }

      // File may have been newly created by the tutor: reload the affected vault tree(s) once.
      const bekannteIds = Object.keys(baeumeRef.current);
      const zielIds = ev.datei_vault
        ? [ev.datei_vault]
        : bekannteIds.length > 0
          ? bekannteIds
          : (vaults ?? []).map((v) => v.id);
      for (const vId of zielIds) {
        try {
          const frisch = await api.baum(vId);
          const neuBaeume = { ...baeumeRef.current, [vId]: frisch };
          baeumeRef.current = neuBaeume;
          setBaeume(neuBaeume);
          const gefunden = finde({ [vId]: frisch });
          if (gefunden) {
            setOffen(gefunden);
            return;
          }
        } catch {
          // Ignore individual vault refresh errors and try remaining vaults.
        }
      }

      if (ev.datei_vault && ev.kennung) {
        setOffen({ vault: ev.datei_vault, datei: ohnePfad(ev.kennung) });
      }
    },
    [api, vaults],
  );

  useEffect(() => {
    if (!vaults) return;
    const wartend = holeWartendesOeffnen();
    if (wartend) void oeffneAusEreignis(wartend);
  }, [vaults, oeffneAusEreignis]);

  useEffect(() => {
    let lebt = true;
    let stopp: (() => void) | null = null;
    void dateiEditApi
      .bei((ev) => {
        if (!lebt) return;
        if (ev.art === "oeffnen") {
          holeWartendesOeffnen();
          void oeffneAusEreignis(ev);
        }
      })
      .then((unlisten) => {
        if (lebt) stopp = unlisten;
        else unlisten();
      });
    return () => {
      lebt = false;
      stopp?.();
    };
  }, [oeffneAusEreignis]);

  useEffect(() => {
    const andere = spalten.findIndex((s) => s.id !== aktiv);
    const neben = andere < 0 ? undefined : { offen: spalten[andere].offen, links: andere === 0 };
    sessionStorage.setItem(GEMERKT_KEY, JSON.stringify({ auf: [...auf], offen, hier, neben } satisfies Gemerkt));
    arbeitsort.markiereWiederhergestellt("datei");
    arbeitsort.setzeDatei(offen ? { vault: offen.vault, kennung: offen.datei.kennung, pfad: offen.datei.pfad } : null);
  }, [auf, offen, hier, spalten, aktiv]);

  // Reported only here, not by the views: with two columns only the active one counts for the tutor.
  const offenesMd = !aufraeumen && offen?.datei.da && endung(offen.datei.pfad) === "md" ? offen.datei.kennung : null;
  useEffect(() => {
    meldeOffeneDatei(offenesMd);
    return () => meldeOffeneDatei(null);
  }, [offenesMd]);

  useEffect(() => {
    if (!offen || endung(offen.datei.pfad) === "pdf") return;
    const kennung = offen.datei.kennung;
    if (scrollWiederhergestelltRef.current === kennung) return;
    const ziel = arbeitsort.dateiOrtFuer(kennung, offen.datei.pfad)?.scrollTop;
    const el = inhaltRef.current;
    if (!ziel || !el) {
      scrollWiederhergestelltRef.current = kennung;
      return;
    }
    let fertig = false;
    const aufraeumen = () => {
      wiederherstellungAktivRef.current = null;
      mo.disconnect();
      ro?.disconnect();
      for (const ev of ["wheel", "touchstart", "pointerdown", "keydown"] as const) {
        el.removeEventListener(ev, beende);
      }
    };
    const beende = () => {
      if (fertig) return;
      fertig = true;
      scrollWiederhergestelltRef.current = kennung;
      aufraeumen();
    };
    const versuche = () => {
      if (fertig) return;
      if (ro && el.firstElementChild) ro.observe(el.firstElementChild);
      el.scrollTop = ziel;
      if (el.scrollTop >= ziel - 1) beende();
    };
    wiederherstellungAktivRef.current = kennung;
    const mo = new MutationObserver(versuche);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(versuche) : null;
    for (const ev of ["wheel", "touchstart", "pointerdown", "keydown"] as const) {
      el.addEventListener(ev, beende, { passive: true });
    }
    versuche();
    return () => {
      if (!fertig) aufraeumen();
    };
  }, [offen]);

  const ladeNr = useRef(0);
  const artStatus = useRef(
    new Map<
      string,
      {
        neuesteNr: number;
        angezeigtNr: number;
        offen: number;
        bestaetigtNr: number;
        bestaetigt: { art: string | null; cortex: string | null };
      }
    >(),
  );
  const offeneEinordnungen = useRef(0);
  const offeneVaults = useRef(new Set<string>());
  const rangStatus = useRef(
    new Map<
      string,
      {
        neuesteNr: number;
        angezeigtNr: number;
        offen: number;
        bestaetigtNr: number;
        bestaetigt: QuellenRang;
      }
    >(),
  );
  const lebt = useRef(true);

  useEffect(() => {
    lebt.current = true;
    return () => {
      lebt.current = false;
    };
  }, []);

  const merkeCache = useCallback(() => {
    if (!vaultsRef.current) return;
    baumCache.set(api, {
      vaults: vaultsRef.current,
      baeume: baeumeRef.current,
      vorschlaege: vorschlaegeRef.current,
    });
  }, [api]);

  const gleicheOffeneDatei = useCallback((neuBaeume: Record<string, Baum>, nurVault?: string) => {
    // Refresh the open file's metadata (e.g. cortex after accepting "Neu", 0.7, Z4-A)
    // and clear deleted files instead of keeping a stale editor open (#1807).
    aendereOffene((o, istAktiv) => {
      if (nurVault && o.vault !== nurVault) return o;
      const frisch = neuBaeume[o.vault]?.dateien.find((d) => d.kennung === o.datei.kennung);
      if (!frisch?.da && !istAktiv) return null;
      if (!frisch || !frisch.da) {
        const warStartRestore = ausArbeitsortRef.current && startRestoreRef.current;
        ausArbeitsortRef.current = false;
        startRestoreRef.current = false;
        arbeitsort.verwerfeDatei();
        if (warStartRestore) arbeitsort.rueckfallAufHeute();
        return null;
      }
      if (istAktiv) {
        ausArbeitsortRef.current = false;
        startRestoreRef.current = false;
      }
      return gleicheDateiDaten(frisch, o.datei) ? o : { vault: o.vault, datei: frisch };
    });
  }, [aendereOffene]);

  const laden = useCallback(
    async (still = false): Promise<Record<string, Baum> | null> => {
      const nr = ++ladeNr.current;
      if (!still) setFehler(null);
      try {
        // Vaults set up on another device only have no folder here.
        const v = (await api.vaults()).filter((d) => d.pfad);
        const [b, p] = await Promise.all([
          Promise.all(v.map((d) => api.baum(d.id))),
          Promise.all(v.map((d) => api.vorschlaege(d.id))),
        ]);
        if (!lebt.current || nr !== ladeNr.current) return null;
        const rohBaeume = Object.fromEntries(v.map((d, i) => [d.id, b[i]]));
        const neuBaeume = mischeBaeume(baeumeRef.current, rohBaeume);
        const neuVaults = vaultsRef.current && gleicheVaults(vaultsRef.current, v) ? vaultsRef.current : v;
        const flach = p.flat();
        const neuVorschlaege = gleicheVorschlaege(vorschlaegeRef.current, flach) ? vorschlaegeRef.current : flach;
        vaultsRef.current = neuVaults;
        baeumeRef.current = neuBaeume;
        vorschlaegeRef.current = neuVorschlaege;
        merkeCache();
        setFehler((alt) => (alt === null ? alt : null));
        setBaeume((alt) => (alt === neuBaeume ? alt : neuBaeume));
        setVorschlaege((alt) => (alt === neuVorschlaege ? alt : neuVorschlaege));
        setVaults((alt) => (alt === neuVaults ? alt : neuVaults));
        gleicheOffeneDatei(neuBaeume);
        return neuBaeume;
      } catch (e) {
        if (lebt.current && nr === ladeNr.current && (!still || !vaultsRef.current)) {
          setFehler(String(e));
        }
        return null;
      }
    },
    [api, gleicheOffeneDatei, merkeCache],
  );

  /** Refreshes a single vault silently after local mutations without reloading unrelated vaults (#2411). */
  const aktualisiereVault = useCallback(
    async (vault: string) => {
      const nr = ++ladeNr.current;
      try {
        const b = await api.baum(vault);
        if (!lebt.current || nr !== ladeNr.current) return;
        if (gleicherBaum(baeumeRef.current[vault], b)) return;
        const neuBaeume = { ...baeumeRef.current, [vault]: kopiereBaum(b) };
        baeumeRef.current = neuBaeume;
        merkeCache();
        setBaeume(neuBaeume);
        gleicheOffeneDatei(neuBaeume, vault);
      } catch {
        // Optimistic tree stays visible if background reconciliation fails.
      }
    },
    [api, gleicheOffeneDatei, merkeCache],
  );

  /** Updates one vault tree locally and in the cache so created entries show up at once (#2411). */
  function aktualisiereBaumLokal(vault: string, aendere: (alt: Baum) => Baum) {
    ++ladeNr.current;
    const alt = baeumeRef.current[vault];
    if (!alt) return;
    const neuBaum = aendere(alt);
    if (neuBaum === alt) return;
    const neuBaeume = { ...baeumeRef.current, [vault]: neuBaum };
    baeumeRef.current = neuBaeume;
    merkeCache();
    setBaeume(neuBaeume);
  }

  useEffect(() => {
    const hatCache = baumCache.has(api);
    void laden(hatCache);
    const uhr = hatCache ? undefined : setTimeout(() => setLangsam(true), 200);
    const beiAenderung = () => {
      if (!eigenesAenderungsEvent) void laden();
    };
    window.addEventListener(DATEIEN_GEAENDERT, beiAenderung);
    return () => {
      if (uhr !== undefined) clearTimeout(uhr);
      window.removeEventListener(DATEIEN_GEAENDERT, beiAenderung);
    };
  }, [api, laden]);

  // A file from the system's file manager dropped on a folder of the tree is copied in, the original stays.
  useEffect(
    () =>
      api.abwurf((pfade, x, y) => {
        const o = ablageVon(document.elementFromPoint(x, y));
        if (!o || !pfade.length) return;
        void tue(async () => {
          let kopiert = false;
          try {
            for (const p of pfade) {
              await api.hineinlegen(o.vault, p, o.pfad);
              kopiert = true;
            }
          } finally {
            if (kopiert) meldeDateienGeaendert();
          }
          if (o.pfad) setAuf((s) => new Set(s).add(schluessel(o)));
        });
      }),
    // `tue` only uses setters and `laden`, which changes with `api`.
    [api],
  );

  const neuOffen = zeigeNeu && vorschlaege.length > 0;
  useEffect(() => {
    if (!neuOffen) setNeuGrenze(NEU_STUECK);
  }, [neuOffen]);
  // The pop-up of new files closes on a click outside it and its symbol, and on Esc.
  useEffect(() => {
    if (!neuOffen) return;
    const zu = (e: PointerEvent) => {
      const ziel = e.target as Node;
      if (neuRef.current?.contains(ziel) || neuDialogRef.current?.contains(ziel)) return;
      setZeigeNeu(false);
    };
    const taste = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.stopPropagation();
      setZeigeNeu(false);
    };
    document.addEventListener("pointerdown", zu);
    document.addEventListener("keydown", taste);
    return () => {
      document.removeEventListener("pointerdown", zu);
      document.removeEventListener("keydown", taste);
    };
  }, [neuOffen]);

  // The right-click menu closes on a click outside it, on Esc and on scrolling.
  useEffect(() => {
    if (!kontext) return;
    const zu = (e: Event) => {
      if (e.type === "keydown") {
        if ((e as globalThis.KeyboardEvent).key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
      }
      if (e.type === "pointerdown" && (e.target as Element | null)?.closest?.(".explorer-kontext")) return;
      setKontext(null);
    };
    document.addEventListener("pointerdown", zu, true);
    document.addEventListener("keydown", zu, true);
    window.addEventListener("blur", zu);
    return () => {
      document.removeEventListener("pointerdown", zu, true);
      document.removeEventListener("keydown", zu, true);
      window.removeEventListener("blur", zu);
    };
  }, [kontext]);

  // The folder "+" menu closes on a click outside it.
  useEffect(() => {
    if (!plus) return;
    const zu = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.(".explorer-menue, .explorer-plus")) setPlus(null);
    };
    document.addEventListener("pointerdown", zu, true);
    return () => document.removeEventListener("pointerdown", zu, true);
  }, [plus]);

  function oeffne(vault: string, datei: Datei) {
    setAufraeumen(null);
    setOffen({ vault, datei });
    setAnzeigeFehler(null);
    setLadeFehler(null);
    setHier({ vault, pfad: ordnerVon(datei.pfad) });
    if (!datei.da) return;
    // The log is a record, not a condition for reading: a failed entry must not keep the file shut.
    api.geoeffnet(vault, datei.kennung).catch(() => {});
  }

  /** „Nebeneinander öffnen“: into the free or the other column; the file open alone gets a free one beside it. */
  function oeffneDaneben(vault: string, d: Datei) {
    const wechsle = offen !== null && (geteilt || !gleicheDatei(offen, vault, d.kennung));
    if (wechsle) zurAnderenSpalte();
    oeffne(vault, d);
    if (!wechsle && !geteilt) zurAnderenSpalte();
  }

  /** Downloads one pending file from Google Drive (Google Docs as PDF), reloads the tree and opens it. */
  async function herunterladen(vault: string, datei: Datei) {
    if (laedtDatei) return;
    setLaedtDatei(datei.kennung);
    setLadeFehler(null);
    try {
      const neueId = await api.herunterladen(vault, datei.kennung);
      meldeDateienGeaendert();
      const neuBaeume = await laden();
      if (!lebt.current) return;
      const ziel = neuBaeume?.[vault]?.dateien.find((d) => d.kennung === neueId);
      if (ziel) oeffne(vault, ziel);
    } catch (e) {
      if (lebt.current) setLadeFehler(ladeFehlerAus(e));
    } finally {
      if (lebt.current) setLaedtDatei(null);
    }
  }

  /** Double click on a whiteboard (EX2): its board on the page Tutor. */
  async function brettOeffnen(vault: string, datei: Datei) {
    try {
      const id = brettId(await api.textLesen(vault, datei.kennung));
      if (!id) throw new Error("Die Datei zeigt auf kein Whiteboard.");
      await api.brettOeffnen(id);
      geheZu("tutor");
    } catch (e) {
      setAnzeigeFehler(e instanceof Error ? e.message : String(e));
    }
  }

  function oeffneOrdnerKette(vault: string, pfad: string) {
    if (!pfad) return;
    setAuf((s) => {
      let geaendert = false;
      const n = new Set(s);
      for (let o = pfad; o; o = ordnerVon(o)) {
        const k = schluessel({ vault, pfad: o });
        if (!n.has(k)) {
          n.add(k);
          geaendert = true;
        }
      }
      return geaendert ? n : s;
    });
  }

  /** Opens the file a `[[link]]` in `von` leads to, with its folders; `false` if there is none. */
  async function folge(vault: string, von: Datei, link: string): Promise<boolean> {
    const kennung = await api.verweis(vault, von.kennung, link);
    const d = kennung ? baeume[vault]?.dateien.find((x) => x.kennung === kennung) : undefined;
    if (!d) return false;
    oeffneOrdnerKette(vault, ordnerVon(d.pfad));
    oeffne(vault, d);
    return true;
  }

  function klappe(o: Ort) {
    setHier(o);
    setAuf((s) => {
      const n = new Set(s);
      if (!n.delete(schluessel(o))) n.add(schluessel(o));
      return n;
    });
  }

  function beginne(n: Neu) {
    setPlus(null);
    setNeu(n);
    oeffneOrdnerKette(n.vault, n.pfad);
  }

  async function lege(n: Neu, name: string) {
    setNeu(null);
    if (!name) return;
    const rohPruefung = pruefeDateiname(name);
    if (!rohPruefung.ok) {
      setAnzeigeFehler(rohPruefung.fehler);
      return;
    }
    const zielName = n.art === "ordner" ? rohPruefung.name : mitMd(rohPruefung.name);
    if (n.art === "notiz") {
      const mitEndung = pruefeDateiname(zielName);
      if (!mitEndung.ok) {
        setAnzeigeFehler(mitEndung.fehler);
        return;
      }
    }
    setAnzeigeFehler(null);
    try {
      if (n.art === "ordner") {
        const pfad = verbinde(n.pfad, zielName);
        await api.ordnerAnlegen(n.vault, pfad);
        meldeDateienGeaendert();
        aktualisiereBaumLokal(n.vault, (alt) =>
          alt.ordner.includes(pfad) ? alt : { ...alt, ordner: [...alt.ordner, pfad] },
        );
        oeffneOrdnerKette(n.vault, pfad);
        setHier({ vault: n.vault, pfad });
        if (suche.trim()) setSuche("");
        if (typFilter !== "alle") setTypFilter("alle");
        void aktualisiereVault(n.vault);
      } else {
        const pfad = verbinde(n.pfad, zielName);
        const kennung = await api.notizAnlegen(n.vault, pfad);
        meldeDateienGeaendert();
        const stammOrdner = pfad.includes("/") ? pfad.slice(0, pfad.indexOf("/")) : "";
        const cortex = baeumeRef.current[n.vault]?.cortex.includes(stammOrdner) ? stammOrdner : null;
        const neuDatei: Datei = { kennung, pfad, art: "notiz", cortex, herkunft: null, da: true };
        aktualisiereBaumLokal(n.vault, (alt) => ({
          ...alt,
          dateien: [...alt.dateien.filter((d) => d.kennung !== kennung), neuDatei],
        }));
        oeffneOrdnerKette(n.vault, n.pfad);
        if (suche.trim()) setSuche("");
        if (typFilter !== "alle" && typFilter !== "notiz") setTypFilter("alle");
        oeffne(n.vault, neuDatei);
        void aktualisiereVault(n.vault);
      }
    } catch (e) {
      setAnzeigeFehler(String(e));
    }
  }

  /** „Neues LaTeX-Projekt“ (L3): the core writes the folder from an L1 template; read in, then opened. */
  async function legeLatexAn(o: Ort, titel: string, vorlage: VorlageArt) {
    const wurzel = vaultsRef.current?.find((v) => v.id === o.vault)?.pfad;
    if (!wurzel) throw t("Dieser Vault liegt nicht auf diesem Gerät.", "This vault is not on this device.");
    const ordner = verbinde(o.pfad, titel.replace(/[\\/]/g, "-"));
    const p = await latexApi.anlegen(`${wurzel}/${ordner}`, titel, vorlage);
    await latexApi.einlesen(o.vault);
    meldeDateienGeaendert();
    await aktualisiereVault(o.vault);
    oeffneOrdnerKette(o.vault, ordner);
    const haupt = baeumeRef.current[o.vault]?.dateien.find((d) => d.pfad === verbinde(ordner, p.hauptdatei));
    if (haupt) oeffne(o.vault, haupt);
  }

  /** Runs `schritt`, shows its error on the right, and reads the tree again. */
  async function tue(schritt: () => Promise<void>) {
    setAnzeigeFehler(null);
    try {
      await schritt();
    } catch (e) {
      setAnzeigeFehler(String(e));
    }
    await laden();
  }

  async function abgleichKlick() {
    await abgleichen(api, false);
    setZeigeNeu(true);
  }

  /** Files `ps` through `schritt`: gone from the list at once, back with the reason if it fails (FB2737). */
  async function ordneVorschlaegeEin(ps: Vorschlag[], schritt: () => Promise<unknown>) {
    const dabei = new Map(ps.map((p) => [p.kennung, p]));
    setAnzeigeFehler(null);
    setUnterwegs((s) => new Set([...s, ...dabei.keys()]));
    let fehlerText: string | null = null;
    try {
      await schritt();
      // Shown before the slow read below; also drops a read that started before this was filed.
      for (const vault of new Set(ps.map((p) => p.vault))) {
        aktualisiereBaumLokal(vault, (alt) => ({
          ...alt,
          dateien: alt.dateien.map((d) => {
            const p = dabei.get(d.kennung);
            return p ? { ...d, art: p.art, cortex: p.cortex } : d;
          }),
        }));
      }
      const rest = vorschlaegeRef.current.filter((p) => !dabei.has(p.kennung));
      vorschlaegeRef.current = rest;
      merkeCache();
      setVorschlaege(rest);
      setAenderung((a) => (a && dabei.has(a.kennung) ? null : a));
      meldeDateienGeaendert();
    } catch (e) {
      fehlerText = String(e);
    }
    setUnterwegs((s) => new Set([...s].filter((k) => !dabei.has(k))));
    if (fehlerText !== null) setAnzeigeFehler(t(`Einordnen hat nicht geklappt: ${fehlerText}`, `Could not file: ${fehlerText}`));
    if (!(await laden()) || fehlerText !== null) return;
    const offenGeblieben = vorschlaegeRef.current.filter((p) => dabei.has(p.kennung)).length;
    if (offenGeblieben) {
      setAnzeigeFehler(
        t(`Einordnen hat nicht geklappt: Dateien noch offen: ${offenGeblieben}`, `Could not file: files still open: ${offenGeblieben}`),
      );
    }
  }

  function uebernimm(p: Vorschlag, art: string, cortex: string | null) {
    void ordneVorschlaegeEin([{ ...p, art, cortex }], () => api.uebernehmen(p.vault, p.kennung, art, cortex));
  }

  /** `ordner` `null`: every proposal of every vault. */
  function alleZustimmen(vault: string | null, ordner: string | null) {
    const ps = vorschlaege.filter((p) => (vault === null || p.vault === vault) && (ordner === null || ordnerVon(p.pfad) === ordner));
    void ordneVorschlaegeEin(ps, async () => {
      for (const v of new Set(ps.map((p) => p.vault))) await api.alleZustimmen(v, ordner);
    });
  }

  /** Moves or renames `d`; the open file stays open under its new path. */
  function verschiebe(vault: string, d: Datei, nach: string) {
    if (!nach || nach === d.pfad) return;
    void tue(async () => {
      await api.verschieben(vault, d.kennung, nach);
      meldeDateienGeaendert();
      aendereOffene((o) => (gleicheDatei(o, vault, d.kennung) ? { vault, datei: { ...o.datei, pfad: nach } } : o));
    });
  }

  function setzeDateiArt(vault: string, kennung: string, art: string | null, cortex: string | null) {
    aktualisiereBaumLokal(vault, (alt) => {
      const datei = alt.dateien.find((x) => x.kennung === kennung);
      if (!datei || (datei.art === art && datei.cortex === cortex)) return alt;
      return { ...alt, dateien: alt.dateien.map((x) => (x.kennung === kennung ? { ...x, art, cortex } : x)) };
    });
    aendereOffene((o) => (gleicheDatei(o, vault, kennung) ? { vault, datei: { ...o.datei, art, cortex } } : o));
  }

  function setzeQuellenRangLokal(vault: string, cortex: string, rang: QuellenRang) {
    aktualisiereBaumLokal(vault, (alt) => ({
      ...alt,
      quellen_rang: { ...(alt.quellen_rang ?? {}), [cortex]: rang },
    }));
  }

  /** Updates a subject's PDF source rank optimistically without reloading the tree (FB3102, FB3468). */
  function setzeQuellenRang(
    vault: string,
    cortex: string,
    rang: QuellenRang,
    quellen: string[],
    hauptskriptum: string | null,
    hauptKennung?: string | null,
  ) {
    const key = schluessel({ vault, pfad: cortex });
    const aktuell = baeumeRef.current[vault]?.quellen_rang?.[cortex] ?? rang;
    const optimistisch: QuellenRang = { ...aktuell, quellen, hauptskriptum };
    const bestehend = rangStatus.current.get(key);
    const status = bestehend ?? {
      neuesteNr: 0,
      angezeigtNr: 0,
      offen: 0,
      bestaetigtNr: 0,
      bestaetigt: aktuell,
    };
    if (!bestehend) rangStatus.current.set(key, status);
    const nr = ++status.neuesteNr;
    status.angezeigtNr = nr;
    status.offen += 1;
    setAnzeigeFehler(null);
    setzeQuellenRangLokal(vault, cortex, optimistisch);
    const auftrag = aktuell.fach
      ? api.quellenRangSetzen(aktuell.fach, quellen, hauptskriptum)
      : api.cortexHauptskriptumSetzen(vault, cortex, hauptskriptum ? (hauptKennung ?? null) : null);
    void auftrag
      .then(
        (stand) => {
          if (nr > status.bestaetigtNr) {
            status.bestaetigtNr = nr;
            status.bestaetigt = stand;
          }
          if (lebt.current && status.angezeigtNr === nr) {
            setzeQuellenRangLokal(vault, cortex, stand);
          }
        },
        (e) => {
          if (!lebt.current) return;
          setAnzeigeFehler(String(e));
          if (status.angezeigtNr === nr) {
            status.angezeigtNr = status.bestaetigtNr;
            setzeQuellenRangLokal(vault, cortex, status.bestaetigt);
          }
        },
      )
      .finally(() => {
        status.offen -= 1;
        if (status.offen === 0) rangStatus.current.delete(key);
      });
  }

  function verschiebeQuelle(vault: string, cortex: string, rang: QuellenRang, index: number, delta: -1 | 1) {
    const ziel = index + delta;
    if (ziel < 0 || ziel >= rang.quellen.length) return;
    const neu = [...rang.quellen];
    [neu[index], neu[ziel]] = [neu[ziel], neu[index]];
    // Keep a pinned main script on Prio 1, matching `CortexEinstellungen.tsx`.
    const haupt = rang.hauptskriptum !== null ? neu[0] : null;
    setzeQuellenRang(vault, cortex, rang, neu, haupt);
  }

  /** Updates the kind of an already filed file optimistically and rolls back on backend error. */
  function ordneEin(vault: string, d: Datei, art: string, cortex: string | null) {
    if (art === d.art) return;
    const key = schluessel({ vault, pfad: d.kennung });
    const bestehend = artStatus.current.get(key);
    const status = bestehend ?? {
      neuesteNr: 0,
      angezeigtNr: 0,
      offen: 0,
      bestaetigtNr: 0,
      bestaetigt: { art: d.art, cortex: d.cortex },
    };
    if (!bestehend) artStatus.current.set(key, status);
    const nr = ++status.neuesteNr;
    status.angezeigtNr = nr;
    status.offen += 1;
    offeneEinordnungen.current += 1;
    offeneVaults.current.add(vault);
    setAnzeigeFehler(null);
    setzeDateiArt(vault, d.kennung, art, cortex);
    void api
      .einordnen(vault, d.kennung, art, cortex)
      .then(
        () => {
          if (nr > status.bestaetigtNr) {
            status.bestaetigtNr = nr;
            status.bestaetigt = { art, cortex };
            if (lebt.current && status.angezeigtNr < nr) {
              status.angezeigtNr = nr;
              setzeDateiArt(vault, d.kennung, art, cortex);
            }
          }
        },
        (e) => {
          if (!lebt.current) return;
          setAnzeigeFehler(String(e));
          if (status.angezeigtNr === nr) {
            status.angezeigtNr = status.bestaetigtNr;
            setzeDateiArt(vault, d.kennung, status.bestaetigt.art, status.bestaetigt.cortex);
          }
        },
      )
      .finally(() => {
        status.offen -= 1;
        if (status.offen === 0) {
          artStatus.current.delete(key);
        }
        offeneEinordnungen.current -= 1;
        if (offeneEinordnungen.current === 0) {
          const vaultsZumAbgleich = [...offeneVaults.current];
          offeneVaults.current.clear();
          if (lebt.current) {
            if (vaultsZumAbgleich.length === 1) {
              void aktualisiereVault(vaultsZumAbgleich[0]);
            } else if (vaultsZumAbgleich.length > 1) {
              void laden(true);
            }
          }
        }
      });
  }

  /** Where a dragged file would land: a folder of its own vault. */
  function ablageFuerZug(e: DragEvent): Ort | null {
    const o = ablageVon(e.target as Element);
    return o && gezogen.current?.vault === o.vault ? o : null;
  }

  function zugUeber(e: DragEvent) {
    const o = ablageFuerZug(e);
    if (!o) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    setUeber(schluessel(o));
  }

  function zugAb(e: DragEvent) {
    const o = ablageFuerZug(e);
    const g = gezogen.current;
    zugEnde();
    if (!o || !g) return;
    e.preventDefault();
    verschiebe(o.vault, g.datei, verbinde(o.pfad, nameVon(g.datei.pfad)));
  }

  function zugEnde() {
    gezogen.current = null;
    setUeber(null);
  }

  function zielOrt(): Ort | null {
    const hatVault = hier && vaults?.some((v) => v.id === hier.vault);
    const b = hatVault ? baeume[hier.vault] : undefined;
    const ordnerDa =
      hatVault &&
      (!hier.pfad ||
        b?.ordner.includes(hier.pfad) ||
        b?.dateien.some((d) => ordnerVon(d.pfad) === hier.pfad || d.pfad.startsWith(`${hier.pfad}/`)));
    return ordnerDa
      ? hier
      : hatVault
        ? { vault: hier.vault, pfad: "" }
        : vaults?.[0]
          ? { vault: vaults[0].id, pfad: "" }
          : null;
  }

  function oben(art: Neu["art"]) {
    const ziel = zielOrt();
    if (ziel) beginne({ ...ziel, art });
  }

  function artAuswahl(name: string, value: string, onChange: (art: string) => void) {
    return (
      <select aria-label={`Art von ${name}`} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(ARTEN).map(([k, t]) => (
          <option key={k} value={k}>
            {t}
          </option>
        ))}
      </select>
    );
  }

  const woVon = (p: Vorschlag) => ordnerVon(p.pfad) || (vaults?.find((v) => v.id === p.vault)?.name ?? "");

  const neuGruppen = useMemo(() => (neuOffen ? gruppiereVorschlaege(vorschlaege) : []), [neuOffen, vorschlaege]);
  const sichtbareNeuGruppen = useMemo(() => {
    let rest = neuGrenze;
    const out: { key: string; alleAnzahl: number; ps: Vorschlag[] }[] = [];
    for (const [k, ps] of neuGruppen) {
      if (rest <= 0) break;
      const teil = ps.length <= rest ? ps : ps.slice(0, rest);
      out.push({ key: k, alleAnzahl: ps.length, ps: teil });
      rest -= teil.length;
    }
    return out;
  }, [neuGruppen, neuGrenze]);

  function vorschlagZeile(p: Vorschlag) {
    const name = nameVon(p.pfad);
    const a = aenderung?.kennung === p.kennung ? aenderung : null;
    const cortexe = [...new Set([...(baeume[p.vault]?.cortex ?? []), ...(p.cortex ? [p.cortex] : [])])];
    return (
      <li key={p.kennung} className="explorer-vorschlag">
        <span className="explorer-vorschlag-datei">
          <ArtZeichen art={p.art} />
          <span className="explorer-vorschlag-name">{name}</span>
        </span>
        <span className="explorer-vorschlag-pfeil" aria-hidden="true">
          →
        </span>
        {a ? (
          <>
            <select
              className="explorer-vorschlag-eingabe"
              aria-label={t(`Cortex von ${name}`, `Cortex of ${name}`)}
              value={a.cortex ?? ""}
              onChange={(e) => setAenderung({ ...a, cortex: e.target.value || null })}
            >
              <option value="">{t("kein Cortex", "no Cortex")}</option>
              {cortexe.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <span className="explorer-vorschlag-eingabe-typ">
              {artAuswahl(name, a.art, (art) => setAenderung({ ...a, art }))}
            </span>
            <span className="explorer-vorschlag-knoepfe">
              <button onClick={() => uebernimm(p, a.art, a.cortex)}>{t("Speichern", "Save")}</button>
              <button onClick={() => setAenderung(null)}>{t("Abbrechen", "Cancel")}</button>
            </span>
          </>
        ) : (
          <>
            <span
              className={
                p.cortex
                  ? "chip explorer-vorschlag-fach"
                  : "chip explorer-vorschlag-fach explorer-vorschlag-fach-leer"
              }
            >
              {p.cortex ?? t("kein Cortex", "no Cortex")}
            </span>
            <span className="chip explorer-vorschlag-typ">{ARTEN[p.art] ?? p.art}</span>
            <span className="explorer-vorschlag-knoepfe">
              <button onClick={() => uebernimm(p, p.art, p.cortex)}>{t("Zustimmen", "Approve")}</button>
              <button onClick={() => setAenderung({ kennung: p.kennung, art: p.art, cortex: p.cortex })}>{t("Ändern", "Edit")}</button>
            </span>
          </>
        )}
      </li>
    );
  }

  /** The right-click menu of a file (7. 12.): open, lesson, exercise, its kind, rename. */
  function kontextMenue() {
    if (!kontext) return null;
    const { vault, x, y } = kontext;
    const tu = (f: () => void) => () => {
      setKontext(null);
      f();
    };
    if ("k" in kontext) {
      // A folder (8. 12.): the same menu, with what a folder offers today (the "+" of its row).
      const o = { vault, pfad: kontext.k.pfad };
      return (
        <KontextMenue x={x} y={y} ariaLabel={t(`Menü für ${kontext.k.name}`, `Menu for ${kontext.k.name}`)}>
          <button type="button" role="menuitem" onClick={tu(() => beginne({ ...o, art: "notiz" }))}>
            <Zeichen name="notiz" groesse={14} /> {t("Neue Notiz", "New note")}
          </button>
          <button type="button" role="menuitem" onClick={tu(() => beginne({ ...o, art: "ordner" }))}>
            <Zeichen name="ordner" groesse={14} /> {t("Neuer Ordner", "New folder")}
          </button>
          <button type="button" role="menuitem" onClick={tu(() => setLatexNeu(o))}>
            <SymbolBild name="text" /> {t("Neues LaTeX-Projekt", "New LaTeX project")}
          </button>
          <button type="button" role="menuitem" onClick={tu(() => setAufraeumen(o))}>
            <SymbolBild name="eingang" /> {t("Ordner einsortieren lassen", "Sort folder")}
          </button>
          {/* NO6: only a top-level folder can be a Cortex; a folder inside one offers nothing here. */}
          {(kontext.lage?.ist_cortex || kontext.lage?.kann_cortex) && <hr />}
          {(kontext.lage?.ist_cortex || kontext.lage?.kann_cortex) &&
            (kontext.lage.ist_cortex ? (
              <>
                <button type="button" role="menuitem" onClick={tu(() => setEinrichten(o))}>
                  <SymbolBild name="gehirn" /> {t("Cortex neu einrichten", "Reconfigure Cortex")}
                </button>
                <button type="button" role="menuitem" title={t("Die Dateien und der Lernstand bleiben", "Files and learning progress remain")} onClick={tu(() => void tue(() => api.cortexEntfernen(vault, o.pfad)))}>
                  <SymbolBild name="gehirn" /> {t("Cortex entfernen", "Remove Cortex")}
                </button>
              </>
            ) : (
              <button type="button" role="menuitem" onClick={tu(() => setEinrichten(o))}>
                <SymbolBild name="gehirn" /> {t("Zum Cortex machen", "Make Cortex")}
              </button>
            ))}
        </KontextMenue>
      );
    }
    const { d } = kontext;
    const cortex = d.cortex && baeume[vault]?.cortex.includes(d.cortex) ? d.cortex : null;
    const rangInfo = rangFuerPdf(d, baeume[vault]);
    const fehlt = d.da ? undefined : t("Diese Datei ist noch nicht auf diesem Gerät", "This file is not on this device yet");
    const istWindows = detectPlatform(typeof navigator !== "undefined" ? navigator.userAgent : "") === "windows";
    return (
      <KontextMenue x={x} y={y} ariaLabel={t(`Menü für ${nameVon(d.pfad)}`, `Menu for ${nameVon(d.pfad)}`)}>
        <button type="button" role="menuitem" onClick={tu(() => oeffne(vault, d))}>
          <SymbolBild name="oeffnen" /> {t("Öffnen", "Open")}
        </button>
        <button type="button" role="menuitem" onClick={tu(() => oeffneDaneben(vault, d))}>
          <SplitZeichen groesse={16} /> {t("Nebeneinander öffnen", "Open side by side")}
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!d.da}
          title={fehlt}
          onClick={tu(() => {
            setAnzeigeFehler(null);
            void api.externOeffnen(vault, d.kennung).catch((e) => setAnzeigeFehler(String(e)));
          })}
        >
          <SymbolBild name="oeffnen" /> {t("In anderem Programm öffnen", "Open in another app")}
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!d.da}
          title={fehlt}
          onClick={tu(() => {
            setAnzeigeFehler(null);
            void api.imOrdnerAnzeigen(vault, d.kennung).catch((e) => setAnzeigeFehler(String(e)));
          })}
        >
          <SymbolBild name="ordner" /> {t(istWindows ? "Im Explorer anzeigen" : "Im Ordner anzeigen", "Show in folder")}
        </button>
        <hr />
        {["pdf", "md"].includes(endung(d.pfad)) && (
          <button type="button" role="menuitem" disabled={!d.da} title={fehlt} onClick={tu(() => begleite(vault, d))}>
            <SymbolBild name="tutor" /> {t("Mit Tutor durchgehen", "Go through with the tutor")}
          </button>
        )}
        <button type="button" role="menuitem" disabled={!d.da} title={fehlt} onClick={tu(() => { lektionFenster.oeffne({ datei: d.kennung, cortex }); })}>
          <SymbolBild name="buch" /> {t("Lektion erstellen", "Create lesson")}
        </button>
        <button type="button" role="menuitem" disabled={!d.da} title={fehlt} onClick={tu(() => { lektionFenster.oeffne({ datei: d.kennung, cortex, uebung: true }); })}>
          <SymbolBild name="aufgaben" /> {t("Übung erstellen", "Create exercise")}
        </button>
        {endung(d.pfad) === "pdf" && (
          <button
            type="button"
            role="menuitem"
            disabled={!d.da}
            title={fehlt ?? t("Diese PDF als Probeprüfung starten", "Start this PDF as a mock exam")}
            aria-label={t("Probeprüfung starten", "Start mock exam")}
            onClick={tu(() => {
              geheZu("tutor");
              window.dispatchEvent(new CustomEvent("brainfog:probepruefung-starten", { detail: { datei: d.kennung, pfad: d.pfad, cortex } }));
            })}
          >
            <SymbolBild name="uhr" /> {t("Probeprüfung starten", "Start mock exam")}
          </button>
        )}
        {rangInfo && (
          <>
            <hr />
            <span className="explorer-kontext-titel">{t("Quellen-Rangfolge", "Source rank")}</span>
            {!(rangInfo.istHaupt && rangInfo.index === 0) ? (
              <button
                type="button"
                role="menuitem"
                onClick={tu(() => {
                  const neu = rangInfo.rang.hat_leseplan
                    ? [d.pfad, ...rangInfo.rang.quellen.filter((q) => kurzQuelle(q) !== kurzQuelle(d.pfad))]
                    : [d.pfad];
                  setzeQuellenRang(vault, rangInfo.cortex, rangInfo.rang, neu, d.pfad, d.kennung);
                })}
              >
                {t("Als Hauptskriptum (Prio 1)", "Set as main script (Prio 1)")}
              </button>
            ) : (
              <>
                <button type="button" role="menuitemradio" aria-checked="true" disabled>
                  <span className="explorer-kontext-haken">✓</span>
                  {t("Hauptskriptum (Prio 1)", "Main script (Prio 1)")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={tu(() =>
                    setzeQuellenRang(
                      vault,
                      rangInfo.cortex,
                      rangInfo.rang,
                      rangInfo.rang.hat_leseplan ? rangInfo.rang.quellen : [],
                      null,
                      null,
                    ),
                  )}
                >
                  {t("Hauptskriptum entfernen", "Clear main script")}
                </button>
              </>
            )}
            {rangInfo.rang.hat_leseplan && rangInfo.index > 0 && (
              <button
                type="button"
                role="menuitem"
                onClick={tu(() => verschiebeQuelle(vault, rangInfo.cortex, rangInfo.rang, rangInfo.index, -1))}
              >
                {t("Nach oben", "Move up")}
              </button>
            )}
            {rangInfo.rang.hat_leseplan && rangInfo.index >= 0 && rangInfo.index < rangInfo.rang.quellen.length - 1 && (
              <button
                type="button"
                role="menuitem"
                onClick={tu(() => verschiebeQuelle(vault, rangInfo.cortex, rangInfo.rang, rangInfo.index, 1))}
              >
                {t("Nach unten", "Move down")}
              </button>
            )}
          </>
        )}
        {d.art && d.art in ARTEN && (
          <>
            <hr />
            <span className="explorer-kontext-titel">{t("Art", "Type")}</span>
            {Object.entries(ARTEN).map(([k, artLabel]) => (
              <button key={k} type="button" role="menuitemradio" aria-checked={k === d.art} onClick={tu(() => ordneEin(vault, d, k, cortex))}>
                <span className="explorer-kontext-haken">{k === d.art ? "✓" : ""}</span>
                {artLabel}
              </button>
            ))}
          </>
        )}
        <hr />
        <button type="button" role="menuitem" onClick={tu(() => setUmbenannt(d.kennung))}>
          <SymbolBild name="stift" /> {t("Umbenennen", "Rename")}
        </button>
      </KontextMenue>
    );
  }

  function alsLektion(o: Offen) {
    return o.datei.art === "lektion" && !lektionAlsMd.has(`${o.vault}:${o.datei.kennung}`);
  }

  function aufraeumAnsicht(o: Ort) {
    return (
      <AufraeumAnsicht
        key={schluessel(o)}
        vault={o.vault}
        vaultName={vaults?.find((v) => v.id === o.vault)?.name ?? ""}
        ordner={o.pfad}
        undo={letzterSortierLauf?.vault === o.vault ? letzterSortierLauf : null}
        onUndoChange={setLetzterSortierLauf}
        onGeaendert={() => void aktualisiereVault(o.vault)}
        onSchliessen={() => setAufraeumen(null)}
      />
    );
  }

  function spalteInhalt({ id, offen }: Spalte) {
    const istAktiv = id === aktiv;
    if (!offen) {
      // L3, empty state: no `.tex` in any vault yet, and the way to the first project.
      const ohneTex =
        !geteilt &&
        vaults?.length &&
        vaults.every((v) => baeume[v.id]) &&
        !vaults.some((v) => baeume[v.id].dateien.some((d) => endung(d.pfad) === "tex"));
      const leer = (
        <p className="gedaempft explorer-leer">
          {vorschlaege.length > 0
            ? t(
                `Wähle links eine Datei. Für „Lektion daraus“ zuerst oben links unter „Neu (${vorschlaege.length})“ zustimmen.`,
                `Select a file on the left. For "Lesson from this", first approve under "New (${vorschlaege.length})" at top left.`,
              )
            : t("Wähle links eine Datei.", "Select a file on the left.")}
        </p>
      );
      return ohneTex ? (
        <>
          {leer}
          <LatexLeer onNeu={() => setLatexNeu(hier && vaults.some((v) => v.id === hier.vault) ? hier : { vault: vaults[0].id, pfad: "" })} />
        </>
      ) : (
        leer
      );
    }
    const { vault, datei } = offen;
    if (!datei.pfad) return null;
    if (!datei.da) {
      const gdoc = istGoogleDokument(datei.pfad);
      const laedt = laedtDatei === datei.kennung;
      return (
        <div className="explorer-leer">
          <p className="gedaempft">
            {gdoc
              ? t(
                  "Google-Dokument: kann als PDF aus Google Drive geladen werden.",
                  "Google Doc: can be downloaded as a PDF from Google Drive.",
                )
              : t(
                  "Diese Datei kommt noch: Google Drive hat sie auf dieses Gerät noch nicht gebracht.",
                  "This file is still syncing: Google Drive hasn't downloaded it to this device yet.",
                )}
          </p>
          <p>
            <button type="button" disabled={laedtDatei !== null} onClick={() => void herunterladen(vault, datei)}>
              {laedt
                ? gdoc
                  ? t("Lädt als PDF …", "Downloading as PDF …")
                  : t("Lädt …", "Downloading …")
                : gdoc
                  ? t("Jetzt laden als PDF", "Download as PDF")
                  : t("Jetzt laden", "Download now")}
            </button>
          </p>
          {istAktiv && ladeFehler && (
            <div className="explorer-abgleich-fehler" role="status">
              <p className="explorer-abgleich-grund">{ladeFehler.grund}</p>
              {(ladeFehler.schritt || ladeFehler.einstellungen) && (
                <p className="explorer-abgleich-schritt">
                  {ladeFehler.einstellungen ? schrittMitLink(ladeFehler.schritt, ladeFehler.einstellungen) : ladeFehler.schritt}
                </p>
              )}
              {ladeFehler.details && (
                <details className="explorer-abgleich-details">
                  <summary>{t("Details", "Details")}</summary>
                  <pre>{ladeFehler.details}</pre>
                </details>
              )}
            </div>
          )}
        </div>
      );
    }
    const art = endung(datei.pfad);
    // In the PDF's bar only symbols, so it stays one slim row as in the tutor's sidebar (4. 12.).
    const kurz = art === "pdf";
    const cortex = datei.cortex && baeume[vault]?.cortex.includes(datei.cortex) ? datei.cortex : null;
    const erlaubt = Boolean(datei.cortex) || kurz || istVisionBildEndung(art);
    // At the open file (VR1821, #1879, #2013): PDFs and Vision images also allow Lektion/Übung without a Cortex (`cortex: null`), matching the context menu.
    const lektion = erlaubt && (
      <button
        type="button"
        className="mit-symbol"
        aria-label={t("Lektion daraus", "Lesson from this")}
        title={t("Lektion daraus", "Lesson from this")}
        onClick={() => {
          lektionFenster.oeffne({ datei: datei.kennung, ...(cortex ? {} : { cortex: null }) });
        }}
      >
        <SymbolBild name="buch" />
        {!kurz && t("Lektion", "Lesson")}
      </button>
    );
    // Beside it the exercise (0.7, A7, #1879): stay in Dateien while preparing; Go/Los switches to Tutor.
    const uebung = erlaubt && (
      <button
        type="button"
        className="mit-symbol"
        aria-label={t("Übung daraus", "Exercise from this")}
        title={t("Übung daraus", "Exercise from this")}
        onClick={() => {
          lektionFenster.oeffne({ datei: datei.kennung, ...(cortex ? {} : { cortex: null }), uebung: true });
        }}
      >
        {/* The bar of a PDF has the pen as a tool already. */}
        <SymbolBild name={kurz ? "aufgaben" : "stift"} />
        {!kurz && t("Übung", "Exercise")}
      </button>
    );
    const pdfBoard = kurz && (
      <button
        type="button"
        className="mit-symbol"
        aria-label={t("PDF-Board öffnen", "Open PDF board")}
        title={t("Festes Begleit-Board für dieses PDF öffnen", "Open dedicated companion board for this PDF")}
        onClick={() => begleite(vault, datei)}
      >
        <SymbolBild name="uebersicht" />
      </button>
    );
    // Without a Cortex, explain why "Lektion daraus" / "Übung daraus" are missing on non-PDF files.
    const neuOffen = !datei.cortex && vorschlaege.some((p) => p.vault === vault && p.kennung === datei.kennung);
    const warum = neuOffen
      ? t(`erst unter „Neu (${vorschlaege.length})“ zustimmen`, `approve under "New (${vorschlaege.length})" first`)
      : t("erst in einen Cortex legen", "place in a Cortex first");
    const kopf = erlaubt ? (
      <>
        {lektion}
        {uebung}
        {pdfBoard}
      </>
    ) : (
      <>
        <span className="gedaempft klein">{t(`Für Lektion oder Übung ${warum}.`, `For lesson or exercise: ${warum}.`)}</span>
        {pdfBoard}
      </>
    );
    if (art === "pdf") {
      return (
        <PdfFenster
          key={datei.kennung}
          datei={datei.pfad}
          seite={1}
          lesen={() => api.lesen(vault, datei.kennung)}
          meta={api.meta ? () => api.meta(vault, datei.kennung) : undefined}
          cacheSchluessel={`datei:${vault}:${datei.kennung}`}
          schreiben={(_d, daten, stand) => api.pdfSchreiben(vault, datei.kennung, daten, stand)}
          notizenLesen={() => api.pdfNotizen(vault, datei.kennung)}
          notizSetzen={(_d, s, x, y, t) => api.pdfNotizSetzen(vault, datei.kennung, s, x, y, t)}
          notizBearbeiten={(_d, id, t) => api.pdfNotizBearbeiten(vault, datei.kennung, id, t)}
          notizLoeschen={(_d, id) => api.pdfNotizLoeschen(vault, datei.kennung, id)}
          kennung={datei.kennung}
          cortex={datei.cortex ?? undefined}
          onFehler={setAnzeigeFehler}
          kopf={kopf}
          arbeitsortMerken={istAktiv}
          merkeOrt={`datei:${vault}:${datei.kennung}`}
        />
      );
    }
    if (art === "whiteboard") {
      return (
        <WhiteboardDatei
          key={datei.kennung}
          api={api}
          vault={vault}
          kennung={datei.kennung}
          onOeffne={(id) => {
            void api.brettOeffnen(id).then(() => geheZu("tutor"), (e) => setAnzeigeFehler(String(e)));
          }}
        />
      );
    }
    if (art === "md") {
      if (alsLektion(offen)) {
        return (
          <LektionDatei
            key={datei.kennung}
            api={api}
            vault={vault}
            datei={datei}
            dateien={baeume[vault]?.dateien ?? []}
            onFehltKopf={() => setLektionAlsMd((s) => new Set(s).add(`${vault}:${datei.kennung}`))}
          />
        );
      }
      return (
        <MdDatei
          key={datei.kennung}
          api={api}
          vault={vault}
          datei={datei}
          dateien={baeume[vault]?.dateien ?? []}
          onLink={(link) => folge(vault, datei, link)}
          onOeffne={(d) => oeffne(vault, d)}
          onUmbenennen={(name) => {
            const rohPruefung = pruefeDateiname(name);
            if (!rohPruefung.ok) {
              setAnzeigeFehler(rohPruefung.fehler);
              return;
            }
            const mitEndung = pruefeDateiname(mitMd(rohPruefung.name));
            if (!mitEndung.ok) {
              setAnzeigeFehler(mitEndung.fehler);
              return;
            }
            verschiebe(vault, datei, verbinde(ordnerVon(datei.pfad), mitEndung.name));
          }}
        />
      );
    }
    const externOeffnen = () => {
      setAnzeigeFehler(null);
      void api.externOeffnen(vault, datei.kennung).catch((e) => setAnzeigeFehler(String(e)));
    };
    if (istBildEndung(art)) {
      return (
        <BildDatei
          key={datei.kennung}
          api={api}
          vault={vault}
          datei={datei}
          kopf={kopf}
          onExternOeffnen={externOeffnen}
        />
      );
    }
    const vaultPfad = vaults?.find((v) => v.id === vault)?.pfad;
    if (art === "tex" && vaultPfad) {
      return (
        <TexDatei
          key={datei.kennung}
          api={api}
          vault={vault}
          vaultPfad={vaultPfad}
          datei={datei}
          onDateienNeu={() => void latexApi.einlesen(vault).then(() => aktualisiereVault(vault), () => {})}
        />
      );
    }
    if (istOfficeEndung(art) || istTextEndung(art)) {
      return (
        <DokumentDatei
          key={datei.kennung}
          api={api}
          vault={vault}
          datei={datei}
          onExternOeffnen={externOeffnen}
        />
      );
    }
    return (
      <div className="explorer-leer">
        <p className="gedaempft">{t("Diese Art Datei kann die App noch nicht zeigen.", "This file type cannot be displayed yet.")}</p>
        <button type="button" className="mit-symbol" onClick={externOeffnen}>
          <SymbolBild name="oeffnen" />
          {t("In anderem Programm öffnen", "Open in another app")}
        </button>
      </div>
    );
  }

  const volleBaeume = useMemo(() => {
    const out: Record<string, Knoten[]> = {};
    if (!vaults) return out;
    for (const v of vaults) {
      const b = baeume[v.id];
      if (b) out[v.id] = baueBaum(b.dateien, b.ordner, b.cortex);
    }
    return out;
  }, [vaults, baeume]);

  const cortexSets = useMemo(() => {
    const out: Record<string, ReadonlySet<string>> = {};
    if (!vaults) return out;
    for (const v of vaults) {
      const b = baeume[v.id];
      if (b) out[v.id] = new Set(b.cortex);
    }
    return out;
  }, [vaults, baeume]);

  const alleDateien = useMemo(() => {
    if (!vaults) return [] as Datei[];
    return vaults.flatMap((v) => baeume[v.id]?.dateien ?? []);
  }, [vaults, baeume]);

  const gesamtZaehler = useMemo(() => zaehleDateiTypen(alleDateien), [alleDateien]);

  const suchTreffer = useMemo(
    () => (gefilterteSuche ? alleDateien.filter((d) => passtZuExplorerFilter(d, "alle", gefilterteSuche)) : alleDateien),
    [alleDateien, gefilterteSuche],
  );

  const filterZaehler = useMemo(() => zaehleDateiTypen(suchTreffer), [suchTreffer]);

  const filterOptionen = useMemo<DateiTypFilter[]>(
    () => ["alle", ...DATEI_TYP_REIHENFOLGE.filter((k) => gesamtZaehler[k] > 0 || typFilter === k)],
    [gesamtZaehler, typFilter],
  );

  const filterAktiv = gefilterteSuche !== "" || typFilter !== "alle";

  const { sichtbareBaeume, trefferAnzahl } = useMemo(() => {
    if (!filterAktiv || !vaults) return { sichtbareBaeume: volleBaeume, trefferAnzahl: alleDateien.length };
    const out: Record<string, Knoten[]> = {};
    let anzahl = 0;
    for (const v of vaults) {
      const b = baeume[v.id];
      if (!b) continue;
      const treffer = b.dateien.filter((d) => passtZuExplorerFilter(d, typFilter, gefilterteSuche));
      anzahl += treffer.length;
      out[v.id] = baueBaum(treffer, [], b.cortex);
    }
    return { sichtbareBaeume: out, trefferAnzahl: anzahl };
  }, [vaults, baeume, volleBaeume, alleDateien.length, filterAktiv, typFilter, gefilterteSuche]);

  const typLabel = (typ: DateiTypFilter) => {
    switch (typ) {
      case "alle":
        return t("Alle", "All");
      case "pdf":
        return "PDF";
      case "latex":
        return "LaTeX";
      case "notiz":
        return t("Notizen", "Notes");
      case "bild":
        return t("Bilder", "Images");
    }
  };

  const sucheTrim = suche.trim();
  const leerMeldung = sucheTrim
    ? typFilter === "alle"
      ? t(`Keine Treffer für „${sucheTrim}“.`, `No matches for "${sucheTrim}".`)
      : t(`Keine Treffer für „${sucheTrim}“ in ${typLabel(typFilter)}.`, `No matches for "${sucheTrim}" in ${typLabel(typFilter)}.`)
    : t(`Keine Treffer für „${typLabel(typFilter)}“.`, `No matches for "${typLabel(typFilter)}".`);

  const baumAktionenRef = useRef<BaumAktionen>(null!);
  baumAktionenRef.current = {
    klappe,
    beginne,
    lege,
    oeffne,
    herunterladen,
    brettOeffnen,
    verschiebe,
    zugStart: (vault, datei) => {
      gezogen.current = { vault, datei };
    },
    zugEnde,
    setPlus,
    setNeu,
    setUmbenannt,
    setLatexNeu,
    setAnzeigeFehler,
    dateiKontext: (vault, d, x, y) => setKontext({ vault, d, x, y }),
    ordnerKontext: (vault, k, x, y) => {
      setKontext({ vault, k, x, y });
      // The Cortex entries wait for the core's answer; until then the menu has the rest.
      void api.cortexLage(vault, k.pfad).then(
        (lage) => setKontext((alt) => (alt && "k" in alt && alt.k === k ? { ...alt, lage } : alt)),
        () => {},
      );
    },
  };

  let baum;
  if (fehler) {
    baum = (
      <div role="alert">
        <p className="fehler">{t(`Die Dateien lassen sich nicht lesen: ${fehler}`, `Could not load files: ${fehler}`)}</p>
        <button onClick={() => void laden()}>{t("Erneut versuchen", "Try again")}</button>
      </div>
    );
  } else if (!vaults) {
    baum = langsam ? <p className="gedaempft">{t("Die Dateien werden gelesen …", "Loading files …")}</p> : null;
  } else if (vaults.length === 0) {
    baum = <p className="gedaempft">{t("Hier ist noch kein Ordner eingerichtet. Beim ersten Start wählst du deine Vaults.", "No folder configured yet. Choose your vaults on first start.")}</p>;
  } else if (filterAktiv && trefferAnzahl === 0) {
    baum = (
      <div className="explorer-filter-leer" data-testid="explorer-filter-leer" role="status">
        <p>{leerMeldung}</p>
        <button
          type="button"
          data-testid="explorer-filter-reset"
          onClick={() => {
            setTypFilter("alle");
            setSuche("");
          }}
        >
          {t("Filter zurücksetzen", "Reset filters")}
        </button>
      </div>
    );
  } else {
    baum = (
      <ExplorerBaum
        vaults={vaults}
        baeume={baeume}
        sichtbareBaeume={sichtbareBaeume}
        cortexSets={cortexSets}
        auf={auf}
        filterAktiv={filterAktiv}
        offen={offen}
        neu={neu}
        umbenannt={umbenannt}
        plus={plus}
        ueber={ueber}
        sprache={sprache}
        baumRef={baumRef}
        aktionenRef={baumAktionenRef}
      />
    );
  }

  // The cleanup view takes the whole side; the two files come back after it.
  const zweiSpalten = geteilt && !aufraeumen;
  const splitText = geteilt ? t("Split schließen", "Close split") : t("Nebeneinander", "Side by side");
  const zeile = abgleichText(abgleich, new Date());

  // In the dialog of new files while that is open, else above the file: always where he looks (FB2737).
  const fehlerBox = anzeigeFehler && (
    <div className="explorer-fehler" role="alert" data-testid="explorer-fehler">
      <p className="fehler">{anzeigeFehler}</p>
      <button
        type="button"
        className="explorer-fehler-zu"
        aria-label={t("Fehlermeldung schließen", "Close error message")}
        title={t("Schließen", "Close")}
        onClick={() => setAnzeigeFehler(null)}
      >
        ×
      </button>
    </div>
  );

  return (
    <div ref={explorerRef} className="explorer" style={{ "--baum-breite": `${breite}px` } as CSSProperties}>
      <nav
        ref={baumRef}
        className="explorer-baum"
        onScroll={(e) => baumScroll.set(api, e.currentTarget.scrollTop)}
        aria-label={t("Dateien", "Files")}
        data-testid="explorer-baum"
        onDragOver={zugUeber}
        onDrop={zugAb}
      >
        <div className="baum-kopf-aktionen explorer-symbole" ref={neuRef}>
          <div className="explorer-suche-feld">
            <input
              ref={sucheRef}
              type="search"
              className="explorer-suche"
              placeholder={t("Suchen", "Search")}
              aria-label={t("Dateien suchen", "Search files")}
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              onKeyDown={(e) => {
                // The input method keeps the key (no preventDefault), but its Escape must not close anything around the field.
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
                  if (e.key === "Escape") e.stopPropagation();
                  return;
                }
                if (e.key === "Escape" && suche !== "") {
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopPropagation();
                  setSuche("");
                }
              }}
            />
            {suche !== "" && (
              <button
                type="button"
                className="explorer-suche-leeren"
                data-testid="explorer-suche-leeren"
                aria-label={t("Suche leeren", "Clear search")}
                title={t("Suche leeren", "Clear search")}
                onClick={() => {
                  setSuche("");
                  sucheRef.current?.focus();
                }}
              >
                ×
              </button>
            )}
          </div>
          {vorschlaege.length > 0 && (
            <button
              className="baum-knopf explorer-neu-knopf"
              aria-label={t(`Neu (${vorschlaege.length})`, `New (${vorschlaege.length})`)}
              title={t("Neue Dateien", "New files")}
              aria-haspopup="dialog"
              aria-expanded={zeigeNeu}
              onClick={() => setZeigeNeu(!zeigeNeu)}
            >
              <ArtZeichen art="neu" />
              <span className="explorer-zahl">{vorschlaege.length}</span>
            </button>
          )}
          <button className="baum-knopf" aria-label={t("Neue Notiz", "New note")} title={t("Neue Notiz", "New note")} disabled={!vaults?.length} onClick={() => oben("notiz")}>
            <Zeichen name="notiz-neu" groesse={15} />
          </button>
          <button className="baum-knopf" aria-label={t("Neuer Ordner", "New folder")} title={t("Neuer Ordner", "New folder")} disabled={!vaults?.length} onClick={() => oben("ordner")}>
            <Zeichen name="ordner-neu" groesse={15} />
          </button>
          <button
            className="baum-knopf explorer-abgleich"
            aria-label={vorschlaege.length ? t(`Abgleich, ${vorschlaege.length} neu`, `Sync, ${vorschlaege.length} new`) : t("Abgleich", "Sync")}
            title={zeile ? t(`Abgleich (${zeile.text})`, `Sync (${zeile.text})`) : t("Abgleich", "Sync")}
            disabled={abgleich.laeuft}
            onClick={() => void abgleichKlick()}
          >
            <Zeichen name="abgleich" groesse={15} />
            {vorschlaege.length > 0 && <span className="explorer-punkt" data-testid="abgleich-punkt" aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="explorer-aufraeumen-knopf"
            disabled={!vaults?.length}
            aria-pressed={Boolean(aufraeumen)}
            title={t("Dateien im Ordner automatisch sortieren", "Automatically organize files in folder")}
            onClick={() => {
              const ziel = zielOrt();
              if (ziel) setAufraeumen(aufraeumen ? null : ziel);
            }}
          >
            {t("Aufräumen", "Clean up")}
          </button>
          <button
            type="button"
            className="baum-knopf"
            aria-label={splitText}
            title={splitText}
            disabled={!vaults?.length || aufraeumen !== null}
            onClick={() => (geteilt ? schliesseSpalte(offen ? 1 - aktiv : aktiv) : zurAnderenSpalte())}
          >
            <SplitZeichen groesse={15} />
          </button>
        </div>
        {!fehler && vaults && vaults.length > 0 && alleDateien.length > 0 && filterOptionen.length > 1 && (
          <div
            className="auswahl explorer-typ-filter"
            role="group"
            aria-label={t("Nach Dateityp filtern", "Filter by file type")}
            data-testid="explorer-typ-filter"
          >
            {filterOptionen.map((typ) => (
              <button
                key={typ}
                type="button"
                aria-pressed={typFilter === typ}
                data-testid={`explorer-typ-${typ}`}
                onClick={() => setTypFilter(typ)}
              >
                <span>{typLabel(typ)}</span>
                <span className="explorer-typ-filter-zahl">{filterZaehler[typ]}</span>
              </button>
            ))}
          </div>
        )}
        {zeile?.fehler && (
          <div className="explorer-abgleich-fehler" role="status" data-testid="abgleich-fehler">
            <p className="explorer-abgleich-zeile fehler" title={zeile.titel} data-testid="abgleich-zeile">
              {zeile.text}
            </p>
            {zeile.gruende?.map((g) => (
              <p key={g} className="explorer-abgleich-grund">
                {g}
              </p>
            ))}
            {(zeile.schritt || zeile.einstellungen) && (
              <p className="explorer-abgleich-schritt">
                {zeile.einstellungen ? schrittMitLink(zeile.schritt, zeile.einstellungen) : zeile.schritt}
              </p>
            )}
            <div className="explorer-abgleich-aktionen">
              <button type="button" onClick={() => void abgleichKlick()} disabled={abgleich.laeuft}>
                {t("Erneut versuchen", "Try again")}
              </button>
            </div>
            {zeile.details && (
              <details className="explorer-abgleich-details">
                <summary>{t("Details", "Details")}</summary>
                <pre>{zeile.details}</pre>
              </details>
            )}
          </div>
        )}
        {baum}
      </nav>
      <div className="explorer-ziehgriff" aria-label={t("Breite des Baums anpassen", "Adjust tree width")} title={t("Ziehen, Doppelklick: Standardbreite", "Drag, double-click: default width")} {...griff} />
      <div
        ref={spaltenRef}
        className="explorer-spalten"
        data-geteilt={zweiSpalten ? "" : undefined}
        data-gestapelt={gestapelt ? "" : undefined}
        style={{ "--split-rechts": `${splitRechts}%` } as CSSProperties}
      >
        {(zweiSpalten ? spalten : spalten.filter((s) => s.id === aktiv)).flatMap((s, i) => {
          const istAktiv = s.id === aktiv;
          const name = s.offen?.datei.pfad ? nameVon(s.offen.datei.pfad) : t("Leer", "Empty");
          const spalte = (
            <section
              key={s.id}
              className="explorer-spalte"
              aria-label={zweiSpalten ? name : t("Datei", "File")}
              aria-current={zweiSpalten && istAktiv ? "true" : undefined}
              onPointerDownCapture={() => aktiviere(s.id)}
              onFocusCapture={() => aktiviere(s.id)}
            >
              {zweiSpalten && (
                <header className="explorer-spalte-kopf">
                  <span className="explorer-spalte-name" title={name}>
                    {name}
                  </span>
                  {istAktiv && <span className="explorer-spalte-aktiv">{t("aktiv", "active")}</span>}
                  <button
                    type="button"
                    className="explorer-spalte-zu"
                    aria-label={t(`Spalte schließen: ${name}`, `Close column: ${name}`)}
                    title={t("Spalte schließen", "Close column")}
                    onClick={() => schliesseSpalte(s.id)}
                  >
                    <Zeichen name="zu" groesse={14} />
                  </button>
                </header>
              )}
              <div
                ref={istAktiv ? inhaltRef : undefined}
                className="explorer-inhalt"
                onScroll={(e) => {
                  if (istAktiv && offen && endung(offen.datei.pfad) !== "pdf" && wiederherstellungAktivRef.current !== offen.datei.kennung) {
                    arbeitsort.aktualisiereScroll(e.currentTarget.scrollTop);
                  }
                }}
              >
                {istAktiv && !neuOffen && fehlerBox}
                {aufraeumen ? aufraeumAnsicht(aufraeumen) : spalteInhalt(s)}
              </div>
            </section>
          );
          if (i === 0) return [spalte];
          return [
            <div
              key="griff"
              className="explorer-ziehgriff explorer-split-griff"
              aria-label={t("Breite der Spalten anpassen", "Adjust column width")}
              title={t("Ziehen, Doppelklick: gleich breit", "Drag, double-click: equal width")}
              {...splitGriff}
            />,
            spalte,
          ];
        })}
      </div>
      {neuOffen && (
        <section
          ref={neuDialogRef}
          className="explorer-neu"
          role="dialog"
          aria-label={t("Neue Dateien", "New files")}
        >
          <div className="explorer-neu-kopf">
            <div className="explorer-neu-titel">
              <span>{t(`Neue Dateien (${vorschlaege.length})`, `New files (${vorschlaege.length})`)}</span>
              <p className="explorer-neu-hinweis gedaempft">
                {t(
                  "Ordner bleiben gleich — prüfe pro Datei Fach (Cortex) und Typ.",
                  "Folders stay unchanged — check subject (Cortex) and type per file.",
                )}
              </p>
            </div>
            <button
              className="explorer-alle"
              aria-label={t("Allen neuen Dateien zustimmen", "Approve all new files")}
              title={t("Allen neuen Dateien zustimmen", "Approve all new files")}
              onClick={() => alleZustimmen(null, null)}
            >
              {t("Alle zustimmen", "Approve all")}
            </button>
            <button className="explorer-neu-zu" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => setZeigeNeu(false)}>
              ×
            </button>
          </div>
          {fehlerBox}
          <div className="explorer-neu-koerper">
            <div className="explorer-neu-spalten" aria-hidden="true">
              <span>{t("Datei", "File")}</span>
              <span />
              <span>{t("Fach / Cortex", "Subject / Cortex")}</span>
              <span>{t("Typ", "Type")}</span>
              <span>{t("Aktion", "Action")}</span>
            </div>
            <ul className="explorer-neu-liste">
              {sichtbareNeuGruppen.map(({ key: k, alleAnzahl, ps }) => (
                <Fragment key={k}>
                  <li className="explorer-neu-ordner">
                    <span className="explorer-neu-ordner-name">
                      <Zeichen name="ordner" groesse={14} />
                      <span>
                        {woVon(ps[0])} ({alleAnzahl})
                      </span>
                    </span>
                    <button
                      className="explorer-alle"
                      aria-label={t(`Alle in ${woVon(ps[0])} zustimmen`, `Approve all in ${woVon(ps[0])}`)}
                      title={t(`Alle in ${woVon(ps[0])} zustimmen`, `Approve all in ${woVon(ps[0])}`)}
                      onClick={() => alleZustimmen(ps[0].vault, ordnerVon(ps[0].pfad))}
                    >
                      {t("Alle zustimmen", "Approve all")}
                    </button>
                  </li>
                  {ps.map(vorschlagZeile)}
                </Fragment>
              ))}
            </ul>
            {vorschlaege.length > neuGrenze && (
              <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "center", padding: "var(--s2) var(--s4) var(--s3)" }}>
                <button
                  type="button"
                  data-testid="explorer-neu-mehr"
                  onClick={() => setNeuGrenze((g) => g + NEU_STUECK)}
                >
                  {t(
                    `Mehr anzeigen (${vorschlaege.length - neuGrenze} weitere)`,
                    `Show more (${vorschlaege.length - neuGrenze} more)`,
                  )}
                </button>
              </div>
            )}
          </div>
        </section>
      )}
      {kontextMenue()}
      {latexNeu && (
        <LatexNeuDialog ort={latexNeu.pfad} onAnlegen={(titel, vorlage) => legeLatexAn(latexNeu, titel, vorlage)} onSchliessen={() => setLatexNeu(null)} />
      )}
      {einrichten && (
        <CortexEinrichten
          api={api}
          vault={einrichten.vault}
          ordner={einrichten.pfad}
          onZu={() => setEinrichten(null)}
          onFertig={() => {
            setEinrichten(null);
            void laden();
          }}
        />
      )}
    </div>
  );
}

/** Event handlers passed to the memoized tree via a stable ref so typing in search triggers 0 tree re-renders. */
interface BaumAktionen {
  klappe: (o: Ort) => void;
  beginne: (n: Neu) => void;
  lege: (n: Neu, name: string) => Promise<void>;
  oeffne: (vault: string, datei: Datei) => void;
  herunterladen: (vault: string, datei: Datei) => Promise<void>;
  brettOeffnen: (vault: string, datei: Datei) => Promise<void>;
  verschiebe: (vault: string, d: Datei, nach: string) => void;
  zugStart: (vault: string, datei: Datei) => void;
  zugEnde: () => void;
  setPlus: (id: string | null) => void;
  setNeu: (n: Neu | null) => void;
  setUmbenannt: (id: string | null) => void;
  setLatexNeu: (o: Ort | null) => void;
  setAnzeigeFehler: (f: string | null) => void;
  dateiKontext: (vault: string, d: Datei, x: number, y: number) => void;
  ordnerKontext: (vault: string, k: Knoten, x: number, y: number) => void;
}

type FlacheZeile =
  | { art: "neu"; key: string; neu: Neu; tiefe: number }
  | { art: "ordner"; key: string; knoten: Knoten; istAuf: boolean; tiefe: number }
  | { art: "datei"; key: string; datei: Datei; tiefe: number };

function flachlegen(
  vault: string,
  knoten: readonly Knoten[],
  ordner: string,
  tiefe: number,
  auf: ReadonlySet<string>,
  filterAktiv: boolean,
  neu: Neu | null,
  out: FlacheZeile[],
) {
  if (neu && neu.vault === vault && neu.pfad === ordner) {
    out.push({ art: "neu", key: `neu:${ordner}`, neu, tiefe });
  }
  for (const k of knoten) {
    if (k.kinder) {
      const istAuf = auf.has(schluessel({ vault, pfad: k.pfad })) || filterAktiv;
      out.push({ art: "ordner", key: `o:${k.pfad}`, knoten: k, istAuf, tiefe });
      if (istAuf) {
        flachlegen(vault, k.kinder, k.pfad, tiefe + 1, auf, filterAktiv, neu, out);
      }
    } else if (k.datei) {
      out.push({ art: "datei", key: `d:${k.datei.kennung}`, datei: k.datei, tiefe });
    }
  }
}

interface ExplorerBaumProps {
  vaults: readonly DateiVault[];
  baeume: Record<string, Baum>;
  sichtbareBaeume: Record<string, Knoten[]>;
  cortexSets: Record<string, ReadonlySet<string>>;
  auf: ReadonlySet<string>;
  filterAktiv: boolean;
  offen: Offen | null;
  neu: Neu | null;
  umbenannt: string | null;
  plus: string | null;
  ueber: string | null;
  sprache: AppSprache;
  baumRef: RefObject<HTMLElement | null>;
  aktionenRef: RefObject<BaumAktionen>;
}

/** Memoized, windowed file tree: depends only on debounced filter state and renders <= 80 rows for large vaults. */
const ExplorerBaum = memo(function ExplorerBaum({
  vaults,
  baeume,
  sichtbareBaeume,
  cortexSets,
  auf,
  filterAktiv,
  offen,
  neu,
  umbenannt,
  plus,
  ueber,
  sprache,
  baumRef,
  aktionenRef,
}: ExplorerBaumProps) {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const rangText = (index: number, istHaupt: boolean) =>
    istHaupt && index === 0 ? t("Prio 1 · Haupt", "Prio 1 · Main") : `Prio ${index + 1}`;
  const rangLabel = (index: number, istHaupt: boolean) =>
    istHaupt
      ? t(`Priorität ${index + 1} · Hauptskriptum`, `Priority ${index + 1} · Main script`)
      : t(`Priorität ${index + 1}`, `Priority ${index + 1}`);

  const flacheVaults = useMemo(() => {
    let gesamt = 0;
    const liste: { vault: DateiVault; cortex: ReadonlySet<string>; zeilen: FlacheZeile[]; offset: number }[] = [];
    for (const v of vaults) {
      const knoten = sichtbareBaeume[v.id];
      const cortex = cortexSets[v.id];
      if (!knoten || !cortex) continue;
      const zeilen: FlacheZeile[] = [];
      flachlegen(v.id, knoten, "", 0, auf, filterAktiv, neu, zeilen);
      liste.push({ vault: v, cortex, zeilen, offset: gesamt });
      gesamt += zeilen.length + 1;
    }
    return { liste, gesamt };
  }, [vaults, sichtbareBaeume, cortexSets, auf, filterAktiv, neu]);

  const [fenster, setFenster] = useState({
    start: 0,
    anzahl: Math.ceil(BAUM_FALLBACK_HOEHE / BAUM_ZEILEN_HOEHE),
  });

  useEffect(() => {
    const el = baumRef.current;
    if (!el) return;
    const aktualisiere = () => {
      const start = Math.floor(el.scrollTop / BAUM_ZEILEN_HOEHE);
      const hoehe = el.clientHeight || BAUM_FALLBACK_HOEHE;
      const anzahl = Math.ceil(hoehe / BAUM_ZEILEN_HOEHE);
      setFenster((alt) => (alt.start === start && alt.anzahl === anzahl ? alt : { start, anzahl }));
    };
    aktualisiere();
    el.addEventListener("scroll", aktualisiere, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(aktualisiere) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", aktualisiere);
      ro?.disconnect();
    };
  }, [baumRef]);

  const virtualisiert = flacheVaults.gesamt > BAUM_VIRTUAL_SCHWELLE;
  const maxStart = Math.max(0, flacheVaults.gesamt - fenster.anzahl);
  const aktStart = Math.min(fenster.start, maxStart);
  const erster = virtualisiert ? Math.max(0, aktStart - BAUM_OVERSCAN) : 0;
  const letzter = virtualisiert ? aktStart + fenster.anzahl + BAUM_OVERSCAN : Number.POSITIVE_INFINITY;

  useEffect(() => {
    const el = baumRef.current;
    if (virtualisiert && el) {
      const maxScrollTop = maxStart * BAUM_ZEILEN_HOEHE;
      if (el.scrollTop > maxScrollTop) {
        el.scrollTop = maxScrollTop;
      }
    }
    setFenster((alt) => (alt.start > maxStart ? { ...alt, start: maxStart } : alt));
  }, [baumRef, flacheVaults.gesamt, maxStart, virtualisiert]);

  const menueZu = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    aktionenRef.current.setPlus(null);
  };

  function zeileRendern(vault: string, cortex: ReadonlySet<string>, z: FlacheZeile) {
    const einrueckung = z.tiefe > 0 ? { paddingLeft: `calc(${z.tiefe} * (var(--s1) * 2 + 9px))` } : undefined;
    if (z.art === "neu") {
      return (
        <li key={z.key} style={einrueckung}>
          <NameFeld
            bezeichnung={z.neu.art === "notiz" ? "Name der Notiz" : "Name des Ordners"}
            onAbbruch={() => aktionenRef.current.setNeu(null)}
            onFertig={(name) => void aktionenRef.current.lege(z.neu, name)}
          />
        </li>
      );
    }
    if (z.art === "ordner") {
      const k = z.knoten;
      const o = { vault, pfad: k.pfad };
      const id = schluessel(o);
      // The folders the app made and fills in a Cortex are no ordinary folders: they show their kind.
      const appArt = cortex.has(ordnerVon(k.pfad)) ? appOrdnerArt(k.name) : undefined;
      const istCortex = cortex.has(k.pfad);
      return (
        <li key={z.key} style={einrueckung}>
          <div
            className="baum-zeile explorer-ordner"
            data-app-ordner={appArt}
            data-ablage-vault={vault}
            data-ablage-pfad={k.pfad}
            data-ablage-ziel={ueber === id ? "" : undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              aktionenRef.current.ordnerKontext(vault, k, e.clientX, e.clientY);
            }}
          >
            <button
              className="baum-ordner"
              aria-expanded={z.istAuf}
              title={istCortex ? `${k.name} · Cortex` : appArt ? `${k.name} · von der App verwaltet` : k.name}
              onClick={() => aktionenRef.current.klappe(o)}
            >
              <span className="baum-pfeil" aria-hidden="true">
                <Zeichen name="pfeil" />
              </span>
              {appArt && (
                <span className="explorer-app-zeichen" aria-hidden="true">
                  <ArtZeichen art={appArt} />
                </span>
              )}
              <span className="baum-titel">{k.name}</span>
              {istCortex && <span className="gedaempft">Cortex</span>}
              {appArt && <span className="gedaempft">App</span>}
            </button>
            <button
              className="baum-knopf explorer-plus"
              aria-label={`Neu in ${k.name}`}
              title={`Neu in ${k.name}`}
              aria-haspopup="menu"
              aria-expanded={plus === id}
              onClick={() => aktionenRef.current.setPlus(plus === id ? null : id)}
            >
              <Zeichen name="plus" groesse={14} />
            </button>
            {plus === id && (
              <div className="explorer-menue" role="menu" aria-label={`Neu in ${k.name}`} onKeyDown={menueZu}>
                <button role="menuitem" autoFocus onClick={() => aktionenRef.current.beginne({ ...o, art: "notiz" })}>
                  <Zeichen name="notiz" groesse={14} />
                  Notiz
                </button>
                <button role="menuitem" onClick={() => aktionenRef.current.beginne({ ...o, art: "ordner" })}>
                  <Zeichen name="ordner" groesse={14} />
                  Ordner
                </button>
                <button role="menuitem" onClick={() => (aktionenRef.current.setPlus(null), aktionenRef.current.setLatexNeu(o))}>
                  <SymbolBild name="text" />
                  {t("Neues LaTeX-Projekt", "New LaTeX project")}
                </button>
              </div>
            )}
          </div>
        </li>
      );
    }
    const d = z.datei;
    const name = nameVon(d.pfad);
    const gewaehlt = gleicheDatei(offen, vault, d.kennung);
    if (umbenannt === d.kennung) {
      return (
        <li key={z.key} style={einrueckung}>
          <NameFeld
            bezeichnung={`Neuer Name für ${name}`}
            anfang={name}
            onAbbruch={() => aktionenRef.current.setUmbenannt(null)}
            onFertig={(n) => {
              aktionenRef.current.setUmbenannt(null);
              if (!n) return;
              const pruefung = pruefeDateiname(n);
              if (!pruefung.ok) {
                aktionenRef.current.setAnzeigeFehler(pruefung.fehler);
                return;
              }
              aktionenRef.current.verschiebe(vault, d, verbinde(ordnerVon(d.pfad), pruefung.name));
            }}
          />
        </li>
      );
    }
    const gdoc = !d.da && istGoogleDokument(d.pfad);
    const typ = dokumentTypLabel(endung(d.pfad));
    const rangInfo = rangFuerPdf(d, baeume[vault]);
    const hatRang = rangInfo !== null && rangInfo.index >= 0;
    const fehltText = gdoc
      ? t("Google-Dokument · Jetzt laden als PDF", "Google Doc · Download as PDF")
      : t("kommt noch", "pending");
    return (
      <li key={z.key} style={einrueckung}>
        <div
          className="baum-zeile explorer-datei"
          data-gewaehlt={gewaehlt ? "" : undefined}
          data-ablage-vault={vault}
          data-ablage-pfad={ordnerVon(d.pfad)}
          onContextMenu={(e) => {
            if (!d.da) return;
            e.preventDefault();
            aktionenRef.current.dateiKontext(vault, d, e.clientX, e.clientY);
          }}
        >
          {/* Known, but Drive has not brought it yet: grey; Google Docs can be fetched as PDF directly. */}
          <button
            className="baum-notiz"
            title={[
              name,
              d.da ? d.art && artWort(d.art) : gdoc ? fehltText : "kommt noch",
              hatRang && rangLabel(rangInfo.index, rangInfo.istHaupt),
              d.da && d.herkunft,
            ]
              .filter(Boolean)
              .join(" · ")}
            aria-current={gewaehlt ? "page" : undefined}
            data-kommt-noch={d.da ? undefined : ""}
            draggable={!!d.da}
            onDragStart={(e) => {
              aktionenRef.current.zugStart(vault, d);
              // WebKit starts no drag without data.
              e.dataTransfer?.setData("text/plain", name);
              if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => aktionenRef.current.zugEnde()}
            onClick={() => {
              aktionenRef.current.oeffne(vault, d);
              if (gdoc) void aktionenRef.current.herunterladen(vault, d);
            }}
            onDoubleClick={() =>
              d.da &&
              (d.art === "whiteboard" || d.pfad.toLowerCase().endsWith(".whiteboard")) &&
              void aktionenRef.current.brettOeffnen(vault, d)
            }
          >
            <span className="explorer-art">{d.da && d.art && <ArtZeichen art={d.art} />}</span>
            {name}
            {!d.da && <span className="gedaempft"> {fehltText}</span>}
            {d.da && d.herkunft && <span className="gedaempft"> {d.herkunft}</span>}
          </button>
          {hatRang && (
            <span
              className="explorer-prio-badge"
              data-rang={rangInfo.index + 1}
              data-haupt={rangInfo.istHaupt ? "" : undefined}
              data-prio-kurz={`P${rangInfo.index + 1}`}
              aria-label={rangLabel(rangInfo.index, rangInfo.istHaupt)}
              title={rangLabel(rangInfo.index, rangInfo.istHaupt)}
            >
              {rangText(rangInfo.index, rangInfo.istHaupt)}
            </span>
          )}
          {typ && (
            <span
              className="explorer-typ-badge"
              data-typ={typ}
              aria-hidden="true"
              onClick={() => {
                aktionenRef.current.oeffne(vault, d);
                if (gdoc) void aktionenRef.current.herunterladen(vault, d);
              }}
            >
              {typ}
            </span>
          )}
        </div>
      </li>
    );
  }

  return (
    <>
      {flacheVaults.liste.map(({ vault: v, cortex, zeilen, offset }) => {
        const vStart = virtualisiert ? Math.max(0, Math.min(zeilen.length, erster - offset)) : 0;
        const vEnde = virtualisiert ? Math.max(vStart, Math.min(zeilen.length, letzter - offset)) : zeilen.length;
        const oben = vStart * BAUM_ZEILEN_HOEHE;
        const unten = (zeilen.length - vEnde) * BAUM_ZEILEN_HOEHE;
        return (
          <section
            key={v.id}
            className="explorer-vault"
            aria-label={v.name}
            data-ablage-vault={v.id}
            data-ablage-pfad=""
            data-ablage-ziel={ueber === schluessel({ vault: v.id, pfad: "" }) ? "" : undefined}
          >
            <h2 className="explorer-vault-name">{v.name}</h2>
            <ul className="baum-liste" style={oben || unten ? { paddingTop: oben, paddingBottom: unten } : undefined}>
              {zeilen.slice(vStart, vEnde).map((z) => zeileRendern(v.id, cortex, z))}
            </ul>
          </section>
        );
      })}
    </>
  );
});

/** Two columns side by side, drawn like `Zeichen`. */
function SplitZeichen({ groesse }: { groesse: number }) {
  return (
    <svg className="zeichen" viewBox="0 0 20 20" width={groesse} height={groesse} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="4" width="14" height="12" rx="1.5" />
      <path d="M10 4v12" />
    </svg>
  );
}

/** Turns "Einstellungen › Dateien" / "Daten" inside a core hint into a clickable settings link. */
function schrittMitLink(text: string | undefined, seite: "dateien" | "daten") {
  const ziel = seite === "dateien" ? "Einstellungen › Dateien" : "Einstellungen › Daten";
  const link = (
    <a className="verweis" href={hashFuer("dateien")}>
      {ziel}
    </a>
  );
  if (!text) return link;
  const i = text.indexOf(ziel);
  if (i < 0) return <>{text} {link}</>;
  return (
    <>
      {text.slice(0, i)}
      {link}
      {text.slice(i + ziel.length)}
    </>
  );
}
