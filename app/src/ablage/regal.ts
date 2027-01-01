import type { AnschauenThema, Blatt, Leseplan, PruefungKurz, TeilStand } from "../api";
import { standWort } from "../ansichten/blatt-darstellung";
import { datumText } from "../ansichten/faecher-darstellung";
import { seitenText } from "../ansichten/leseplan-darstellung";
import { artText } from "../ansichten/pruefungen-darstellung";
import { leseAppSprache, pl, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere, rollenWort } from "../lernen/liste";
import type { LektionKurz } from "../lernen/typen";

/** The four fixed compartments of a topic, always in this order (entwuerfe/gesamt). */
export const REGAL = ["Lernpfade", "Tafeln", "Applets", "Unterlagen"] as const;

const REGAL_EN = ["Learning paths", "Boards", "Applets", "Materials"] as const;

export function regalNamenFuer(sprache: AppSprache = leseAppSprache()): readonly [string, string, string, string] {
  return sprache === "en" ? REGAL_EN : REGAL;
}

/** The rungs of a topic's ladder, the last one is the aim of the whole app. */
export const SPROSSEN = ["erklärt", "gefragt", "selbst erklärt", "gerechnet"] as const;

const SPROSSEN_EN = ["explained", "quizzed", "self-explained", "solved"] as const;

export function sprossenFuer(sprache: AppSprache = leseAppSprache()): readonly [string, string, string, string] {
  return sprache === "en" ? SPROSSEN_EN : SPROSSEN;
}

/** For anything whose state the core does not report yet: said, not guessed. */
export const KEINE_DATEN = "noch keine Daten";

export function keineDatenText(sprache: AppSprache = leseAppSprache()): string {
  return uebersetze(sprache, KEINE_DATEN, "no data yet");
}

export type StatusKlasse = "offen" | "laeuft" | "geloest" | "hilfe" | "fehler";

/** How "Im Tutor öffnen" finds the thing: the shell checks it (`ablage_befehl`) like `zeige_*`. */
export interface Ziel {
  art: "lektion" | "tafel" | "applet" | "pdf";
  /** Lesson ID, tafel ID, applet key, or the link of an Unterlage. */
  ziel: string;
  titel: string;
}

export interface Ding {
  /** Unique within the sheet; also the key of the selection. */
  id: string;
  titel: string;
  zusatz: string | null;
  status: { wort: string; klasse: StatusKlasse };
  /** `null`: it cannot be opened (broken, held back, nothing to show). */
  ziel: Ziel | null;
  teile?: Ding[];
}

/** What the sheet of one subject is made of, each straight from a core command. */
export interface FachDaten {
  lektionen: readonly LektionKurz[];
  anschauen: readonly AnschauenThema[];
  plan: Leseplan | null;
  blaetter: readonly Blatt[];
  pruefungen: readonly PruefungKurz[];
}

const ohneDatenFuer = (sprache: AppSprache) => ({ wort: keineDatenText(sprache), klasse: "offen" as const });

function lektionDing(l: LektionKurz, sprache: AppSprache): Ding {
  const zusatz = [
    rollenWort(l) ?? uebersetze(sprache, "Lernpfad", "Learning path"),
    l.dauer_min ? `${l.dauer_min} ${uebersetze(sprache, "Minuten", "minutes")}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const status = l.abgeschlossen
    ? ({ wort: uebersetze(sprache, "abgeschlossen", "completed"), klasse: "geloest" } as const)
    : l.begonnen
      ? ({ wort: uebersetze(sprache, "begonnen", "started"), klasse: "laeuft" } as const)
      : ({ wort: uebersetze(sprache, "offen", "open"), klasse: "offen" } as const);
  return { id: `lektion:${l.id}`, titel: l.titel, zusatz, status, ziel: { art: "lektion", ziel: l.id, titel: l.titel } };
}

function anschauenDinge(
  a: readonly AnschauenThema[],
  thema: string | null,
  art: "tafel" | "applet",
  sprache: AppSprache,
): Ding[] {
  return (a.find((t) => t.thema === thema)?.eintraege ?? [])
    .filter((e) => e.art === art)
    .map((e) => ({
      id: `${art}:${e.ziel}`,
      titel: e.titel,
      zusatz: e.kaputt
        ? uebersetze(sprache, `Lässt sich nicht öffnen: ${e.kaputt}`, `Cannot be opened: ${e.kaputt}`)
        : e.datum
          ? datumText(e.datum)
          : null,
      status: e.kaputt
        ? { wort: uebersetze(sprache, "kaputt", "broken"), klasse: "fehler" }
        : ohneDatenFuer(sprache),
      ziel: e.kaputt ? null : { art, ziel: e.ziel, titel: e.titel },
    }));
}

const TEIL_KLASSE: Record<TeilStand, StatusKlasse> = { allein: "geloest", hilfe: "hilfe", offen: "offen" };

function pdfZiel(link: string | null, titel: string): Ziel | null {
  return link ? { art: "pdf", ziel: link, titel } : null;
}

function blattDing(b: Blatt, thema: string | null, sprache: AppSprache): Ding | null {
  // A part names its topics only after the first answer (the core keeps the method hidden).
  const teile = b.teile.filter((t) => thema === null || t.themen.includes(thema));
  if (teile.length === 0) return null;
  const status =
    b.offen === b.teile.length
      ? ({ wort: uebersetze(sprache, "offen", "open"), klasse: "offen" } as const)
      : b.offen === 0
        ? ({ wort: uebersetze(sprache, "gerechnet", "solved"), klasse: "geloest" } as const)
        : ({ wort: uebersetze(sprache, "läuft", "in progress"), klasse: "laeuft" } as const);
  return {
    id: `blatt:${b.id}`,
    titel: b.titel,
    zusatz: `${uebersetze(sprache, "Übungsblatt", "Exercise sheet")}, ${b.teile.length} ${pl(sprache, b.teile.length, "Aufgabe", "Aufgaben", "task", "tasks")}`,
    status,
    ziel: pdfZiel(b.link, b.titel),
    teile: teile.map((t) => {
      const titel = `${uebersetze(sprache, "Aufgabe", "Task")} ${t.nr}${t.titel ? `: ${t.titel}` : ""}`;
      return {
        id: `blatt:${b.id}/${t.nr}`,
        titel,
        zusatz: null,
        status: { wort: standWort(t.stand), klasse: TEIL_KLASSE[t.stand] },
        ziel: pdfZiel(t.link ?? b.link, titel),
      };
    }),
  };
}

function planDing(p: Leseplan, thema: string | null, sprache: AppSprache): Ding | null {
  const abschnitte = p.abschnitte.filter((a) => thema !== null && a.themen.some((t) => t.id === thema));
  if (thema !== null && abschnitte.length === 0) return null;
  const naechster = p.abschnitte.find((a) => a.nr === p.naechster) ?? null;
  const gelesen = (thema === null ? p.abschnitte : abschnitte).filter((a) => a.gelesen).length;
  const alle = thema === null ? p.abschnitte.length : abschnitte.length;
  const status =
    gelesen === 0
      ? ({ wort: uebersetze(sprache, "offen", "open"), klasse: "offen" } as const)
      : gelesen === alle
        ? ({ wort: uebersetze(sprache, "gelesen", "read"), klasse: "geloest" } as const)
        : ({ wort: uebersetze(sprache, "läuft", "in progress"), klasse: "laeuft" } as const);
  return {
    id: `plan:${p.fach}`,
    titel: p.titel,
    zusatz: `${alle} ${pl(sprache, alle, "Abschnitt", "Abschnitte", "section", "sections")}, ${gelesen} ${uebersetze(sprache, "gelesen", "read")}`,
    status,
    ziel: pdfZiel((abschnitte[0] ?? naechster ?? p.abschnitte.find((a) => a.link))?.link ?? null, p.titel),
    // The whole subject shows the plan as one thing; its sections come with each topic.
    teile:
      thema === null
        ? undefined
        : abschnitte.map((a) => ({
            id: `plan:${p.fach}/${a.nr}`,
            titel: `${a.nr} ${a.titel}`.trim(),
            zusatz: a.seiten ? seitenText(a.seiten) : null,
            status: a.gelesen
              ? { wort: uebersetze(sprache, "gelesen", "read"), klasse: "geloest" }
              : { wort: uebersetze(sprache, "offen", "open"), klasse: "offen" },
            ziel: pdfZiel(a.link, a.titel),
          })),
  };
}

function pruefungDing(p: PruefungKurz, sprache: AppSprache): Ding {
  if (p.unberuehrt) {
    // Held back for the mock exam: its name only, nothing to open, as everywhere.
    return {
      id: `pruefung:${p.id}`,
      titel: p.titel,
      zusatz: uebersetze(
        sprache,
        "Altprüfung, bleibt unberührt für die Probeprüfung",
        "Past exam, kept sealed for the mock exam",
      ),
      status: { wort: uebersetze(sprache, "unberührt", "sealed"), klasse: "offen" },
      ziel: null,
    };
  }
  const n = p.teilaufgaben?.length ?? 0;
  return {
    id: `pruefung:${p.id}`,
    titel: p.titel,
    zusatz: `${artText(p.art)}, ${n} ${pl(sprache, n, "Aufgabe", "Aufgaben", "task", "tasks")}`,
    status: ohneDatenFuer(sprache),
    ziel: pdfZiel(p.link ?? null, p.titel),
  };
}

/**
 * The four compartments of a topic, or of the whole subject (`thema` null: what belongs to no
 * single topic, and every Unterlage). Only sorts what the core gave; no state is computed here
 * beyond naming it.
 */
export function regal(
  d: FachDaten,
  thema: string | null,
  sprache: AppSprache = leseAppSprache(),
): [Ding[], Ding[], Ding[], Ding[]] {
  const unterlagen: Ding[] = [];
  const plan = d.plan && planDing(d.plan, thema, sprache);
  if (plan) unterlagen.push(plan);
  for (const b of d.blaetter) {
    const ding = blattDing(b, thema, sprache);
    if (ding) unterlagen.push(ding);
  }
  // Sheets come as `blaetter`; KI mock exams are no past exams (as in `Altpruefungen`).
  if (thema === null) {
    unterlagen.push(
      ...d.pruefungen
        .filter((p) => p.art !== "ki_probe" && p.art !== "uebung")
        .map((p) => pruefungDing(p, sprache)),
    );
  }
  return [
    d.lektionen.filter((l) => l.thema === thema).map((l) => lektionDing(l, sprache)),
    anschauenDinge(d.anschauen, thema, "tafel", sprache),
    anschauenDinge(d.anschauen, thema, "applet", sprache),
    unterlagen,
  ];
}

export type RegalTyp = (typeof REGAL)[number];
export type RegalFilter = "alle" | RegalTyp;

function passtDingText(d: Ding, query: string): boolean {
  return (
    enthaelt(normalisiere(d.titel), query) ||
    (d.zusatz !== null && enthaelt(normalisiere(d.zusatz), query)) ||
    enthaelt(normalisiere(d.status.wort), query)
  );
}

function filtereDing(d: Ding, query: string): Ding | null {
  if (passtDingText(d, query)) return d;
  if (!d.teile || d.teile.length === 0) return null;
  const teile = d.teile.filter((t) => passtDingText(t, query));
  return teile.length > 0 ? { ...d, teile } : null;
}

/** Search without regard to case, accents and "ß" across all four compartments, keeping matching child parts. */
export function filtereRegal(
  faecher: readonly [Ding[], Ding[], Ding[], Ding[]],
  suche: string,
): [Ding[], Ding[], Ding[], Ding[]] {
  const q = normalisiere(suche.trim());
  if (!q) return [faecher[0], faecher[1], faecher[2], faecher[3]];
  const filterListe = (liste: readonly Ding[]) =>
    liste.map((d) => filtereDing(d, q)).filter((d): d is Ding => d !== null);
  return [
    filterListe(faecher[0]),
    filterListe(faecher[1]),
    filterListe(faecher[2]),
    filterListe(faecher[3]),
  ];
}

/** Every thing on the sheet with its parts, to find the selected one. */
export function alleDinge(faecher: readonly Ding[][]): Ding[] {
  return faecher.flat().flatMap((d) => [d, ...(d.teile ?? [])]);
}

