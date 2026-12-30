import { leseAppSprache, type AppSprache } from "../../einstellungen/appSprache";

export const AUFWAENDE = ["low", "medium", "high"] as const;
export const AUFWAND_AUTO = "auto";
export const FREI_AUFWAENDE = [AUFWAND_AUTO, ...AUFWAENDE] as const;
export const STANDARD_AUFWAND = "medium";
export const AUFWAND_TEXT: Record<string, string> = {
  auto: "Automatisch",
  low: "Niedrig",
  medium: "Mittel",
  high: "Hoch",
};

const AUFWAND_TEXT_EN: Record<string, string> = {
  auto: "Automatic",
  low: "Low",
  medium: "Medium",
  high: "High",
};

export function aufwandText(aufwand: string, sprache: AppSprache = leseAppSprache()): string {
  return (sprache === "en" ? AUFWAND_TEXT_EN[aufwand] : AUFWAND_TEXT[aufwand]) ?? aufwand;
}
