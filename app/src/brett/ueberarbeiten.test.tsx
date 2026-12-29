// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Ueberarbeitung } from "../../../typen/Ueberarbeitung";
import { Ueberarbeiten } from "./ueberarbeiten.platz";
import { freiSteuerung } from "../tutor/frei/steuerung";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAND: BrettStand = { id: "B", titel: "Gauß", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
const KISTEN = new Map([["K", { x: 10, y: 20, b: 300, h: 80 }]]);

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const zeige = async (u: Ueberarbeitung, ablauf = "lektion") => {
  vi.mocked(invoke).mockImplementation(async (befehl: string) => {
    if (befehl === "wb_ueberarbeitung") return u;
    if (befehl === "tutor_lektion_stand") return { plan: "P", ablauf, schritte: [], fertig: false, selbst: true };
    return null;
  });
  await act(async () => root.render(<Ueberarbeiten stand={STAND} kisten={KISTEN} />));
  await act(async () => {});
};

describe("Kachel überarbeiten (KU1)", () => {
  it("veils a tile in work over its whole box", async () => {
    await zeige({ in_arbeit: ["K"], im_bau: [] });
    const s = box.querySelector<HTMLElement>(".ueberarbeiten-schleier");
    expect(s?.style.width).toBe("300px");
    expect(s?.textContent).toContain("neu gezeichnet");
    expect(box.textContent).not.toContain("Von hier weiter");
  });

  it("lets a tile a build draws be cut off from its veil (KW6)", async () => {
    await zeige({ in_arbeit: ["K"], im_bau: ["K"] });
    const knopf = [...box.querySelectorAll("button")].find((b) => b.textContent === "Abbrechen");
    expect(knopf).toBeDefined();
    await act(async () => knopf!.click());
    expect(invoke).toHaveBeenCalledWith("bau_abbrechen", { brett: "B" });
  });

  it("catches a rejected bau_abbrechen and shows the error", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      vi.mocked(invoke).mockImplementation(async (befehl: string) => {
        if (befehl === "wb_ueberarbeitung") return { in_arbeit: ["K"], im_bau: ["K"] };
        if (befehl === "bau_abbrechen") throw new Error("abbruch fehlgeschlagen");
        return null;
      });
      await act(async () => root.render(<Ueberarbeiten stand={STAND} kisten={KISTEN} />));
      await act(async () => {});
      const knopf = [...box.querySelectorAll("button")].find((b) => b.textContent === "Abbrechen");
      expect(knopf).toBeDefined();
      await act(async () => {
        knopf!.click();
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(unhandled).toEqual([]);
      expect(box.textContent).toContain("abbruch fehlgeschlagen");
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("has no „Abbrechen“ on a tile the tutor himself redraws", async () => {
    await zeige({ in_arbeit: ["K"], im_bau: [] });
    expect([...box.querySelectorAll("button")].some((b) => b.textContent === "Abbrechen")).toBe(false);
  });

  it("offers „Von hier weiter“ under a redrawn tile in a lesson, and sets the lesson back to it", async () => {
    await zeige({ in_arbeit: [], im_bau: [], fertig: "K" });
    const knopf = [...box.querySelectorAll("button")].find((b) => b.textContent === "Von hier weiter");
    expect(knopf).toBeDefined();
    await act(async () => knopf!.click());
    expect(invoke).toHaveBeenCalledWith("wb_ab_kachel", { brett: "B", kachel: "K" });
  });

  it("has no „Von hier weiter“ outside a lesson", async () => {
    await zeige({ in_arbeit: [], im_bau: [], fertig: "K" }, "uebung");
    expect(box.textContent).not.toContain("Von hier weiter");
  });

  it("frees a tile in work when the tutor's turn ends without a block, only that tile", async () => {
    let laeuft = true;
    const hoerer = new Set<() => void>();
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => laeuft);
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => (hoerer.add(l), () => hoerer.delete(l)));
    await zeige({ in_arbeit: ["K"], im_bau: [] });
    expect(invoke).not.toHaveBeenCalledWith("wb_protokoll", expect.anything());
    laeuft = false;
    await act(async () => hoerer.forEach((l) => l()));
    expect(invoke).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_ueberarbeite_ende", brett: "B", kachel: "K" } });
    vi.restoreAllMocks();
  });

  it("frees veils on turn end even when the initial read was still pending", async () => {
    let laeuft = true;
    const hoerer = new Set<() => void>();
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => laeuft);
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => (hoerer.add(l), () => hoerer.delete(l)));
    let ersterRead!: (u: Ueberarbeitung) => void;
    let calls = 0;
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "wb_ueberarbeitung") {
        if (++calls === 1) return new Promise<Ueberarbeitung>((r) => (ersterRead = r));
        return { in_arbeit: ["K"], im_bau: [] };
      }
      return null;
    });
    await act(async () => root.render(<Ueberarbeiten stand={STAND} kisten={KISTEN} />));
    laeuft = false;
    await act(async () => hoerer.forEach((l) => l()));
    await act(async () => {});
    expect(invoke).toHaveBeenCalledWith("wb_protokoll", {
      ereignis: { art: "wb_ueberarbeite_ende", brett: "B", kachel: "K" },
    });
    ersterRead({ in_arbeit: [], im_bau: [] });
    vi.restoreAllMocks();
  });

  it("does not invoke wb_ueberarbeitung when stand.id is empty (#2382)", async () => {
    let laeuft = true;
    const hoerer = new Set<() => void>();
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => laeuft);
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => (hoerer.add(l), () => hoerer.delete(l)));
    vi.mocked(invoke).mockClear();
    await act(async () => root.render(<Ueberarbeiten stand={{ ...STAND, id: "" }} kisten={KISTEN} />));
    await act(async () => {});
    laeuft = false;
    await act(async () => hoerer.forEach((l) => l()));
    await act(async () => {});
    expect(invoke).not.toHaveBeenCalledWith("wb_ueberarbeitung", expect.anything());
    vi.restoreAllMocks();
  });
});
