import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import type { Verbindungen } from "../tutor/verbindungen";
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
  const keyStatus = geminiKeyStatus(daten, schluesselDa);
  const erlaubt = daten.decision_router !== false;

  const statusText = !erlaubt
    ? "Ausgeschaltet — es läuft immer die lokale Heuristik (0 ms Overhead)."
    : keyStatus === "da"
      ? "Aktiv (Gemini-API-Schlüssel vorhanden; 800-ms-Limit mit automatischem Heuristik-Fallback)."
      : keyStatus === "ungeprueft"
        ? "Eingeschaltet (Gemini-Schlüssel noch ungeprüft — wird beim ersten Aufruf geprüft; ohne Schlüssel greift sofort die lokale Heuristik)."
        : "Bereit, aktuell lokal auf Heuristik — hinterlege einen Gemini-API-Schlüssel, um den Decision-Router zu nutzen.";

  return (
    <section
      id="e-decision-router"
      aria-labelledby="h-decision-router"
      data-testid="decision-router-einstellung"
    >
      <h2 id="h-decision-router">
        <Hilfe
          name="Schnelle Vorlagen-Auswahl (Decision-Router)"
          text="Wählt bei hinterlegtem Gemini-API-Schlüssel in unter 800 ms die passende Live-Assembler-Vorlage (oder ‚neutral‘). Ohne Schlüssel, bei Timeout, erschöpftem KI-Budget oder Fehler greift sofort und lautlos die deterministische Heuristik."
        >
          Vorlagen-Routing
        </Hilfe>
      </h2>
      <Zeile
        name="Gemini Decision-Router vor dem Live-Assembler"
        hilfe="Standardmäßig an, sobald ein Gemini-API-Schlüssel hinterlegt ist. Abschalten erzwingt immer die lokale Heuristik ohne Netzanfrage."
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="decision-router" />
          <Schalter
            an={erlaubt}
            onWechsel={(an) => onSpeichere({ ...daten, decision_router: an }, "decision-router")}
          >
            Gemini Decision-Router
          </Schalter>
        </span>
      </Zeile>
      <p className="klein gedaempft" data-testid="decision-router-status">
        {statusText}
      </p>
    </section>
  );
}
