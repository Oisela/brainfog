import { tutorBrett } from "../brett/seite";
import { lies, loesche, schreib } from "../einstellungen/speicher";
import { istAnsicht, type AnsichtId } from "../layout/ansichten";
import { strukturBus } from "../tutor/strukturBus";

/** LocalStorage key holding the last active workspace snapshot across updates and restarts. */
export const ARBEITSORT_KEY = "lern.arbeitsort";
export const ARBEITSORT_SCHEMA = 1;
/** Trailing throttle interval for continuous updates (scroll, pan/zoom, draft typing). */
export const SICHERN_TAKT_MS = 300;
/** Dispatched when a restored target (file, whiteboard, lesson) no longer exists and the app falls back to Home. */
export const ARBEITSORT_RUECKFALL_EVENT = "lern:arbeitsort-rueckfall";
/** Legacy key where `MitTutor` keeps the active guided session ID. */
const TUTOR_SITZUNG_KEY = "lern.tutorSitzung";
/** Cap draft length so a pasted mega-string cannot blow localStorage quota. */
const MAX_ENTWURF = 20_000;
const PDF_ZOOM_MIN = 50;
const PDF_ZOOM_MAX = 300;

export interface WhiteboardOrt {
  id: string;
  x: number;
  y: number;
  /** Zoom factor (> 0). */
  k: number;
}

export interface DateiOrt {
  vault: string;
  kennung: string;
  pfad?: string;
  scrollTop?: number;
  /** PDF only: 1-based page number. */
  seite?: number;
  /** PDF only: zoom percentage in [50, 300]. */
  zoom?: number;
}

export interface LektionOrt {
  id: string;
  schritt?: number;
  modus?: string;
  titel?: string;
}

export interface TutorOrt {
  offen?: boolean;
  chatId?: string | null;
  entwurf?: string;
}

export interface Arbeitsort {
  schema: typeof ARBEITSORT_SCHEMA;
  zeit: number;
  vaultRoot?: string;
  ansicht: AnsichtId;
  whiteboard?: WhiteboardOrt | null;
  datei?: DateiOrt | null;
  lektion?: LektionOrt | null;
  tutor?: TutorOrt | null;
}

export type ArbeitsortTeil = Partial<Omit<Arbeitsort, "schema" | "zeit">>;

interface Speicher {
  lies: (key: string) => string | null;
  schreib: (key: string, wert: string) => void;
  loesche: (key: string) => void;
}

export interface ArbeitsortOptionen {
  speicher?: Speicher;
  jetzt?: () => number;
  taktMs?: number;
  /** Reads live values from DOM/stores right before a flush (e.g. `.brett-welt` transform). */
  liveSnapshot?: (basis: Arbeitsort | null) => Partial<Pick<Arbeitsort, "whiteboard" | "lektion" | "tutor">>;
}

export type WiederherstellBereich = "datei" | "tutor";

function endlich(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function sauberString(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function sauberWhiteboard(v: unknown): WhiteboardOrt | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = sauberString(o.id);
  if (!id || !endlich(o.x) || !endlich(o.y) || !endlich(o.k) || o.k <= 0) return null;
  return { id, x: o.x, y: o.y, k: o.k };
}

function sauberDatei(v: unknown): DateiOrt | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const vault = sauberString(o.vault);
  const kennung = sauberString(o.kennung);
  if (!vault || !kennung) return null;
  const ergebnis: DateiOrt = { vault, kennung };
  const pfad = sauberString(o.pfad);
  if (pfad) ergebnis.pfad = pfad;
  if (endlich(o.scrollTop)) ergebnis.scrollTop = Math.max(0, o.scrollTop);
  if (endlich(o.seite) && Number.isInteger(o.seite) && o.seite >= 1) ergebnis.seite = o.seite;
  if (endlich(o.zoom)) ergebnis.zoom = Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round(o.zoom)));
  return ergebnis;
}

function sauberLektion(v: unknown): LektionOrt | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = sauberString(o.id);
  if (!id) return null;
  const ergebnis: LektionOrt = { id };
  if (endlich(o.schritt) && o.schritt >= 0) ergebnis.schritt = Math.floor(o.schritt);
  const modus = sauberString(o.modus);
  if (modus) ergebnis.modus = modus;
  const titel = sauberString(o.titel);
  if (titel) ergebnis.titel = titel;
  return ergebnis;
}

function sauberTutor(v: unknown): TutorOrt | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ergebnis: TutorOrt = {};
  if (typeof o.offen === "boolean") ergebnis.offen = o.offen;
  if (o.chatId === null) ergebnis.chatId = null;
  else {
    const chatId = sauberString(o.chatId);
    if (chatId) ergebnis.chatId = chatId;
  }
  if (typeof o.entwurf === "string" && o.entwurf.length > 0) ergebnis.entwurf = o.entwurf.slice(0, MAX_ENTWURF);
  return Object.keys(ergebnis).length > 0 ? ergebnis : null;
}

/** Parses and validates a persisted workspace snapshot. Returns `null` if corrupt, outdated or for another vault. */
export function parseArbeitsort(roh: string | null, vaultRoot?: string | null): Arbeitsort | null {
  if (!roh) return null;
  try {
    const raw: unknown = JSON.parse(roh);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const o = raw as Record<string, unknown>;
    if (o.schema !== ARBEITSORT_SCHEMA) return null;
    if (typeof o.ansicht !== "string" || !istAnsicht(o.ansicht)) return null;
    const gespeichertVault = sauberString(o.vaultRoot);
    if (vaultRoot && gespeichertVault && gespeichertVault !== vaultRoot) return null;

    const ort: Arbeitsort = {
      schema: ARBEITSORT_SCHEMA,
      zeit: endlich(o.zeit) ? o.zeit : 0,
      ansicht: o.ansicht,
    };
    if (gespeichertVault) ort.vaultRoot = gespeichertVault;

    const wb = sauberWhiteboard(o.whiteboard);
    if (wb !== undefined) ort.whiteboard = wb;
    const datei = sauberDatei(o.datei);
    if (datei !== undefined) ort.datei = datei;
    const lektion = sauberLektion(o.lektion);
    if (lektion !== undefined) ort.lektion = lektion;
    const tutor = sauberTutor(o.tutor);
    if (tutor !== undefined) ort.tutor = tutor;

    return ort;
  } catch {
    return null;
  }
}

/** Extracts pan/zoom `{ x, y, k }` from `.brett-welt`'s inline `translate(Xpx, Ypx) scale(K)` transform. */
export function liesTransform(el: Element | null): { x: number; y: number; k: number } | null {
  if (!el || !(el instanceof HTMLElement)) return null;
  const t = el.style.transform;
  const m = t.match(/translate\(\s*(-?\d+(?:\.\d+)?)px\s*,\s*(-?\d+(?:\.\d+)?)px\s*\)\s*scale\(\s*(-?\d+(?:\.\d+)?)\s*\)/);
  if (!m) return null;
  const x = Number(m[1]);
  const y = Number(m[2]);
  const k = Number(m[3]);
  if (!endlich(x) || !endlich(y) || !endlich(k) || k <= 0) return null;
  return { x, y, k };
}

function standardLiveSnapshot(basis: Arbeitsort | null): Partial<Pick<Arbeitsort, "whiteboard" | "lektion" | "tutor">> {
  const ergebnis: Partial<Pick<Arbeitsort, "whiteboard" | "lektion" | "tutor">> = {};

  const brett = tutorBrett.zustand();
  const s = strukturBus.stand();
  if (s.modus && s.modus !== "chat" && s.brettId && (!brett?.brett || s.brettId === brett.brett)) {
    const schritt = s.modus === "uebung" ? s.aufgabeIdx : s.kapitelIdx;
    ergebnis.lektion = {
      id: s.brettId,
      modus: s.modus,
      ...(endlich(schritt) && schritt >= 0 ? { schritt } : {}),
      ...(s.titel ? { titel: s.titel } : {}),
    };
  }
  if (brett?.brett) {
    const el = typeof document !== "undefined" ? document.querySelector(".brett-welt") : null;
    const alt = basis?.whiteboard?.id === brett.brett ? basis.whiteboard : null;
    const kam = liesTransform(el) ?? (alt ? { x: alt.x, y: alt.y, k: alt.k } : { x: 0, y: 0, k: 1 });
    ergebnis.whiteboard = { id: brett.brett, ...kam };
    if (ergebnis.lektion === undefined) ergebnis.lektion = null;
  }

  const chatId = lies(TUTOR_SITZUNG_KEY);
  if (chatId) ergebnis.tutor = { chatId };

  return ergebnis;
}

export function erzeugeArbeitsortSpeicher(opts: ArbeitsortOptionen = {}) {
  const speicher: Speicher = opts.speicher ?? { lies, schreib, loesche };
  const jetzt = opts.jetzt ?? (() => Date.now());
  const taktMs = opts.taktMs ?? SICHERN_TAKT_MS;
  const liveSnapshot = opts.liveSnapshot;

  let vaultRoot: string | null = null;
  let startZiel: AnsichtId | null = null;
  /** Pending unsaved patch merged while the trailing throttle timer waits. */
  let wartend: Arbeitsort | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hatGeschrieben = false;
  const wiederhergestellt = new Set<WiederherstellBereich>();

  function leseGespeichert(): Arbeitsort | null {
    return parseArbeitsort(speicher.lies(ARBEITSORT_KEY), vaultRoot);
  }

  function leseBasis(): Arbeitsort | null {
    if (hatGeschrieben && speicher.lies(ARBEITSORT_KEY) === null) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      wartend = null;
      hatGeschrieben = false;
      wiederhergestellt.clear();
      return null;
    }
    if (wartend) return wartend;
    return leseGespeichert();
  }

  function schreibeJetzt(daten: Arbeitsort) {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    wartend = null;
    hatGeschrieben = true;
    speicher.schreib(ARBEITSORT_KEY, JSON.stringify({ ...daten, schema: ARBEITSORT_SCHEMA, zeit: jetzt() }));
  }

  function planeSchreiben(daten: Arbeitsort) {
    wartend = daten;
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      if (wartend) schreibeJetzt(wartend);
    }, taktMs);
  }

  function fuehreZusammen(teil: ArbeitsortTeil): Arbeitsort {
    const basis = leseBasis() ?? {
      schema: ARBEITSORT_SCHEMA,
      zeit: jetzt(),
      ansicht: "heute" as AnsichtId,
      ...(vaultRoot ? { vaultRoot } : {}),
    };
    const neu: Arbeitsort = {
      ...basis,
      ...(vaultRoot ? { vaultRoot } : {}),
      ...(teil.ansicht !== undefined ? { ansicht: teil.ansicht } : {}),
      ...(teil.whiteboard !== undefined ? { whiteboard: teil.whiteboard } : {}),
      ...(teil.datei !== undefined ? { datei: teil.datei } : {}),
      ...(teil.lektion !== undefined ? { lektion: teil.lektion } : {}),
      ...(teil.tutor !== undefined
        ? {
            tutor: teil.tutor === null ? null : { ...(basis.tutor ?? {}), ...teil.tutor },
          }
        : {}),
    };
    if (neu.tutor && !neu.tutor.entwurf && neu.tutor.entwurf !== undefined) {
      delete neu.tutor.entwurf;
    }
    if (neu.tutor && Object.keys(neu.tutor).length === 0) neu.tutor = null;
    return neu;
  }

  return {
    setzeVault(root: string | null) {
      if (vaultRoot && root && vaultRoot !== root) {
        this.loesche();
      }
      vaultRoot = root;
    },

    lese(): Arbeitsort | null {
      return leseGespeichert();
    },

    startAnsicht(fallback: AnsichtId = "heute"): AnsichtId {
      const ziel = leseGespeichert()?.ansicht ?? fallback;
      startZiel = ziel;
      return ziel;
    },

    istStartWiederherstellung(bereich: WiederherstellBereich): boolean {
      const ziel = startZiel ?? leseGespeichert()?.ansicht;
      return ziel === (bereich === "datei" ? "dateien" : "tutor");
    },

    dateiOrtFuer(kennung?: string, pfad?: string): DateiOrt | null {
      const d = leseGespeichert()?.datei;
      if (!d) return null;
      if (kennung && d.kennung === kennung) return d;
      if (pfad && d.pfad === pfad) return d;
      return null;
    },

    tutorEntwurf(): string {
      return leseGespeichert()?.tutor?.entwurf ?? "";
    },

    aktualisiere(teil: ArbeitsortTeil) {
      planeSchreiben(fuehreZusammen(teil));
    },

    setzeDatei(datei: DateiOrt | null) {
      if (!datei) {
        planeSchreiben(fuehreZusammen({ datei: null }));
        return;
      }
      const alt = leseBasis()?.datei;
      const gleich = alt && (alt.kennung === datei.kennung || (datei.pfad && alt.pfad === datei.pfad));
      planeSchreiben(
        fuehreZusammen({
          datei: gleich
            ? { ...alt, ...datei }
            : { ...datei },
        }),
      );
    },

    aktualisiereScroll(scrollTop: number) {
      if (!endlich(scrollTop)) return;
      const alt = leseBasis()?.datei;
      if (!alt) return;
      planeSchreiben(fuehreZusammen({ datei: { ...alt, scrollTop: Math.max(0, scrollTop) } }));
    },

    aktualisierePdf(pdf: { vault?: string; kennung?: string; pfad: string; seite: number; zoom: number; scrollTop?: number }) {
      const alt = leseBasis()?.datei;
      const vault = pdf.vault ?? alt?.vault ?? "pdf";
      const kennung = pdf.kennung ?? (alt?.pfad === pdf.pfad ? alt.kennung : pdf.pfad);
      const datei: DateiOrt = {
        ...(alt && (alt.kennung === kennung || alt.pfad === pdf.pfad) ? alt : {}),
        vault,
        kennung,
        pfad: pdf.pfad,
        seite: Math.max(1, Math.floor(pdf.seite)),
        zoom: Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round(pdf.zoom))),
      };
      if (endlich(pdf.scrollTop)) datei.scrollTop = Math.max(0, pdf.scrollTop);
      planeSchreiben(fuehreZusammen({ datei }));
    },

    setzeTutorEntwurf(entwurf: string) {
      const sauber = entwurf.slice(0, MAX_ENTWURF);
      const basis = leseBasis();
      if (!basis && !sauber) return;
      planeSchreiben(fuehreZusammen({ tutor: { entwurf: sauber } }));
    },

    verwerfeDatei() {
      const basis = leseBasis();
      if (!basis) return;
      schreibeJetzt(fuehreZusammen({ datei: null }));
    },

    verwerfeWhiteboard() {
      const basis = leseBasis();
      if (!basis) return;
      schreibeJetzt(fuehreZusammen({ whiteboard: null }));
    },

    verwerfeLektion() {
      const basis = leseBasis();
      if (!basis) return;
      schreibeJetzt(fuehreZusammen({ lektion: null }));
    },

    /** Flushes pending throttled changes and live DOM/store state synchronously (call right before `relaunch()`). */
    sofortSpeichern() {
      const alt = leseBasis();
      const live = liveSnapshot?.(alt) ?? {};
      const hatNeu =
        (live.whiteboard !== undefined && JSON.stringify(alt?.whiteboard ?? null) !== JSON.stringify(live.whiteboard)) ||
        (live.lektion !== undefined && JSON.stringify(alt?.lektion ?? null) !== JSON.stringify(live.lektion)) ||
        (live.tutor !== undefined &&
          live.tutor !== null &&
          Object.entries(live.tutor).some(([k, v]) => (alt?.tutor as Record<string, unknown> | undefined)?.[k] !== v));
      if (!wartend && !hatNeu) return;
      const basis = fuehreZusammen(live);
      schreibeJetzt(basis);
    },

    loesche() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      wartend = null;
      startZiel = null;
      hatGeschrieben = false;
      wiederhergestellt.clear();
      speicher.loesche(ARBEITSORT_KEY);
    },

    /** Safely navigates back to Home when a saved file, board or lesson no longer exists. */
    rueckfallAufHeute() {
      const basis = leseBasis();
      if (basis) schreibeJetzt({ ...basis, ansicht: "heute" });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(ARBEITSORT_RUECKFALL_EVENT));
      }
    },

    sollWiederherstellen(bereich: WiederherstellBereich): boolean {
      return !wiederhergestellt.has(bereich);
    },

    markiereWiederhergestellt(bereich: WiederherstellBereich) {
      wiederhergestellt.add(bereich);
    },

    vonVorn() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      wartend = null;
      startZiel = null;
      hatGeschrieben = false;
      wiederhergestellt.clear();
    },
  };
}

export const arbeitsort = erzeugeArbeitsortSpeicher({
  liveSnapshot: standardLiveSnapshot,
});

let fensterCleanup: (() => void) | null = null;

/** Installs `pagehide` / `visibilitychange` listeners once so closing or backgrounding flushes the snapshot. */
export function schuetzeArbeitsort(ziel: Pick<typeof arbeitsort, "sofortSpeichern"> = arbeitsort): () => void {
  if (typeof window === "undefined") return () => {};
  if (ziel === arbeitsort && fensterCleanup) return fensterCleanup;
  const beiVerstecken = () => ziel.sofortSpeichern();
  const beiSichtbarkeit = () => {
    if (document.visibilityState === "hidden") ziel.sofortSpeichern();
  };
  window.addEventListener("pagehide", beiVerstecken);
  document.addEventListener("visibilitychange", beiSichtbarkeit);
  let aktiv = true;
  const cleanup = () => {
    if (!aktiv) return;
    aktiv = false;
    window.removeEventListener("pagehide", beiVerstecken);
    document.removeEventListener("visibilitychange", beiSichtbarkeit);
    if (ziel === arbeitsort && fensterCleanup === cleanup) fensterCleanup = null;
  };
  if (ziel === arbeitsort) fensterCleanup = cleanup;
  return cleanup;
}
