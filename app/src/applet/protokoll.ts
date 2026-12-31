/**
 * Applet protocol v1 (docs/FORMAT.md, "Applet-Protokoll v1"): message types and the schema
 * check for everything that arrives from the applet. The applet runs in an opaque-origin
 * sandbox, so nothing it sends is trusted until it has passed `parseAppletNachricht`.
 */

export const PROTOKOLL = 1;

export type Stufe = "C" | "H" | "A";
export type Farbschema = "hell" | "dunkel";
export type Teil = "regler" | "werte";
export const TEILE: readonly Teil[] = ["regler", "werte"];

export type Bewegung = "an" | "dezent" | "aus";

export interface AppletThema {
  /** Active light background preset (`data-grund-hell`), omitted for default `"papier"`. */
  grundHell?: string;
  /** Active dark background preset (`data-grund-dunkel`), omitted for default `"graphit"`. */
  grundDunkel?: string;
  /** Resolved `--accent` override when not default sage. */
  akzent?: string;
  /** Resolved `--accent-soft` override when not default sage. */
  akzentSoft?: string;
  /** Resolved `--on-accent` override when not default sage. */
  aufAkzent?: string;
}

export interface Init {
  stufe: Stufe;
  farbschema: Farbschema;
  sprache: "de" | "en";
  /**
   * The app's "Animationen" setting. It decides, not the system's reduced-motion flag:
   * the user wants running animations (29. 10.). Optional, older applets ignore it.
   */
  bewegung?: Bewegung;
  /** The whiteboard's tempo (`brett/tempo.ts`, 0.5 to 2); an explanation tile fades its marks by it. */
  tempo?: number;
  /** Active background preset and accent tokens so iframes match all 8 app color themes (Karte 3458). */
  thema?: AppletThema;
}

/** A mark of the pointer layer of an explanation tile (0.8.9, "Vertrag des Grundgerüsts"). */
export interface Zeige {
  art: "zeiger" | "kreis" | "pfeil" | "farbe" | "streichen";
  teil: string;
  /** Only `pfeil`: the part it points to. */
  nach?: string;
}
/**
 * A short command to an explanation tile; it answers `getan` or `befehl_fehler` with the `nr`.
 * `maus: false` is the stage's, not the tutor's: the whiteboard has one mouse, so a tile Hans leaves drops its own.
 * `weg: "fluechtig"` is the stage's too: a sentence without a new step of the tile wipes the last one's marks, strikes stay.
 * `ende: true` is the stage's too: a tile nobody plays shows its last step, still and without the mouse.
 * `maus: [x, y]` is the stage's too (0.8.34, E5): the board's pointer hands over at that point (shares
 * of the tile from its top left), so the tile's mouse glides on from there instead of appearing.
 */
export type Befehl = { schritt: number } | { zeige: Zeige } | { regler: { name: string; wert: number } } | { weg: true | "fluechtig" } | { maus: false | [number, number] } | { ende: true };
/** A mark of the Drehbuch at a step of the tile: the probe draws it there and reports what it covers. */
export interface ProbeZeichen {
  schritt: number;
  zeige: Zeige;
}

export interface SzeneNachricht {
  preset?: string;
  parameter?: Record<string, number>;
  fest?: string[];
}

/** App -> applet. `protokoll` is added when sending. */
export type AppNachricht =
  | ({ typ: "init" } & Init)
  | { typ: "preset"; name: string; nr: number }
  | ({ typ: "szene"; nr: number } & SzeneNachricht)
  | { typ: "sperre"; aktiv: boolean }
  | { typ: "ausblenden"; teile: Teil[] }
  | { typ: "sichtbar"; aktiv: boolean }
  | { typ: "bild"; nr: number }
  | { typ: "befehl"; nr: number; befehl: Befehl }
  | { typ: "probe"; nr: number; zeichen?: ProbeZeichen[] };

export interface Bereit {
  typ: "bereit";
  key: string;
  version: number;
  parameter: string[];
  presets: string[];
  messgroessen: string[];
}
export interface Wert {
  typ: "wert";
  name: string;
  wert: number;
  nr?: number;
}
export interface Ereignis {
  typ: "ereignis";
  name: string;
  daten?: unknown;
}
/** The slider values, for the tutor outside the app (BUEHNE-8). */
export interface Stand {
  typ: "stand";
  werte: Record<string, number>;
}
/** The answer to `bild`: the drawing as a PNG data URL (BUEHNE-8). */
export interface Bild {
  typ: "bild";
  nr: number;
  png: string;
}
/** A key the frame passes on to the app (Esc, Alt+T), so a focused tafel does not trap them. */
export interface Taste {
  typ: "taste";
  taste: "Escape" | "Alt+T";
}
/** An explanation tile is alive; the host takes it out when this stays away (`PULS_FRIST_MS`). */
export interface Puls {
  typ: "puls";
}
export interface Getan {
  typ: "getan";
  nr: number;
}
export interface BefehlFehler {
  typ: "befehl_fehler";
  nr: number;
  /** Worded for the tutor, so it can correct the command ("Teil „x“ gibt es nicht; es gibt: …"). */
  grund: string;
}
/** The findings of one step of a probe; each names its step. */
export interface ProbeSchritt {
  typ: "probe";
  nr: number;
  schritt: number;
  befunde: string[];
  /** The parts that can be pointed at in this step. */
  teile?: string[];
}
/** The end of a probe: what the tile has, for the core's check of the Drehbuch. */
export interface ProbeEnde {
  typ: "probe_ende";
  nr: number;
  schritte: number;
  teile: string[];
  regler: string[];
  /** Range of each slider, for the core's check of the Drehbuch (`wb_probe`). */
  bereiche?: { name: string; von: number; bis: number }[];
}
/** Content height of an explanation tile in px, so inline hosts fit tightly without dead space (#2025). */
export interface Hoehe {
  typ: "hoehe";
  hoehe: number;
}
/** Applet -> app. */
export type AppletNachricht = Bereit | Wert | Ereignis | Stand | Bild | Taste | Puls | Getan | BefehlFehler | ProbeSchritt | ProbeEnde | Hoehe;

export const PNG_DATEN = "data:image/png;base64,";
/** Base64 of the 8 MiB the core takes at most (`buehne::bild::MAX_BYTES`). */
export const MAX_BILD_ZEICHEN = PNG_DATEN.length + Math.ceil((8 * 1024 * 1024) / 3) * 4;

/** A name of meta.json (docs/FORMAT.md); also keeps `__proto__` and the like out of a record. */
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** More sliders than any applet has: a bigger `stand` is no applet's word. */
export const MAX_WERTE = 64;
/** A part or slider of an explanation tile (0.8.9). */
export const TEIL_NAME = /^[a-z0-9-]{1,40}$/;
/** Bounds for what a tile may report: more is no probe's word. */
const MAX_TEXT = 2000;
const MAX_LISTE = 200;
export const MAX_EREIGNIS_ZEICHEN = 64 * 1024;

/** The shape of `meta.json` as far as the host needs it. */
export interface Meta {
  key: string;
  titel: string;
  version: number;
  protokoll: number;
  parameter: Record<
    string,
    { titel: string; einheit: string; min: number; max: number; schritt: number; standard: number }
  >;
  presets: Record<string, { titel: string; parameter: Record<string, number> }>;
  messgroessen: Record<string, { titel: string; einheit: string }>;
  knoten?: string[];
}

function istObjekt(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function istTextListe(x: unknown): x is string[] {
  return Array.isArray(x) && x.every((e) => typeof e === "string");
}

function istBegrenzteTextListe(x: unknown): x is string[] {
  return Array.isArray(x) && x.length <= MAX_LISTE && x.every((e) => typeof e === "string" && e.length <= MAX_TEXT);
}

function istGanzzahl(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x);
}

function ereignisDatenOk(x: unknown): boolean {
  try {
    const s = JSON.stringify(x);
    return s !== undefined && s.length <= MAX_EREIGNIS_ZEICHEN;
  } catch {
    return false;
  }
}

/**
 * Validates a message from the applet. Returns `null` for anything that is not a well-formed
 * v1 message: wrong or missing `protokoll`, unknown `typ`, wrong field types. Unknown extra
 * fields are dropped on purpose, so later protocol additions cannot leak through.
 */
export function parseAppletNachricht(daten: unknown): AppletNachricht | null {
  if (!istObjekt(daten) || daten.protokoll !== PROTOKOLL) return null;
  switch (daten.typ) {
    case "bereit": {
      const { key, version, parameter, presets, messgroessen } = daten;
      if (
        typeof key !== "string" ||
        key.length > MAX_TEXT ||
        !istGanzzahl(version) ||
        !istBegrenzteTextListe(parameter) ||
        !istBegrenzteTextListe(presets) ||
        !istBegrenzteTextListe(messgroessen)
      ) {
        return null;
      }
      return { typ: "bereit", key, version, parameter, presets, messgroessen };
    }
    case "wert": {
      const { name, wert, nr } = daten;
      // NaN and Infinity are no measurements: a wette must time out instead of scoring them.
      if (typeof name !== "string" || name.length > MAX_TEXT || typeof wert !== "number" || !Number.isFinite(wert)) {
        return null;
      }
      if (nr === undefined) return { typ: "wert", name, wert };
      if (!istGanzzahl(nr)) return null;
      return { typ: "wert", name, wert, nr };
    }
    case "stand": {
      const { werte } = daten;
      if (!istObjekt(werte)) return null;
      const paare = Object.entries(werte);
      const gueltig = ([n, w]: [string, unknown]) => NAME.test(n) && typeof w === "number" && Number.isFinite(w);
      if (paare.length > MAX_WERTE || !paare.every(gueltig)) return null;
      return { typ: "stand", werte: Object.fromEntries(paare) as Record<string, number> };
    }
    case "bild": {
      const { nr, png } = daten;
      if (!istGanzzahl(nr) || typeof png !== "string" || !png.startsWith(PNG_DATEN) || png.length > MAX_BILD_ZEICHEN) {
        return null;
      }
      return { typ: "bild", nr, png };
    }
    case "ereignis": {
      const { name, daten: nutzdaten } = daten;
      if (typeof name !== "string" || name.length > MAX_TEXT) return null;
      if (nutzdaten === undefined) return { typ: "ereignis", name };
      if (!ereignisDatenOk(nutzdaten)) return null;
      return { typ: "ereignis", name, daten: nutzdaten };
    }
    case "taste": {
      const { taste } = daten;
      return taste === "Escape" || taste === "Alt+T" ? { typ: "taste", taste } : null;
    }
    case "puls":
      return { typ: "puls" };
    case "getan":
      return istGanzzahl(daten.nr) ? { typ: "getan", nr: daten.nr } : null;
    case "befehl_fehler": {
      const { nr, grund } = daten;
      if (!istGanzzahl(nr) || typeof grund !== "string" || grund.length > MAX_TEXT) return null;
      return { typ: "befehl_fehler", nr, grund };
    }
    case "probe": {
      const { nr, schritt, befunde, teile } = daten;
      const kurz = (t: string) => t.length <= MAX_TEXT;
      if (!istGanzzahl(nr) || !istGanzzahl(schritt) || schritt < 0 || !istTextListe(befunde) || befunde.length > MAX_LISTE || !befunde.every(kurz)) {
        return null;
      }
      if (teile !== undefined && !(istTextListe(teile) && teile.length <= MAX_LISTE && teile.every((n) => TEIL_NAME.test(n)))) return null;
      return { typ: "probe", nr, schritt, befunde, ...(teile ? { teile } : {}) };
    }
    case "probe_ende": {
      const { nr, schritte, teile, regler, bereiche } = daten;
      const namen = (x: unknown): x is string[] => istTextListe(x) && x.length <= MAX_LISTE && x.every((n) => TEIL_NAME.test(n));
      if (!istGanzzahl(nr) || !istGanzzahl(schritte) || schritte < 0 || !namen(teile) || !namen(regler)) return null;
      const bereich = (b: unknown) => {
        const r = b as Record<string, unknown> | null;
        return typeof r === "object" && r !== null && typeof r.name === "string" && TEIL_NAME.test(r.name) && Number.isFinite(r.von) && Number.isFinite(r.bis) && (r.von as number) < (r.bis as number);
      };
      if (bereiche !== undefined && !(Array.isArray(bereiche) && bereiche.length <= MAX_LISTE && bereiche.every(bereich))) return null;
      const b = bereiche as { name: string; von: number; bis: number }[] | undefined;
      return { typ: "probe_ende", nr, schritte, teile, regler, ...(b ? { bereiche: b.map(({ name, von, bis }) => ({ name, von, bis })) } : {}) };
    }
    case "hoehe": {
      const { hoehe } = daten;
      return typeof hoehe === "number" && Number.isFinite(hoehe) && hoehe > 0 && hoehe <= 10_000 ? { typ: "hoehe", hoehe } : null;
    }
    default:
      return null;
  }
}

export function parseMeta(daten: unknown): Meta {
  if (
    !istObjekt(daten) ||
    typeof daten.key !== "string" ||
    !istGanzzahl(daten.version) ||
    daten.protokoll !== PROTOKOLL ||
    !istObjekt(daten.parameter) ||
    !istObjekt(daten.presets) ||
    !istObjekt(daten.messgroessen)
  ) {
    throw new Error("meta.json: key, version, protokoll=1, parameter, presets, messgroessen erwartet");
  }
  return daten as unknown as Meta;
}
