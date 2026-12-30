import type { BudgetZeitraum } from "../../../../typen/BudgetZeitraum";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { schreib } from "../../einstellungen/speicher";

export const BUDGET_LINK = "#einstellungen/verbindungen";
/** Set on the way: the settings then bring the budget field into view. */
export const BUDGET_ZIEL_KEY = "lern.zumBudget";

/** " diese Woche" / " this week", " diesen Monat" / " this month", or nothing (no period). */
export function zeitraumText(z: BudgetZeitraum | null, sprache: AppSprache = leseAppSprache()): string {
  return z === "woche"
    ? uebersetze(sprache, " diese Woche", " this week")
    : z === "monat"
      ? uebersetze(sprache, " diesen Monat", " this month")
      : "";
}

/** The direct way to the budget. A link, so it opens the settings like every other one. */
export function BudgetLink({ text }: { text?: string }) {
  const [sprache] = useAppSprache();
  const label = text ?? uebersetze(sprache, "Budget einstellen", "Set budget");
  return (
    <a className="gefuehrt-budget-knopf" href={BUDGET_LINK} onClick={() => schreib(BUDGET_ZIEL_KEY, "1")}>
      {label}
    </a>
  );
}
