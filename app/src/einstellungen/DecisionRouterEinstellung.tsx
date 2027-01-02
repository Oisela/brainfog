import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import type { Verbindungen } from "../tutor/verbindungen";
import { uebersetze, useAppSprache } from "./appSprache";
import { GespeichertMarke } from "./gespeichert";
import { Zeile } from "./Zeile";

export type GeminiKeyStatus = "da" | "ungeprueft" | "fehlt";
export type DecisionRouterKeyStatus = "gemini" | "openrouter" | "ungeprueft" | "fehlt";

/**
 * Classifies Decision-Router key availability across `google-api` (priority 1) and
 * `openrouter` (priority 2) connections:
 * - `"gemini"`: at least one `google-api` connection has a confirmed key (`true`)
 * - `"openrouter"`: no confirmed `google-api` key, but at least one `openrouter` key (`true`)
 * - `"ungeprueft"`: none confirmed yet, but at least one candidate has not been probed (`undefined`)
 * - `"fehlt"`: no `google-api`/`openrouter` connection exists, or every one was probed missing (`false`)
 */
export function decisionRouterKeyStatus(
  daten: Verbindungen,
  schluesselDa: Partial<Record<string, boolean>>,
): DecisionRouterKeyStatus {
  const gemini = daten.verbindungen.filter((v) => v.art === "google-api");
  if (gemini.some((v) => schluesselDa[v.id] === true)) return "gemini";
  const openrouter = daten.verbindungen.filter((v) => v.art === "openrouter");
  if (openrouter.some((v) => schluesselDa[v.id] === true)) return "openrouter";
  if ([...gemini, ...openrouter].some((v) => schluesselDa[v.id] === undefined)) {
    return "ungeprueft";
  }
  return "fehlt";
}

/**
 * Classifies Gemini API key availability across all `google-api` connections.
 */
export function geminiKeyStatus(
  daten: Verbindungen,
  schluesselDa: Partial<Record<string, boolean>>,
): GeminiKeyStatus {
  const gemini = daten.verbindungen.filter((v) => v.art === "google-api");
  if (gemini.some((v) => schluesselDa[v.id] === true)) return "da";
  if (gemini.some((v) => schluesselDa[v.id] === undefined)) return "ungeprueft";
  return "fehlt";
}

/** Whether at least one configured Gemini API connection currently has a stored key. */
export function hatAktivenGeminiKey(
  daten: Verbindungen,
  schluesselDa: Partial<Record<string, boolean>>,
): boolean {
  return geminiKeyStatus(daten, schluesselDa) === "da";
}

/**
 * Settings › Verbindungen & MCP: switch for the fast Gemini Decision-Model Router before
 * the deterministic Live-Assembler (#2636). Defaults to on whenever a Gemini API or OpenRouter key exists.
 */
export function DecisionRouterEinstellung({
  daten,
  schluesselDa,
  onSpeichere,
}: {
  daten: Verbindungen;
  schluesselDa: Partial<Record<string, boolean>>;
  onSpeichere: (neu: Verbindungen, wo: string) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const keyStatus = decisionRouterKeyStatus(daten, schluesselDa);
  const erlaubt = daten.decision_router !== false;

  const statusText = !erlaubt
    ? t(
        "Ausgeschaltet — es läuft immer die lokale Heuristik (0 ms Overhead).",
        "Disabled — the local heuristic always runs (0 ms overhead).",
      )
    : keyStatus === "gemini"
      ? t(
          "Bereit über Gemini API (800-ms-Limit mit automatischem Heuristik-Fallback).",
          "Ready via Gemini API (800 ms limit with automatic heuristic fallback).",
        )
      : keyStatus === "openrouter"
        ? t(
            "Bereit über OpenRouter (800-ms-Limit mit automatischem Heuristik-Fallback).",
            "Ready via OpenRouter (800 ms limit with automatic heuristic fallback).",
          )
        : keyStatus === "ungeprueft"
          ? t(
              "Eingeschaltet (Gemini-/OpenRouter-Schlüssel noch ungeprüft — wird beim ersten Aufruf geprüft; ohne Schlüssel greift sofort die lokale Heuristik).",
              "Enabled (Gemini/OpenRouter key not checked yet — checked on first call; without a key, the local heuristic runs immediately).",
            )
          : t(
              "Lokal auf Heuristik — hinterlege einen Gemini- oder OpenRouter-Schlüssel, um den Decision-Router zu nutzen.",
              "Local heuristic — add a Gemini or OpenRouter key to use the Decision Router.",
            );

  return (
    <section
      id="e-decision-router"
      aria-labelledby="h-decision-router"
      data-testid="decision-router-einstellung"
    >
      <h2 id="h-decision-router">
        <Hilfe
          name={t("Schnelle Vorlagen-Auswahl (Decision-Router)", "Fast template selection (Decision Router)")}
          text={t(
            "Wählt bei hinterlegtem Gemini-API- oder OpenRouter-Schlüssel in unter 800 ms die passende Live-Assembler-Vorlage (oder ‚neutral‘). Ohne Schlüssel, bei Timeout, erschöpftem KI-Budget oder Fehler greift sofort und lautlos die deterministische Heuristik.",
            "With a Gemini API or OpenRouter key configured, selects the matching Live Assembler template (or 'neutral') in under 800 ms. Without a key, or on timeout, exhausted AI budget, or error, falls back silently to the deterministic heuristic.",
          )}
        >
          {t("Vorlagen-Routing", "Template routing")}
        </Hilfe>
      </h2>
      <Zeile
        name={t("Gemini Decision-Router vor dem Live-Assembler", "Gemini Decision Router before Live Assembler")}
        hilfe={t(
          "Standardmäßig an, sobald ein Gemini-API- oder OpenRouter-Schlüssel hinterlegt ist. Abschalten erzwingt immer die lokale Heuristik ohne Netzanfrage.",
          "On by default whenever a Gemini API or OpenRouter key is configured. Turning it off always enforces the local heuristic with no network request.",
        )}
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="decision-router" />
          <Schalter
            an={erlaubt}
            onWechsel={(an) => onSpeichere({ ...daten, decision_router: an }, "decision-router")}
          >
            {t("Gemini Decision-Router", "Gemini Decision Router")}
          </Schalter>
        </span>
      </Zeile>
      <p className="klein gedaempft" data-testid="decision-router-status">
        {statusText}
      </p>
    </section>
  );
}
