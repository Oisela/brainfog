import type { AppSprache } from "../einstellungen/appSprache";

// The clock and greeting of "Heute", and when the weather line shows a moon.

/** The moon is drawn instead of the sun while the sun is down. */
export const istMondzeit = (stunde: number) => stunde < 6.5 || stunde > 17;

export const stundeVon = (d: Date) => d.getHours() + d.getMinutes() / 60;

export function uhrText(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function grussText(stunde: number, sprache: AppSprache = "de"): string {
  if (sprache === "en") {
    if (stunde < 5 || stunde >= 22) return "Still awake?";
    if (stunde < 11) return "Good morning.";
    return stunde < 17.5 ? "Good to see you." : "Good evening.";
  }
  if (stunde < 5 || stunde >= 22) return "Noch wach?";
  if (stunde < 11) return "Guten Morgen.";
  return stunde < 17.5 ? "Schön, dass du da bist." : "Guten Abend.";
}
