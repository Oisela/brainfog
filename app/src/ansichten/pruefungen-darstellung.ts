import type {
  AusblickThema,
  Auswertung,
  Einordnung,
  Einschaetzung,
  FachAngaben,
  Fehlertyp,
  Heatmap,
  Hilfsmittel,
  PruefungArt,
  PruefungKurz,
} from "../api";

// Presentation helpers only: formatting and bar widths for numbers `lern-core` already
// computed. The clock, the evaluation and the heatmap are never calculated here.

/** German number: decimal comma, no trailing ",0". */
export function zahlText(n: number): string {
  const gerundet = Math.round(n * 10) / 10;
  return String(gerundet).replace(".", ",");
}

export function punkteText(n: number): string {
  return `${zahlText(n)} ${n === 1 ? "Punkt" : "Punkte"}`;
}

/** "11.11.2026" from an ISO date; no Date object, so no time zone can shift the day. */
export function datumText(iso: string | null): string {
  if (!iso) return "ohne Datum";
  const [j, m, t] = iso.slice(0, 10).split("-");
  return j && m && t ? `${t}.${m}.${j}` : "ohne Datum";
}

const ARTEN: Record<PruefungArt, string> = {
  pruefung: "Prüfung",
  gedaechtnisprotokoll: "Gedächtnisprotokoll",
  altfragen: "Altfragen",
  uebung: "Übung",
  ki_probe: "KI-Probeprüfung",
};

export function artText(art: PruefungArt): string {
  return ARTEN[art];
}

export interface BalkenZeile {
  name: string;
  punkte: number;
  /** Real share within its group (families or chapters), in percent; `null` for the unsorted row. */
  anteilProzent: number | null;
  /** Bar width in percent, relative to the longest bar so that small exams stay readable. */
  breite: number;
  antritte: number | null;
  /** A chapter row: parts without a family, weighted by the chapters of their topics. */
  kapitel: boolean;
  /** The row of parts with neither family nor topic: shown gray and last. */
  ohneFamilie: boolean;
}

/**
 * Rows for the heatmap: families by points as the core sorted them, then the parts without a
 * family by chapter, then the unsorted rest.
 */
export function balkenZeilen(h: Heatmap): BalkenZeile[] {
  const zeilen: BalkenZeile[] = [];
  const kapitel = h.kapitel ?? [];
  const maxPunkte = Math.max(
    h.ohne_familie_punkte,
    ...h.familien.map((f) => f.punkte),
    ...kapitel.map((f) => f.punkte),
    0,
  );
  const breite = (punkte: number) => (maxPunkte > 0 ? (punkte / maxPunkte) * 100 : 0);
  const gruppen = [
    [h.familien, false],
    [kapitel, true],
  ] as const;
  for (const [liste, istKapitel] of gruppen) {
    for (const f of liste) {
      zeilen.push({
        name: f.familie,
        punkte: f.punkte,
        anteilProzent: f.anteil * 100,
        breite: breite(f.punkte),
        antritte: f.antritte,
        kapitel: istKapitel,
        ohneFamilie: false,
      });
    }
  }
  if (h.ohne_familie_teilaufgaben > 0) {
    zeilen.push({
      name: kapitel.length > 0 ? "Ohne Zuordnung" : "Ohne Familie",
      punkte: h.ohne_familie_punkte,
      anteilProzent: null,
      breite: breite(h.ohne_familie_punkte),
      antritte: null,
      kapitel: false,
      ohneFamilie: true,
    });
  }
  return zeilen;
}

/** Says how the rows are weighted when chapters stand in for missing families. */
export function heatmapHinweis(h: Heatmap): string | null {
  if (!h.kapitel || h.kapitel.length === 0) return null;
  return h.familien.length === 0
    ? "Nach Kapitel der Themen, weil die Teilaufgaben keine Familie haben."
    : "Teilaufgaben ohne Familie zählen nach Kapitel ihrer Themen.";
}

/** Words, never a percentage: the core only says as much as the material carries. */
const EINORDNUNG: Record<Einordnung, string> = {
  oft: "Kam oft",
  manchmal: "Kam manchmal",
  selten: "Kam selten",
  kam: "Kam vor",
  nur_uebung: "Nur in Übungen",
  nie: "Bisher nicht gefragt",
};

export function einordnungText(e: Einordnung): string {
  return EINORDNUNG[e];
}

/** What is known about a topic. Split points are rounded: "13,3 Punkte" would claim too much. */
export function ausblickZahlen(t: AusblickThema, pruefungen: number): string {
  const teile: string[] = [];
  if (t.pruefungen > 0) {
    teile.push(`in ${t.pruefungen} von ${pruefungen} ${pruefungen === 1 ? "Prüfung" : "Prüfungen"}`);
    const punkte = Math.max(1, Math.round(t.punkte));
    teile.push(`etwa ${punkteText(punkte)}`);
  }
  if (t.uebungen > 0) teile.push(t.uebungen === 1 ? "1 Übung" : `${t.uebungen} Übungen`);
  return teile.join(", ");
}

/** How often a topic came, as filled dots out of three; what the word says, at a glance. */
export function ausblickStufe(e: Einordnung): number {
  if (e === "oft") return 3;
  if (e === "manchmal" || e === "kam") return 2;
  return e === "nie" ? 0 : 1;
}

/** The points of a topic, rounded like everywhere else in the outlook; a dash without any. */
export function ausblickPunkte(t: AusblickThema): string {
  return t.pruefungen > 0 ? String(Math.max(1, Math.round(t.punkte))) : "–";
}

/** "bis 0,42 $": what the model call costs at most, said before the click. */
export function kostenText(usd: number): string {
  return `höchstens ${usd.toFixed(2).replace(".", ",")} $`;
}

/** State of a generated exam, in one line; the same in the list and before the start. */
export function kiStandText(p: Pick<PruefungKurz, "ki" | "ki_bestaetigt">): string {
  if (p.ki !== "geprueft") {
    return "Von einer KI erzeugt und noch ungeprüft. Aufgaben und Lösungen können Fehler haben.";
  }
  return p.ki_bestaetigt === "rechnung"
    ? "Von einer KI erzeugt, von dir durchgerechnet und bestätigt."
    : "Von einer KI erzeugt, von dir durchgesehen und bestätigt.";
}

/** "7 von 10 richtig". */
export function miniText(e: { richtig: number; fragen: number }): string {
  return `${e.richtig} von ${e.fragen} richtig`;
}

/** Name of an exam in the list: its date, or its title when the date is unknown. */
export function pruefungName(p: { datum: string | null; titel: string }): string {
  if (p.datum) return datumText(p.datum);
  return p.titel.trim() || "ohne Datum";
}

export function antrittText(n: number): string {
  return n === 1 ? "1 Antritt" : `${n} Antritte`;
}

export function vorschlagText(datum: string | null): string {
  return `Die jüngste Prüfung (${datumText(datum)}) für eine Probeprüfung zurückhalten?`;
}

/** Whose exam it is, in words; the comparison itself comes from the core. */
export function profText(p: Pick<PruefungKurz, "prof" | "einschaetzung">): string {
  const name = p.prof?.trim();
  switch (p.einschaetzung?.prof) {
    case "aktuell":
      return `Vom aktuellen Prof (${name})`;
    case "anderer":
      return `Von ${name}, aktuell prüft ${p.einschaetzung.aktueller_prof}: sagt wenig über deine Prüfung`;
    case "aktuell_fehlt":
      return `Von ${name}. Ob das der aktuelle Prof ist, weiß die App erst, wenn du ihn unter Bearbeiten einträgst`;
    default:
      return name ? `Von ${name}` : "Prof nicht bekannt";
  }
}

/** Age in words. Without a date it says so instead of guessing. */
export function alterText(e: Pick<Einschaetzung, "alter_jahre"> | undefined): string {
  const jahre = e?.alter_jahre;
  if (jahre === null || jahre === undefined) return "Datum fehlt, Alter unbekannt";
  if (jahre < 1) {
    const monate = Math.max(1, Math.round(jahre * 12));
    return monate === 1 ? "1 Monat alt" : `${monate} Monate alt`;
  }
  const gerundet = Math.round(jahre * 10) / 10;
  return gerundet === 1 ? "1 Jahr alt" : `${zahlText(gerundet)} Jahre alt`;
}

/** One line per exam: its examiner and its age. */
export function einschaetzungText(p: Pick<PruefungKurz, "prof" | "einschaetzung">): string {
  return `${profText(p)} · ${alterText(p.einschaetzung)}`;
}

const HILFSMITTEL: Record<string, string> = {
  keine: "Keine Hilfsmittel",
  gestellt: "Formelsammlung wird gestellt",
  eigene: "Eigener Zettel",
  unklar: "Noch unklar",
};

export const HILFSMITTEL_MODI: readonly { modus: string; text: string }[] = Object.entries(HILFSMITTEL).map(
  ([modus, text]) => ({ modus, text }),
);

/** "No aids" wins over preserved custom wording; otherwise the subject's words win. */
export function hilfsmittelText(h: Hilfsmittel | null | undefined): string | null {
  if (h?.modus === "keine") return HILFSMITTEL.keine;
  return h?.text ?? (h?.modus ? (HILFSMITTEL[h.modus] ?? null) : null);
}

/** What counts for a mock exam: the coming exam's rule, else what this old exam allowed. */
export function erlaubtText(
  angaben: FachAngaben | null | undefined,
  pruefung: Pick<PruefungKurz, "hilfsmittel">,
): string | null {
  return hilfsmittelText(angaben?.hilfsmittel) ?? pruefung.hilfsmittel ?? null;
}

/**
 * Remaining time: whole minutes (rounded up) until the last minute, then seconds.
 * No second-by-second countdown for most of the exam.
 */
export function restText(restS: number): string {
  if (restS <= 0) return "Zeit um";
  if (restS < 60) return `noch ${restS} s`;
  return `noch ${Math.ceil(restS / 60)} Min.`;
}

export const ZEIT_UM_TEXT = "Zeit um. Weiterrechnen ist erlaubt und wird vermerkt.";

export function ueberzogenText(ueberzogenS: number): string {
  return ueberzogenS < 60
    ? "weniger als 1 Min. weitergerechnet"
    : `${Math.floor(ueberzogenS / 60)} Min. weitergerechnet`;
}

/** Neutral sentence for expected against achieved; information, no verdict. */
export function differenzSatz(differenz: number): string {
  if (differenz === 0) return "Du hast genau so viele Punkte geholt wie erwartet.";
  const betrag = punkteText(Math.abs(differenz));
  return differenz > 0
    ? `Du hast ${betrag} mehr geholt als erwartet.`
    : `Du hast ${betrag} weniger geholt als erwartet.`;
}

/**
 * Pace sentence. Below one minute of calculating (a quick try) the pace says nothing and
 * would read "0 Min. pro Punkt", so it is left out.
 */
export function tempoSatz(
  minProPunkt: number | null,
  soll: number | null,
  minuten?: number,
): string | null {
  if (minProPunkt === null || (minuten !== undefined && minuten < 1)) return null;
  if (Math.round(minProPunkt * 10) === 0) return null;
  const ist = `${zahlText(minProPunkt)} Min. pro Punkt`;
  return soll === null ? ist : `${ist}, die echte Prüfung rechnet mit ${zahlText(soll)}.`;
}

/**
 * Splits the title of a linked past exam task, "<Thema>: <Prüfung>, Aufgabe <nr>", into the
 * sub-part number and the topic, since the exam is already named above. A title without
 * that pattern stays whole, with no number.
 */
export function unterpunkt(titel: string): { nr: string | null; text: string } {
  const marke = ", Aufgabe ";
  const i = titel.lastIndexOf(marke);
  const j = i < 0 ? -1 : titel.lastIndexOf(": ", i);
  const nr = i < 0 ? "" : titel.slice(i + marke.length).trim();
  const text = j < 0 ? "" : titel.slice(0, j).trim();
  if (!nr || !text) return { nr: null, text: titel };
  return { nr, text };
}

/**
 * Splits the title of a part, "Fermigas: $k_F$, $E_F$, Fermi-Dirac", into its topic and what it
 * asks for, so the list reads as heading and detail. A colon inside a formula does not count;
 * a title without that pattern stays whole.
 */
export function teilTitel(titel: string): { kopf: string; rest: string | null } {
  let formel = false;
  for (let i = 0; i < titel.length - 1; i++) {
    if (titel[i] === "$") formel = !formel;
    if (!formel && titel[i] === ":" && titel[i + 1] === " ") {
      const kopf = titel.slice(0, i).trim();
      const rest = titel.slice(i + 2).trim();
      return kopf && rest ? { kopf, rest } : { kopf: titel, rest: null };
    }
  }
  return { kopf: titel, rest: null };
}

/** Share of the limit that is left, 0..1, for the thin bar under the clock. */
export function restAnteil(restS: number, limitS: number): number {
  return limitS > 0 ? Math.min(1, Math.max(0, restS / limitS)) : 0;
}

/** "Note 4 · 2 Punkte bis zur 3"; the grade itself comes from the core. */
export function noteText(n: { note: number; bis_besser: number | null }): string {
  if (n.bis_besser === null || n.note <= 1) return `Note ${n.note}`;
  return `Note ${n.note} · ${punkteText(n.bis_besser)} bis zur ${n.note - 1}`;
}

/** Preset of the limit field: the exam's duration, else 90 minutes. */
export function limitVorgabe(dauerMin: number | null | undefined): string {
  return String(dauerMin && dauerMin > 0 ? dauerMin : 90);
}

/** Valid input: whole or half points between 0 and `max`; the comma is accepted. */
export function parsePunkte(text: string, max: number): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  if (n < 0 || n > max || (n * 2) % 1 !== 0) return null;
  return n;
}

/** Time limit in whole minutes, at least 1. */
export function parseLimit(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}

export const FEHLERTYPEN: readonly { typ: Fehlertyp; taste: string; text: string }[] = [
  { typ: "modell", taste: "1", text: "Modell" },
  { typ: "gueltigkeit", taste: "2", text: "Gültigkeit" },
  { typ: "konzept", taste: "3", text: "Konzept" },
  { typ: "faktor_vorzeichen", taste: "4", text: "Faktor/Vorzeichen" },
  { typ: "einheit", taste: "5", text: "Einheit" },
  { typ: "mathe", taste: "6", text: "Mathe" },
  { typ: "lesen", taste: "7", text: "Lesen" },
  { typ: "zeit", taste: "8", text: "Zeit" },
];

export function fehlertypFuerTaste(taste: string): Fehlertyp | null {
  return FEHLERTYPEN.find((f) => f.taste === taste)?.typ ?? null;
}

export function fehlertypText(typ: Fehlertyp): string {
  return FEHLERTYPEN.find((f) => f.typ === typ)?.text ?? typ;
}

/** Most frequent error types first; ties in the order of the eight types. */
export function haeufigsteFehler(
  fehler: Auswertung["fehler"],
): { typ: Fehlertyp; text: string; anzahl: number }[] {
  return FEHLERTYPEN.map((f) => ({ typ: f.typ, text: f.text, anzahl: fehler[f.typ] ?? 0 }))
    .filter((f) => f.anzahl > 0)
    .sort((a, b) => b.anzahl - a.anzahl);
}

/** Whether the one forecast input is still due: after the hand-in, before any correction. */
/** The proposal of the tutor in one line. Uncertain stays uncertain, also with a number. */
export function tutorVorschlagText(v: { punkte: number | null; max: number; ungewiss: boolean }): string {
  if (v.punkte === null) return "Ungewiss, keine Punkte vorgeschlagen";
  const punkte = `${zahlText(v.punkte)} von ${zahlText(v.max)} Punkten`;
  return v.ungewiss ? `Ungewiss, vielleicht ${punkte}` : punkte;
}

export function brauchtErwartung(a: Pick<Auswertung, "erwartet" | "teilaufgaben">): boolean {
  return a.erwartet === null && a.teilaufgaben.every((t) => t.erreicht === null);
}

/**
 * One line per entry the core did not count, so a typo in a correction stays visible.
 * `grund` is the core's own text and is shown as is.
 */
export function ignoriertText(i: Auswertung["ignoriert"][number]): string {
  const was = i.art === "probe_erwartung" ? "Erwartung" : "Korrektur";
  const wo = i.nr === null ? "" : ` zu Teilaufgabe ${i.nr}`;
  return `${was}${wo} nicht gewertet: ${i.grund}`;
}

/** PP3: one line per examiner, „3 Prüfungen · 120 Punkte · meist Grenzwerte, Reihen“. */
export function profZeileText(z: { pruefungen: number; zurueckgehalten: number; punkte: number; heatmap: { familien: { familie: string }[]; kapitel: { familie: string }[] } }): string {
  const meist = (z.heatmap.familien.length > 0 ? z.heatmap.familien : z.heatmap.kapitel).slice(0, 3).map((f) => f.familie);
  return [
    z.pruefungen === 1 ? "1 Prüfung" : `${z.pruefungen} Prüfungen`,
    z.zurueckgehalten > 0 ? `${z.zurueckgehalten} zurückgehalten` : null,
    punkteText(z.punkte),
    meist.length > 0 ? `meist ${meist.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
