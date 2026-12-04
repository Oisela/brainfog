import type { BudgetZeitraum } from "../../../../typen/BudgetZeitraum";
import { schreib } from "../../einstellungen/speicher";

export const BUDGET_LINK = "#einstellungen/verbindungen";
/** Set on the way: the settings then bring the budget field into view. */
export const BUDGET_ZIEL_KEY = "lern.zumBudget";

/** " diese Woche", " diesen Monat" or nothing (no period: the budget covers the whole history). */
export function zeitraumText(z: BudgetZeitraum | null): string {
  return z === "woche" ? " diese Woche" : z === "monat" ? " diesen Monat" : "";
}

/** The direct way to the budget. A link, so it opens the settings like every other one. */
export function BudgetLink({ text = "Budget einstellen" }: { text?: string }) {
  return (
    <a className="gefuehrt-budget-knopf" href={BUDGET_LINK} onClick={() => schreib(BUDGET_ZIEL_KEY, "1")}>
      {text}
    </a>
  );
}
