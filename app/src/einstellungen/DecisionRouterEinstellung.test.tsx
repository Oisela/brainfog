// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Verbindungen } from "../tutor/verbindungen";
import { GespeichertRahmen } from "./gespeichert";
import {
  DecisionRouterEinstellung,
  geminiKeyStatus,
  hatAktivenGeminiKey,
} from "./DecisionRouterEinstellung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function datenMitGemini(decisionRouter?: boolean): Verbindungen {
  return {
    schema: "verbindungen/1",
    verbindungen: [
      {
        id: "g1",
        name: "Gemini 1",
        art: "google-api",
        modelle: { normal: "gemini-4-argon", schnell: "gemini-3.5-flash-lite" },
        schluessel: "google-api-key-g1",
      },
    ],
    tutoren: { frei: "g1" },
    ...(decisionRouter === undefined ? {} : { decision_router: decisionRouter }),
  };
}

function render(
  daten: Verbindungen,
  schluesselDa: Partial<Record<string, boolean>>,
  onSpeichere: (neu: Verbindungen, wo: string) => void,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <GespeichertRahmen>
        <DecisionRouterEinstellung daten={daten} schluesselDa={schluesselDa} onSpeichere={onSpeichere} />
      </GespeichertRahmen>,
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("DecisionRouterEinstellung", () => {
  it("ist standardmäßig aktiv, sobald ein Gemini-API-Schlüssel vorhanden ist, und speichert Umschalten", () => {
    const onSpeichere = vi.fn();
    const daten = datenMitGemini();
    expect(hatAktivenGeminiKey(daten, { g1: true })).toBe(true);
    expect(hatAktivenGeminiKey(daten, { g1: false })).toBe(false);
    expect(geminiKeyStatus(daten, {})).toBe("ungeprueft");

    const { container, unmount } = render(daten, { g1: true }, onSpeichere);
    const schalter = container.querySelector("button[role='switch']") as HTMLButtonElement;
    expect(schalter.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector("[data-testid='decision-router-status']")?.textContent).toContain(
      "Aktiv (Gemini-API-Schlüssel vorhanden",
    );

    act(() => schalter.click());
    expect(onSpeichere).toHaveBeenCalledTimes(1);
    expect(onSpeichere.mock.calls[0][0].decision_router).toBe(false);
    expect(onSpeichere.mock.calls[0][1]).toBe("decision-router");
    unmount();
  });

  it("unterscheidet ungeprüften Schlüssel nach Neustart, fehlenden Schlüssel und Aus-Zustand", () => {
    const onSpeichere = vi.fn();
    const ungeprueft = render(datenMitGemini(), {}, onSpeichere);
    expect(ungeprueft.container.querySelector("[data-testid='decision-router-status']")?.textContent).toContain(
      "Schlüssel noch ungeprüft",
    );
    ungeprueft.unmount();

    const ohneKey = render(datenMitGemini(), { g1: false }, onSpeichere);
    expect(ohneKey.container.querySelector("[data-testid='decision-router-status']")?.textContent).toContain(
      "lokal auf Heuristik",
    );
    ohneKey.unmount();

    const aus = render(datenMitGemini(false), { g1: true }, onSpeichere);
    const schalter = aus.container.querySelector("button[role='switch']") as HTMLButtonElement;
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(aus.container.querySelector("[data-testid='decision-router-status']")?.textContent).toContain(
      "0 ms Overhead",
    );
    aus.unmount();
  });
});
