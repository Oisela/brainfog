import { jsx as _jsx } from "react/jsx-runtime";
import { schreib } from "../../einstellungen/speicher";
export const BUDGET_LINK = "#einstellungen/verbindungen";
/** Set on the way: the settings then bring the budget field into view. */
export const BUDGET_ZIEL_KEY = "lern.zumBudget";
/** " diese Woche", " diesen Monat" or nothing (no period: the budget covers the whole history). */
export function zeitraumText(z) {
    return z === "woche" ? " diese Woche" : z === "monat" ? " diesen Monat" : "";
}
/** The direct way to the budget. A link, so it opens the settings like every other one. */
export function BudgetLink({ text = "Budget einstellen" }) {
    return (_jsx("a", { className: "gefuehrt-budget-knopf", href: BUDGET_LINK, onClick: () => schreib(BUDGET_ZIEL_KEY, "1"), children: text }));
}
