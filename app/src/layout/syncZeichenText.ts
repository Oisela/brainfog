import type { AutoStand } from "../api";
import { zeitpunktText } from "../einstellungen/meldungen";

// The words of the sign at the foot of the sidebar. Pure, so every state is tested without the shell.

export type ZeichenArt = "ruhig" | "laeuft" | "warnung" | "fehler";

export interface Zeichen {
  /** One short line, it has to fit the sidebar. */
  text: string;
  /** The longer explanation, as tooltip. */
  titel: string;
  art: ZeichenArt;
}

const WIE = "Gleicht von selbst ab: beim Öffnen, eine Minute nach einer Änderung und alle fünf Minuten.";

/** What the sign shows; `null` hides it (no vault yet, or no sync set up at all). */
export function zeichenFuer(s: AutoStand | null, jetzt: Date): Zeichen | null {
  if (!s) return null;
  switch (s.art) {
    case "aus":
      switch (s.grund) {
        case "kein_git":
        case "kein_remote":
          return null;
        case "schalter":
          return {
            text: "Auto-Sync aus",
            titel: "Auf diesem Gerät ausgeschaltet (Einstellungen › Dateien & Daten). Von Hand abgleichen geht weiter.",
            art: "ruhig",
          };
        case "testinstanz":
          return {
            text: "Kein Auto-Sync · Test",
            titel: "Entwicklungs- oder Testinstanz: gleicht nie von selbst ab.",
            art: "ruhig",
          };
        case "live_kopie":
          return {
            text: "Kein Auto-Sync · Kopie",
            titel: "Kopie des Vaults im Live-Modus: gleicht nie von selbst ab, auch nicht mit dem echten Remote.",
            art: "ruhig",
          };
      }
      return null;
    case "synchron":
      if (s.offen) {
        return { text: "Änderungen warten", titel: `Gehen mit dem nächsten Abgleich hoch. ${WIE}`, art: "ruhig" };
      }
      return {
        text: s.zuletzt ? `Abgeglichen ${zeitpunktText(s.zuletzt, jetzt)}` : "Abgeglichen",
        titel: WIE,
        art: "ruhig",
      };
    case "laeuft":
      return { text: "Gleicht ab …", titel: WIE, art: "laeuft" };
    case "wartet":
      return {
        text: s.grund === "offline" ? "Offline · gleicht später ab" : "Wartet kurz",
        titel: s.text,
        art: "ruhig",
      };
    case "konflikt": {
      const n = s.dateien.length;
      return {
        text: n === 1 ? "Konflikt in 1 Datei" : `Konflikt in ${n} Dateien`,
        titel: `Konflikt in: ${s.dateien.join(", ")}. Automatisch wird nichts abgeglichen, bis er gelöst ist: die Datei bereinigen, dann in Einstellungen › Dateien & Daten „Jetzt abgleichen“.`,
        art: "warnung",
      };
    }
    case "fehler":
      return { text: "Sync-Fehler", titel: `${s.text} Nächster Versuch beim regelmäßigen Abgleich.`, art: "fehler" };
  }
}
