// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { halten, lang, LANG_AB_MS } from "./halten";
import { vorschau, type Vorschau } from "./vorschau";
import { FreiSteuerung } from "../tutor/frei/steuerung";
import type { FreiApi } from "../tutor/frei/api";
import { Statusleiste } from "../layout/Statusleiste";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));
vi.mock("../sprache/MikrofonPegel", () => ({ MikrofonPegel: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vor = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("Vorbereitung im Hintergrund (BG1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    halten.leere();
    vorschau.setze(null);
  });
  afterEach(() => {
    halten.leere();
    vi.useRealTimers();
  });

  it("has the core's threshold of ten seconds", () => {
    const kern = fs.readFileSync(path.resolve(__dirname, "../../../crates/lern-core/src/bretter/vorbereitung.rs"), "utf-8");
    const wert = /pub const LANG_AB_MS: u64 = ([\d_]+);/.exec(kern)?.[1];
    expect(Number(wert?.replaceAll("_", ""))).toBe(LANG_AB_MS);
    expect(LANG_AB_MS).toBe(10_000);
    expect(lang(LANG_AB_MS - 1)).toBe(false);
    expect(lang(LANG_AB_MS)).toBe(true);
  });

  it("a round that shows nothing for ten seconds runs in the background, then waits for „Start“", async () => {
    halten.beginne(1, "B1", () => {});
    await vor(LANG_AB_MS - 1);
    expect(halten.zustand()).toBeNull();
    await vor(1);
    expect(halten.zustand()).toMatchObject({ brett: "B1", art: "laeuft" });
    expect(halten.haelt("B1")).toBe(true);
    expect(halten.haelt("B2")).toBe(false);
    halten.ende(1);
    expect(halten.zustand()?.art).toBe("fertig");
    halten.start();
    expect(halten.zustand()).toBeNull();
  });

  it("leaves a short round, a round without a board and one that talks already alone", async () => {
    halten.beginne(1, "B1", () => {});
    await vor(5_000);
    halten.ende(1);
    await vor(LANG_AB_MS);
    expect(halten.zustand()).toBeNull();
    halten.beginne(2, null, () => {});
    await vor(LANG_AB_MS);
    expect(halten.zustand()).toBeNull();
    halten.ende(2);
    // A preview plays: the tutor is talking already, this is no waiting.
    vorschau.setze({ stand: { id: "B1" }, block: { id: "V" } } as unknown as Vorschau);
    halten.beginne(3, "B1", () => {});
    await vor(LANG_AB_MS);
    expect(halten.zustand()).toBeNull();
  });

  it("shows an error with „Nochmal“, which asks the same again", async () => {
    const nochmal = vi.fn();
    halten.beginne(1, "B1", nochmal);
    await vor(LANG_AB_MS);
    halten.ende(1, "Kein Netz.");
    expect(halten.zustand()).toMatchObject({ art: "fehler", fehler: "Kein Netz." });
    halten.start();
    expect(halten.zustand()?.art).toBe("fehler");
    halten.nochmal();
    expect(nochmal).toHaveBeenCalledOnce();
    expect(halten.zustand()).toBeNull();
  });

  it("a question in between keeps the frame for the round that replaces it", async () => {
    halten.beginne(1, "B1", () => {});
    await vor(LANG_AB_MS);
    halten.beginne(2, "B1", () => {});
    halten.ende(1);
    expect(halten.zustand()?.art).toBe("laeuft");
    halten.ende(2);
    expect(halten.zustand()?.art).toBe("fertig");
  });

  it("every round of the tutor on a board goes through it, also a failed one", async () => {
    let fertig: (v: Awaited<ReturnType<FreiApi["frage"]>>) => void = () => {};
    const api = {
      stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [], laeuft: false }),
      frage: () => new Promise((ja) => (fertig = ja)),
      abbrechen: async () => {},
    } as unknown as FreiApi;
    const s = new FreiSteuerung(api);
    await s.lade();
    const k = { ansicht: "tutor", fach: null, blatt: null, brett: { id: "B1", schritt: null, schritte: 0 } };
    const runde = s.frage("Weiter", k);
    await vor(LANG_AB_MS);
    expect(halten.zustand()?.art).toBe("laeuft");
    fertig({ text: "", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => void (await runde));
    expect(halten.zustand()?.art).toBe("fertig");
    halten.start();
    const s2 = new FreiSteuerung({ ...api, frage: () => new Promise((_ja, nein) => setTimeout(() => nein(new Error("Kein Netz.")), LANG_AB_MS + 10)) } as FreiApi);
    await s2.lade();
    const r2 = s2.frage("Weiter", k);
    await vor(LANG_AB_MS + 10);
    await act(async () => void (await r2));
    expect(halten.zustand()).toMatchObject({ art: "fehler" });
    expect(halten.zustand()?.fehler).toContain("Kein Netz.");
  });

  describe("in the status bar", () => {
    let el: HTMLDivElement;
    let root: Root;
    beforeEach(() => {
      el = document.createElement("div");
      document.body.appendChild(el);
      root = createRoot(el);
    });
    afterEach(() => {
      act(() => root.unmount());
      el.remove();
    });

    it("says that it runs and he may leave, then that it is ready; a click goes to the frame", async () => {
      const waehle = vi.fn();
      await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
      expect(el.querySelector('[data-testid="status-halten"]')).toBeNull();
      halten.beginne(1, "B1", () => {});
      await vor(LANG_AB_MS);
      const chip = () => el.querySelector<HTMLButtonElement>('[data-testid="status-halten"]');
      expect(chip()?.textContent).toBe("Tutor bereitet vor");
      expect(chip()?.title).toBe("Du kannst weggehen, ich sage Bescheid");
      await act(async () => halten.ende(1));
      expect(chip()?.textContent).toContain("Tutor ist fertig: Start");
      expect(chip()?.dataset.art).toBe("bereit");
      await act(async () => chip()!.click());
      expect(waehle).toHaveBeenCalledWith("tutor");
      expect(halten.nimmZeigen()).toBe(true);
    });
  });
});
