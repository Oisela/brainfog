import type { Altpruefungen, Blatt, ThemaZeile } from "../api";
import type { Kapitel } from "../ansichten/faecher-darstellung";
import { tauriBrettApi, whiteboardsListe } from "../brett/api";
import { explorerApi } from "../explorer/api";
import type { LektionPlan } from "../../../typen/LektionPlan";

export function blattKapitel(
  kapitel: readonly Kapitel<ThemaZeile>[],
  blaetter: readonly Blatt[],
  pruefungen: Altpruefungen["pruefungen"],
): { titel: string; blaetter: Blatt[] }[] {
  // Use the core's chapter labels from the exam list. The sheet can keep its task topics hidden.
  const nummern = new Map(pruefungen.filter((p) => p.art === "uebung").map((p) => [
    p.id,
    new Set(p.teilaufgaben?.flatMap((t) => (t.kapitel ?? []).flatMap((name) => {
      const nr = /^Kapitel (\d+)(?::|$)/.exec(name)?.[1];
      return nr ? [Number(nr)] : [];
    }))),
  ]));
  const gruppen = kapitel.filter((k) => k.nr !== null).map((k) => ({
    nr: k.nr!,
    titel: k.titel === `Kapitel ${k.nr}` ? k.titel : `Kapitel ${k.nr} · ${k.titel}`,
    blaetter: [] as Blatt[],
  }));
  const ohne = { titel: "Ohne Kapitel", blaetter: [] as Blatt[] };
  const uebergreifend = { titel: "Kapitelübergreifend", blaetter: [] as Blatt[] };
  for (const b of blaetter) {
    const bezuege = nummern.get(b.id);
    const treffer = gruppen.filter((g) => bezuege?.has(g.nr));
    const gruppe = treffer.length > 1 ? uebergreifend : treffer[0] ?? ohne;
    gruppe.blaetter.push(b);
  }
  return [...gruppen, uebergreifend, ohne].filter((g) => g.blaetter.length > 0);
}

export async function blattDatei(link: string) {
  const pfad = link.split("#", 1)[0].trim();
  const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
  const treffer = (await Promise.all(vaults.map(async ({ id }) => {
    const baum = await explorerApi.baum(id);
    return baum.dateien
      .filter((d) => d.da && (pfad.includes("/") ? d.pfad === pfad : d.pfad.split("/").at(-1) === pfad))
      .map((datei) => ({ vault: id, datei }));
  }))).flat();
  if (treffer.length > 1) throw new Error("Mehrere Dateien passen zum Blatt. Hinterlege den eindeutigen Pfad.");
  return treffer[0] ?? null;
}

export async function blattWhiteboard(
  datei: string | readonly string[],
  signal: AbortSignal,
  pruefung?: string,
) {
  const ziele = new Set((typeof datei === "string" ? [datei] : datei).filter(Boolean));
  for (const brett of await whiteboardsListe()) {
    if (signal.aborted) return null;
    const verlauf = await tauriBrettApi.verlauf(brett.id);
    if (
      verlauf.some(
        (e) =>
          e.art === "wb_plan" &&
          e.ablauf === "uebung" &&
          ((pruefung !== undefined && e.pruefung === pruefung) ||
            (Array.isArray(e.quellen) &&
              e.quellen.some((q) => (q?.datei && ziele.has(q.datei)) || (q?.pdf && ziele.has(q.pdf))))),
      )
    ) {
      return brett;
    }
  }
  return null;
}

function aufgabeZahl(titel: string): number | null {
  const m = /aufgabe\s*(\d+)(?:\.(\d+))?/i.exec(titel) ?? /(\d+)(?:\.(\d+))?/.exec(titel);
  if (!m) return null;
  const nach = m[2] ? Number(m[2]) : 0;
  return nach > 0 ? nach : Number(m[1]);
}

export function planAbAufgabe(plan: LektionPlan, aufgabe: number, buchstabe: string): LektionPlan {
  const schritt = plan.schritte.find((s) => aufgabeZahl(s.titel) === aufgabe);
  if (!schritt) throw new Error(`Im Übungsplan fehlt Aufgabe ${aufgabe}.`);
  if (!buchstabe) return { ...plan, schritte: [schritt] };

  const teile = schritt.teile ?? [];
  const erster = teile.findIndex((t) => t.trim().match(/^\(?([a-z])[.)]\s/i)?.[1].toLowerCase() === buchstabe);
  if (erster < 0) throw new Error(`Im Übungsplan fehlt Teilaufgabe ${aufgabe}${buchstabe}.`);
  return { ...plan, schritte: [{ ...schritt, teile: teile.slice(erster) }] };
}
