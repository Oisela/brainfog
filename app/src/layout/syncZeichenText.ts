import type { AutoStand } from "../api";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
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

/** What the sign shows; `null` hides it (no vault yet, or no sync set up at all). */
export function zeichenFuer(
  s: AutoStand | null,
  jetzt: Date,
  sprache: AppSprache = leseAppSprache(),
): Zeichen | null {
  if (!s) return null;
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const wie = t(
    "Gleicht von selbst ab: beim Öffnen, eine Minute nach einer Änderung und alle fünf Minuten.",
    "Syncs automatically: on open, one minute after a change, and every five minutes.",
  );
  switch (s.art) {
    case "aus":
      switch (s.grund) {
        case "kein_git":
        case "kein_remote":
          return null;
        case "schalter":
          return {
            text: t("Auto-Sync aus", "Auto-sync off"),
            titel: t(
              "Auf diesem Gerät ausgeschaltet (Einstellungen › Dateien & Daten). Von Hand abgleichen geht weiter.",
              "Turned off on this device (Settings › Files & Data). Manual sync still works.",
            ),
            art: "ruhig",
          };
        case "testinstanz":
          return {
            text: t("Kein Auto-Sync · Test", "No auto-sync · Test"),
            titel: t(
              "Entwicklungs- oder Testinstanz: gleicht nie von selbst ab.",
              "Development or test instance: never syncs automatically.",
            ),
            art: "ruhig",
          };
        case "live_kopie":
          return {
            text: t("Kein Auto-Sync · Kopie", "No auto-sync · Copy"),
            titel: t(
              "Kopie des Vaults im Live-Modus: gleicht nie von selbst ab, auch nicht mit dem echten Remote.",
              "Copy of the vault in live mode: never syncs automatically, even with the real remote.",
            ),
            art: "ruhig",
          };
      }
      return null;
    case "synchron":
      if (s.offen) {
        return {
          text: t("Änderungen warten", "Changes waiting"),
          titel: `${t("Gehen mit dem nächsten Abgleich hoch.", "Will be uploaded on the next sync.")} ${wie}`,
          art: "ruhig",
        };
      }
      return {
        text: s.zuletzt
          ? t(
              `Abgeglichen ${zeitpunktText(s.zuletzt, jetzt, sprache)}`,
              `Synced ${zeitpunktText(s.zuletzt, jetzt, sprache)}`,
            )
          : t("Abgeglichen", "Synced"),
        titel: wie,
        art: "ruhig",
      };
    case "laeuft":
      return { text: t("Gleicht ab …", "Syncing …"), titel: wie, art: "laeuft" };
    case "wartet":
      return {
        text:
          s.grund === "offline"
            ? t("Offline · gleicht später ab", "Offline · will sync later")
            : t("Wartet kurz", "Waiting briefly"),
        titel: s.text,
        art: "ruhig",
      };
    case "konflikt": {
      const n = s.dateien.length;
      return {
        text:
          n === 1
            ? t("Konflikt in 1 Datei", "Conflict in 1 file")
            : t(`Konflikt in ${n} Dateien`, `Conflict in ${n} files`),
        titel: t(
          `Konflikt in: ${s.dateien.join(", ")}. Automatisch wird nichts abgeglichen, bis er gelöst ist: die Datei bereinigen, dann in Einstellungen › Dateien & Daten „Jetzt abgleichen“.`,
          `Conflict in: ${s.dateien.join(", ")}. Automatic sync is paused until resolved: clean up the file, then click “Sync now” in Settings › Files & Data.`,
        ),
        art: "warnung",
      };
    }
    case "fehler":
      return {
        text: t("Sync-Fehler", "Sync error"),
        titel: `${s.text} ${t("Nächster Versuch beim regelmäßigen Abgleich.", "Will retry on the next regular sync.")}`,
        art: "fehler",
      };
  }
}
