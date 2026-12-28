import { readFileSync } from "node:fs";
// @vitest-environment happy-dom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chat } from "../brett/chat";
import { gefuellt, Steckplatz } from "../design/steckplatz";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { liveModus, merkeGespraechsweg } from "./live";
import { leiste, VorlesenPause } from "./LeisteKnoepfe";
import "./leiste.platz";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => {}),
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the voice buttons in the tutor bar", () => {
  let root: Root;
  let box: HTMLDivElement;
  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    vi.spyOn(freiSteuerung, "zustand").mockReturnValue({
      ...freiSteuerung.zustand(),
      stand: { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false },
    });
  });
  afterEach(async () => {
    await act(() => liveModus.aus());
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
  });

  const zeige = () =>
    act(() =>
      root.render(
        <form>
          <Steckplatz platz="links" ansicht="tutor" />
          <Steckplatz platz="rechts" ansicht="tutor" />
        </form>,
      ),
    );
  const knopf = (name: RegExp) => [...box.querySelectorAll("button")].find((b) => name.test(b.title))!;

  // VP1: in the column of a lesson pause and go on stand beside "Vorlesen", only while it reads.
  it("shows pause only while the voice reads, and goes on from the same place", async () => {
    act(() => root.render(<VorlesenPause />));
    expect(box.querySelector("button")).toBeNull();
    act(() => chat.setze({ stimme: "spricht" }));
    await act(async () => knopf(/^Vorlesen anhalten/).click());
    expect(invoke).toHaveBeenLastCalledWith("stimme_pause", { an: true });
    expect(knopf(/^Weiter vorlesen/).getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf(/^Weiter vorlesen/).click());
    expect(invoke).toHaveBeenLastCalledWith("stimme_pause", { an: false });
    expect(leiste.zustand().pausiert).toBe(false);
    act(() => chat.setze({ stimme: null }));
    expect(box.querySelector("button")).toBeNull();
  });

  it("puts live mode left and reading aloud right of the field, symbols only", () => {
    expect(gefuellt("links")).toBe(true);
    expect(gefuellt("rechts")).toBe(true);
    zeige();
    expect(box.querySelector('[data-testid="live-punkt"]')).toBeNull();
    expect([...box.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["", ""]);
    expect(knopf(/^Live-Modus/).getAttribute("aria-pressed")).toBe("false");
  });

  it("starts Gemini even when the chain has no brain configured", async () => {
    vi.spyOn(freiSteuerung, "zustand").mockReturnValue({ ...freiSteuerung.zustand(), stand: null });
    merkeGespraechsweg("gemini_live");
    try {
      zeige();
      await act(async () => knopf(/^Live-Modus/).click());
      expect(invoke).toHaveBeenCalledWith("gemini_live_start", expect.objectContaining({ turn: expect.anything() }));
    } finally {
      merkeGespraechsweg("kette");
    }
  });

  it("starts the live mode again with one click after it failed (0.9, SPRACHE-STATUS)", async () => {
    zeige();
    vi.mocked(invoke).mockRejectedValueOnce("Es wurde kein Mikrofon gefunden.");
    await act(async () => knopf(/^Live-Modus/).click());
    expect(box.querySelector('[data-testid="sprache-fehler"]')?.textContent).toContain("kein Mikrofon");
    await act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent === "Erneut versuchen")!.click());
    expect(knopf(/^Live-Modus/).getAttribute("aria-pressed")).toBe("true");
    expect(box.querySelector('[data-testid="sprache-fehler"]')).toBeNull();
  });

  it("turns reading aloud on and off, and holds it on in the live mode", async () => {
    zeige();
    await act(async () => knopf(/^Vorlesen/).click());
    expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf(/^Vorlesen/).click());
    expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("false");

    await act(async () => knopf(/^Live-Modus/).click());
    expect(invoke).toHaveBeenCalledWith("live_start", expect.anything());
    expect(knopf(/^Live-Modus/).getAttribute("aria-pressed")).toBe("true");
    // LI1: on, the button carries its pulsing dot; off, it is gone.
    expect(knopf(/^Live-Modus/).querySelector('[data-testid="live-punkt"]')).not.toBeNull();
    expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("hoert");
    expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("true");
    expect(knopf(/^Vorlesen/).disabled).toBe(true);
    // #1994: distinct visual states for listening, recording, speaking, paused.
    act(() => chat.setze({ stimme: "nimmt_auf" }));
    expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("nimmt_auf");
    act(() => chat.setze({ stimme: "spricht" }));
    expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("spricht");
  });

  it("shows Verarbeitet for a running lesson question via leiste.nimm", async () => {
    let frage: string | null = null;
    const hoerer = new Set<() => void>();
    const lektion = {
      zustand: () => ({ frage, live: null, stand: { verlauf: [] } }),
      abonniere: (f: () => void) => {
        hoerer.add(f);
        return () => hoerer.delete(f);
      },
    };
    const zurueck = leiste.nimm(lektion);
    try {
      zeige();
      await act(async () => knopf(/^Live-Modus/).click());
      expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("hoert");

      act(() => {
        frage = "Was bedeutet der Eigenwert?";
        for (const f of hoerer) f();
      });
      expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("verarbeitet");
      expect(box.querySelector('[data-testid="live-status"]')?.textContent).toBe("Live · Verarbeitet");
    } finally {
      act(() => zurueck());
    }
  });

  it("shows Gemini Live turn states from input fragment through speaking to audio end", async () => {
    merkeGespraechsweg("gemini_live");
    try {
      zeige();
      await act(async () => knopf(/^Live-Modus/).click());
      const startCall = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "gemini_live_start");
      const kanal = (startCall?.[1] as { kanal: { onmessage: (m: unknown) => void } }).kanal;
      expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("hoert");

      act(() => {
        kanal.onmessage({ art: "beginnt", ausloeser: "gemini", text: "Was ist", pegel_db: 0 });
        kanal.onmessage({ art: "teil", text: "Was ist Spin?" });
      });
      expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("nimmt_auf");
      expect(box.querySelector('[data-testid="live-status"]')?.textContent).toBe("Live · Nimmt auf");

      act(() => {
        kanal.onmessage({ art: "spricht" });
        kanal.onmessage({ art: "spricht", text: "Der Spin ist der Eigendrehimpuls." });
      });
      expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("spricht");
      expect(box.querySelector('[data-testid="live-status"]')?.textContent).toBe("Live · Spricht");

      act(() => kanal.onmessage({ art: "nichts" }));
      expect(knopf(/^Live-Modus/).dataset.liveZustand).toBe("hoert");
      expect(box.querySelector('[data-testid="live-status"]')?.textContent).toBe("Live · Hört zu");
    } finally {
      merkeGespraechsweg("kette");
    }
  });

  it("shows and dismisses the output-disconnect notice in VorlesenKnopf (FB3064)", async () => {
    zeige();
    await act(async () => knopf(/^Vorlesen/).click());
    expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("true");
    expect(box.querySelector('[data-testid="ausgabe-hinweis"]')).toBeNull();

    act(() => {
      leiste.ausgabeGetrennt();
    });
    expect(knopf(/^Vorlesen/).getAttribute("aria-pressed")).toBe("false");
    const hinweis = box.querySelector('[data-testid="ausgabe-hinweis"]');
    expect(hinweis?.textContent).toContain("Audio-Ausgabe getrennt");
    await act(async () => hinweis!.querySelector("button")!.click());
    expect(box.querySelector('[data-testid="ausgabe-hinweis"]')).toBeNull();
  });
});

it("pulses the live dot three times only, never in a loop", () => {
  const css = readFileSync("src/sprache/sprache.css", "utf8");
  const regel = css.match(/\.live-punkt \{[^}]*\}/)![0];
  expect(regel).toMatch(/animation: live-puls [\d.]+s ease-in-out 3;/);
  expect(regel).not.toContain("infinite");
});

it("highlights active tutor bar icon toggles inside .hans-feld and .tutor-eingabe (FB3064)", () => {
  const hansCss = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
  const tutorCss = readFileSync("src/tutor/tutor.css", "utf8");
  const spracheCss = readFileSync("src/sprache/sprache.css", "utf8");

  const hansAktiv = hansCss.match(
    /\.hans-feld\s*>\s*button\.tutor-symbol:is\(\[aria-pressed="true"\],\s*\[aria-expanded="true"\],\s*\.aktiv\)\s*\{([^}]*)\}/,
  )?.[1];
  expect(hansAktiv).toBeTruthy();
  expect(hansAktiv).toContain("background: var(--accent-soft);");
  expect(hansAktiv).toContain("color: var(--accent);");
  expect(hansAktiv).toContain("border: 1px solid var(--accent);");
  expect(hansAktiv).toContain("border-radius: var(--r-xs);");

  const statusAktiv = hansCss.match(
    /\.hans-status\s*>\s*\.tutor-symbol:is\(\[aria-pressed="true"\],\s*\.aktiv\)\s*\{([^}]*)\}/,
  )?.[1];
  expect(statusAktiv).toBeTruthy();
  expect(statusAktiv).toContain("border: 1px solid var(--accent);");

  const tutorAktiv = tutorCss.match(
    /\.tutor-eingabe\s*>\s*\.tutor-symbol:is\(\[aria-pressed="true"\],\s*\[aria-expanded="true"\],\s*\.aktiv\)\s*\{([^}]*)\}/,
  )?.[1];
  expect(tutorAktiv).toBeTruthy();
  expect(tutorAktiv).toContain("background: var(--accent-soft);");
  expect(tutorAktiv).toContain("color: var(--accent);");
  expect(tutorAktiv).toContain("border: 1px solid var(--accent);");

  const liveAktiv = spracheCss.match(/button\.tutor-symbol\.live-knopf\[aria-pressed="true"\]\s*\{([^}]*)\}/)?.[1];
  expect(liveAktiv).toContain("border: 1px solid var(--accent);");
});
