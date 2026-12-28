import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { guthabenText } from "../ansichten/infofeld-text";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { schreib } from "../einstellungen/speicher";
import { erneuertText } from "../tutor/BudgetEinstellung";
import { BUDGET_LINK, BUDGET_ZIEL_KEY, zeitraumText } from "../tutor/gefuehrt/BudgetLink";
import { formatiereKurzUsd, formatiereUsd, useApiVerbrauch, zeigeApiVerbrauch } from "./apiVerbrauch";
import "./api-verbrauch.css";

/** Compact header indicator showing API spend with a click-through breakdown popover (FB3034). */
export function ApiVerbrauchBadge() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { verbrauch, verbindungen, neuLaden } = useApiVerbrauch();
  const [offen, setOffen] = useState(false);
  const [ort, setOrt] = useState({ top: 48, right: 12 });
  const knopfRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const sichtbar = zeigeApiVerbrauch(verbrauch, verbindungen);

  useEffect(() => {
    if (!sichtbar && offen) setOffen(false);
  }, [sichtbar, offen]);

  useEffect(() => {
    if (!offen) return;
    const platziere = () => {
      const r = knopfRef.current?.getBoundingClientRect();
      if (!r) return;
      setOrt({
        top: r.bottom + window.scrollY + 6,
        right: Math.max(8, window.innerWidth - r.right),
      });
    };
    platziere();
    const aufTaste = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOffen(false);
      knopfRef.current?.focus();
    };
    const aufKlick = (e: PointerEvent) => {
      const ziel = e.target as Node;
      if (!knopfRef.current?.contains(ziel) && !popoverRef.current?.contains(ziel)) {
        setOffen(false);
      }
    };
    window.addEventListener("resize", platziere);
    window.addEventListener("keydown", aufTaste);
    document.addEventListener("pointerdown", aufKlick, true);
    return () => {
      window.removeEventListener("resize", platziere);
      window.removeEventListener("keydown", aufTaste);
      document.removeEventListener("pointerdown", aufKlick, true);
    };
  }, [offen]);

  if (!sichtbar || !verbrauch) return null;

  const { budget } = verbrauch;
  const verbraucht = budget.ausgegeben_usd;
  const hatBudget = budget.budget_usd > 0;
  const anteil = hatBudget ? Math.min(100, Math.max(0, (verbraucht / budget.budget_usd) * 100)) : 0;
  const zustand = hatBudget && budget.rest_usd <= 0 ? "voll" : hatBudget && anteil >= 80 ? "knapp" : "normal";
  const zustandHinweis =
    zustand === "voll"
      ? t(" (Budget erreicht)", " (budget reached)")
      : zustand === "knapp"
        ? t(" (Budget fast erreicht)", " (budget nearly reached)")
        : "";

  const zeitraumLabel =
    budget.zeitraum === "woche"
      ? t("diese Woche", "this week")
      : budget.zeitraum === "monat"
        ? t("diesen Monat", "this month")
        : t("gesamt", "total");

  const zeitraumSuffix =
    budget.zeitraum === "woche"
      ? t(" diese Woche", " this week")
      : budget.zeitraum === "monat"
        ? t(" diesen Monat", " this month")
        : "";

  const budgetRestText =
    sprache === "en"
      ? `${formatiereUsd(budget.rest_usd)} of ${formatiereKurzUsd(budget.budget_usd)}${zeitraumSuffix}`
      : guthabenText(budget);

  const erneuertHinweis = !budget.erneuert_am
    ? ""
    : sprache === "en"
      ? (() => {
          const [j, m, tag] = budget.erneuert_am.split("-").map(Number);
          const datum = new Date(j, m - 1, tag, 12).toLocaleDateString("en-US", {
            weekday: "short",
            day: "numeric",
            month: "numeric",
          });
          return `. Renews ${datum}`;
        })()
      : `.${erneuertText(budget.erneuert_am)}`;

  const tooltip = [
    `${t("API-Verbrauch", "API usage")}${zustandHinweis}`,
    `${t("Heute", "Today")}: ${formatiereUsd(verbrauch.heute_usd)}`,
    `${t("Monat", "Month")}: ${formatiereUsd(verbrauch.monat_usd)}`,
    `${t("Gesamt", "Total")}: ${formatiereUsd(verbrauch.gesamt_usd)}`,
    ...(verbrauch.stimme_monat_usd > 0
      ? [`${t("Stimme (Monat)", "Voice (month)")}: ${formatiereUsd(verbrauch.stimme_monat_usd)}`]
      : []),
    ...(hatBudget ? [`${t("Budget", "Budget")}: ${budgetRestText}`] : []),
  ].join(" · ");

  const verbindungsZeilen = Object.entries(budget.ausgegeben_je_verbindung).map(([id, usd]) => ({
    id,
    name: verbindungen?.daten.verbindungen.find((v) => v.id === id)?.name ?? id,
    usd,
    grenze: budget.budget_je_verbindung[id] ?? null,
  }));

  const oeffneEinstellungen = () => {
    schreib(BUDGET_ZIEL_KEY, "1");
    setOffen(false);
  };

  return (
    <>
      <button
        ref={knopfRef}
        type="button"
        className="kopf-verbrauch"
        data-testid="api-verbrauch-badge"
        data-stand={zustand}
        aria-label={`${t("API-Verbrauch", "API usage")}: ${formatiereUsd(verbraucht)} ${zeitraumLabel}${zustandHinweis}`}
        aria-expanded={offen}
        aria-haspopup="dialog"
        title={tooltip}
        onClick={() => {
          if (!offen) neuLaden();
          setOffen((o) => !o);
        }}
      >
        <span className="kopf-verbrauch-icon" aria-hidden="true">
          <SymbolBild name="guthaben" />
        </span>
        <span className="kopf-verbrauch-betrag">{formatiereUsd(verbraucht)}</span>
        {hatBudget && (
          <span className="kopf-verbrauch-budget">{` / ${formatiereKurzUsd(budget.budget_usd)}`}</span>
        )}
      </button>

      {offen &&
        createPortal(
          <div
            ref={popoverRef}
            className="kopf-verbrauch-popover"
            data-testid="api-verbrauch-popover"
            role="dialog"
            aria-label={t("API-Verbrauch im Detail", "API usage details")}
            style={{ top: ort.top, right: ort.right }}
          >
            <div className="kopf-verbrauch-titel">
              <strong>{t("API-Verbrauch", "API usage")}</strong>
              {zustand !== "normal" && (
                <span className="kopf-verbrauch-hinweis" data-stand={zustand}>
                  {zustand === "voll" ? t("Limit erreicht", "Limit reached") : t("fast voll", "near limit")}
                </span>
              )}
            </div>

            <dl className="kopf-verbrauch-liste">
              <div>
                <dt>{t("Heute", "Today")}</dt>
                <dd>{formatiereUsd(verbrauch.heute_usd)}</dd>
              </div>
              <div>
                <dt>{t("Dieser Monat", "This month")}</dt>
                <dd>{formatiereUsd(verbrauch.monat_usd)}</dd>
              </div>
              <div>
                <dt>{t("Gesamt", "Total")}</dt>
                <dd>{formatiereUsd(verbrauch.gesamt_usd)}</dd>
              </div>
              {verbrauch.stimme_monat_usd > 0 && (
                <div>
                  <dt>{t("Stimme (Monat)", "Voice (month)")}</dt>
                  <dd>{formatiereUsd(verbrauch.stimme_monat_usd)}</dd>
                </div>
              )}
            </dl>

            {hatBudget && (
              <div className="kopf-verbrauch-budgetbox">
                <div className="kopf-verbrauch-balken" aria-hidden="true">
                  <span data-stand={zustand} style={{ width: `${anteil}%` }} />
                </div>
                <p className="kopf-verbrauch-rest">
                  {t("Noch ", "Left: ")}
                  {budgetRestText}
                  {erneuertHinweis}
                </p>
              </div>
            )}

            {verbindungsZeilen.length > 0 && (
              <div className="kopf-verbrauch-verbindungen">
                <span className="kopf-verbrauch-untertitel">
                  {t("Nach Verbindung", "By connection")}
                  {sprache === "en" ? zeitraumSuffix : zeitraumText(budget.zeitraum)}
                </span>
                <dl className="kopf-verbrauch-liste">
                  {verbindungsZeilen.map((z) => (
                    <div key={z.id}>
                      <dt>{z.name}</dt>
                      <dd>
                        {formatiereUsd(z.usd)}
                        {z.grenze !== null ? ` / ${formatiereKurzUsd(z.grenze)}` : ""}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            <a
              className="kopf-verbrauch-link"
              href={BUDGET_LINK}
              onClick={oeffneEinstellungen}
            >
              {t("Verbindungen & Budget öffnen", "Open connections & budget")}
            </a>
          </div>,
          document.body,
        )}
    </>
  );
}
