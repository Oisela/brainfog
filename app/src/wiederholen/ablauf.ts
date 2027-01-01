import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { istAltGr, type Taste } from "../layout/tastatur";
import type { KalibrierungsSpiegel, Karte, Rueckseitenpunkt, SitzungsWirkung } from "./api";

/** A card rated „Wusste ich nicht“ comes back this often within a round, then it waits for the next one. */
export const MAX_RUECKKEHR = 2;

/**
 * A quick card: `frage` → `antwort`. Multiple choice: `stichworte` → `optionen` → `ergebnis`:
 * the own words come first, otherwise the options do the thinking.
 */
export type Phase = "frage" | "antwort" | "stichworte" | "optionen" | "ergebnis";

export interface Runde {
  /** The current card is the first one. Empty: the round is over. */
  schlange: Karte[];
  rueckkehr: Record<string, number>;
  phase: Phase;
  /** Number of cards this round started with (constant during the round). */
  gesamt: number;
  /** Cards rated „Wusste ich nicht“ (1) or „Mit Mühe“ (2) in this round, deduplicated in order. */
  schwach: Karte[];
}

/** Transient exercise query mode (#2641): card default, easy MC, hard open recall, or up-and-down rhythm. */
export type AbfrageModus = "standard" | "auswahl" | "frei" | "rhythmus";

/** Current step of the up-and-down rhythm: starts on MC, escalates to open recall, drops back on struggles. */
export interface RhythmusStand {
  stufe: "auswahl" | "frei";
  hinweis: "gesteigert" | "auswahl_hilfe" | null;
}

export type RhythmusEreignis =
  | { art: "mc"; richtig: boolean; weissNicht: boolean }
  | { art: "frei"; note: number }
  | { art: "auswahl_hilfe" };

export const RHYTHMUS_START: RhythmusStand = { stufe: "auswahl", hinweis: null };

/** True when a card can switch between multiple choice and open recall without changing its format. */
export function hatAuswahlOptionen(k: Karte | undefined): boolean {
  return Boolean(k && k.optionen.length > 0 && !k.luecke && !k.eintippen && !k.bild_verdeckung);
}

/** Multiple choice without keywords first (the round on the way) starts at the options. */
function startPhase(k: Karte | undefined): Phase {
  if (k?.stichworte_zuerst) return "stichworte";
  return k && k.optionen.length > 0 ? "optionen" : "frage";
}

/** Resolves the initial phase of a card for the active transient query mode. */
export function zielPhase(
  k: Karte | undefined,
  modus: AbfrageModus = "standard",
  rhythmusStufe: "auswahl" | "frei" = "auswahl",
): Phase {
  if (!hatAuswahlOptionen(k) || modus === "standard") return startPhase(k);
  if (modus === "auswahl") return "optionen";
  if (modus === "frei") return "frage";
  return rhythmusStufe === "auswahl" ? "optionen" : "frage";
}

/** Advances the up-and-down rhythm: confident MC escalates to open recall, struggles offer choice help. */
export function naechsterRhythmus(_stand: RhythmusStand, ereignis: RhythmusEreignis): RhythmusStand {
  if (ereignis.art === "auswahl_hilfe") return { stufe: "auswahl", hinweis: "auswahl_hilfe" };
  if (ereignis.art === "mc") {
    return ereignis.richtig && !ereignis.weissNicht
      ? { stufe: "frei", hinweis: "gesteigert" }
      : { stufe: "auswahl", hinweis: "auswahl_hilfe" };
  }
  return ereignis.note >= 3 ? { stufe: "auswahl", hinweis: null } : { stufe: "auswahl", hinweis: "auswahl_hilfe" };
}

/** Calm status sentence for rhythm transitions; null when no hint is needed. */
export function rhythmusHinweisText(
  hinweis: RhythmusStand["hinweis"],
  stufe: RhythmusStand["stufe"],
  sprache: AppSprache = leseAppSprache(),
): string | null {
  if (hinweis === "gesteigert" && stufe === "frei") {
    return uebersetze(
      sprache,
      "Auf & Ab: Sicher gelöst – jetzt frei aus dem Kopf.",
      "Up & Down: Solved confidently — now free recall.",
    );
  }
  if (hinweis === "auswahl_hilfe") {
    return uebersetze(
      sprache,
      "Auf & Ab: Sanfte Auswahl-Hilfe aktiv.",
      "Up & Down: Gentle choice help active.",
    );
  }
  return null;
}

export function neueRunde(
  karten: Karte[],
  modus: AbfrageModus = "standard",
  rhythmusStufe: "auswahl" | "frei" = "auswahl",
): Runde {
  return {
    schlange: karten,
    rueckkehr: {},
    phase: zielPhase(karten[0], modus, rhythmusStufe),
    gesamt: karten.length,
    schwach: [],
  };
}

/** Honest progress (done / total) of the active round; re-queued cards do not advance `erledigt`. */
export function rundenFortschritt(r: Pick<Runde, "gesamt" | "schlange">): {
  erledigt: number;
  gesamt: number;
  anteil: number;
} {
  const gesamt = Math.max(0, r.gesamt);
  const erledigt = Math.min(gesamt, Math.max(0, gesamt - r.schlange.length));
  return { erledigt, gesamt, anteil: gesamt > 0 ? erledigt / gesamt : 0 };
}

/**
 * The current card is done with this grade; 1 sends it to the back of the round, as `ersatz` if
 * the core says it comes in another form from now on.
 */
export function nachNote(
  r: Runde,
  note: number,
  ersatz?: Karte | null,
  modus: AbfrageModus = "standard",
  rhythmusStufe: "auswahl" | "frei" = "auswahl",
): Runde {
  const [karte, ...rest] = r.schlange;
  if (!karte) return r;
  const zielKarte = ersatz ?? karte;
  const zurueck = r.rueckkehr[karte.id] ?? 0;
  const nochmal = note === 1 && zurueck < MAX_RUECKKEHR;
  const schlange = nochmal ? [...rest, zielKarte] : rest;
  let schwach = r.schwach;
  if (note <= 2) {
    const idx = schwach.findIndex((k) => k.id === karte.id);
    schwach = idx >= 0 ? schwach.map((k, i) => (i === idx ? zielKarte : k)) : [...schwach, zielKarte];
  }
  return {
    schlange,
    rueckkehr: nochmal ? { ...r.rueckkehr, [karte.id]: zurueck + 1 } : r.rueckkehr,
    phase: zielPhase(schlange[0], modus, rhythmusStufe),
    gesamt: r.gesamt,
    schwach,
  };
}

export type RundenTaste =
  | { art: "ende" }
  | { art: "weiter" }
  | { art: "note"; note: number }
  | { art: "option"; nr: number }
  | { art: "option_fokus"; richtung: 1 | -1 }
  | { art: "auswahl_hilfe" }
  | { art: "modus_wechseln" }
  | { art: "weiss_nicht" }
  | { art: "bearbeiten" };

export interface TastenLage {
  phase: Phase;
  /** Focus is in a text field: space and digits belong to the text. */
  imTextfeld: boolean;
  /** Focus is on a button: space and Enter keep their default. */
  aufBedienelement: boolean;
}

/** Keyboard first: Esc ends without penalty, space moves on, 1/2/3 rate, E opens the card to edit. */
export function rundenTaste(t: Taste & { repeat?: boolean }, k: TastenLage): RundenTaste | null {
  if (t.repeat || istAltGr(t)) return null;
  const strg = t.ctrlKey || t.metaKey;
  if (t.key === "Escape" && !strg && !t.altKey && !t.shiftKey) return { art: "ende" };
  if (strg) {
    return (k.phase === "optionen" || k.phase === "frage") && t.key === "Enter" && !t.altKey && !t.shiftKey
      ? { art: "weiter" }
      : null;
  }
  if (t.altKey) {
    const klein = t.key.toLowerCase();
    if (k.phase === "stichworte" && klein === "w") return { art: "weiss_nicht" };
    if (k.phase === "frage" && klein === "a") return { art: "auswahl_hilfe" };
    if ((k.phase === "frage" || k.phase === "stichworte" || k.phase === "optionen") && klein === "m") {
      return { art: "modus_wechseln" };
    }
    return null;
  }
  if (k.imTextfeld || t.shiftKey) return null;
  if (t.key.toLowerCase() === "e") return { art: "bearbeiten" };
  if (k.phase === "antwort") return /^[123]$/.test(t.key) ? { art: "note", note: Number(t.key) } : null;
  if (k.phase === "optionen") {
    if (t.key === "ArrowDown") return { art: "option_fokus", richtung: 1 };
    if (t.key === "ArrowUp") return { art: "option_fokus", richtung: -1 };
    if (/^[1-9]$/.test(t.key)) return { art: "option", nr: Number(t.key) - 1 };
  }
  const weiter = (t.key === " " || t.key === "Enter") && !k.aufBedienelement;
  return weiter && k.phase !== "stichworte" ? { art: "weiter" } : null;
}

/** Toggles an option; with a single right answer a new choice replaces the old one. */
export function waehle(gewaehlt: number[], index: number, mehrfach: boolean): number[] {
  if (gewaehlt.includes(index)) return gewaehlt.filter((i) => i !== index);
  return mehrfach ? [...gewaehlt, index] : [index];
}

function dauer(tage: number, sprache: AppSprache): string {
  if (tage < 7) return uebersetze(sprache, `${tage} Tage`, `${tage} days`);
  if (tage < 11) return uebersetze(sprache, "eine Woche", "a week");
  if (tage < 26) {
    const wochen = Math.round(tage / 7);
    return uebersetze(sprache, `${wochen} Wochen`, `${wochen} weeks`);
  }
  if (tage < 45) return uebersetze(sprache, "einen Monat", "a month");
  const monate = Math.round(tage / 30);
  return uebersetze(sprache, `${monate} Monate`, `${monate} months`);
}

/**
 * UI6: how the round went in words, three counts and no points: „5 gewusst · 2 mit Mühe · 1 nicht
 * gewusst“, and what caught („Hakte bei: Drude, Hall“) or `null` when nothing did.
 */
export function rundeZahlen(
  w: SitzungsWirkung,
  sprache: AppSprache = leseAppSprache(),
): { zahlen: string; hakte: string | null } {
  const teile = [
    w.gewusst > 0 ? uebersetze(sprache, `${w.gewusst} gewusst`, `${w.gewusst} known`) : null,
    w.muehe > 0 ? uebersetze(sprache, `${w.muehe} mit Mühe`, `${w.muehe} with effort`) : null,
    w.nicht_gewusst > 0 ? uebersetze(sprache, `${w.nicht_gewusst} nicht gewusst`, `${w.nicht_gewusst} missed`) : null,
  ].filter((t): t is string => t !== null);
  return {
    zahlen: teile.join(" · "),
    hakte: w.hakte.length > 0 ? uebersetze(sprache, `Hakte bei: ${w.hakte.join(", ")}`, `Stuck on: ${w.hakte.join(", ")}`) : null,
  };
}

/** The one sentence after a round: an effect, never „gelernt“, no score. */
export function wirkungSatz(w: SitzungsWirkung, sprache: AppSprache = leseAppSprache()): string {
  return w.haelt_tage <= 1
    ? uebersetze(sprache, "Das hält bis morgen.", "That holds until tomorrow.")
    : uebersetze(sprache, `Das hält jetzt rund ${dauer(w.haelt_tage, sprache)}.`, `That should hold for about ${dauer(w.haelt_tage, sprache)}.`);
}

/** Calibration mirror sentence comparing self-graded cards against completed mock exams; `null` while data is insufficient. */
export function kalibrierungSatz(s: KalibrierungsSpiegel, sprache: AppSprache = leseAppSprache()): string | null {
  if (s.einordnung === "zu_wenig_daten") return null;
  const selbst = Math.round(s.selbst_quote * 100);
  const pruefung = Math.round(s.pruefung_quote * 100);
  const proben =
    s.pruefungen === 1
      ? uebersetze(sprache, "1 Probeprüfung", "1 mock exam")
      : uebersetze(sprache, `${s.pruefungen} Probeprüfungen`, `${s.pruefungen} mock exams`);
  const daten = uebersetze(
    sprache,
    `(${selbst} % vs. ${pruefung} %, ${s.reviews} Bewertungen · ${proben})`,
    `(${selbst}% vs. ${pruefung}%, ${s.reviews} ratings · ${proben})`,
  );
  if (s.einordnung === "ueberschaetzt") {
    return uebersetze(
      sprache,
      `Kalibrierung: Du schätzt dich bei Karten höher ein als in Probeprüfungen ${daten}.`,
      `Calibration: You rate yourself higher on cards than in mock exams ${daten}.`,
    );
  }
  if (s.einordnung === "unterschaetzt") {
    return uebersetze(
      sprache,
      `Kalibrierung: In Probeprüfungen warst du stärker als bei deinen Karten ${daten}.`,
      `Calibration: You performed stronger in mock exams than on your cards ${daten}.`,
    );
  }
  return uebersetze(
    sprache,
    `Kalibrierung: Deine Selbstbewertung passt zu den Probeprüfungen ${daten}.`,
    `Calibration: Your self-rating matches your mock exams ${daten}.`,
  );
}

/** Back-side checkpoints are only shown when at least two exist; fewer leave the view unchanged. */
export function kartenPruefpunkte(k: Karte): Rueckseitenpunkt[] {
  return k.pruefpunkte && k.pruefpunkte.length >= 2 ? k.pruefpunkte : [];
}

const PRUEFPUNKT_PRAEFIXE = ["- [x] ", "- [X] ", "* [x] ", "* [X] ", "- [ ] ", "* [ ] ", "- ", "* "] as const;

/**
 * Strips Markdown list lines from `antwort` that are already rendered as interactive checkpoints
 * in `pruefpunkte` (matching `pruefpunkte_aus_text` in `lern-core`), while keeping intro prose,
 * formulas, and any unmatched lines intact.
 */
export function antwortOhnePruefpunkte(antwort: string, pruefpunkte: readonly Rueckseitenpunkt[]): string {
  if (!antwort.trim() || pruefpunkte.length < 2) return antwort;
  const offen = new Map<string, number>();
  for (const p of pruefpunkte) {
    const t = p.text.trim();
    if (t) offen.set(t, (offen.get(t) ?? 0) + 1);
  }
  const rest: string[] = [];
  for (const zeile of antwort.split(/\r?\n/)) {
    const z = zeile.trimStart();
    const praefix = PRUEFPUNKT_PRAEFIXE.find((p) => z.startsWith(p));
    if (praefix) {
      const inhalt = z.slice(praefix.length).trim();
      const anzahl = offen.get(inhalt) ?? 0;
      if (anzahl > 0) {
        offen.set(inhalt, anzahl - 1);
        continue;
      }
    }
    rest.push(zeile);
  }
  return rest.join("\n").trim();
}

/** Maps a core grade (`1..=4`) onto the three existing UI rating buttons (`1..=3`). */
export function vorschlagNote(note: number | null | undefined): 1 | 2 | 3 | null {
  if (note === 1 || note === 2 || note === 3) return note;
  if (note === 4) return 3;
  return null;
}
