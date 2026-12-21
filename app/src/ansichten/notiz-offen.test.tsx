// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { NotizGeschrieben, NotizStand } from "../api";
import { allesSpeichern, fensterSchliesst, notizOeffnen, offenesSchreiben, SCHLIESSEN_WARTEN_MS } from "./notiz-offen";
import { ThemaNotiz } from "./ThemaNotiz";

const fenster = vi.hoisted(() => ({
  beimSchliessen: null as (() => Promise<void>) | null,
}));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (h: () => Promise<void>) => {
      fenster.beimSchliessen = h;
      return () => {};
    },
  }),
}));

/** A write that answers only when the test says so. */
function langsamerSchreiber() {
  const antworten: (() => void)[] = [];
  const texte: string[] = [];
  const schreiben = vi.fn(
    (_id: string, text: string, _stand: string) =>
      new Promise<NotizGeschrieben>((ok) => {
        texte.push(text);
        antworten.push(() => ok({ art: "ok", stand: `nach ${text}` }));
      }),
  );
  return { schreiben, texte, antworten };
}

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel?.remove();
  vi.useRealTimers();
});

async function oeffne(
  themaId: string,
  laden: (id: string) => Promise<NotizStand>,
  schreiben: (id: string, text: string, stand: string) => Promise<NotizGeschrieben>,
) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () =>
    root!.render(<ThemaNotiz themaId={themaId} titel="Federn" laden={laden} schreiben={schreiben} />),
  );
  await act(async () => {});
}

const leer = async () => ({ text: "", stand: "s0", weitere: 0 });

/** Types into the controlled textarea the way React notices it. */
async function tippe(text: string) {
  const feld = wurzel.querySelector("textarea")!;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value")!.set!;
  await act(async () => {
    setter.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function zuklappen() {
  await act(async () => root!.unmount());
  root = null;
  wurzel.remove();
}

describe("the window goes away while a note is open", () => {
  it("writes the last sentence on pagehide, within the pause", async () => {
    const schreiben = vi.fn(async (..._: unknown[]): Promise<NotizGeschrieben> => ({
      art: "ok",
      stand: "s1",
    }));
    await oeffne("T-PAGEHIDE", leer, schreiben);
    await tippe("letzter Satz");
    expect(schreiben).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pagehide"));
    expect(schreiben).toHaveBeenCalledWith("T-PAGEHIDE", "letzter Satz", "s0");
  });

  it("writes it when the app goes to the background, not when it comes back", async () => {
    const schreiben = vi.fn(async (..._: unknown[]): Promise<NotizGeschrieben> => ({
      art: "ok",
      stand: "s1",
    }));
    await oeffne("T-HIDDEN", leer, schreiben);
    await tippe("im Hintergrund");
    const sichtbarkeit = vi.spyOn(document, "visibilityState", "get");

    sichtbarkeit.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(schreiben).not.toHaveBeenCalled();

    sichtbarkeit.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(schreiben).toHaveBeenCalledWith("T-HIDDEN", "im Hintergrund", "s0");
    sichtbarkeit.mockRestore();
  });

  it("closing waits until the write has answered", async () => {
    const { schreiben, antworten, texte } = langsamerSchreiber();
    await oeffne("T-ZU", leer, schreiben);
    await tippe("noch schnell");

    let zu = false;
    const schliessen = fenster.beimSchliessen!().then(() => {
      zu = true;
    });
    await act(async () => {});
    expect(texte).toEqual(["noch schnell"]);
    expect(zu).toBe(false);

    antworten[0]();
    await schliessen;
    expect(zu).toBe(true);
  });

  it("closing also waits for a note closed a moment ago", async () => {
    const { schreiben, antworten } = langsamerSchreiber();
    await oeffne("T-ZU2", leer, schreiben);
    await tippe("eben zugeklappt");
    await zuklappen();

    let zu = false;
    const schliessen = fenster.beimSchliessen!().then(() => {
      zu = true;
    });
    await act(async () => {});
    expect(zu).toBe(false);
    antworten[0]();
    await schliessen;
  });

  it("a hanging write does not trap the window", async () => {
    vi.useFakeTimers();
    const { schreiben, antworten } = langsamerSchreiber();
    await oeffne("T-HAENGT", leer, schreiben);
    await tippe("haengt");
    const schliessen = fenster.beimSchliessen!();
    await vi.advanceTimersByTimeAsync(SCHLIESSEN_WARTEN_MS);
    await expect(schliessen).resolves.toBeUndefined();
    // Answer after all, so no later test waits for this write.
    antworten[0]();
  });

  it("Tauri may destroy the window: without this a close listener would keep it open for good", () => {
    const datei = readFileSync("src-tauri/capabilities/default.json", "utf-8");
    const rechte = JSON.parse(datei).permissions as unknown[];
    expect(rechte).toContain("core:window:allow-destroy");
  });
});

describe("closing and opening a note quickly", () => {
  it("reads only after the last write, so the new note holds the sentence just typed", async () => {
    const { schreiben, antworten } = langsamerSchreiber();
    let imVault = "alt";
    const laden = vi.fn(async () => ({
      text: imVault,
      stand: "s0",
      weitere: 0,
    }));
    await oeffne("T-AUF", laden, schreiben);
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    await tippe("alt und neu");
    await zuklappen();
    expect(schreiben).toHaveBeenCalledTimes(1);

    laden.mockClear();
    await oeffne("T-AUF", laden, schreiben);
    expect(laden).not.toHaveBeenCalled();
    expect(wurzel.textContent).toContain("Notiz wird gelesen");

    imVault = "alt und neu";
    await act(async () => antworten[0]());
    await act(async () => {});
    expect(laden).toHaveBeenCalledTimes(1);
    expect(wurzel.querySelector(".thema-notiz-vorschau")?.textContent).toContain("alt und neu");
  });

  it("another topic does not wait", async () => {
    const { schreiben, antworten } = langsamerSchreiber();
    await oeffne("T-EINS", leer, schreiben);
    await tippe("eins");
    await zuklappen();

    const laden = vi.fn(leer);
    await oeffne("T-ZWEI", laden, schreiben);
    expect(laden).toHaveBeenCalledWith("T-ZWEI");
    antworten[0]();
    await allesSpeichern();
  });

  it("runs a second close write only after the first finishes and clears a rejected write", async () => {
    const ablauf: string[] = [];
    let ersteFertig!: () => void;
    const zu1 = notizOeffnen("T-SEQ", {
      sofort: () =>
        new Promise<void>((ok) => {
          ablauf.push("start1");
          ersteFertig = () => {
            ablauf.push("ende1");
            ok();
          };
        }),
    });
    const zu2 = notizOeffnen("T-SEQ", {
      sofort: async () => {
        ablauf.push("start2");
        throw new Error("kaputt");
      },
    });
    zu1();
    zu2();
    await Promise.resolve();
    expect(ablauf).toEqual(["start1"]);
    ersteFertig();
    await offenesSchreiben("T-SEQ");
    expect(ablauf).toEqual(["start1", "ende1", "start2"]);
    await expect(offenesSchreiben("T-SEQ")).resolves.toBeUndefined();
  });

  it("resets fensterSchliesst on pageshow, focus, visibilitychange, and reopen so conflicts show again", async () => {
    const anlegen = vi.fn(async () => ({
      id: "KOPIE",
      stand: "k0",
      titel: "K",
      pfad: "K.md",
      text: "",
      fach: null,
      themen: [],
      knoten: [],
    }));
    const seiteSpeichern = vi.fn(async () => ({ art: "ok" as const, stand: "k1", knoten: [] }));
    const konfliktSchreiber = vi.fn(async (): Promise<NotizGeschrieben> => ({
      art: "geaendert",
      text: "extern",
      stand: "s2",
    }));

    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <ThemaNotiz
          themaId="T-RESET"
          titel="Federn"
          laden={leer}
          schreiben={konfliktSchreiber}
          anlegen={anlegen}
          seiteSpeichern={seiteSpeichern}
        />,
      ),
    );
    await act(async () => {});

    window.dispatchEvent(new Event("pagehide"));
    expect(fensterSchliesst()).toBe(true);
    window.dispatchEvent(new Event("pageshow"));
    expect(fensterSchliesst()).toBe(false);

    window.dispatchEvent(new Event("pagehide"));
    expect(fensterSchliesst()).toBe(true);
    window.dispatchEvent(new Event("focus"));
    expect(fensterSchliesst()).toBe(false);

    const sichtbarkeit = vi.spyOn(document, "visibilityState", "get");
    window.dispatchEvent(new Event("pagehide"));
    expect(fensterSchliesst()).toBe(true);
    sichtbarkeit.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(fensterSchliesst()).toBe(false);
    sichtbarkeit.mockRestore();

    // Reopening a note after pagehide also clears the flag and restores the conflict banner.
    window.dispatchEvent(new Event("pagehide"));
    expect(fensterSchliesst()).toBe(true);
    const zu = notizOeffnen("T-RESET-2", { sofort: async () => {} });
    expect(fensterSchliesst()).toBe(false);
    zu();

    await tippe("mein Text");
    await act(async () => {
      wurzel.querySelector("textarea")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await act(async () => {});
    expect(konfliktSchreiber).toHaveBeenCalledTimes(1);
    expect(wurzel.querySelector('[data-testid="thema-notiz-konflikt"]')).not.toBeNull();
    expect(anlegen).not.toHaveBeenCalled();

    // While an actual window close save is running, lifecycle events and reopening must not clear fensterSchliesst.
    const sicht = vi.spyOn(document, "visibilityState", "get");
    sicht.mockReturnValue("visible");
    try {
      let fertig!: () => void;
      const warte = new Promise<void>((ok) => { fertig = ok; });
      const zuAktiv = notizOeffnen("T-CLOSE-LOCK", { sofort: () => warte });
      const schliessen = fenster.beimSchliessen!();
      expect(fensterSchliesst()).toBe(true);
      const zuWaehrend = notizOeffnen("T-CLOSE-OTHER", { sofort: async () => {} });
      expect(fensterSchliesst()).toBe(true);
      window.dispatchEvent(new Event("pageshow"));
      expect(fensterSchliesst()).toBe(true);
      window.dispatchEvent(new Event("focus"));
      expect(fensterSchliesst()).toBe(true);
      document.dispatchEvent(new Event("visibilitychange"));
      expect(fensterSchliesst()).toBe(true);
      fertig();
      await schliessen;
      zuAktiv();
      zuWaehrend();
      await allesSpeichern();
    } finally {
      sicht.mockRestore();
    }
  });
});
