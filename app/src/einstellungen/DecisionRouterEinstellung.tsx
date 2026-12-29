import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import type { Verbindungen } from "../tutor/verbindungen";
import { uebersetze, useAppSprache } from "./appSprache";
import { GespeichertMarke } from "./gespeichert";
import { Zeile } from "./Zeile";

export type GeminiKeyStatus = "da" | "ungeprueft" | "fehlt";

/**
 * Classifies Gemini API key availability across all `google-api` connections:
 * - `"da"`: at least one connection has a confirmed key (`true`)
 * - `"ungeprueft"`: none confirmed yet, but at least one has not been probed since startup (`undefined`)
 * - `"fehlt"`: no `google-api` connection exists, or every one was probed as missing (`false`)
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
 * the deterministic Live-Assembler (#2636). Defaults to on whenever a Gemini API key exists.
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
  const keyStatus = geminiKeyStatus(daten, schluesselDa);
  const erlaubt = daten.decision_router !== false;

  const statusText = !erlaubt
    ? t(
        "Ausgeschaltet — es läuft immer die lokale Heuristik (0 ms Overhead).",
        "Disabled — the local heuristic always runs (0 ms overhead).",
      )
    : keyStatus === "da"
      ? t(
          "Aktiv (Gemini-API-Schlüssel vorhanden; 800-ms-Limit mit automatischem Heuristik-Fallback).",
          "Active (Gemini API key present; 800 ms limit with automatic heuristic fallback).",
        )
      : keyStatus === "ungeprueft"
        ? t(
            "Eingeschaltet (Gemini-Schlüssel noch ungeprüft — wird beim ersten Aufruf geprüft; ohne Schlüssel greift sofort die lokale Heuristik).",
            "Enabled (Gemini key not checked yet — checked on first call; without a key, the local heuristic runs immediately).",
          )
        : t(
            "Bereit, aktuell lokal auf Heuristik — hinterlege einen Gemini-API-Schlüssel, um den Decision-Router zu nutzen.",
            "Ready, currently using local heuristic — add a Gemini API key to use the Decision Router.",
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
            "Wählt bei hinterlegtem Gemini-API-Schlüssel in unter 800 ms die passende Live-Assembler-Vorlage (oder ‚neutral‘). Ohne Schlüssel, bei Timeout, erschöpftem KI-Budget oder Fehler greift sofort und lautlos die deterministische Heuristik.",
            "With a Gemini API key configured, selects the matching Live Assembler template (or 'neutral') in under 800 ms. Without a key, or on timeout, exhausted AI budget, or error, falls back silently to the deterministic heuristic.",
          )}
        >
          {t("Vorlagen-Routing", "Template routing")}
        </Hilfe>
      </h2>
      <Zeile
        name={t("Gemini Decision-Router vor dem Live-Assembler", "Gemini Decision Router before Live Assembler")}
        hilfe={t(
          "Standardmäßig an, sobald ein Gemini-API-Schlüssel hinterlegt ist. Abschalten erzwingt immer die lokale Heuristik ohne Netzanfrage.",
          "On by default whenever a Gemini API key is configured. Turning it off always enforces the local heuristic with no network request.",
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
