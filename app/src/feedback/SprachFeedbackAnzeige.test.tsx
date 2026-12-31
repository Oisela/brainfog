// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { statusPlatz } from "../layout/statusPlatz";
import { SprachFeedbackAnzeige } from "./SprachFeedbackAnzeige";
import { neuesSprachFeedback } from "./sprachFeedback";

vi.mock("../sprache/MikrofonPegel", () => ({ MikrofonPegel: () => <span data-testid="pegel" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function erstelleSf() {
  return neuesSprachFeedback({
    api: {
      start: vi.fn(async () => {}),
      schnitt: vi.fn(async () => ""),
      stopp: vi.fn(async () => "text"),
      abbruch: vi.fn(async () => {}),
    },
    jetzt: () => Date.now(),
    beobachte: () => () => {},
    sende: vi.fn(async () => {}),
    entwurf: { lies: () => null, schreib: () => {}, loesche: () => {} },
    markeText: () => "MARKE | Ansicht: tutor",
  });
}

describe("SprachFeedbackAnzeige (#2251)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  it("renders a lightweight Marke button while recording and updates the count on click", async () => {
    const sf = erstelleSf();
    const markeSpy = vi.spyOn(sf, "marke");
    await act(async () => root.render(<SprachFeedbackAnzeige sf={sf} />));
    await act(async () => sf.starte());

    const knopf = [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Marke"));
    expect(knopf).toBeDefined();
    expect(knopf?.textContent).toContain("Alt+K");

    await act(async () => knopf!.click());
    expect(markeSpy).toHaveBeenCalledTimes(1);
    expect(knopf?.textContent).toContain("Marke (1)");
  });

  it("triggers marke() via Alt+K everywhere while recording (incl. inputs, textareas, contenteditable and stopPropagation containers), while rejecting AltGr, IME and non-recording (#2466, FB3460)", async () => {
    const sf = erstelleSf();
    const markeSpy = vi.spyOn(sf, "marke");
    await act(async () => root.render(<SprachFeedbackAnzeige sf={sf} />));

    // Not recording yet: hotkey must not fire.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(markeSpy).not.toHaveBeenCalled();

    await act(async () => sf.starte());

    // Normal target: hotkey fires and calls preventDefault.
    const ev = new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true });
    await act(async () => {
      window.dispatchEvent(ev);
    });
    expect(markeSpy).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);

    // Must ALSO trigger inside <input>, <textarea>, contenteditable, and inside a container calling stopPropagation().
    const sperre = document.createElement("div");
    sperre.addEventListener("keydown", (e) => e.stopPropagation());
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    sperre.append(input, textarea, editable);
    box.append(sperre);

    for (const el of [input, textarea, editable]) {
      const feldEv = new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true });
      await act(async () => {
        el.dispatchEvent(feldEv);
      });
      expect(feldEv.defaultPrevented).toBe(true);
    }
    expect(markeSpy).toHaveBeenCalledTimes(4);

    // Alt+Shift+M (Windows layout switch), Alt+M, Ctrl+Shift+M, Windows AltGr (Ctrl+Alt+K),
    // Linux AltGraph, and IME composition must NOT trigger marke().
    const altGraphEv = new KeyboardEvent("keydown", { key: "k", altKey: false, bubbles: true, cancelable: true });
    Object.defineProperty(altGraphEv, "getModifierState", { value: (m: string) => m === "AltGraph" });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "M", altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", altKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "M", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(altGraphEv);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", altKey: true, isComposing: true, bubbles: true, cancelable: true }));
    });
    expect(markeSpy).toHaveBeenCalledTimes(4);
  });

  it("hides the floating corner banner for all phases when the header status bar is mounted (#3046)", async () => {
    const kopf = document.createElement("span");
    document.body.appendChild(kopf);
    let stoppResolve!: (s: string) => void;
    let startResolve!: () => void;
    let sendeResolve!: () => void;
    const sf = neuesSprachFeedback({
      api: {
        start: () => new Promise<void>((r) => (startResolve = r)),
        schnitt: async () => "",
        stopp: () => new Promise<string>((r) => (stoppResolve = r)),
        abbruch: async () => {},
      },
      jetzt: () => Date.now(),
      beobachte: () => () => {},
      sende: () => new Promise<void>((r) => (sendeResolve = r)),
      entwurf: { lies: () => null, schreib: () => {}, loesche: () => {} },
      markeText: () => "MARKE | Ansicht: tutor",
    });
    const markeSpy = vi.spyOn(sf, "marke");

    try {
      await act(async () => {
        statusPlatz.setze(kopf);
        root.render(<SprachFeedbackAnzeige sf={sf} />);
      });

      // Phase: startet
      let startP!: Promise<void>;
      await act(async () => {
        startP = sf.starte();
      });
      expect(sf.zustand().phase).toBe("startet");
      expect(box.querySelector('[data-testid="sprach-feedback"]')).toBeNull();

      // Phase: laeuft (and Alt+K hotkey still works!)
      await act(async () => {
        startResolve();
        await startP;
      });
      expect(sf.zustand().phase).toBe("laeuft");
      expect(box.querySelector('[data-testid="sprach-feedback"]')).toBeNull();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true }));
      });
      expect(markeSpy).toHaveBeenCalledTimes(1);

      // Phase: speichert ("Wird aufgeschrieben und gespeichert …")
      let stoppP!: Promise<void>;
      await act(async () => {
        stoppP = sf.stoppe();
      });
      expect(sf.zustand().phase).toBe("speichert");
      expect(box.querySelector('[data-testid="sprach-feedback"]')).toBeNull();

      // Finish saving -> Phase: ruhe with ok meldung
      await act(async () => {
        stoppResolve("Hallo Welt");
        await Promise.resolve();
        await Promise.resolve();
        sendeResolve();
        await stoppP;
      });
      expect(sf.zustand().phase).toBe("ruhe");
      expect(sf.zustand().meldung?.art).toBe("ok");
      expect(box.querySelector('[data-testid="sprach-feedback"]')).toBeNull();

      // Without header bar (e.g. focus mode), the corner fallback renders the message again.
      await act(async () => statusPlatz.setze(null));
      expect(box.querySelector('[data-testid="sprach-feedback"]')?.textContent).toContain("Sprach-Feedback gespeichert.");
    } finally {
      statusPlatz.setze(null);
      kopf.remove();
    }
  });

  it("still renders error and saving banner in the corner when no header bar exists (#3046)", async () => {
    let stoppResolve!: (s: string) => void;
    const sf = neuesSprachFeedback({
      api: {
        start: async () => {},
        schnitt: async () => "",
        stopp: () => new Promise<string>((r) => (stoppResolve = r)),
        abbruch: async () => {},
      },
      jetzt: () => Date.now(),
      beobachte: () => () => {},
      sende: async () => {},
      entwurf: { lies: () => null, schreib: () => {}, loesche: () => {} },
    });
    await act(async () => root.render(<SprachFeedbackAnzeige sf={sf} />));
    await act(async () => sf.starte());
    let stoppP!: Promise<void>;
    await act(async () => {
      stoppP = sf.stoppe();
    });
    expect(box.querySelector('[data-testid="sprach-feedback"]')?.textContent).toContain("Wird aufgeschrieben und gespeichert …");
    await act(async () => {
      stoppResolve("");
      await stoppP;
    });
    expect(box.querySelector('[data-testid="sprach-feedback"] .sprach-feedback-fehler')).not.toBeNull();
  });

  it("shows the corner banner when the header is mounted but covered by .probe, .pruef-wb-overlay or .tag-seite (#3046)", async () => {
    const kopf = document.createElement("span");
    document.body.appendChild(kopf);
    const sf = erstelleSf();
    try {
      await act(async () => {
        statusPlatz.setze(kopf);
        root.render(<SprachFeedbackAnzeige sf={sf} />);
      });
      await act(async () => sf.starte());
      expect(box.querySelector('[data-testid="sprach-feedback"]')).toBeNull();

      for (const klasse of ["probe", "pruef-wb-overlay", "tag-seite"]) {
        const decke = document.createElement("div");
        decke.className = klasse;
        await act(async () => {
          document.body.appendChild(decke);
        });
        expect(box.querySelector('[data-testid="sprach-feedback"]')?.textContent).toContain("Aufnahme läuft");

        await act(async () => decke.remove());
        expect(box.querySelector('[data-testid="sprach-feedback"]')).toBeNull();
      }
    } finally {
      statusPlatz.setze(null);
      kopf.remove();
      document.querySelectorAll(".probe, .pruef-wb-overlay, .tag-seite").forEach((n) => n.remove());
    }
  });
});
