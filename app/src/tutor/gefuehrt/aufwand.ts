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
