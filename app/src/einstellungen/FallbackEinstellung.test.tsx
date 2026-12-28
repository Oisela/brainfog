// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ArtWahl, Verbindungen } from "../tutor/verbindungen";
import { GespeichertRahmen } from "./gespeichert";
import { FallbackEinstellung } from "./FallbackEinstellung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ARTEN: ArtWahl[] = [
  { art: "claude-abo", name: "Claude-Abo", modelle: [{ id: "m1", name: "Opus", hinweis: "" }] },
  { art: "openai-abo", name: "ChatGPT-Abo", modelle: [{ id: "m2", name: "GPT", hinweis: "" }] },
  { art: "anthropic-api", name: "API-Schlüssel", modelle: [{ id: "m1", name: "Opus", hinweis: "" }] },
  { art: "elevenlabs", name: "ElevenLabs", modelle: [] },
];

function beispielDaten(): Verbindungen {
  return {
    schema: "verbindungen/1",
    verbindungen: [
      { id: "abo", name: "Claude-Abo", art: "claude-abo", modelle: { normal: "m1", schnell: "m1" } },
      { id: "stimme", name: "ElevenLabs", art: "elevenlabs", modelle: { normal: "", schnell: "" }, schluessel: "el" },
      { id: "gpt", name: "ChatGPT-Abo", art: "openai-abo", modelle: { normal: "m2", schnell: "m2" } },
      { id: "api", name: "API-Schlüssel", art: "anthropic-api", modelle: { normal: "m1", schnell: "m1" }, schluessel: "k" },
    ],
    tutoren: { frei: "abo" },
  };
}

function render(daten: Verbindungen, onSpeichere: (neu: Verbindungen, wo: string) => void) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <GespeichertRahmen>
        <FallbackEinstellung daten={daten} arten={ARTEN} onSpeichere={onSpeichere} />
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

function schalterNachText(container: HTMLElement, text: string): HTMLButtonElement {
  const treffer = Array.from(container.querySelectorAll("button[role='switch']")).find((el) =>
    el.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;
  expect(treffer, `Schalter „${text}“ nicht gefunden`).toBeDefined();
  return treffer!;
}

describe("FallbackEinstellung", () => {
  it("lists only LLM connections, defaults to active fallback with protected cost guard, and reorders fallback chain", () => {
    const onSpeichere = vi.fn();
    const { container, unmount } = render(beispielDaten(), onSpeichere);

    expect(container.textContent).toContain("Automatisches Ausweichen auf andere Verbindungen");
    const aktivSchalter = schalterNachText(container, "Automatisches Ausweichen");
    expect(aktivSchalter.getAttribute("aria-checked")).toBe("true");

    const items = Array.from(container.querySelectorAll("[data-testid='fallback-liste'] > li"));
    expect(items.map((el) => el.getAttribute("data-testid"))).toEqual([
      "fallback-eintrag-abo",
      "fallback-eintrag-gpt",
      "fallback-eintrag-api",
    ]);
    for (const el of items) {
      expect(el.classList.contains("zeile-knoepfe")).toBe(false);
      expect(el.querySelector(":scope > span.zeile-knoepfe")).not.toBeNull();
    }

    const schalter = schalterNachText(container, "Kostenpflichtigen API-Fallback erlauben");
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector("#fallback-tageslimit")).toBeNull();

    const hoch = container.querySelector("button[aria-label='ChatGPT-Abo nach oben']") as HTMLButtonElement;
    act(() => hoch.click());
    expect(onSpeichere).toHaveBeenCalledTimes(1);
    expect(onSpeichere.mock.calls[0][0].fallback?.reihenfolge).toEqual(["gpt", "abo", "api"]);
    unmount();
  });

  it("toggles automatic fallback off and back on while preserving existing fallback settings", () => {
    const onSpeichere = vi.fn();
    const { container, unmount } = render(beispielDaten(), onSpeichere);
    const anSchalter = schalterNachText(container, "Automatisches Ausweichen");
    expect(anSchalter.getAttribute("aria-checked")).toBe("true");
    act(() => anSchalter.click());
    expect(onSpeichere).toHaveBeenCalledTimes(1);
    expect(onSpeichere.mock.calls[0][0].fallback?.aktiv).toBe(false);
    expect(onSpeichere.mock.calls[0][1]).toBe("fallback-aktiv");
    unmount();

    const onSpeichere2 = vi.fn();
    const ausDaten: Verbindungen = {
      ...beispielDaten(),
      fallback: {
        aktiv: false,
        reihenfolge: ["gpt", "abo", "api"],
        kostenpflichtig_erlauben: true,
        max_tages_usd: 3.0,
      },
    };
    const zweiter = render(ausDaten, onSpeichere2);
    const ausSchalter = schalterNachText(zweiter.container, "Automatisches Ausweichen");
    expect(ausSchalter.getAttribute("aria-checked")).toBe("false");
    expect(zweiter.container.querySelector("[data-testid='fallback-liste']")).toBeNull();
    expect(zweiter.container.querySelector("[data-testid='fallback-aus-hinweis']")).not.toBeNull();
    act(() => ausSchalter.click());
    expect(onSpeichere2).toHaveBeenCalledTimes(1);
    expect(onSpeichere2.mock.calls[0][0].fallback).toEqual({
      aktiv: true,
      reihenfolge: ["gpt", "abo", "api"],
      kostenpflichtig_erlauben: true,
      max_tages_usd: 3.0,
    });
    expect(onSpeichere2.mock.calls[0][1]).toBe("fallback-aktiv");
    zweiter.unmount();
  });

  it("enables paid fallback and saves daily and monthly limits with validation", () => {
    const onSpeichere = vi.fn();
    const daten = {
      ...beispielDaten(),
      fallback: { kostenpflichtig_erlauben: true, max_tages_usd: 2.0 },
    };
    const { container, unmount } = render(daten, onSpeichere);

    const schalter = schalterNachText(container, "Kostenpflichtigen API-Fallback erlauben");
    expect(schalter.getAttribute("aria-checked")).toBe("true");

    const tagesFeld = container.querySelector("#fallback-tageslimit") as HTMLInputElement;
    const monatsFeld = container.querySelector("#fallback-monatslimit") as HTMLInputElement;
    expect(tagesFeld.value).toBe("2.00");
    expect(monatsFeld.value).toBe("");

    // Invalid input shows alert and does not save.
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(tagesFeld, "abc");
      tagesFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      tagesFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(container.querySelector("[role='alert']")).not.toBeNull();
    expect(onSpeichere).not.toHaveBeenCalled();

    // Valid monthly limit saves.
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(monatsFeld, "12,50");
      monatsFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      monatsFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSpeichere).toHaveBeenCalledTimes(1);
    expect(onSpeichere.mock.calls[0][0].fallback?.max_monats_usd).toBe(12.5);
    unmount();
  });

  it("places subscriptions ahead of paid API connections by default even when api is stored first", () => {
    const onSpeichere = vi.fn();
    const daten: Verbindungen = {
      schema: "verbindungen/1",
      verbindungen: [
        { id: "api", name: "API-Schlüssel", art: "anthropic-api", modelle: { normal: "m1", schnell: "m1" }, schluessel: "k" },
        { id: "abo", name: "Claude-Abo", art: "claude-abo", modelle: { normal: "m1", schnell: "m1" } },
        { id: "gpt", name: "ChatGPT-Abo", art: "openai-abo", modelle: { normal: "m2", schnell: "m2" } },
      ],
      tutoren: { frei: "abo" },
    };
    const { container, unmount } = render(daten, onSpeichere);
    const items = Array.from(container.querySelectorAll("[data-testid='fallback-liste'] > li"));
    expect(items.map((el) => el.getAttribute("data-testid"))).toEqual([
      "fallback-eintrag-abo",
      "fallback-eintrag-gpt",
      "fallback-eintrag-api",
    ]);
    for (const el of items) {
      expect(el.classList.contains("zeile-knoepfe")).toBe(false);
      expect(el.querySelector(":scope > span.zeile-knoepfe")).not.toBeNull();
    }
    unmount();
  });

  it("reorders fallback entries via pointer drag on grip handles, cancels on Escape/cancel/outside, and ignores same-row drops", () => {
    const onSpeichere = vi.fn();
    const { container, unmount } = render(beispielDaten(), onSpeichere);
    const items = Array.from(container.querySelectorAll<HTMLLIElement>("[data-testid='fallback-liste'] > li"));
    const griffe = Array.from(container.querySelectorAll<HTMLButtonElement>("button.fallback-griff"));
    expect(items.length).toBe(3);
    expect(griffe.length).toBe(3);
    for (const el of items) {
      expect(el.getAttribute("draggable")).toBeNull();
    }
    for (const g of griffe) {
      expect(g.querySelector("[data-symbol='griff']")).not.toBeNull();
      expect(g.disabled).toBe(false);
    }

    const origElementFromPoint = document.elementFromPoint;
    const setZeigerZiel = (ziel: Element | null) => {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        writable: true,
        value: () => ziel,
      });
    };
    const zeiger = (typ: string, opts: { button?: number; pointerId?: number; clientX?: number; clientY?: number } = {}) => {
      const ev = new Event(typ, { bubbles: true, cancelable: true }) as Event & {
        button: number;
        pointerId: number;
        clientX: number;
        clientY: number;
      };
      ev.button = opts.button ?? 0;
      ev.pointerId = opts.pointerId ?? 1;
      ev.clientX = opts.clientX ?? 10;
      ev.clientY = opts.clientY ?? 10;
      return ev;
    };

    try {
      // Non-primary button does not start a drag.
      act(() => {
        griffe[2].dispatchEvent(zeiger("pointerdown", { button: 2 }));
      });
      expect(items[2].classList.contains("fallback-zieht")).toBe(false);

      // Drag grip of entry 3 ("api") over entry 1 ("abo").
      setZeigerZiel(items[0]);
      act(() => {
        griffe[2].dispatchEvent(zeiger("pointerdown"));
      });
      expect(items[2].classList.contains("fallback-zieht")).toBe(true);
      act(() => {
        griffe[2].dispatchEvent(zeiger("pointermove"));
      });
      expect(items[0].classList.contains("fallback-ziel")).toBe(true);
      act(() => {
        griffe[2].dispatchEvent(zeiger("pointerup"));
      });
      expect(items[2].classList.contains("fallback-zieht")).toBe(false);
      expect(items[0].classList.contains("fallback-ziel")).toBe(false);
      expect(onSpeichere).toHaveBeenCalledTimes(1);
      expect(onSpeichere.mock.calls[0][0].fallback?.reihenfolge).toEqual(["api", "abo", "gpt"]);
      expect(onSpeichere.mock.calls[0][1]).toBe("fallback-reihenfolge");

      // Drag entry 1 ("abo") onto entry 1 ("abo"): no-op.
      onSpeichere.mockClear();
      setZeigerZiel(items[0]);
      act(() => {
        griffe[0].dispatchEvent(zeiger("pointerdown"));
        griffe[0].dispatchEvent(zeiger("pointermove"));
        griffe[0].dispatchEvent(zeiger("pointerup"));
      });
      expect(onSpeichere).not.toHaveBeenCalled();

      // Drop outside the list: no-op and highlight clears.
      setZeigerZiel(document.body);
      act(() => {
        griffe[2].dispatchEvent(zeiger("pointerdown"));
        griffe[2].dispatchEvent(zeiger("pointermove"));
        griffe[2].dispatchEvent(zeiger("pointerup"));
      });
      expect(onSpeichere).not.toHaveBeenCalled();
      expect(items[2].classList.contains("fallback-zieht")).toBe(false);

      // Escape cancels an active drag.
      setZeigerZiel(items[0]);
      act(() => {
        griffe[2].dispatchEvent(zeiger("pointerdown"));
        griffe[2].dispatchEvent(zeiger("pointermove"));
      });
      expect(items[0].classList.contains("fallback-ziel")).toBe(true);
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        griffe[2].dispatchEvent(zeiger("pointerup"));
      });
      expect(onSpeichere).not.toHaveBeenCalled();
      expect(items[2].classList.contains("fallback-zieht")).toBe(false);
      expect(items[0].classList.contains("fallback-ziel")).toBe(false);

      // pointercancel cancels without saving.
      setZeigerZiel(items[0]);
      act(() => {
        griffe[2].dispatchEvent(zeiger("pointerdown"));
        griffe[2].dispatchEvent(zeiger("pointermove"));
        griffe[2].dispatchEvent(zeiger("pointercancel"));
        griffe[2].dispatchEvent(zeiger("pointerup"));
      });
      expect(onSpeichere).not.toHaveBeenCalled();
      expect(items[2].classList.contains("fallback-zieht")).toBe(false);
    } finally {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        writable: true,
        value: origElementFromPoint,
      });
      unmount();
    }

    // Single connection disables the grip handle.
    const einzeln: Verbindungen = {
      schema: "verbindungen/1",
      verbindungen: [
        { id: "abo", name: "Claude-Abo", art: "claude-abo", modelle: { normal: "m1", schnell: "m1" } },
      ],
      tutoren: { frei: "abo" },
    };
    const nurEins = render(einzeln, vi.fn());
    const griff = nurEins.container.querySelector<HTMLButtonElement>("button.fallback-griff")!;
    expect(griff.disabled).toBe(true);
    nurEins.unmount();
  });
});
