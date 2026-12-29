// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { KachelAuftrag as Bau } from "../../../typen/KachelAuftrag";
import type { BrettStand } from "../../../typen/BrettStand";
import { sendeAnTutor } from "../tutor/anfrage";
import { Platzhalter, platzFuer } from "./bau.platz";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("../tutor/anfrage", () => ({ sendeAnTutor: vi.fn(() => false) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAND: BrettStand = { id: "B", titel: "Gauß", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
const KISTEN = new Map([["H", { x: 10, y: 20, b: 300, h: 80 }]]);

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.mocked(listen).mockImplementation(async () => () => {});
  vi.mocked(sendeAnTutor).mockReset().mockReturnValue(false);
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const bau = (id: string, laeuft: boolean, frage?: string): Bau => ({ id, was: "Skizze", an: "H", frage, laeuft }) as Bau;

const zeige = async (offen: Bau[]) => {
  vi.mocked(invoke).mockImplementation(async (befehl: string) => (befehl === "bau_offen" ? offen : null));
  await act(async () => root.render(<Platzhalter stand={STAND} kisten={KISTEN} />));
  await act(async () => {});
};

describe("Kachel wird gebaut (KW6)", () => {
  it("puts the placeholders right of the main tile, one below the other, with his question", async () => {
    await zeige([bau("1", true, "Warum?"), bau("2", false)]);
    const boxen = [...box.querySelectorAll<HTMLElement>(".bau-platzhalter")];
    expect(boxen).toHaveLength(2);
    expect(boxen[0].style.left).toBe("342px");
    expect(boxen[0].style.top).toBe("20px");
    expect(boxen[1].style.top).toBe("132px");
    expect(boxen[0].textContent).toContain("„Warum?“");
    expect(boxen[0].textContent).toContain("wird gebaut");
    expect(boxen[1].textContent).toContain("wartet");
  });

  it("shows nothing for a redraw (its tile is veiled) and nothing without an open order", async () => {
    await zeige([{ ...bau("3", true), kachel: "H", an: undefined } as Bau]);
    expect(box.querySelector(".bau-platzhalter")).toBeNull();
    await zeige([]);
    expect(box.querySelector(".bau-platzhalter")).toBeNull();
  });

  it("cuts the builds off on „Abbrechen“", async () => {
    await zeige([bau("1", true)]);
    await act(async () => box.querySelector("button")!.click());
    expect(invoke).toHaveBeenCalledWith("bau_abbrechen", { brett: "B" });
  });

  it("computes the place from the box of the main tile", () => {
    expect(platzFuer({ x: 0, y: 0, b: 100, h: 50 }, 1, 10)).toEqual({ left: 110, top: 60, width: 100, height: 50 });
  });

  it("catches a rejected listen(bau-fehler) without unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      vi.mocked(listen).mockImplementation((name: string) =>
        name === "bau-fehler" ? Promise.reject(new Error("no tauri")) : Promise.resolve(() => {}),
      );
      await zeige([]);
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("ignores bau-fehler events arriving after unmount", async () => {
    let cb: ((e: { payload: { brett: string; satz: string } }) => void) | undefined;
    vi.mocked(listen).mockImplementation(((name: string, fn: unknown) => {
      if (name === "bau-fehler") {
        cb = fn as typeof cb;
        return new Promise<() => void>(() => {});
      }
      return Promise.resolve(() => {});
    }) as typeof listen);
    await zeige([]);
    expect(cb).toBeDefined();
    act(() => root.unmount());
    cb!({ payload: { brett: "B", satz: "Zu spät" } });
    expect(sendeAnTutor).not.toHaveBeenCalled();
  });

  it("catches a rejected bau_abbrechen and shows the error", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      vi.mocked(invoke).mockImplementation(async (befehl: string) => {
        if (befehl === "bau_offen") return [bau("1", true)];
        if (befehl === "bau_abbrechen") throw new Error("abbruch fehlgeschlagen");
        return null;
      });
      await act(async () => root.render(<Platzhalter stand={STAND} kisten={KISTEN} />));
      await act(async () => {});
      await act(async () => {
        box.querySelector("button")!.click();
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(unhandled).toEqual([]);
      expect(box.querySelector(".bau-hinweis")?.textContent).toContain("abbruch fehlgeschlagen");
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
