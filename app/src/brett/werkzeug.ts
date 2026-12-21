import { invoke } from "@tauri-apps/api/core";
import { neueId as neueZugId, protokolliere, type BrettEreignis } from "./api";
import { EINHEIT, type Kiste } from "./geometrie";
import type { PdfAbwurf } from "./pdf-leiste";
import { STANDARD_VERLAUF_GRENZE } from "./stift/verlauf";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { BrettVerbindung } from "../../../typen/BrettVerbindung";
import type { Farbe } from "../../../typen/Farbe";
import type { Stelle } from "../../../typen/Stelle";

// His tools on the whiteboard (0.6, A4): which one is taken, and what "Rückgängig" takes back.
// What he took is the view's. What "Rückgängig" takes back is also written to the history of the
// board (`wb_zug`, WB1b), so it is still there after a restart; a move is one line and one command.

export type Werkzeug = "schieben" | "zeigen" | "stift" | "text" | "formel" | "verbinden" | "radierer";

/** The events that take one of his events back; `ersetzt` pairs old with new ID for all that comes back under a new one. */
export type Gegenteil = { zurueck: BrettEreignis[]; ersetzt?: [string, string][] };

interface ZugEintrag {
  brett: string;
  g: Gegenteil;
  zug: string;
  vorwaerts?: BrettEreignis[];
}

interface RedoEintrag {
  brett: string;
  vorwaerts: BrettEreignis[];
  zurueck: BrettEreignis[];
  ersetzt?: [string, string][];
  bereitsVorwaerts?: BrettEreignis[];
  bereitsErsetzt?: [string, string][];
}

let wahl: Werkzeug = "schieben";
let stapel: ZugEintrag[] = [];
let redoStapel: RedoEintrag[] = [];
// When his own `wb_zug` / `wb_zug_zurueck` lines were written: the log growing for them is no news.
let eigene: number[] = [];
const EIGENE_FRIST_MS = 3000;
// The boards whose saved moves are read already.
const geladen = new Set<string>();
// Serializes undo/redo operations per board against concurrent Ctrl+Z / Ctrl+Y calls.
const zurueckAktiv = new Set<string>();
// Persisting is a help: a refused or missing log line leaves "Rückgängig" in memory only. Its mark
// goes again then, or a real message within three seconds (a block of the tutor) would be swallowed (KB5).
const eigeneZeile = (e: BrettEreignis) => {
  const marke = Date.now();
  eigene = eigene.filter((t) => marke - t < EIGENE_FRIST_MS);
  eigene.push(marke);
  void Promise.resolve()
    .then(() => protokolliere(e))
    .catch(() => {
      const i = eigene.indexOf(marke);
      if (i >= 0) eigene.splice(i, 1);
    });
};
// IDs are never used twice (bretter.md): an element laid again has a new one, older entries follow it.
const ersetzt = new Map<string, string>();
const lauscher = new Set<() => void>();
const wegLauscher = new Set<(brett: string, id: string) => void>();
const melde = () => {
  for (const l of lauscher) l();
};
const heute = (id: unknown) => {
  let i = id as string;
  const gesehen = new Set<string>();
  while (ersetzt.has(i) && !gesehen.has(i)) {
    gesehen.add(i);
    i = ersetzt.get(i)!;
  }
  return i;
};

/** Allocates fresh IDs for re-laid elements/connections (IDs are never reused) and remaps references. */
function frischeIds(
  ereignisse: readonly BrettEreignis[],
  extra?: ReadonlyMap<string, string>,
): {
  ereignisse: BrettEreignis[];
  ersetzt: [string, string][];
  jeEreignis: ([string, string] | null)[];
  lokal: Map<string, string>;
} {
  const lokal = new Map<string, string>(extra);
  const paare: [string, string][] = [];
  const jeEreignis: ([string, string] | null)[] = ereignisse.map((e) => {
    if (e.art === "brett_lege" && e.element && typeof e.element === "object" && "id" in e.element) {
      const alt = String((e.element as { id: string }).id);
      const neu = neueZugId();
      lokal.set(alt, neu);
      const paar: [string, string] = [alt, neu];
      paare.push(paar);
      return paar;
    }
    if (e.art === "brett_verbinde" && typeof e.id === "string") {
      const alt = e.id;
      const neu = neueZugId();
      lokal.set(alt, neu);
      const paar: [string, string] = [alt, neu];
      paare.push(paar);
      return paar;
    }
    return null;
  });
  const mappe = (id: unknown) => {
    const s = String(id);
    return lokal.get(s) ?? heute(s);
  };
  const neu = ereignisse.map((e) => {
    if (e.art === "brett_lege" && e.element && typeof e.element === "object" && "id" in e.element) {
      const el = e.element as Record<string, unknown> & { id: string };
      return { ...e, element: { ...el, id: lokal.get(el.id) ?? el.id } };
    }
    const kopie: BrettEreignis = { ...e };
    for (const k of ["id", "von", "nach"]) if (k in kopie) kopie[k] = mappe(kopie[k]);
    return kopie;
  });
  return { ereignisse: neu, ersetzt: paare, jeEreignis, lokal };
}

export const werkzeug = {
  wahl: () => wahl,
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },
  /** Called after an undo/redo step deleted an element (`brett_weg`), so optimistic tiles drop immediately. */
  abonniereWeg(l: (brett: string, id: string) => void) {
    wegLauscher.add(l);
    return () => {
      wegLauscher.delete(l);
    };
  },
  setze(w: Werkzeug) {
    wahl = w;
    melde();
  },
  /** Remembers how to take back (and redo) what he just did on board `brett`. */
  merke(brett: string, g: Gegenteil | null, vorwaerts?: BrettEreignis[]) {
    if (!g) return;
    for (const [alt, neu] of g.ersetzt ?? []) if (alt !== neu) ersetzt.set(alt, neu);
    // The last hundred are enough; an older one would rarely still apply.
    const zug = neueZugId();
    stapel = [...stapel, { brett, g, zug, vorwaerts }].slice(-STANDARD_VERLAUF_GRENZE);
    // A new action clears the redo branch for this board.
    redoStapel = redoStapel.filter((r) => r.brett !== brett);
    melde();
    eigeneZeile({ art: "wb_zug", brett, zug, zurueck: g.zurueck, ...(g.ersetzt?.length ? { ersetzt: g.ersetzt } : {}) });
  },
  /** Whether the log just grew by a line of his own (`wb_zug`): true once per coalesced burst, within three seconds. */
  eigeneZeile(): boolean {
    const jetzt = Date.now();
    const hat = eigene.some((t) => jetzt - t < EIGENE_FRIST_MS);
    eigene = [];
    return hat;
  },
  /** How many things he can take back on this board. */
  tiefe: (brett: string) => stapel.filter((s) => s.brett === brett).length,
  /** How many undone steps he can redo on this board. */
  redoTiefe: (brett: string) => redoStapel.filter((s) => s.brett === brett).length,
  /** Takes back the last thing he did on this board, through `schreiben`. A refused event rejects. */
  async zurueck(brett: string, schreiben: (e: BrettEreignis) => Promise<unknown>) {
    if (zurueckAktiv.has(brett)) return;
    const i = stapel.map((s) => s.brett).lastIndexOf(brett);
    if (i < 0) return;
    const eintrag = stapel[i];
    zurueckAktiv.add(brett);
    let erledigt = 0;
    try {
      for (const e of eintrag.g.zurueck) {
        const jetzt = { ...e };
        for (const k of ["id", "von", "nach"]) if (k in jetzt) jetzt[k] = heute(jetzt[k]);
        await schreiben(jetzt);
        erledigt++;
        if (jetzt.art === "brett_weg" && typeof jetzt.id === "string") {
          for (const l of wegLauscher) l(brett, jetzt.id);
        }
      }
      const pos = stapel.indexOf(eintrag);
      if (pos >= 0) stapel.splice(pos, 1);
      if (eintrag.vorwaerts?.length) {
        redoStapel = [
          ...redoStapel,
          {
            brett,
            vorwaerts: eintrag.vorwaerts,
            zurueck: eintrag.g.zurueck,
            ...(eintrag.g.ersetzt?.length ? { ersetzt: eintrag.g.ersetzt } : {}),
          },
        ].slice(-STANDARD_VERLAUF_GRENZE);
      }
      melde();
      eigeneZeile({ art: "wb_zug_zurueck", brett, zug: eintrag.zug });
    } catch (err) {
      if (erledigt > 0) {
        const pos = stapel.indexOf(eintrag);
        if (pos >= 0) {
          stapel[pos] = { ...eintrag, g: { ...eintrag.g, zurueck: eintrag.g.zurueck.slice(erledigt) } };
          melde();
        }
      }
      throw err;
    } finally {
      zurueckAktiv.delete(brett);
    }
  },
  /** Re-applies the last undone step on this board with fresh IDs for re-laid items. */
  async vorwaerts(brett: string, schreiben: (e: BrettEreignis) => Promise<unknown>) {
    if (zurueckAktiv.has(brett)) return;
    const i = redoStapel.map((s) => s.brett).lastIndexOf(brett);
    if (i < 0) return;
    const eintrag = redoStapel[i];
    zurueckAktiv.add(brett);
    // Capture currently live IDs deleted by this redo before new mappings extend `ersetzt`.
    const geloescht = (eintrag.ersetzt ?? []).map(([alt, neu]) => [heute(alt), neu] as const);
    const { ereignisse: ausfuehren, jeEreignis, lokal } = frischeIds(eintrag.vorwaerts);
    const geschriebenErsetzt: [string, string][] = [];
    // Always append at the chain tip so intermediate IDs stay linked to the newest ID.
    const ketteErsetzt = (alt: string, neu: string): [string, string] | null => {
      const tip = heute(alt);
      if (tip === neu) return null;
      ersetzt.set(tip, neu);
      return [tip, neu];
    };
    let erledigt = 0;
    try {
      for (let idx = 0; idx < ausfuehren.length; idx++) {
        const jetzt = ausfuehren[idx];
        await schreiben(jetzt);
        const paar = jeEreignis[idx];
        if (paar) {
          const eintragPaar = ketteErsetzt(paar[0], paar[1]);
          if (eintragPaar) geschriebenErsetzt.push(eintragPaar);
        }
        erledigt++;
        if (jetzt.art === "brett_weg" && typeof jetzt.id === "string") {
          for (const l of wegLauscher) l(brett, jetzt.id);
        }
      }
      const pos = redoStapel.indexOf(eintrag);
      if (pos >= 0) redoStapel.splice(pos, 1);
      const { ereignisse: zurueckNeu, ersetzt: rueckErsetzt } = frischeIds(eintrag.zurueck, lokal);
      const rueckMap = new Map(rueckErsetzt);
      const alleMap = new Map<string, string>();
      const merkePaar = (alt: string, neu: string) => {
        if (alt !== neu) alleMap.set(alt, neu);
      };
      for (const [alt, neu] of eintrag.bereitsErsetzt ?? []) merkePaar(alt, neu);
      for (const [alt, neu] of geschriebenErsetzt) merkePaar(alt, neu);
      for (const [alt, neu] of rueckErsetzt) {
        const eintragPaar = ketteErsetzt(alt, neu);
        if (eintragPaar) merkePaar(eintragPaar[0], eintragPaar[1]);
      }
      for (const [gel, neu] of geloescht) {
        const ziel = rueckMap.get(neu);
        if (ziel) {
          const eintragPaar = ketteErsetzt(gel, ziel);
          if (eintragPaar) merkePaar(eintragPaar[0], eintragPaar[1]);
        }
      }
      const alleErsetzt: [string, string][] = [...alleMap.entries()];
      const zug = neueZugId();
      const g: Gegenteil = { zurueck: zurueckNeu, ...(alleErsetzt.length ? { ersetzt: alleErsetzt } : {}) };
      const volleVorwaerts = [...(eintrag.bereitsVorwaerts ?? []), ...ausfuehren];
      stapel = [...stapel, { brett, g, zug, vorwaerts: volleVorwaerts }].slice(-STANDARD_VERLAUF_GRENZE);
      melde();
      eigeneZeile({ art: "wb_zug", brett, zug, zurueck: g.zurueck, ...(g.ersetzt?.length ? { ersetzt: g.ersetzt } : {}) });
    } catch (err) {
      if (erledigt > 0) {
        const pos = redoStapel.indexOf(eintrag);
        if (pos >= 0) {
          redoStapel[pos] = {
            ...eintrag,
            vorwaerts: eintrag.vorwaerts.slice(erledigt),
            bereitsVorwaerts: [...(eintrag.bereitsVorwaerts ?? []), ...ausfuehren.slice(0, erledigt)],
            bereitsErsetzt: [...(eintrag.bereitsErsetzt ?? []), ...geschriebenErsetzt],
          };
          melde();
        }
      }
      throw err;
    } finally {
      zurueckAktiv.delete(brett);
    }
  },
  /** Reads the moves of this board that were saved in an earlier session, once; they come before the new ones. */
  async lade(brett: string) {
    if (geladen.has(brett)) return;
    geladen.add(brett);
    try {
      const alt = await invoke<{ zug: string; zurueck: BrettEreignis[]; ersetzt: [string, string][] }[] | null>("wb_zuege", { id: brett });
      const da = new Set(stapel.map((s) => s.zug));
      const neu = (alt ?? []).filter((z) => !da.has(z.zug));
      for (const z of neu) for (const [a, b] of z.ersetzt) if (a !== b) ersetzt.set(a, b);
      if (!neu.length) return;
      stapel = [...neu.map((z) => ({ brett, zug: z.zug, g: { zurueck: z.zurueck, ersetzt: z.ersetzt } })), ...stapel].slice(-STANDARD_VERLAUF_GRENZE);
      melde();
    } catch {
      geladen.delete(brett);
    }
  },
  /** For tests only. */
  leere() {
    stapel = [];
    redoStapel = [];
    eigene = [];
    geladen.clear();
    ersetzt.clear();
    zurueckAktiv.clear();
    melde();
  },
};

/**
 * What takes event `e` back, against the state before it. An erased element is laid again under a
 * new ID, with the connections that went with it; `null` when there is nothing to take back.
 */
export function gegenteil(e: BrettEreignis, stand: BrettStand, neueId: () => string): Gegenteil | null {
  const weg = (id: unknown) => ({ zurueck: [{ art: "brett_weg", wer: "ich", id }] });
  if (e.art === "brett_lege") return weg((e.element as { id: string }).id);
  if (e.art === "brett_verbinde") return weg(e.id);
  // A connection laid again has a new ID too: older entries (its own `brett_weg`) must follow it.
  const ersetzt: [string, string][] = [];
  const verbinde = ({ id: alt, wer: _wer, ...v }: BrettVerbindung, von = v.von, nach = v.nach) => {
    const id = neueId();
    ersetzt.push([alt, id]);
    return { ...v, art: "brett_verbinde", wer: "ich", id, von, nach };
  };
  const el = stand.elemente.find((x) => x.id === e.id) as (Record<string, unknown> & { id: string }) | undefined;
  const v = stand.verbindungen.find((x) => x.id === e.id);
  if (e.art === "brett_aendere" && el) {
    const felder = Object.fromEntries(Object.keys(e.felder as object).map((k) => [k, el[k] ?? null]));
    return { zurueck: [{ art: "brett_aendere", wer: "ich", id: el.id, felder }] };
  }
  if (e.art === "brett_aendere" && v) {
    const vorher = {
      text: v.text ?? null,
      richtung: v.richtung ?? null,
      farbe: v.farbe ?? null,
      seite: v.seite ?? null,
      von_seite: v.von_seite ?? null,
    };
    const felder = Object.fromEntries(Object.keys(e.felder as typeof vorher).map((k) => [k, vorher[k as keyof typeof vorher]]));
    return { zurueck: [{ art: "brett_aendere", wer: "ich", id: v.id, felder }] };
  }
  if (e.art !== "brett_weg") return null;
  if (el) {
    const { wer: _wer, schritt: _schritt, ...element } = el;
    const neu = neueId();
    const neben = (id: string) => (id === el.id ? neu : id);
    return {
      zurueck: [
        { art: "brett_lege", wer: "ich", element: { ...element, id: neu } },
        ...stand.verbindungen.filter((v) => v.von === el.id || v.nach === el.id).map((v) => verbinde(v, neben(v.von), neben(v.nach))),
      ],
      ersetzt: [[el.id, neu], ...ersetzt],
    };
  }
  return v ? { zurueck: [verbinde(v)], ersetzt } : null;
}

/** Inverse of an event batch against `stand`: deduplicates connections between tiles deleted together. */
export function gegenteilAlle(evs: BrettEreignis[], stand: BrettStand, neueId: () => string): Gegenteil | null {
  if (!evs.length) return null;
  if (evs.every((e) => e.art === "brett_weg")) {
    const wegIds = new Set(evs.map((e) => String(e.id)));
    const teile = stand.elemente.filter((e) => wegIds.has(e.id));
    const kanten = stand.verbindungen.filter((v) => wegIds.has(v.id) || wegIds.has(v.von) || wegIds.has(v.nach));
    if (!teile.length && !kanten.length) return null;
    const neu = new Map(teile.map((e) => [e.id, neueId()]));
    const ersetzt: [string, string][] = [...neu];
    const lege = teile.map((el) => {
      const { wer: _wer, schritt: _schritt, ...element } = el as Record<string, unknown> & { id: string };
      return { art: "brett_lege", wer: "ich", element: { ...element, id: neu.get(el.id)! } };
    });
    const verbinde = kanten.map(({ id: alt, wer: _wer, ...v }) => {
      const id = neueId();
      ersetzt.push([alt, id]);
      return { ...v, art: "brett_verbinde", wer: "ich", id, von: neu.get(v.von) ?? v.von, nach: neu.get(v.nach) ?? v.nach };
    });
    return { zurueck: [...lege, ...verbinde], ersetzt };
  }
  const teile = evs.map((ev) => gegenteil(ev, stand, neueId)).filter((g): g is Gegenteil => !!g);
  return teile.length
    ? { zurueck: teile.flatMap((g) => g.zurueck), ersetzt: teile.flatMap((g) => g.ersetzt ?? []) }
    : null;
}

/**
 * Everything that lies on the board taken away (WB1): one `brett_weg` per element (its
 * connections leave with it, bretter.md), and what takes it all back as one thing. The tiles come
 * back in the old order under new IDs, then each connection once. `null` for an empty board.
 */
export function leeren(stand: BrettStand, neueId: () => string): { ereignisse: BrettEreignis[]; gegenteil: Gegenteil } | null {
  if (!stand.elemente.length) return null;
  const neu = new Map(stand.elemente.map((e) => [e.id, neueId()]));
  const ersetzt: [string, string][] = [...neu];
  const lege = stand.elemente.map((el) => {
    const { wer: _wer, schritt: _schritt, ...element } = el as Record<string, unknown> & { id: string };
    return { art: "brett_lege", wer: "ich", element: { ...element, id: neu.get(el.id)! } };
  });
  const verbinde = stand.verbindungen.map(({ id: alt, wer: _wer, ...v }) => {
    const id = neueId();
    ersetzt.push([alt, id]);
    return { ...v, art: "brett_verbinde", wer: "ich", id, von: neu.get(v.von) ?? v.von, nach: neu.get(v.nach) ?? v.nach };
  });
  return {
    ereignisse: stand.elemente.map((e) => ({ art: "brett_weg", wer: "ich", id: e.id })),
    gegenteil: { zurueck: [...lege, ...verbinde], ersetzt },
  };
}

/** A stroke may have 2 000 points (bretter.md). */
const MAX_PUNKTE = 2000;

/** Lecture recording time mark attached to a pen stroke (FL10K/FL10A). */
export interface StrichTon {
  tonspur_id: string;
  audio_ms: number;
}

/**
 * The stroke he drew through these world pixels, as one `strich` with `wer: ich`: points in tenths
 * of a unit, repeats dropped, thinned until it fits the limit. `null` without a point.
 */
export function strich(welt: [number, number][], id: string, ton?: StrichTon, breite?: number): BrettEreignis | null {
  const zehntel = (n: number) => Math.round((n / EINHEIT) * 10) / 10;
  let punkte: [number, number][] = [];
  for (const [x, y] of welt) {
    const p: [number, number] = [zehntel(x), zehntel(y)];
    const vor = punkte.at(-1);
    if (!vor || vor[0] !== p[0] || vor[1] !== p[1]) punkte.push(p);
  }
  if (!punkte.length) return null;
  // Every second point goes, the ends stay.
  while (punkte.length > MAX_PUNKTE) punkte = punkte.filter((_, i) => i % 2 === 0 || i === punkte.length - 1);
  const b =
    breite !== undefined && Number.isFinite(breite)
      ? Math.round(Math.min(10, Math.max(0.1, breite)) * 100) / 100
      : undefined;
  return {
    art: "brett_lege",
    wer: "ich",
    element: {
      art: "strich",
      id,
      punkte,
      ...(b !== undefined ? { breite: b } : {}),
      ...(ton ? { tonspur_id: ton.tonspur_id, audio_ms: ton.audio_ms } : {}),
    },
  };
}

/** The formula he typed in LaTeX at world pixel (px, py): a `formel` with `wer: ich`; `null` for a blank one. */
export function eigeneFormel(latex: string, px: number, py: number, id: string): BrettEreignis | null {
  const t = latex.trim().replace(/^\$\$([^]*)\$\$$/, "$1").replace(/^\$([^]*)\$$/, "$1").trim();
  if (!t) return null;
  return { art: "brett_lege", wer: "ich", element: { art: "formel", id, formel: `$${t}$`, x: Math.round(px / EINHEIT), y: Math.round(py / EINHEIT) } };
}

/**
 * His color for a tile (0.8.9, A1): one of the seven, `null` takes it off. Only his order: nothing
 * in the app reads it as a state. `null` when the color stays.
 */
export function faerbe(el: Pick<BrettLiegend, "id" | "farbe">, f: Farbe | null): BrettEreignis | null {
  return (el.farbe ?? null) === f ? null : { art: "brett_aendere", wer: "ich", id: el.id, felder: { farbe: f } };
}

/** His text written anew from the bar; `null` for a blank one or the same. */
export function textNeu(el: BrettLiegend & { text: string }, text: string): BrettEreignis | null {
  const t = text.trim();
  return !t || t === el.text ? null : { art: "brett_aendere", wer: "ich", id: el.id, felder: { text: t } };
}

/** The core counts Unicode characters and removes an optional label with null. */
export function verbindungsText(v: BrettVerbindung, text: string): BrettEreignis | null {
  const neu = [...text.trim()].slice(0, 200).join("") || null;
  return neu === (v.text ?? null) ? null : { art: "brett_aendere", wer: "ich", id: v.id, felder: { text: neu } };
}

type Point = [number, number];

/** Curve the direct route and round the corners of the board's existing detours. */
export function verbindungsPfad([start, ...rest]: Point[], von?: Kiste, nach?: Kiste) {
  const end = rest.at(-1)!;
  if (rest.length === 1) {
    const dx = (end[0] - start[0]) / 2, dy = (end[1] - start[1]) / 2;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const tangent = ([x, y]: Point, box: Kiste | undefined, tx: number, ty: number): Point => {
      if (box) {
        if (Math.abs(x - box.x) < 0.01) return [x - Math.abs(tx), y];
        if (Math.abs(x - box.x - box.b) < 0.01) return [x + Math.abs(tx), y];
        if (Math.abs(y - box.y) < 0.01) return [x, y - Math.abs(ty)];
        if (Math.abs(y - box.y - box.h) < 0.01) return [x, y + Math.abs(ty)];
      }
      return horizontal ? [x + tx, y] : [x, y + ty];
    };
    const a = tangent(start, von, dx, dy);
    const b = tangent(end, nach, -dx, -dy);
    const zentrum = {
      x: (start[0] + 3 * (a[0] + b[0]) + end[0]) / 8,
      y: (start[1] + 3 * (a[1] + b[1]) + end[1]) / 8,
    };
    return { d: `M${start}C${a} ${b} ${end}`, auslauf: a, anlauf: b, zentrum };
  }
  const near = (p: Point, q: Point) => {
    const fraction = Math.min(0.4, 10 / Math.hypot(q[0] - p[0], q[1] - p[1]));
    return [p[0] + (q[0] - p[0]) * fraction, p[1] + (q[1] - p[1]) * fraction];
  };
  const corners = rest.slice(0, -1).map((p, i) => `L${near(p, i === 0 ? start : rest[i - 1])}Q${p} ${near(p, rest[i + 1])}`);
  const i = Math.floor((rest.length - 3) / 2);
  const p = rest[i] ?? start, q = rest[i + 1];
  return {
    d: `M${start}${corners.join("")}L${end}`,
    auslauf: rest[0],
    anlauf: rest[rest.length - 2],
    zentrum: { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2 },
  };
}

/** How wide a place from the PDF lies on the board, in units, and the room of its source line below. */
const AUSSCHNITT_B = 40;
const QUELLZEILE = 4;

/**
 * The place he dragged over from the PDF, laid at world pixel (px, py): an `ausschnitt` with
 * `wer: ich`, as high as the place needs at this width. `text` is what stands there, for a device
 * without the PDF.
 */
export function ausschnitt(d: Pick<PdfAbwurf, "quelle" | "seite" | "bereich" | "text" | "format">, px: number, py: number, id: string): BrettEreignis {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const x = Math.min(0.999, Math.max(0, r(d.bereich.x))), y = Math.min(0.999, Math.max(0, r(d.bereich.y)));
  // Rounding must not push the frame over the edge of the page or collapse it to zero: the core refuses both.
  const bereich = { x, y, b: Math.max(0.001, Math.min(r(d.bereich.b), r(1 - x))), h: Math.max(0.001, Math.min(r(d.bereich.h), r(1 - y))) };
  // By characters, not UTF-16 units: half a pair is no text.
  const text = [...d.text.replace(/\s+/g, " ").trim()].slice(0, 300).join("") || `Seite ${d.seite}`;
  const h = Math.max(1, Math.round((AUSSCHNITT_B * bereich.h * d.format) / bereich.b)) + QUELLZEILE;
  return {
    art: "brett_lege",
    wer: "ich",
    element: { art: "ausschnitt", id, quelle: d.quelle, seite: d.seite, bereich, text, x: Math.round(px / EINHEIT), y: Math.round(py / EINHEIT), b: AUSSCHNITT_B, h },
  };
}

/** Max height of a newly pasted image tile, in units (#2451). */
const BILD_MAX_H = 48;

/**
 * A picture he pasted (0.7, I4), stored at `pfad`, its middle at world pixel (px, py): bounded in
 * both width and height while keeping its aspect ratio, smaller ones at their own size.
 */
export function bild(pfad: string, breite: number, hoehe: number, px: number, py: number, id: string): BrettEreignis {
  const rohB = Number.isFinite(breite) && breite > 0 ? breite : AUSSCHNITT_B * EINHEIT;
  const rohH = Number.isFinite(hoehe) && hoehe > 0 ? hoehe : BILD_MAX_H * EINHEIT;
  const skala = Math.min(1, (AUSSCHNITT_B * EINHEIT) / rohB, (BILD_MAX_H * EINHEIT) / rohH);
  const b = Math.max(1, Math.round((rohB * skala) / EINHEIT));
  const h = Math.max(1, Math.round((rohH * skala) / EINHEIT));
  return {
    art: "brett_lege",
    wer: "ich",
    element: { art: "bild", id, pfad, x: Math.round(px / EINHEIT - b / 2), y: Math.round(py / EINHEIT - h / 2), b, h },
  };
}

/** Narrower than this a cut-out is no longer readable on the board, in units. */
const AUSSCHNITT_MIN = 12;

/**
 * His cut-out dragged `dx` world pixels wider at its corner (T2, F38): the picture keeps the
 * shape of the place, the source line its room. `null` when the width stays.
 */
export function ausschnittGroesse(el: { id: string; b: number; h: number }, dx: number): { art: "brett_aendere"; wer: "ich"; id: string; felder: { b: number; h: number } } | null {
  const b = Math.max(AUSSCHNITT_MIN, Math.round(el.b + dx / EINHEIT));
  if (b === el.b) return null;
  const h = Math.max(1, Math.round(((el.h - QUELLZEILE) * b) / el.b)) + QUELLZEILE;
  return { art: "brett_aendere", wer: "ich", id: el.id, felder: { b, h } };
}

type Rechteck = { left: number; top: number; width: number; height: number };

/**
 * The place he circled on a tile (`Stelle`, docs/format/whiteboard.md), all boxes as measured on
 * screen: `aussen` the tile, `kreis` his circle, `teile` what the tile drew (lines by `data-zeile`,
 * terms by their mark). A term inside the circle wins, then the line under its middle, then the
 * point as shares of the tile. On a graph or a 3D model a point would be in its axes: only the tile.
 */
export function gezeigteStelle(
  kachel: { id: string; art: string },
  aussen: Rechteck,
  kreis: Rechteck,
  teile: { r: Rechteck; zeile?: number; marke?: string }[],
): Stelle {
  const mitte = (r: Rechteck) => [r.left + r.width / 2, r.top + r.height / 2];
  const drin = (r: Rechteck, [x, y]: number[]) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
  const m = mitte(kreis);
  const term = teile.find((t) => t.marke && drin(kreis, mitte(t.r)));
  if (term) return { kachel: kachel.id, ...(term.zeile === undefined ? {} : { zeile: term.zeile }), marke: term.marke };
  const reihe = teile.find((t) => !t.marke && t.zeile !== undefined && drin(t.r, m));
  if (reihe) return { kachel: kachel.id, zeile: reihe.zeile };
  if (kachel.art === "graph" || kachel.art === "dreid" || !(aussen.width > 0 && aussen.height > 0)) return { kachel: kachel.id };
  const anteil = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
  return { kachel: kachel.id, punkt: [anteil((m[0] - aussen.left) / aussen.width), anteil((m[1] - aussen.top) / aussen.height)] };
}
