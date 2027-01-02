import { formatiereZahl, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import type { Verdict, Zug } from "./api";

export type Stufe = "gut" | "achtung" | "fehler" | "unbekannt";

export interface Ampel {
  stufe: Stufe;
  wort: string;
}

/** Form beside the color (D18). */
export const ZEICHEN: Record<Stufe, string> = { gut: "✓", achtung: "!", fehler: "×", unbekannt: "–" };

/** Verdicts of the guards. The router only picks a template, so its verdict is no gate. */
export function schutzVon(zug: Zug): Verdict[] {
  return (zug.assembler?.verdicts ?? []).filter((v) => v.quelle !== "router");
}

/**
 * The light says something about one recorded call only, never "everything is fine": several AI
 * calls of the app are not recorded at all, and a turn without captured bytes stays unmeasured.
 */
export function ampelVon(zug: Zug | undefined, dropped: number, sprache: AppSprache): Ampel {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  if (dropped > 0) {
    const n = formatiereZahl(dropped, undefined, sprache);
    // A lost recording may be the very one that failed, so it outranks everything but a known error.
    if (zug?.status !== "fehler") return { stufe: "achtung", wort: t(`${n} nicht aufgezeichnet`, `${n} not recorded`) };
  }
  if (!zug) return { stufe: "unbekannt", wort: t("noch kein Aufruf", "no call yet") };
  if (zug.status === "fehler") return { stufe: "fehler", wort: t("Aufruf mit Fehler", "call failed") };
  if (!zug.eingabe) return { stufe: "unbekannt", wort: t("nicht gemessen", "not measured") };
  if (schutzVon(zug).some((v) => v.aktion === "BLOCK"))
    return { stufe: "achtung", wort: t("Gate hat blockiert", "gate blocked") };
  if (zug.assembler?.cache_diff?.diagnose === "rot")
    return { stufe: "achtung", wort: t("Präfix-Bruch", "prefix break") };
  return { stufe: "gut", wort: t("aufgezeichnet", "recorded") };
}

export function nichtErfasst(sprache: AppSprache): string {
  return uebersetze(
    sprache,
    "Gezeigt werden nur aufgezeichnete Aufrufe. Nicht aufgezeichnet werden zum Beispiel Board-Abschluss, Verständnis-Test, Gemini Live und ElevenLabs.",
    "Only recorded calls are shown. Not recorded are, for example, closing a board, comprehension test, Gemini Live and ElevenLabs.",
  );
}
