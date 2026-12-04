import type { BuehnenBefehl } from "./api";

/** What an entry points to; the same target twice in a row is one line in the history. */
function ziel(b: BuehnenBefehl): string {
  switch (b.art) {
    case "pdf":
      // Two marks on one page are two things he was shown; `gefunden` is the app's, not the target.
      return JSON.stringify([b.datei, b.seite, b.markiere?.text, b.markiere?.bereich]);
    case "applet":
      return b.key;
    case "tafel":
      return b.tafel;
    case "brett":
      return b.brett;
    case "link":
      return b.url;
    case "lektion":
      return b.lektion;
  }
}

/**
 * The lines of the one history (10. 11.): runs of the same kind, target and side shown
 * once, as the newest of the run. `aktuell` holds the positions the sides show now; a line is
 * current when its run holds one. Only the display: the log keeps every command.
 */
export function verlaufZeilen<T extends BuehnenBefehl>(
  verlauf: T[],
  seiteVon: (g: T) => string,
  aktuell: (number | undefined)[],
): { pos: number; aktuell: boolean }[] {
  const zeilen: { pos: number; aktuell: boolean }[] = [];
  let vorher = "";
  verlauf.forEach((g, i) => {
    const k = `${seiteVon(g)}|${g.art}|${ziel(g)}`;
    const jetzt = aktuell.includes(i);
    const letzte = zeilen[zeilen.length - 1];
    if (letzte && k === vorher) {
      letzte.pos = i;
      letzte.aktuell ||= jetzt;
    } else {
      zeilen.push({ pos: i, aktuell: jetzt });
    }
    vorher = k;
  });
  return zeilen;
}
