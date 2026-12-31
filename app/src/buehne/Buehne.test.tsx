// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { Window } from "happy-dom";
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { Dialog } from "../design/Dialog";
import { Shell } from "../layout/Shell";
import { notizWechsler } from "../notizen/Schnellwechsler";
import { VaultContext } from "../vault";
import type { BuehnenApi, BuehnenBefehl, BuehnenGesendet } from "./api";
import { Buehne } from "./Buehne";
import { zeigeImTutor } from "./lokal";
import { istBeschaeftigt, merkeTun } from "./vorrang";
import { appZustand } from "./zustand";
import { tafelReiter } from "./tafelReiter";
import { useTutorFensterOffen } from "../tutor/frei/belegt";
import { tutorBrett } from "../brett/seite";
import { pdfLeiste } from "../brett/pdf-leiste";
import { plan } from "../brett/lektion";
import { planOrt } from "../brett/planOrt";
import { hansKachelBus } from "../tutor/frei/hansKachelBus";

let sende: ((b: BuehnenGesendet) => void) | null = null;
let mounts = 0;
let springt = true;
let heute: BuehnenGesendet[] = [];
// While set, the shell answers reports only once it is resolved.
let meldeHalt: Promise<void> | null = null;
let zeigeDialogInAnsicht: ((an: boolean) => void) | null = null;
const dialogSchliessen = vi.fn();

function Inhalt({ a }: { a: string }) {
  const [mitDialog, setMitDialog] = useState(false);
  useEffect(() => {
    zeigeDialogInAnsicht = setMitDialog;
    return () => {
      zeigeDialogInAnsicht = null;
    };
  }, []);
  useEffect(() => {
    mounts++;
  }, []);
  return (
    <div>
      <p data-testid="ansicht">{a}</p>
      <textarea aria-label="Versuch" />
      {mitDialog && (
        <Dialog label="Ansicht-Dialog" onSchliessen={dialogSchliessen}>
          <button type="button">Im Dialog</button>
        </Dialog>
      )}
    </div>
  );
}

// The tab "Tafel" exists only while there is a tafel (3. 12.): put a stand-in there to reach the
// tab, then clear it, so a test starts on the tab without a tafel, as before.
async function zumReiter() {
  await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "STANDIN", titel: "Standin" }));
  await act(async () =>
    document.querySelector<HTMLButtonElement>('header.kopfzeile button[aria-label="Große Tafel (ganze Arbeitsfläche)"]')!.click(),
  );
  await act(async () => tafelReiter.leere());
}

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, bei: (e: { payload: BuehnenGesendet }) => void) => {
    if (name === "buehne") sende = (b) => bei({ payload: b });
    return () => {};
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string) => {
    if (befehl === "feedback_liste") return [];
    if (befehl === "gehirn_schritt_oeffnen") return springt;
    if (befehl === "buehne_heute") return heute;
    if (befehl === "buehne_zustand" && meldeHalt) return meldeHalt.then(() => null);
    if (befehl === "buehne_zustand" || befehl === "buehne_link_oeffnen" || befehl === "brett_wache" || befehl === "wb_protokoll") return null;
    if (befehl === "brett_lesen") {
      const text = (id: string, schritt: number) => ({ art: "text", id, text: id, schritt, wer: "tutor", x: 0, y: 4 * schritt });
      return { id: "01M75B3740M9S346Q3D25VT4F5", titel: "Brewster-Winkel", elemente: [text("a", 1), text("b", 2)], fremde: [], verbindungen: [], gemeldet: [], schritte: [{ nr: 1 }, { nr: 2 }] };
    }
    throw `unbekannter Befehl ${befehl}`;
  }),
}));
vi.mock("../ansichten/PdfFenster", () => ({
  PdfFenster: ({
    datei,
    seite,
    sprung,
    imFenster,
  }: {
    datei: string;
    seite: number;
    sprung?: { markiere?: { text?: string } };
    imFenster?: boolean | "links";
  }) => {
    expect(imFenster === true || imFenster === "links").toBe(true);
    return (
      <p data-testid="pdf" title={sprung?.markiere?.text} data-im-fenster={String(imFenster)}>
        {datei} S. {seite}
      </p>
    );
  },
}));
// Stands in for "Lernen" in the window: what its navigation asked for, and how often it mounted.
let lernenMounts = 0;
vi.mock("../lernen/Lernen", async (echt) => {
  const { useEffect } = await import("react");
  const { useNavigation } = await import("../layout/navigation");
  const { meldeStartseite } = await import("./zustand");
  return {
    ...(await echt<typeof import("../lernen/Lernen")>()),
    Lernen: () => {
      const { lernZiel } = useNavigation();
      useEffect(() => {
        lernenMounts++;
        // Like the real one: its start page is there only after loading.
        const t = setTimeout(() => meldeStartseite("L1"), 30);
        return () => {
          clearTimeout(t);
          meldeStartseite(null);
        };
      }, []);
      return (
        <>
          <p data-testid="lernen">{lernZiel ? `Wahl ${lernZiel.lektion}` : "Spieler"}</p>
          {/* Like the question to the tutor in the player's column. */}
          <input aria-label="Frage an den Tutor" data-entwurf="" />
        </>
      );
    },
  };
});
vi.mock("../update/UpdateHinweis", () => ({ default: () => null, UpdateKnopf: () => null }));
vi.mock("../feedback/FeedbackOverlay", () => ({ FeedbackOverlay: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Stands in for the hidden lesson player: it listens on the window like the real one.
const spielerTaste = vi.fn();

describe("Bühne", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  let feld: HTMLInputElement | null = null;

  beforeEach(async () => {
    localStorage.clear();
    // Folded by default; most tests here read the history.
    localStorage.setItem("lern.buehneVerlauf", "offen");
    sende = null;
    mounts = 0;
    lernenMounts = 0;
    springt = true;
    heute = [];
    meldeHalt = null;
    spielerTaste.mockClear();
    dialogSchliessen.mockClear();
    window.addEventListener("keydown", spielerTaste);
    vi.mocked(invoke).mockClear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    await aufbauen();
  });
  async function aufbauen() {
    root = createRoot(ziel);
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <Shell inhalt={(a) => <Inhalt a={a} />} start="tutor" />
        </VaultContext.Provider>,
      );
    });
  }
  afterEach(() => {
    feld?.remove();
    feld = null;
    notizWechsler.schliesse();
    window.removeEventListener("keydown", spielerTaste);
    act(() => root.unmount());
    ziel.remove();
  });

  /** A command while he did nothing for a while, or `beschaeftigt` right after a click. */
  async function befehl(b: BuehnenGesendet, beschaeftigt = false) {
    if (!beschaeftigt) merkeTun(Number.NEGATIVE_INFINITY);
    if (b.art === "lektion") await import("../lernen/Lernen");
    else if (b.art === "pdf") await import("../ansichten/PdfFenster");
    await act(async () => {
      sende!(b);
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  // Only what is visible: under the stage the view stays mounted but hidden.
  const ansicht = () =>
    ziel.querySelector<HTMLElement>(".buehne-inhalt")?.hidden ? undefined : ziel.querySelector("[data-testid=ansicht]")?.textContent;

  async function esc() {
    await act(async () => {
      ziel.querySelector(".buehne button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
  }

  const lernen = () => ziel.querySelector("[data-testid=lernen]")?.textContent;
  const hinweis = () => ziel.querySelector(".buehne-hinweis")?.textContent ?? null;
  async function zeigen() {
    await act(async () => {
      [...ziel.querySelectorAll<HTMLButtonElement>(".buehne-hinweis button")].find((b) => b.textContent?.startsWith("Zeigen"))!.click();
    });
  }
  async function klick() {
    await act(async () => {
      ziel.querySelector("textarea")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
  }
  const verlauf = () => [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-verlauf li button")];

  it("opens a lesson at its step in the tutor window", async () => {
    expect(ansicht()).toBe("tutor");
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: "s-ansatz" });
    expect(invoke).toHaveBeenCalledWith("gehirn_schritt_oeffnen", { lektion: "L1", schritt: "s-ansatz", t: expect.any(Number) });
    // The player reads the session that was just opened; the view under it is not loaded.
    expect(lernen()).toBe("Spieler");
    expect(ziel.querySelector("[data-testid=ansicht]")).toBeNull();
    expect(appZustand().ansicht).toBe("tutor");
    // Mounted once the lazy chunk resolved (and remounted on subsequent jumps below).
    expect(lernenMounts).toBeGreaterThanOrEqual(1);
    // Esc belongs to the player here, so the header promises no key.
    expect([...ziel.querySelectorAll(".tutor-fenster header button")].at(-1)?.textContent).toBe("Schließen");
    const vorher = lernenMounts;
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: "s-periode" });
    expect(lernenMounts).toBeGreaterThan(vorher);
  });

  it("shows a PDF in place of the view until it is closed", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("optik.pdf S. 12");
    expect(ziel.querySelector("[data-testid=pdf]")?.getAttribute("data-im-fenster")).toBe("true");
    expect(ansicht()).toBeUndefined();
    await esc();
    expect(ansicht()).toBe("tutor");
  });

  it("tells Hans' bar while the window is open, so the start card makes room (TESTWEG-4)", async () => {
    let offen: boolean | null = null;
    function Probe() {
      offen = useTutorFensterOffen();
      return null;
    }
    const probe = createRoot(document.createElement("div"));
    await act(async () => probe.render(<Probe />));
    expect(offen).toBe(false);
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(offen).toBe(true);
    await esc();
    expect(offen).toBe(false);
    act(() => probe.unmount());
  });

  it("hands the mark of a PDF command to the PDF window (BUEHNE-9)", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12, markiere: { text: "Brewster-Winkel" } });
    expect(ziel.querySelector("[data-testid=pdf]")?.getAttribute("title")).toBe("Brewster-Winkel");
  });

  it("keeps what was typed in the view under the stage, and its keys away from it", async () => {
    const feld = ziel.querySelector("textarea")!;
    feld.value = "x = A cos(ωt)";
    const vorher = mounts;
    const fenster = vi.fn();
    window.addEventListener("keydown", fenster);
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 3 });
    // Unsent text on screen: he comes first, the PDF waits for "Zeigen".
    expect(ziel.querySelector("[data-testid=pdf]")).toBeNull();
    await zeigen();
    expect(ziel.querySelector("[data-testid=pdf]")).not.toBeNull();
    await esc();
    window.removeEventListener("keydown", fenster);
    expect(fenster).not.toHaveBeenCalled();
    expect(ziel.querySelector("textarea")).toBe(feld);
    expect(feld.value).toBe("x = A cos(ωt)");
    expect(mounts).toBe(vorher);
  });

  it("keeps keys from the hidden view wherever the focus is, but lets the app's shortcuts through", async () => {
    const feld = ziel.querySelector("textarea")!;
    feld.focus();
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 3 });
    expect(document.activeElement).toBe(ziel.querySelector(".buehne"));
    // A click in the header or the tutor column leaves the focus on the body.
    (document.activeElement as HTMLElement).blur();
    const taste = (init: KeyboardEventInit) =>
      act(async () => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
      });
    await taste({ key: "h" });
    await taste({ key: "1" });
    expect(spielerTaste).not.toHaveBeenCalled();
    await taste({ key: "5", ctrlKey: true });
    expect(spielerTaste).toHaveBeenCalledTimes(1);
    expect(ansicht()).toBe("dateien");
  });

  it("closes on Esc from outside the stage and gives the focus back", async () => {
    const feld = ziel.querySelector("textarea")!;
    feld.focus();
    await befehl({ art: "link", url: "https://x.org", titel: "X" });
    (document.activeElement as HTMLElement).blur();
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(spielerTaste).not.toHaveBeenCalled();
    expect(ansicht()).toBe("tutor");
    expect(document.activeElement).toBe(feld);
  });

  it("opens a lesson through the choice of Lernen when no session was opened", async () => {
    springt = false;
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: "s-ansatz" });
    // "Lernen" takes the topic from the window's navigation and asks before it ends a running one.
    expect(lernen()).toBe("Wahl L1");
    expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
  });

  it("stays the tutor window and only swaps its content, with a history to bring it back", async () => {
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: "s-ansatz" });
    const fenster = ziel.querySelector(".tutor-fenster");
    expect(lernen()).toBe("Spieler");
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("optik.pdf S. 12");
    expect(lernen()).toBeUndefined();
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(ziel.querySelector("[data-testid=pdf]")).toBeNull();
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Gauß");
    // Title and buttons in one row, no "Tutor-Fenster" line above (UI-KLEIN V9).
    expect(ziel.querySelector(".tutor-fenster .applet-buehne-kopf > h2")).not.toBeNull();
    expect(ziel.querySelector(".tutor-fenster .etikett")).toBeNull();

    expect(ziel.querySelector(".tutor-fenster")).toBe(fenster);
    expect(ansicht()).toBeUndefined();
    expect(appZustand()).toMatchObject({ ansicht: "tutor", buehne: { art: "applet", key: "gauss" } });
    expect(verlauf().map((b) => b.textContent)).toEqual(["Federpendel", "optik.pdf, S. 12", "Gauß"]);
    expect(verlauf()[2].getAttribute("aria-current")).toBe("true");

    // A click brings the lesson back, without jumping to its step again (no session unasked).
    vi.mocked(invoke).mockClear();
    await act(async () => {
      verlauf()[0].click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(lernen()).toBe("Wahl L1");
    expect(invoke).not.toHaveBeenCalledWith("gehirn_schritt_oeffnen", expect.anything());
    expect(verlauf()).toHaveLength(3);
    expect(verlauf()[0].getAttribute("aria-current")).toBe("true");
    expect(appZustand().ansicht).toBe("tutor");

    // Alt+↓ walks the history; the keys do not reach anything else.
    const taste = new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true });
    await act(async () => {
      document.activeElement!.dispatchEvent(taste);
    });
    expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("optik.pdf S. 12");
    expect(spielerTaste).not.toHaveBeenCalled();
    expect(ziel.querySelector(".tutor-fenster")).toBe(fenster);
  });

  it("reports at once after every command, also when nothing changed", async () => {
    const meldungen = () => vi.mocked(invoke).mock.calls.filter(([b]) => b === "buehne_zustand").length;
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
    const vorher = meldungen();
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(meldungen()).toBe(vorher + 1);
  });

  it("starts the history with today's commands from the file", async () => {
    act(() => root.unmount());
    heute = [
      { art: "link", url: "https://x.org", titel: "Video von heute" },
      { art: "applet", key: "gauss", titel: "Gauß" },
    ];
    root = createRoot(ziel);
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <Shell inhalt={(a) => <Inhalt a={a} />} start="tutor" />
        </VaultContext.Provider>,
      );
    });
    // Closed until the tutor shows something; then the history holds the morning too.
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(verlauf().map((b) => b.textContent)).toEqual(["Video von heute", "Gauß", "optik.pdf, S. 12"]);
    expect(verlauf()[2].getAttribute("aria-current")).toBe("true");
    await act(async () => {
      verlauf()[1].click();
    });
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Gauß");
  });

  it("reports a lesson only once it shows, also the same one twice", async () => {
    const lektion: BuehnenBefehl = { art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null };
    await befehl(lektion);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    vi.mocked(invoke).mockClear();
    await befehl(lektion);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500));
    });
    const meldungen = vi
      .mocked(invoke)
      .mock.calls.filter(([b]) => b === "buehne_zustand")
      .map(([, a]) => (a as { zustand: ReturnType<typeof appZustand> }).zustand);
    // Never the empty window with a fresh `t`, which would read as "the lesson is gone".
    expect(meldungen.length).toBeGreaterThan(0);
    expect(meldungen.every((z) => z.lektion?.id === "L1")).toBe(true);
    expect(meldungen.at(-1)).toMatchObject({ ansicht: "tutor", lektion: { id: "L1" } });
  });

  it("waits while he is at work and shows only on his word", async () => {
    await klick();
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 }, true);
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(ansicht()).toBe("tutor");
    expect(hinweis()).toContain("Der Tutor will dir „optik.pdf, S. 12“ zeigen.");
    expect(appZustand()).toMatchObject({ ansicht: "tutor-seite", buehne_wartet: { befehl: { art: "pdf", datei: "optik.pdf" }, seit: expect.any(String) } });

    // Only the newest waits; the older one is in the history.
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" }, true);
    expect(hinweis()).toContain("„Gauß“");
    await zeigen();
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Gauß");
    expect(verlauf().map((b) => b.textContent)).toEqual(["optik.pdf, S. 12", "Gauß"]);
    expect(appZustand().buehne_wartet).toBeNull();
  });

  it("lets the note go on Esc and shows it on Alt+Z", async () => {
    await klick();
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" }, true);
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(spielerTaste).not.toHaveBeenCalled();

    await befehl({ art: "link", url: "https://x.org", titel: "Video" }, true);
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Video");
    expect(spielerTaste).not.toHaveBeenCalled();
  });

  it("does not let Esc in a text field discard the note", async () => {
    await klick();
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" }, true);
    expect(hinweis()).toContain("„Gauß“");
    const textarea = ziel.querySelector("textarea")!;
    textarea.focus();
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(hinweis()).toContain("„Gauß“");
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
  });

  it("does not discard the note when an earlier capture listener prevented default", async () => {
    const abfangen = (e: KeyboardEvent) => {
      if (e.key === "Escape") e.preventDefault();
    };
    window.addEventListener("keydown", abfangen, true);
    try {
      await befehl({ art: "applet", key: "gauss", titel: "Gauß" }, true);
      expect(hinweis()).toContain("„Gauß“");
      await act(async () => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(hinweis()).toContain("„Gauß“");
    } finally {
      window.removeEventListener("keydown", abfangen, true);
    }
  });

  it("keeps an unsent question in the lesson when the tutor wants to show something else", async () => {
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null });
    const frage = ziel.querySelector<HTMLInputElement>(".tutor-fenster input[data-entwurf]")!;
    frage.value = "Warum hängt ω nicht von A ab?";
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(hinweis()).toContain("„optik.pdf, S. 12“");
    // The player would unmount with the question: not even "Zeigen" does that.
    await zeigen();
    expect(hinweis()).toContain("Erst deinen Text abschicken oder löschen");
    expect(lernen()).toBe("Wahl L1");
    expect(ziel.querySelector(".tutor-fenster input[data-entwurf]")).toBe(frage);
    expect(frage.value).toBe("Warum hängt ω nicht von A ab?");
  });

  it("does not wait for text that was sent or saves itself", async () => {
    const feld = ziel.querySelector("textarea")!;
    feld.value = "x = A cos(ωt)";
    feld.setAttribute("data-gesendet", "");
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector("[data-testid=pdf]")).not.toBeNull();
  });

  it("does not wait for text hidden under the window, unless a lesson would drop it", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    const feld = ziel.querySelector("textarea")!;
    feld.value = "x = A cos(ωt)";
    // Under the window: not his work right now, and an applet leaves it mounted.
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Gauß");
    // A lesson would unmount it: that waits.
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null });
    expect(hinweis()).toContain("„Federpendel“");
    expect(lernen()).toBeUndefined();
    // Unless its owner keeps the draft anyway (the lesson player's answer).
    feld.setAttribute("data-bewahrt", "");
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null });
    expect(hinweis()).toBeNull();
    expect(lernen()).not.toBeUndefined();
  });

  it("lets a note in the window's header go on Esc, and the window stays", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    await klick();
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" }, true);
    expect(ziel.querySelector(".applet-buehne-kopf .buehne-hinweis")?.textContent).toContain("„Gauß“");
    await act(async () => {
      ziel.querySelector(".buehne")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("optik.pdf S. 12");
  });

  it("stops Shift+Esc when the window is open with a note in the header from reaching the hidden view", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    await klick();
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" }, true);
    expect(ziel.querySelector(".applet-buehne-kopf .buehne-hinweis")?.textContent).toContain("„Gauß“");
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(spielerTaste).not.toHaveBeenCalled();
  });

  it("never lets a switch drop unsent text", async () => {
    const feld = ziel.querySelector("textarea")!;
    feld.value = "x = A cos(ωt)";
    // A lesson would unmount the view with the text: not even "Zeigen" does it.
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null });
    expect(hinweis()).toContain("„Federpendel“");
    await zeigen();
    expect(hinweis()).toContain("Erst deinen Text abschicken oder löschen");
    expect(lernen()).toBeUndefined();
    expect(ziel.querySelector("textarea")).toBe(feld);

    // A PDF keeps the view mounted under the window, so it may come.
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    await zeigen();
    expect(ziel.querySelector("[data-testid=pdf]")).not.toBeNull();
    // Back to the lesson from the history: refused as well, the text stays.
    await act(async () => {
      verlauf()[0].click();
    });
    expect(ziel.querySelector(".tutor-fenster .fehler")?.textContent).toContain("Erst deinen Text abschicken");
    expect(ziel.querySelector("[data-testid=pdf]")).not.toBeNull();
    expect(ziel.querySelector("textarea")).toBe(feld);
    expect(feld.value).toBe("x = A cos(ωt)");
  });

  const meldungenSeit = () =>
    vi
      .mocked(invoke)
      .mock.calls.filter(([b]) => b === "buehne_zustand")
      .map(([, a]) => (a as { zustand: ReturnType<typeof appZustand> }).zustand);
  const warte = (ms: number) =>
    act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });

  it("reports anything but a lesson at once, also right after a lesson", async () => {
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null });
    vi.mocked(invoke).mockClear();
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    // Not held back by the lesson's wait for its player.
    expect(meldungenSeit().at(-1)).toMatchObject({ ansicht: "tutor", buehne: { art: "pdf" } });
  });

  it("does not let the answer to an older report settle a newer command", async () => {
    const lektion: BuehnenBefehl = { art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null };
    let los: () => void = () => {};
    meldeHalt = new Promise((r) => (los = r));
    await befehl(lektion);
    await warte(300);
    expect(meldungenSeit().some((z) => z.lektion?.id === "L1")).toBe(true);
    // The report with the lesson is on its way; the same lesson comes again meanwhile.
    vi.mocked(invoke).mockClear();
    await befehl(lektion);
    await act(async () => los());
    await warte(400);
    expect(meldungenSeit().some((z) => z.lektion?.id === "L1")).toBe(true);
  });

  it("gives Esc to the lesson player first and closes only on an unused one", async () => {
    ziel.querySelector("textarea")!.focus();
    await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: "s-ansatz" });
    const spieler = (e: KeyboardEvent) => e.key === "Escape" && e.preventDefault();
    window.addEventListener("keydown", spieler);
    const escImFenster = () =>
      act(async () => {
        ziel.querySelector(".buehne")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 0));
      });
    await escImFenster();
    window.removeEventListener("keydown", spieler);
    expect(spielerTaste).toHaveBeenCalledTimes(1);
    expect(lernen()).toBe("Spieler");
    await escImFenster();
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(ansicht()).toBe("tutor");
    expect(appZustand().ansicht).toBe("tutor-seite");
    // The view came back new, without the element that had the focus: the main area takes it.
    expect(document.activeElement).toBe(ziel.querySelector(".hauptbereich"));
  });

  it("asks before a link opens in the browser", async () => {
    await befehl({ art: "link", url: "https://youtu.be/x", titel: "Video zur Beugung" });
    expect(invoke).not.toHaveBeenCalledWith("buehne_link_oeffnen", expect.anything());
    const knopf = [...ziel.querySelectorAll("button")].find((b) => b.textContent === "Im Browser öffnen")!;
    await act(async () => {
      knopf.click();
    });
    expect(invoke).toHaveBeenCalledWith("buehne_link_oeffnen", { url: "https://youtu.be/x" });
    // The window stays; only the learner closes it.
    expect(ziel.querySelector(".tutor-fenster")?.textContent).toContain("Im Browser geöffnet.");
  });

  it("reports where the app is", async () => {
    expect(invoke).toHaveBeenCalledWith("buehne_zustand", {
      zustand: { ansicht: "tutor-seite", pdf: null, lektion: null, buehne: null, buehne_wartet: null, applet: null, split: false, links: null, brett: null, t: null },
    });
  });

  it("reports what the stage shows until it closes", async () => {
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(appZustand().buehne).toEqual({ art: "applet", key: "gauss", titel: "Gauß" });
    await esc();
    expect(appZustand().buehne).toBeNull();
    await befehl({ art: "link", url: "https://x.org", titel: "X" });
    expect(appZustand().buehne).toEqual({ art: "link", url: "https://x.org", titel: "X" });
  });

  it("shows a tafel in the tutor window and reports it (BUEHNE-6)", async () => {
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
    const fenster = ziel.querySelector(".tutor-fenster");
    const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" } as const;
    await befehl(tafel);
    expect(ziel.querySelector(".tutor-fenster")).toBe(fenster);
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Beugung am Gitter");
    expect(invoke).toHaveBeenCalledWith("tafel_quelle", { id: tafel.tafel });
    expect(verlauf().map((b) => b.textContent)).toEqual(["Gauß", "Beugung am Gitter"]);
    expect(appZustand()).toMatchObject({ ansicht: "tutor", buehne: tafel });
    await esc();
    expect(appZustand().buehne).toBeNull();
  });

  it("sends a board to the page Tutor, not into the window (0.6, A1)", async () => {
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", ctrlKey: true, bubbles: true })));
    expect(ziel.querySelector(".shell")?.getAttribute("data-ansicht")).toBe("dateien");
    const brett = { art: "brett", brett: "01M75B3740M9S346Q3D25VT4F5", titel: "Brewster-Winkel" } as const;
    await befehl(brett);
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(ziel.querySelector(".shell")?.getAttribute("data-ansicht")).toBe("tutor");
    expect(tutorBrett.zustand()).toEqual(brett);
    tutorBrett.setze(null);
  });

  it("closes a window over the page Tutor when a board comes (0.6, A1)", async () => {
    expect(ziel.querySelector(".shell")?.getAttribute("data-ansicht")).toBe("tutor");
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 42 });
    expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
    const brett = { art: "brett", brett: "01M75B3740M9S346Q3D25VT4F5", titel: "Brewster-Winkel" } as const;
    await befehl(brett);
    // Otherwise the window stays over the board and the core resends it on every brett_lege.
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(tutorBrett.zustand()).toEqual(brett);
    // The views are mocked here; with no window over it the page reports its board (TutorSeite.test).
    expect(appZustand().buehne).toBeNull();
    tutorBrett.setze(null);
  });

  it("opens a PDF in the sidebar of the page Tutor, not in a window over the whiteboard (0.6, A8)", async () => {
    // The views are mocked here: the sidebar says itself that it is on screen (TutorSeite.test).
    pdfLeiste.melde(true);
    await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
    await befehl({ art: "pdf", datei: "T3/Skriptum.pdf", seite: 42, markiere: { text: "Gauß" } });
    expect(ziel.querySelector("[data-testid=pdf]")).toBeNull();
    // A window left over the page would hide the sidebar.
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: "T3/Skriptum.pdf", seite: 42, markiere: { text: "Gauß" } } });
    expect(invoke).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_pdf_seite", seite: 42, wer: "tutor", quelle: "T3/Skriptum.pdf" } });
    pdfLeiste.leere();
  });

  it("opens a PDF in an exercise as a whiteboard column and falls back to the sidebar on false (NO9c)", async () => {
    const alt = vi.mocked(invoke).getMockImplementation();
    let spalteOk = true;
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      if (befehl === "tutor_lektion_stand") return { plan: "P1", ablauf: "uebung", schritte: [{ titel: "Aufgabe 1", stand: "aktuell" }], fertig: false };
      if (befehl === "uebung_skriptum_spalte") return spalteOk;
      return alt ? alt(befehl, args as never) : null;
    });
    pdfLeiste.melde(true);
    tutorBrett.setze({ art: "brett", brett: "B-UEB", titel: "Blatt 1" });
    try {
      await plan.lies("B-UEB");
      await befehl({ art: "pdf", datei: "T3/Skriptum.pdf", seite: 12, markiere: { text: "Gauß" } });
      expect(invoke).toHaveBeenCalledWith("uebung_skriptum_spalte", { brett: "B-UEB", quelle: "T3/Skriptum.pdf", seite: 12, markiere: "Gauß" });
      expect(pdfLeiste.zustand().offen).toBe(false);

      spalteOk = false;
      await befehl({ art: "pdf", datei: "T3/Skriptum.pdf", seite: 14 });
      expect(invoke).toHaveBeenCalledWith("uebung_skriptum_spalte", { brett: "B-UEB", quelle: "T3/Skriptum.pdf", seite: 14, markiere: null });
      expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: "T3/Skriptum.pdf", seite: 14 } });
    } finally {
      if (alt) vi.mocked(invoke).mockImplementation(alt);
      plan.leere();
      tutorBrett.setze(null);
      pdfLeiste.leere();
    }
  });

  it("opens a PDF in the sidebar right after a click, without waiting behind istBeschaeftigt", async () => {
    pdfLeiste.melde(true);
    await klick();
    await befehl({ art: "pdf", datei: "T3/Elektrostatik.pdf", seite: 42 }, true);
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: "T3/Elektrostatik.pdf", seite: 42 } });
    expect(appZustand().buehne_wartet).toBeNull();
    pdfLeiste.leere();
  });

  it("lets a tafel wait while he is at work, as a note with Zeigen (BUEHNE-6)", async () => {
    await klick();
    const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" } as const;
    await befehl(tafel, true);
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(hinweis()).toContain("Der Tutor will dir „Beugung am Gitter“ zeigen.");
    expect(appZustand()).toMatchObject({ ansicht: "tutor-seite", buehne_wartet: { befehl: tafel } });
    await zeigen();
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Beugung am Gitter");
    expect(appZustand()).toMatchObject({ ansicht: "tutor", buehne: tafel, buehne_wartet: null });
  });

  it("shows a tafel that replaces the tafel he looks at without asking, newest first", async () => {
    const eins = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Aufgabe, Stand 1" } as const;
    const zwei = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1B", titel: "Aufgabe, Stand 2" } as const;
    await befehl(eins);
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Aufgabe, Stand 1");
    await klick();
    await befehl(zwei, true);
    expect(hinweis()).toBeNull();
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Aufgabe, Stand 2");
    expect(appZustand().buehne_wartet).toBeNull();
  });

  it("a click or a key inside a shown tafel or PDF does not make him busy", async () => {
    const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" } as const;
    await befehl(tafel);
    const flaeche = ziel.querySelector(".applet-buehne-flaeche")!;
    expect(flaeche.hasAttribute("data-ruhig")).toBe(true);
    merkeTun(Number.NEGATIVE_INFINITY);
    await act(async () => {
      flaeche.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      flaeche.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(istBeschaeftigt()).toBe(false);
    // A click elsewhere still does.
    await klick();
    expect(istBeschaeftigt()).toBe(true);
  });

  describe("the tab Tafel (0.8.11, B3)", () => {
    const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" } as const;
    const reiter = () => ziel.querySelector<HTMLButtonElement>('header.kopfzeile button[aria-label="Große Tafel (ganze Arbeitsfläche)"]')!;
    // The tab exists only while there is a tafel (3. 12.): put a stand-in there to reach it, then clear it
    // so the test starts on the tab without a tafel, as before.
    const zurTafel = () => zumReiter();

    it("shows a new tafel there at once, even right after a click", async () => {
      await zurTafel();
      expect(ansicht()).toBe("tafel");
      // He works on the tab: before, every tafel waited behind „Zeigen“ (Vorrang, RUHE_MS).
      await klick();
      await befehl(tafel, true);
      expect(hinweis()).toBeNull();
      expect(ziel.querySelector(".tutor-fenster")).toBeNull();
      expect(ansicht()).toBe("tafel");
      expect(tafelReiter.stand()).toMatchObject({ tafeln: [tafel], pos: null });
      expect(reiter().hasAttribute("data-neu")).toBe(false);
      expect(appZustand()).toMatchObject({ ansicht: "tafel", buehne_wartet: null });
      // Still in the history of the window.
      await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
      expect(verlauf().map((b) => b.textContent)).toEqual(["Beugung am Gitter", "Gauß"]);
    });

    // 0.8.12 L7: since B3 the tafel replaced the PDF here (split false). L9 (#1109): the pair stands
    // side by side whatever the switch says, so "Nebeneinander" would only change his stored choice.
    it("puts a tafel beside an open PDF: PDF left, tafel right, without the switch", async () => {
      await zurTafel();
      await befehl({ art: "pdf", datei: "optik.pdf", seite: 3 });
      expect(appZustand().split).toBe(false);
      await befehl(tafel, true);
      expect(ziel.querySelector(".buehne-links [data-testid=pdf]")?.textContent).toBe("optik.pdf S. 3");
      expect(ziel.querySelector(".buehne:not(.buehne-links) h2")?.textContent).toBe("Beugung am Gitter");
      expect(ziel.querySelector(".geteilt")).not.toBeNull();
      expect(hinweis()).toBeNull();
      expect(appZustand()).toMatchObject({ split: true, buehne: tafel, links: { buehne: { art: "pdf", datei: "optik.pdf" } } });
      const schalter = () => [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-fenster header button")].find((b) => b.textContent === "Nebeneinander");
      expect(schalter()).toBeUndefined();
      // Derived from the two sides, not from the stored choice (0.8.12, L7, S1).
      expect(localStorage.getItem("lern.buehneGeteilt")).toBeNull();
      expect(tafelReiter.stand().tafeln).toEqual([tafel]);
    });

    it("still closes any other window over the tab when a tafel comes", async () => {
      await zurTafel();
      await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
      expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
      await befehl(tafel, true);
      expect(ziel.querySelector(".tutor-fenster")).toBeNull();
      expect(ansicht()).toBe("tafel");
    });

    it("keeps the rule elsewhere, marks the tab with a dot, and drops the note there", async () => {
      await klick();
      await befehl(tafel, true);
      // The app does not jump to the tab.
      expect(ziel.querySelector(".shell")?.getAttribute("data-ansicht")).toBe("tutor");
      expect(hinweis()).toContain("„Beugung am Gitter“");
      expect(reiter().hasAttribute("data-neu")).toBe(true);
      await zurTafel();
      expect(reiter().hasAttribute("data-neu")).toBe(false);
      expect(hinweis()).toBeNull();
      expect(appZustand().buehne_wartet).toBeNull();
    });

    it("has today's earlier tafeln after a restart", async () => {
      heute = [tafel];
      await act(async () => root.unmount());
      await aufbauen();
      expect(tafelReiter.stand().tafeln).toEqual([tafel]);
    });
  });

  it("leaves the stage open when Esc closes a dialog above it (quick switcher)", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("optik.pdf S. 12");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, bubbles: true }));
    });
    expect(ziel.querySelector("[data-testid=wechsler]")).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(ziel.querySelector("[data-testid=wechsler]")).toBeNull();
    expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("optik.pdf S. 12");
    expect(ansicht()).toBeUndefined();
  });

  it("stops Alt+letter from an outside text field before reaching the hidden player", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    feld = document.createElement("input");
    document.body.appendChild(feld);
    feld.focus();

    await act(async () => {
      feld!.dispatchEvent(new KeyboardEvent("keydown", { key: "w", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(spielerTaste).not.toHaveBeenCalled();
  });

  it("lets global Alt+D, Alt+K, and Alt+G pass through while the stage is open (FB3460)", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    feld = document.createElement("input");
    document.body.appendChild(feld);
    feld.focus();

    const gesehen: string[] = [];
    const lauscher = (e: KeyboardEvent) => {
      if (e.altKey) gesehen.push(e.key.toLowerCase());
    };
    window.addEventListener("keydown", lauscher, true);
    try {
      for (const taste of ["d", "k", "g"]) {
        await act(async () => {
          feld!.dispatchEvent(new KeyboardEvent("keydown", { key: taste, altKey: true, bubbles: true, cancelable: true }));
        });
      }
      expect(gesehen).toEqual(["d", "k", "g"]);
    } finally {
      window.removeEventListener("keydown", lauscher, true);
    }
  });

  it("lets Enter in an outside text field reach the element", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    feld = document.createElement("input");
    document.body.appendChild(feld);
    feld.focus();
    const feldTaste = vi.fn();
    feld.addEventListener("keydown", feldTaste);

    await act(async () => {
      feld!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(feldTaste).toHaveBeenCalledTimes(1);
    expect(feldTaste.mock.calls[0][0].key).toBe("Enter");
    expect(feldTaste.mock.calls[0][0].defaultPrevented).toBe(false);
  });

  it("protects the hidden view even when it contains an open dialog", async () => {
    await act(async () => {
      zeigeDialogInAnsicht?.(true);
    });
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 12 });
    expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("optik.pdf S. 12");

    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    expect(spielerTaste).not.toHaveBeenCalled();

    let tabEreignis: KeyboardEvent;
    await act(async () => {
      tabEreignis = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      document.body.dispatchEvent(tabEreignis);
    });
    expect(tabEreignis!.defaultPrevented).toBe(false);

    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(dialogSchliessen).not.toHaveBeenCalled();
    expect(ansicht()).toBe("tutor");
  });

  it("shows what he opened himself from the Dateien at once, even right after his click", async () => {
    const wechsel = (key: string) =>
      act(async () => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true }));
      });
    await wechsel("5");
    expect(ansicht()).toBe("dateien");
    await klick();
    zeigeImTutor({ art: "link", url: "https://skript.org", titel: "Skript" });
    await wechsel("2");
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Skript");
    expect(hinweis()).toBeNull();
    // Handed over once: the next switch brings nothing along.
    await esc();
    await wechsel("9");
    await wechsel("2");
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
  });

  it("stands beside the view on its switch, which is kept, and leaves the view its keys", async () => {
    const vorher = mounts;
    // An applet: a tafel alone takes the whole area (0.6.4).
    await befehl({ art: "applet", key: "ellipse", titel: "Ellipse" });
    expect(ansicht()).toBeUndefined();
    const schalter = () => [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-fenster header button")].find((b) => b.textContent === "Nebeneinander")!;
    expect(schalter().getAttribute("aria-pressed")).toBe("false");
    await act(async () => schalter().click());
    expect(localStorage.getItem("lern.buehneGeteilt")).toBe("an");
    expect(schalter().getAttribute("aria-pressed")).toBe("true");
    expect(ansicht()).toBe("tutor");
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Ellipse");
    expect(appZustand()).toMatchObject({ ansicht: "tutor", buehne: { art: "applet" }, split: true });
    // The view under the window comes into sight as it was, not mounted again.
    expect(mounts).toBe(vorher);

    // Keys in the view reach it; Esc there does not close the window.
    const feld = ziel.querySelector("textarea")!;
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }));
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(spielerTaste).toHaveBeenCalledTimes(2);
    expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
    // Another view comes in beside the window, which keeps what it shows.
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "5", ctrlKey: true, bubbles: true }));
    });
    expect(ansicht()).toBe("dateien");
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("Ellipse");

    // Off again: over the view as before.
    await act(async () => schalter().click());
    expect(localStorage.getItem("lern.buehneGeteilt")).toBe("aus");
    expect(ansicht()).toBeUndefined();
    expect(appZustand().split).toBe(false);
  });

  it("closes an open Nebeneinander PDF panel when switching views away from Tutor (#1896)", async () => {
    await befehl({ art: "pdf", datei: "optik.pdf", seite: 4 });
    const schalter = [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-fenster header button")].find(
      (b) => b.textContent === "Nebeneinander",
    )!;
    await act(async () => schalter.click());
    expect(ziel.querySelector(".tutor-fenster h2")?.textContent).toBe("optik.pdf, S. 4");
    expect(appZustand().split).toBe(true);

    // Switch to Gehirn (Ctrl+3): the Nebeneinander PDF must close instead of sticking over Gehirn.
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "3", ctrlKey: true, bubbles: true }));
    });
    expect(ansicht()).toBe("gehirn");
    expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    expect(appZustand().split).toBe(false);
  });

  describe("two sides (BUEHNE-10)", () => {
    // happy-dom lays nothing out, so the rule itself is held: without it the Tutor page's whiteboard
    // (position: absolute; inset: 0) spans the whole main area and covers the window on the right
    // (0.7, Z6-T, measured in Chromium with the app's CSS).
    it("keeps an absolutely placed view on its own side", () => {
      const lies = (datei: string) => readFileSync(path.join(__dirname, datei), "utf8");
      expect(lies("buehne.css")).toMatch(/\.geteilt > \.buehne-inhalt:not\(\[hidden\]\) \{\s*position: relative;/);
      expect(lies("../tutor/tutor-seite.css")).toMatch(/\.tutor-whiteboard \{\s*position: absolute;/);
    });

    // Same reason: the floating bar of Hans would cover a slider at the bottom of a tafel.
    it("ends the window above the floating bar", () => {
      const css = readFileSync(path.join(__dirname, "buehne.css"), "utf8");
      expect(css).toMatch(/\.shell:has\(\.tutor-whiteboard\) \.tutor-fenster \{\s*padding-bottom: calc\(var\(--leiste-unten, 0rem\) \+ var\(--s4\)\);/);
    });

    const schalter = () => [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-fenster header button")].find((b) => b.textContent === "Nebeneinander")!;
    const seite = (links: boolean) => ziel.querySelector<HTMLElement>(links ? ".buehne-links" : ".buehne:not(.buehne-links)");
    const titel = (links: boolean) => seite(links)?.querySelector("h2")?.textContent;
    const liste = () => [...ziel.querySelectorAll(".tutor-verlauf li")].map((li) => li.textContent);
    async function geteiltAufbauen() {
      localStorage.setItem("lern.buehneGeteilt", "an");
      await act(async () => root.unmount());
      await aufbauen();
    }
    async function taste(el: Element, init: KeyboardEventInit) {
      await act(async () => {
        el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
      });
    }

    it("shows a PDF on the left and a tafel on the right at once, and reports both", async () => {
      // A tafel alone has no switch (it fills the area), so the split is on from the start.
      await geteiltAufbauen();
      await befehl({ art: "tafel", tafel: "T1", titel: "Ellipse" });
      await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
      const pdf = seite(true)?.querySelector("[data-testid=pdf]");
      expect(pdf?.textContent).toBe("blatt.pdf S. 2");
      expect(pdf?.getAttribute("data-im-fenster")).toBe("links");
      expect(titel(false)).toBe("Ellipse");
      // The left side takes the place of the view, which stays mounted.
      expect(ansicht()).toBeUndefined();
      expect(appZustand()).toMatchObject({
        ansicht: "tutor",
        buehne: { art: "tafel", titel: "Ellipse" },
        split: true,
        links: { buehne: { art: "pdf", datei: "blatt.pdf", seite: 2 }, buehne_wartet: null },
      });
      expect(appZustand().buehne).not.toHaveProperty("spalte");

      // The right side changes, the left stays; one history marks the side of each entry, and
      // the same entry twice in a row is one line.
      await befehl({ art: "applet", key: "gauss", titel: "Gauß", spalte: "rechts" });
      await befehl({ art: "applet", key: "gauss", titel: "Gauß", spalte: "rechts" });
      expect(titel(false)).toBe("Gauß");
      expect(titel(true)).toBe("blatt.pdf, S. 2");
      expect(ziel.querySelectorAll(".tutor-verlauf")).toHaveLength(1);
      expect(liste()).toEqual(["REllipse", "Lblatt.pdf, S. 2", "RGauß"]);
      // A click brings an entry back on its own side.
      await act(async () => [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-verlauf li button")][0].click());
      expect(titel(false)).toBe("Ellipse");
      expect(titel(true)).toBe("blatt.pdf, S. 2");
      await act(async () => [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-verlauf li button")][2].click());
      await taste(seite(false)!, { key: "ArrowUp", altKey: true });
      expect(titel(false)).toBe("Ellipse");
      expect(titel(true)).toBe("blatt.pdf, S. 2");

      // Esc on the left closes only it, and the tafel takes the whole area again (0.6.4).
      await taste(seite(true)!.querySelector("button")!, { key: "Escape" });
      expect(seite(true)).toBeNull();
      expect(ansicht()).toBeUndefined();
      expect(titel(false)).toBe("Ellipse");
      expect(appZustand().links).toBeNull();
    });

    // 0.6.4: a tafel from an outside tutor (lern-mcp) was reported as shown but lay under the whiteboard.
    describe("a tafel over the whiteboard (0.6.4)", () => {
      const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" } as const;
      beforeEach(async () => {
        // Wide window: the split is on, as on his screen.
        localStorage.setItem("lern.buehneGeteilt", "an");
        pdfLeiste.melde(true);
        await act(async () => root.unmount());
        await aufbauen();
      });
      afterEach(() => pdfLeiste.leere());

      it("takes the whole area when it comes alone", async () => {
        await befehl(tafel);
        expect(titel(false)).toBe("Beugung am Gitter");
        expect(ziel.querySelector(".geteilt")).toBeNull();
        expect(ansicht()).toBeUndefined();
        expect(appZustand()).toMatchObject({ ansicht: "tutor", buehne: tafel });
        expect(schalter()).toBeUndefined();
      });

      it("stands right of a PDF for the left side, not behind the PDF sidebar of the whiteboard", async () => {
        await befehl(tafel);
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
        expect(seite(true)?.querySelector("[data-testid=pdf]")?.textContent).toBe("blatt.pdf S. 2");
        expect(titel(false)).toBe("Beugung am Gitter");
        expect(pdfLeiste.zustand().offen).toBe(false);
        expect(ziel.querySelector(".geteilt")).not.toBeNull();
        // Esc on the left leaves the tafel, which takes the whole area again.
        await taste(seite(true)!.querySelector("button")!, { key: "Escape" });
        expect(titel(false)).toBe("Beugung am Gitter");
        expect(ansicht()).toBeUndefined();
        // A PDF without a side goes left of the tafel too: the sidebar would lie under it (0.8.12, L7).
        await befehl({ art: "pdf", datei: "skript.pdf", seite: 5 });
        expect(seite(true)?.querySelector("[data-testid=pdf]")?.textContent).toBe("skript.pdf S. 5");
        expect(titel(false)).toBe("Beugung am Gitter");
        expect(pdfLeiste.zustand().offen).toBe(false);
        // Without a tafel on screen it still goes to the sidebar of the whiteboard.
        await taste(seite(false)!.querySelector("button")!, { key: "Escape" });
        await taste(seite(true)!.querySelector("button")!, { key: "Escape" });
        await befehl({ art: "pdf", datei: "skript.pdf", seite: 6 });
        expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: "skript.pdf" } });
      });

      it("leaves no button on the whiteboard: the way back is the tab Tafel (0.8.11, B3)", async () => {
        await befehl(tafel);
        // Active large tafel marks the header tab Tafel (AT1669) instead of staying on Tutor.
        expect(ziel.querySelector('header.kopfzeile [aria-current="page"]')?.getAttribute("aria-label")).toBe("Große Tafel (ganze Arbeitsfläche)");
        // A click on "Tutor" in the header: back to the whiteboard, the tafel goes and Tutor is active again.
        await act(async () => ziel.querySelector<HTMLButtonElement>('header.kopfzeile button[aria-label="Tutor"]')!.click());
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(ansicht()).toBe("tutor");
        expect(ziel.querySelector('header.kopfzeile [aria-current="page"]')?.getAttribute("aria-label")).toBe("Tutor");
        expect(ziel.querySelector(".buehne-zurueck")).toBeNull();
        expect(tafelReiter.stand().tafeln).toEqual([tafel]);
      });

      it("switches header to Tafel on open, restores previous tab on Esc, and closes both via header minus (AT1669)", async () => {
        const aktuellerOrt = () => ziel.querySelector('header.kopfzeile [aria-current="page"]')?.getAttribute("aria-label");
        expect(aktuellerOrt()).toBe("Tutor");

        await befehl(tafel);
        expect(aktuellerOrt()).toBe("Große Tafel (ganze Arbeitsfläche)");
        expect(ziel.querySelector('header.kopfzeile button[aria-label="Große Tafel (ganze Arbeitsfläche)"]')?.hasAttribute("data-neu")).toBe(false);
        expect(ziel.querySelector('[data-testid="hans-leiste"]')).not.toBeNull();

        await esc();
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(aktuellerOrt()).toBe("Tutor");

        // Re-opening a tafel and closing it with the header close button clears both stage and tab.
        await befehl(tafel);
        expect(aktuellerOrt()).toBe("Große Tafel (ganze Arbeitsfläche)");
        await act(async () => ziel.querySelector<HTMLButtonElement>('header.kopfzeile button[aria-label="Große Tafel schließen"]')!.click());
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(aktuellerOrt()).toBe("Tutor");
        expect(ziel.querySelector('header.kopfzeile button[aria-label="Große Tafel (ganze Arbeitsfläche)"]')).toBeNull();
      });
    });

    it("closes a lesson over the tab Tafel when a tafel comes, even with the split on (0.8.11, B3)", async () => {
      await geteiltAufbauen();
      await zumReiter();
      await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null });
      expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
      // The lesson fills the window, the tab is not beside it: the tafel must not stay hidden.
      await befehl({ art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" }, true);
      expect(ziel.querySelector(".tutor-fenster")).toBeNull();
      expect(ansicht()).toBe("tafel");
      expect(appZustand()).toMatchObject({ ansicht: "tafel", buehne: null, buehne_wartet: null });
    });

    it("swaps an old tafel right of a PDF over the tab Tafel for a new one, the PDF stays (0.8.12, L7)", async () => {
      await geteiltAufbauen();
      await zumReiter();
      await befehl({ art: "tafel", tafel: "T1", titel: "Ellipse" });
      await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
      await befehl({ art: "applet", key: "gauss", titel: "Gauß", spalte: "rechts" });
      // He brings the old tafel back on the right, beside the PDF.
      await act(async () => verlauf().find((b) => b.textContent?.includes("Ellipse"))!.click());
      expect(titel(false)).toBe("Ellipse");
      expect(titel(true)).toBe("blatt.pdf, S. 2");
      await befehl({ art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" }, true);
      expect(titel(false)).toBe("Beugung am Gitter");
      expect(titel(true)).toBe("blatt.pdf, S. 2");
      expect(hinweis()).toBeNull();
      expect(appZustand()).toMatchObject({ split: true, buehne: { art: "tafel", titel: "Beugung am Gitter" } });
    });

    describe("PDF links, tafel right in any order (0.8.12, L7)", () => {
      const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Beugung am Gitter" } as const;
      const zurTafel = () => zumReiter();
      const paar = () => {
        expect(seite(true)?.querySelector("[data-testid=pdf]")?.textContent).toBe("blatt.pdf S. 2");
        expect(titel(false)).toBe("Beugung am Gitter");
        expect(appZustand()).toMatchObject({ split: true, buehne: tafel, links: { buehne: { art: "pdf", datei: "blatt.pdf" } } });
      };

      it("M1: tafel first, then the PDF, on the tab, with the switch off", async () => {
        await zurTafel();
        await befehl({ ...tafel, spalte: "rechts" });
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
        paar();
      });

      it("M1: tafel first, then the PDF, on the view Tutor, with the switch off", async () => {
        await befehl({ ...tafel, spalte: "rechts" });
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
        paar();
      });

      it("M2: the tab shows a tafel, a PDF without a side comes: never tafel left, PDF right", async () => {
        await geteiltAufbauen();
        await zurTafel();
        await befehl(tafel);
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2 });
        paar();
      });

      it("S1: keeps his stored choice „aus“ while the pair stands side by side", async () => {
        localStorage.setItem("lern.buehneGeteilt", "aus");
        await act(async () => root.unmount());
        await aufbauen();
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2 });
        await befehl(tafel);
        paar();
        expect(localStorage.getItem("lern.buehneGeteilt")).toBe("aus");
        // An applet afterwards still covers the view, as his choice says.
        await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
        expect(appZustand().split).toBe(false);
        expect(localStorage.getItem("lern.buehneGeteilt")).toBe("aus");
      });

      it("S2: a PDF he cannot see does not keep a tafel off the tab", async () => {
        await geteiltAufbauen();
        await zurTafel();
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
        await befehl({ art: "applet", key: "gauss", titel: "Gauß", spalte: "rechts" });
        // Switched off: the applet covers the tab, the PDF on the left is out of sight.
        await act(async () => schalter().click());
        expect(seite(true)).toBeNull();
        await befehl(tafel, true);
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(ansicht()).toBe("tafel");
        expect(localStorage.getItem("lern.buehneGeteilt")).toBe("aus");
      });

      it("a new PDF without a side replaces the PDF on the left, the tafel stays right", async () => {
        await befehl({ art: "pdf", datei: "alt.pdf", seite: 1 });
        await befehl(tafel);
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2 });
        paar();
      });

      it("closing the tafel leaves the PDF in the one window when the switch is off", async () => {
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2 });
        await befehl(tafel);
        await act(async () => [...seite(false)!.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Schließen"))!.click());
        expect(seite(true)).toBeNull();
        expect(seite(false)?.querySelector("[data-testid=pdf]")?.textContent).toBe("blatt.pdf S. 2");
        expect(appZustand().split).toBe(false);
      });
    });

    it("puts a tafel beside a PDF the switch left in the one window, on any view (0.8.12, L7)", async () => {
      await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2 });
      expect(appZustand().split).toBe(false);
      await befehl({ art: "tafel", tafel: "T1", titel: "Ellipse" });
      expect(titel(true)).toBe("blatt.pdf, S. 2");
      expect(titel(false)).toBe("Ellipse");
      expect(appZustand()).toMatchObject({ ansicht: "tutor", split: true });
      // The PDF now belongs to the left side, in the history too.
      expect(liste()).toEqual(["Lblatt.pdf, S. 2", "REllipse"]);
    });

    it("folds the history by default and keeps the choice", async () => {
      localStorage.removeItem("lern.buehneVerlauf");
      await act(async () => root.unmount());
      await aufbauen();
      await befehl({ art: "tafel", tafel: "T1", titel: "Ellipse" });
      const knopf = () => [...ziel.querySelectorAll<HTMLButtonElement>(".tutor-fenster header button")].find((b) => b.textContent === "Verlauf")!;
      expect(ziel.querySelector(".tutor-verlauf")).toBeNull();
      expect(knopf().getAttribute("aria-expanded")).toBe("false");
      await act(async () => knopf().click());
      expect(ziel.querySelector(".tutor-verlauf")).not.toBeNull();
      expect(localStorage.getItem("lern.buehneVerlauf")).toBe("offen");
      await act(async () => knopf().click());
      expect(ziel.querySelector(".tutor-verlauf")).toBeNull();
      expect(localStorage.getItem("lern.buehneVerlauf")).toBe("zu");
    });

    it("has a handle between the sides only beside the view", async () => {
      await befehl({ art: "applet", key: "ellipse", titel: "Ellipse" });
      expect(ziel.querySelector(".buehne-ziehgriff")).toBeNull();
      await act(async () => schalter().click());
      const griff = ziel.querySelector<HTMLElement>(".buehne-ziehgriff")!;
      expect(griff.getAttribute("role")).toBe("separator");
      await taste(griff, { key: "ArrowLeft" });
      expect(griff.getAttribute("aria-valuenow")).toBe("52");
      expect(localStorage.getItem("lern.buehneRechtsBreite")).toBe("52");
      // The view keeps the focus on the handle; the key did not reach the view.
      expect(ansicht()).toBe("tutor");
    });

    it("puts a command for the left side into the one window when the switch is off", async () => {
      await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
      expect(seite(true)).toBeNull();
      expect(seite(false)?.querySelector("[data-testid=pdf]")?.textContent).toBe("blatt.pdf S. 2");
      expect(appZustand()).toMatchObject({ buehne: { art: "pdf" }, split: false, links: null });

      // Turned on and off again, a left side alone moves into the window instead of vanishing.
      await act(async () => schalter().click());
      await befehl({ art: "tafel", tafel: "T1", titel: "Ellipse", spalte: "links" });
      expect(titel(true)).toBe("Ellipse");
      await taste(seite(false)!.querySelector("button")!, { key: "Escape" });
      expect(seite(false)).toBeNull();
      expect(titel(true)).toBe("Ellipse");
      await act(async () => schalter().click());
      expect(seite(true)).toBeNull();
      expect(titel(false)).toBe("Ellipse");
    });

    it("lets the newest of each side wait while he is at work, and shows both on his word", async () => {
      // A tafel alone has no switch (it fills the area), so the split is on from the start.
      await geteiltAufbauen();
      await befehl({ art: "tafel", tafel: "T1", titel: "Ellipse" });
      await klick();
      await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" }, true);
      await befehl({ art: "applet", key: "gauss", titel: "Gauß" }, true);
      expect(hinweis()).toContain("Der Tutor will dir „blatt.pdf, S. 2“ und „Gauß“ zeigen.");
      expect(seite(true)).toBeNull();
      expect(titel(false)).toBe("Ellipse");
      expect(appZustand()).toMatchObject({
        buehne_wartet: { befehl: { art: "applet", key: "gauss" } },
        links: { buehne: null, buehne_wartet: { befehl: { art: "pdf", datei: "blatt.pdf" } } },
      });
      await zeigen();
      expect(hinweis()).toBeNull();
      expect(titel(true)).toBe("blatt.pdf, S. 2");
      expect(titel(false)).toBe("Gauß");
      expect(appZustand()).toMatchObject({ buehne_wartet: null, links: { buehne_wartet: null } });
    });

    it("never puts a lesson on the left, nor the left beside a lesson", async () => {
      // A tafel alone has no switch (it fills the area), so the split is on from the start.
      await geteiltAufbauen();
      await befehl({ art: "tafel", tafel: "T1", titel: "Ellipse" });
      await befehl({ art: "lektion", lektion: "L1", titel: "Optik", thema: null, schritt: null, spalte: "links" });
      expect(seite(true)).toBeNull();
      expect(titel(false)).toBe("Optik");
      await befehl({ art: "pdf", datei: "blatt.pdf", seite: 2, spalte: "links" });
      expect(seite(true)).toBeNull();
      expect(titel(false)).toBe("blatt.pdf, S. 2");
    });

    it("keeps active lesson/exercise board intact on tutor tafel/scratch-brett commands and avoids duplicate PDF overlays (#1894)", async () => {
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "tutor_lektion_stand") return { plan: "P-UEB", ablauf: "uebung", fertig: false, schritte: [] };
        return alt ? alt(cmd, args as never) : null;
      });
      await plan.lies("B-UEB-AKTIV");
      tutorBrett.setze({ art: "brett", brett: "B-UEB-AKTIV", titel: "Elektrodynamik" }, { ablauf: "uebung" });
      try {
        // Open side-by-side PDF first
        await befehl({ art: "pdf", datei: "skript.pdf", seite: 10 });
        await act(async () => schalter().click());
        expect(ansicht()).toBe("tutor");
        expect(ziel.querySelectorAll("[data-testid=pdf]")).toHaveLength(1);

        // Tutor calls zeige_tafel -> routes to tafelReiter for inline Tafel, NEVER covers board or duplicates PDF
        await befehl({ art: "tafel", tafel: "T-DIPOL", titel: "Dipol-Skizze" });
        expect(tafelReiter.stand().tafeln.at(-1)).toMatchObject({ tafel: "T-DIPOL", titel: "Dipol-Skizze" });
        expect(ansicht()).toBe("tutor");
        expect(ziel.querySelectorAll("[data-testid=pdf]")).toHaveLength(1);
        expect(ziel.querySelector(".buehne-links")).toBeNull();
        expect(tutorBrett.zustand()?.brett).toBe("B-UEB-AKTIV");

        // Tutor emits a scratch whiteboard command -> MUST NOT hijack active exercise board
        await befehl({ art: "brett", brett: "B-SKIZZE-FREI", titel: "Skizze" });
        expect(tutorBrett.zustand()?.brett).toBe("B-UEB-AKTIV");
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        plan.leere();
        tutorBrett.setze(null);
      }
    });

    it("closes a Nebeneinander PDF on Escape outside text fields (#1898)", async () => {
      await befehl({ art: "pdf", datei: "skript.pdf", seite: 12 });
      await act(async () => schalter().click());
      expect(ansicht()).toBe("tutor");
      expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("skript.pdf S. 12");

      // Escape inside a textarea does not close the side-by-side PDF
      const feld = ziel.querySelector("textarea")!;
      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(ziel.querySelector("[data-testid=pdf]")).not.toBeNull();

      // Escape on document.body (outside text inputs) closes the Nebeneinander PDF panel
      await act(async () => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(ziel.querySelector("[data-testid=pdf]")).toBeNull();
      expect(ziel.querySelector(".tutor-fenster")).toBeNull();
    });

    it("routes tutor zeige_pdf into PdfLeiste during exercise, and during a lesson remembers it without auto-opening a closed sidebar (#1953, #2023)", async () => {
      pdfLeiste.melde(true);
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "tutor_lektion_stand") {
          const b = (args as { brett?: string } | undefined)?.brett;
          if (b === "B-UEB-1953") return { plan: "P-1", ablauf: "uebung", fertig: false, schritte: [] };
          if (b === "B-LEK-1953") return { plan: "P-2", ablauf: "lektion", fertig: false, schritte: [] };
        }
        return alt ? alt(cmd, args as never) : null;
      });
      try {
        await plan.lies("B-UEB-1953");
        await plan.lies("B-LEK-1953");
        tutorBrett.setze({ art: "brett", brett: "B-UEB-1953", titel: "Quantenmechanik" }, { ablauf: "uebung" });
        await befehl({ art: "pdf", datei: "qm-skript.pdf", seite: 14, markiere: { text: "Schrödinger" } });
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(pdfLeiste.zustand()).toMatchObject({
          offen: true,
          pdf: { datei: "qm-skript.pdf", seite: 14, markiere: { text: "Schrödinger" } },
        });

        // During a structured lesson, never auto-open a closed PDF sidebar (even with spalte: "links"); remember it for on-demand opening (#2023).
        pdfLeiste.schliesse();
        tutorBrett.setze({ art: "brett", brett: "B-LEK-1953", titel: "Potentialtopf" }, { ablauf: "lektion" });
        await befehl({ art: "pdf", datei: "qm-skript.pdf", seite: 21, spalte: "links" });
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(pdfLeiste.zustand()).toMatchObject({
          offen: false,
          pdf: { datei: "qm-skript.pdf", seite: 21 },
        });

        // Once the user opens the PDF on demand, subsequent zeige_pdf follows to the new page.
        pdfLeiste.oeffne();
        await befehl({ art: "pdf", datei: "qm-skript.pdf", seite: 22 });
        expect(pdfLeiste.zustand()).toMatchObject({
          offen: true,
          pdf: { datei: "qm-skript.pdf", seite: 22 },
        });
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        plan.leere();
        pdfLeiste.schliesse();
        pdfLeiste.melde(false);
        tutorBrett.setze(null);
      }
    });

    it("prevents and closes the legacy Nebeneinander PDF panel when a fresh lesson starts before TutorSeite mounts (#2204)", async () => {
      pdfLeiste.leere();
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "tutor_lektion_stand") {
          const brett = (args as { brett?: string } | undefined)?.brett;
          if (brett === "B-LEK-2204A" || brett === "B-LEK-2204A2" || brett === "B-LEK-2204C") {
            return { plan: `P-${brett}`, ablauf: "lektion", fertig: false, schritte: [] };
          }
          return null;
        }
        return alt ? alt(cmd, args as never) : null;
      });
      try {
        await plan.lies("B-LEK-2204A");
        await plan.lies("B-LEK-2204A2");
        await plan.lies("B-LEK-2204C");
        // Turn on Nebeneinander (geteiltRef.current === true), then switch to Dateien where TutorSeite/PdfLeiste is unmounted.
        await befehl({ art: "pdf", datei: "alt.pdf", seite: 1 });
        await act(async () => schalter().click());
        await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", ctrlKey: true, bubbles: true })));
        expect(ansicht()).toBe("dateien");
        expect(pdfLeiste.da()).toBe(false);

        // Case A: zeige_pdf arrives while geteilt === true and PdfLeiste is unmounted, then a lesson board arrives;
        // brett must close the Nebeneinander panel even with geteilt === true and remember the PDF.
        await befehl({ art: "pdf", datei: "Optik/Skript.pdf", seite: 5 });
        expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
        await befehl({ art: "brett", brett: "B-LEK-2204A", titel: "Optik" });
        expect(ansicht()).toBe("tutor");
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(pdfLeiste.zustand()).toMatchObject({ offen: false, pdf: { datei: "Optik/Skript.pdf", seite: 5 } });

        // Case A2: already on tutor with geteilt === true and PdfLeiste unmounted, zeige_pdf followed by a lesson board
        // must also close the Nebeneinander panel instead of leaving it open.
        tutorBrett.setze(null);
        await befehl({ art: "pdf", datei: "Optik/Skript2.pdf", seite: 6 });
        expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
        await befehl({ art: "brett", brett: "B-LEK-2204A2", titel: "Optik 2" });
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(pdfLeiste.zustand()).toMatchObject({ offen: false, pdf: { datei: "Optik/Skript2.pdf", seite: 6 } });

        // Counter-case: a free board (no lesson active) must leave the Nebeneinander PDF panel open.
        tutorBrett.setze(null);
        await befehl({ art: "pdf", datei: "Frei/Skript.pdf", seite: 3 });
        expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
        await befehl({ art: "brett", brett: "B-FREI-2204", titel: "Freies Brett" });
        expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();

        // Case B: zeige_pdf arrives after tutorBrett.setze(..., { ablauf: "lektion" }) while PdfLeiste is still unmounted;
        // must never open the legacy stage panel and instead remember the page for on-demand opening.
        tutorBrett.setze({ art: "brett", brett: "B-LEK-2204B", titel: "Wellen" }, { ablauf: "lektion" });
        await befehl({ art: "pdf", datei: "Optik/Wellen.pdf", seite: 9 });
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(pdfLeiste.zustand()).toMatchObject({ offen: false, pdf: { datei: "Optik/Wellen.pdf", seite: 9 } });

        // Case C: a legacy Nebeneinander PDF panel is open and a lesson activates -> closes immediately.
        tutorBrett.setze(null);
        await befehl({ art: "pdf", datei: "Optik/Spalt.pdf", seite: 12 });
        expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
        await act(async () => {
          tutorBrett.setze({ art: "brett", brett: "B-LEK-2204C", titel: "Spalt" }, { ablauf: "lektion" });
        });
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(pdfLeiste.zustand()).toMatchObject({ offen: false, pdf: { datei: "Optik/Spalt.pdf", seite: 12 } });
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        plan.leere();
        pdfLeiste.leere();
        tutorBrett.setze(null);
      }
    });

    it("unblocks new tutor whiteboards and stage PDFs once a lesson or exercise is finished", async () => {
      pdfLeiste.leere();
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "tutor_lektion_stand") {
          const brett = (args as { brett?: string } | undefined)?.brett;
          if (brett === "B-LEK-FERTIG") {
            return { plan: "P-LEK-F", ablauf: "lektion", fertig: true, schritte: [{ titel: "S1", stand: "erledigt" }] };
          }
          if (brett === "B-UEB-FERTIG") {
            return { plan: "P-UEB-F", ablauf: "uebung", fertig: true, schritte: [{ titel: "A1", stand: "erledigt" }] };
          }
          return null;
        }
        return alt ? alt(cmd, args as never) : null;
      });
      try {
        await plan.lies("B-LEK-FERTIG");
        await plan.lies("B-UEB-FERTIG");

        // Finished lesson with stale tutorBrett meta: stage PDF must open normally (not blocked by istLektionAktiv).
        tutorBrett.setze({ art: "brett", brett: "B-LEK-FERTIG", titel: "Optik" }, { ablauf: "lektion" });
        await befehl({ art: "pdf", datei: "Optik/Skript.pdf", seite: 7 });
        expect(ziel.querySelector(".tutor-fenster")).not.toBeNull();
        expect(ziel.querySelector("[data-testid=pdf]")?.textContent).toBe("Optik/Skript.pdf S. 7");

        // Finished lesson with mounted PdfLeiste: PDF opens in sidebar instead of being silently suppressed.
        pdfLeiste.melde(true);
        await befehl({ art: "pdf", datei: "Optik/Skript.pdf", seite: 8 });
        expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: "Optik/Skript.pdf", seite: 8 } });
        pdfLeiste.leere();

        // Finished lesson: a new tutor whiteboard must open instead of being hijacked/blocked.
        await befehl({ art: "brett", brett: "B-NEU-1", titel: "Neue Skizze" });
        expect(tutorBrett.zustand()?.brett).toBe("B-NEU-1");

        // Finished exercise: a new tutor whiteboard must also open.
        tutorBrett.setze({ art: "brett", brett: "B-UEB-FERTIG", titel: "Blatt 2" }, { ablauf: "uebung" });
        await befehl({ art: "brett", brett: "B-NEU-2", titel: "Nächste Aufgabe" });
        expect(tutorBrett.zustand()?.brett).toBe("B-NEU-2");
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        plan.leere();
        pdfLeiste.leere();
        tutorBrett.setze(null);
      }
    });

    it("keeps position refs in sync when a live command arrives right after heute()", async () => {
      act(() => root.unmount());
      let gibHeute!: (h: BuehnenGesendet[]) => void;
      const api: BuehnenApi = {
        bei: async (cb) => {
          sende = cb;
          return () => {};
        },
        melde: async () => {},
        heute: () => new Promise((r) => (gibHeute = r)),
        linkOeffnen: async () => {},
      };
      root = createRoot(ziel);
      await act(async () =>
        root.render(
          <Buehne ansicht="tutor" api={api}>
            <Inhalt a="tutor" />
          </Buehne>,
        ),
      );
      await act(async () => {
        sende!({ art: "pdf", datei: "a.pdf", seite: 1 });
      });
      await act(async () => {
        gibHeute([{ art: "applet", key: "alt", titel: "Alt" }]);
        await Promise.resolve();
        sende!({ art: "tafel", tafel: "T1", titel: "Neu" });
      });
      expect(ziel.querySelector(".buehne-links [data-testid=pdf]")?.textContent).toBe("a.pdf S. 1");
      expect(ziel.querySelector(".buehne:not(.buehne-links) h2")?.textContent).toBe("Neu");
    });

    describe("tafel updates in splitscreen without Zeigen click (BUEHNE-SPLIT)", () => {
      it("shows a tafel update directly when the same side is already open in splitscreen", async () => {
        await geteiltAufbauen();
        await befehl({ art: "applet", key: "gauss", titel: "Gauß" });
        expect(ansicht()).toBe("tutor");
        expect(titel(false)).toBe("Gauß");

        await klick();
        await befehl({ art: "tafel", tafel: "T-SPLIT-1", titel: "Herleitung Schritt 1" }, true);
        expect(hinweis()).toBeNull();
        expect(titel(false)).toBe("Herleitung Schritt 1");
        expect(appZustand().buehne_wartet).toBeNull();

        // Further tafel update beside a left PDF also applies directly without Zeigen.
        await befehl({ art: "pdf", datei: "blatt.pdf", seite: 4, spalte: "links" });
        await klick();
        await befehl({ art: "tafel", tafel: "T-SPLIT-2", titel: "Herleitung Schritt 2" }, true);
        expect(hinweis()).toBeNull();
        expect(titel(false)).toBe("Herleitung Schritt 2");
        expect(titel(true)).toBe("blatt.pdf, S. 4");
      });

      it("shows a tafel directly beside an open PDF on the same side even right after a click", async () => {
        await befehl({ art: "pdf", datei: "skript.pdf", seite: 7 });
        await klick();
        await befehl({ art: "tafel", tafel: "T-PDF-1", titel: "Skizze zu S. 7" }, true);
        expect(hinweis()).toBeNull();
        expect(titel(true)).toBe("skript.pdf, S. 7");
        expect(titel(false)).toBe("Skizze zu S. 7");
        expect(appZustand().buehne_wartet).toBeNull();
      });

      it("keeps the Zeigen banner when the target side is closed (other side open or stage closed)", async () => {
        await geteiltAufbauen();
        // Stage closed -> waits behind Zeigen while busy.
        await klick();
        await befehl({ art: "tafel", tafel: "T-ZU", titel: "Geschlossen" }, true);
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(hinweis()).toContain("Der Tutor will dir „Geschlossen“ zeigen.");

        // Open right side, leave left side closed -> tafel for left side still waits.
        await zeigen();
        expect(titel(false)).toBe("Geschlossen");
        expect(seite(true)).toBeNull();
        await klick();
        await befehl({ art: "tafel", tafel: "T-LINKS", titel: "Nur links", spalte: "links" }, true);
        expect(seite(true)).toBeNull();
        expect(hinweis()).toContain("„Nur links“");

        // Close right side after opening left -> tafel for closed right side still waits.
        await zeigen();
        expect(titel(true)).toBe("Nur links");
        await taste(seite(false)!.querySelector("button")!, { key: "Escape" });
        expect(seite(false)).toBeNull();
        await klick();
        await befehl({ art: "tafel", tafel: "T-RECHTS", titel: "Nur rechts" }, true);
        expect(seite(false)).toBeNull();
        expect(hinweis()).toContain("„Nur rechts“");
      });

      it("keeps the Zeigen banner and preserves focus when typing in textarea, input, or contenteditable outside the stage", async () => {
        await geteiltAufbauen();
        await befehl({ art: "tafel", tafel: "T-1", titel: "Stand 1" });

        // 1. textarea outside stage
        const textarea = ziel.querySelector("textarea")!;
        textarea.focus();
        await befehl({ art: "tafel", tafel: "T-2", titel: "Stand 2" });
        expect(hinweis()).toContain("„Stand 2“");
        expect(titel(false)).toBe("Stand 1");
        expect(document.activeElement).toBe(textarea);

        // 2. text input outside stage
        feld = document.createElement("input");
        feld.type = "text";
        document.body.appendChild(feld);
        feld.focus();
        await befehl({ art: "tafel", tafel: "T-3", titel: "Stand 3" }, true);
        expect(hinweis()).toContain("„Stand 3“");
        expect(titel(false)).toBe("Stand 1");
        expect(document.activeElement).toBe(feld);

        // 3. contenteditable outside stage
        const editierbar = document.createElement("div");
        editierbar.setAttribute("contenteditable", "true");
        editierbar.tabIndex = 0;
        document.body.appendChild(editierbar);
        try {
          editierbar.focus();
          await befehl({ art: "tafel", tafel: "T-4", titel: "Stand 4" });
          expect(hinweis()).toContain("„Stand 4“");
          expect(titel(false)).toBe("Stand 1");
          expect(document.activeElement).toBe(editierbar);

          // Explicit Zeigen applies the waiting tafel.
          await zeigen();
          expect(hinweis()).toBeNull();
          expect(titel(false)).toBe("Stand 4");
        } finally {
          editierbar.remove();
        }
      });

      it("applies a tafel update directly when focus is in an input inside the stage", async () => {
        await geteiltAufbauen();
        await befehl({ art: "tafel", tafel: "T-IN-1", titel: "Innen 1" });
        const innen = document.createElement("input");
        innen.type = "text";
        seite(false)!.appendChild(innen);
        innen.focus();
        expect(document.activeElement).toBe(innen);

        await klick();
        await befehl({ art: "tafel", tafel: "T-IN-2", titel: "Innen 2" }, true);
        expect(hinweis()).toBeNull();
        expect(titel(false)).toBe("Innen 2");
        expect(appZustand().buehne_wartet).toBeNull();
      });

      it("still waits behind Zeigen when a lesson is active on the stage and the learner is busy", async () => {
        await befehl({ art: "lektion", lektion: "L1", titel: "Federpendel", thema: "T1", schritt: null });
        await klick();
        await befehl({ art: "tafel", tafel: "T-LEK", titel: "Tafel über Lektion" }, true);
        expect(hinweis()).toContain("„Tafel über Lektion“");
        expect(lernen()).not.toBeUndefined();
      });
    });

    it("routes zeige_tafel in dateien exclusively to inline HansKachelBuehne without stage overlay/banner or Brewster demo leak (BF-T22)", async () => {
      hansKachelBus.zuruecksetzen();
      tafelReiter.leere();
      let resolveTafel!: (v: unknown) => void;
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
        const args = rawArgs as { id?: string } | undefined;
        if (cmd === "tafel_quelle" && args?.id === "T-QM") {
          return new Promise((r) => {
            resolveTafel = r;
          });
        }
        return alt ? alt(cmd, rawArgs as never) : null;
      });
      try {
        await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", ctrlKey: true, bubbles: true })));
        expect(ziel.querySelector(".shell")?.getAttribute("data-ansicht")).toBe("dateien");

        await befehl({ art: "tafel", tafel: "T-QM", titel: "Hamilton" });

        // No duplicate floating stage overlay or Zeigen banner in dateien.
        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(hinweis()).toBeNull();
        // While tafel_quelle is still pending: inline Tafel is open with "Hamilton", never Brewster/Snellius.
        const kachel = ziel.querySelector('[data-testid="hans-kachel-buehne"]');
        expect(kachel).not.toBeNull();
        expect(kachel?.querySelector(".hans-kachel-titel")?.textContent).toBe("Hamilton");
        expect(kachel?.textContent).not.toContain("Brewster");
        expect(kachel?.textContent).not.toContain("Snellius");

        await act(async () => {
          resolveTafel({
            tafel: { id: "T-QM", titel: "Hamilton", geruest: 1 },
            html: "<p>H psi = E psi</p>",
            skript: null,
            daten: null,
          });
          await Promise.resolve();
          await Promise.resolve();
        });

        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(hinweis()).toBeNull();
        expect(ziel.querySelector('[data-testid="hans-kachel-buehne"] .hans-kachel-titel')?.textContent).toBe("Hamilton");
        expect(ziel.querySelector('[data-testid="hans-kachel-buehne"]')?.textContent).not.toContain("Brewster");
        expect(ziel.querySelector('[data-testid="hans-kachel-buehne"]')?.textContent).not.toContain("Snellius");
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        hansKachelBus.zuruecksetzen();
        tafelReiter.leere();
      }
    });

    it("opens inline HansKachelBuehne on a free whiteboard (planOrt === null) without a second stage overlay (BF-T22)", async () => {
      hansKachelBus.zuruecksetzen();
      tafelReiter.leere();
      plan.leere();
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
        const args = rawArgs as { id?: string } | undefined;
        if (cmd === "tafel_quelle" && args?.id === "T-QM") {
          return {
            tafel: { id: "T-QM", titel: "Hamilton", geruest: 1 },
            html: "<p>H psi = E psi</p>",
            skript: null,
            daten: null,
          };
        }
        return alt ? alt(cmd, rawArgs as never) : null;
      });
      try {
        await act(async () => {
          tutorBrett.setze({ art: "brett", brett: "B-FREI-QM", titel: "Freies Whiteboard" });
        });
        expect(ansicht()).toBe("tutor");
        expect(planOrt.stand()).toBeNull();

        await befehl({ art: "tafel", tafel: "T-QM", titel: "Hamilton" });

        expect(ziel.querySelector(".tutor-fenster")).toBeNull();
        expect(hinweis()).toBeNull();
        const kachel = ziel.querySelector('[data-testid="hans-kachel-buehne"]');
        expect(kachel).not.toBeNull();
        expect(kachel?.querySelector(".hans-kachel-titel")?.textContent).toBe("Hamilton");
        expect(kachel?.textContent).not.toContain("Brewster");
        expect(kachel?.textContent).not.toContain("Snellius");
        expect(hansKachelBus.standFuer("tutor").kacheln.some((k) => k.id === "T-QM")).toBe(true);
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        tutorBrett.setze(null);
        hansKachelBus.zuruecksetzen();
        tafelReiter.leere();
      }
    });
  });
});

describe("buehne-hinweis beside open right-docked tutor (AT0870-BUEHNE, #2863)", () => {
  const buehneCss = readFileSync(path.join(__dirname, "buehne.css"), "utf8");
  const feedbackCss = readFileSync(path.join(__dirname, "../feedback/feedback.css"), "utf8");
  const layoutCss = readFileSync(path.join(__dirname, "../layout/layout.css"), "utf8");
  const reiterLinksCss = readFileSync(path.join(__dirname, "../layout/reiter-links.css"), "utf8");

  function berechnePx(ausdruck: string, vw: number): number {
    if (!ausdruck.trim()) throw new Error("empty CSS value");
    const code = ausdruck
      .replace(/100vw/g, `${vw}px`)
      .replace(/(\d+(?:\.\d+)?)vw/g, (_, n) => `${(Number(n) / 100) * vw}`)
      .replace(/(\d+(?:\.\d+)?)rem/g, (_, n) => `${Number(n) * 16}`)
      .replace(/\bmin\(/g, "Math.min(")
      .replace(/\bmax\(/g, "Math.max(")
      .replace(/\bclamp\(([^,]+),([^,]+),([^)]+)\)/g, "Math.min(Math.max($1, $2), $3)")
      .replace(/\bcalc\(/g, "(")
      .replace(/px/g, "");
    try {
      return Function(`"use strict"; return (${code})`)();
    } catch (err) {
      throw new Error(`berechnePx failed for "${ausdruck}" -> "${code}": ${String(err)}`);
    }
  }

  function messeHinweis(opts: { vw: number; vh?: number; html: string; hansSpalte?: number; reiterBreite?: number; imKopf?: boolean }) {
    const win = new Window({ innerWidth: opts.vw, innerHeight: opts.vh ?? 720 });
    const doc = win.document;
    const style = doc.createElement("style");
    style.textContent = `
      :root {
        --s2: 8px; --s3: 12px; --s4: 16px; --s8: 32px;
        --knopf-h: 36px; --z-schwebend: 50; --sheet: #fff; --rule: #ccc;
        --ink: #000; --r-sm: 4px;
        ${opts.hansSpalte !== undefined ? `--hans-spalte: ${opts.hansSpalte}px;` : ""}
        ${opts.reiterBreite !== undefined ? `--reiter-breite: ${opts.reiterBreite}px;` : ""}
      }
      ${layoutCss}
      ${reiterLinksCss}
      ${feedbackCss}
      ${buehneCss}
    `;
    doc.head.appendChild(style);
    const hinweisHtml = '<div class="buehne-hinweis klein" role="status"><span>Hinweis</span></div>';
    doc.body.innerHTML = opts.imKopf
      ? `${opts.html}<header class="applet-buehne-kopf">${hinweisHtml}</header>`
      : `${opts.html}${hinweisHtml}`;
    const el = doc.querySelector(".buehne-hinweis")!;
    const cs = win.getComputedStyle(el);
    if (opts.imKopf) {
      return { position: cs.position, maxWidthRaw: cs.maxWidth, right: 0, maxWidth: 0, left: 0, rechteKante: 0 };
    }
    const right = berechnePx(cs.right, opts.vw);
    const maxWidth = berechnePx(cs.maxWidth, opts.vw);
    return { position: cs.position, maxWidthRaw: cs.maxWidth, right, maxWidth, left: opts.vw - right - maxWidth, rechteKante: opts.vw - right };
  }

  it("shifts .buehne-hinweis left of an open right-docked tutor and clear of the open left rail", () => {
    const offen =
      '<div class="shell"><nav class="reiter-links"><div class="reiter-unten"><button type="button">Bau</button><button type="button">Einstellungen</button><button type="button">Feedback</button></div></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';
    const offenReiterZu =
      '<div class="shell"><nav class="reiter-links reiter-zu"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';
    const offenOhneReiter =
      '<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';

    // 1920x1080: rail 172px, tutor 440px
    const r1920 = messeHinweis({ vw: 1920, vh: 1080, html: offen, hansSpalte: 440 });
    expect(r1920.rechteKante).toBeLessThanOrEqual(1920 - 440 - 16);
    expect(r1920.left).toBeGreaterThanOrEqual(172 + 16);

    // 1280x720: rail 172px, default tutor clamp(400px, 32vw, 440px) = 409.6px
    const r1280Default = messeHinweis({ vw: 1280, vh: 720, html: offen });
    expect(r1280Default.rechteKante).toBeLessThanOrEqual(1280 - 409.6 - 16 + 0.1);
    expect(r1280Default.left).toBeGreaterThanOrEqual(172 + 16);

    // 1280x720: rail 172px, wide dragged tutor 600px (must clear .reiter-unten)
    const r1280Breit = messeHinweis({ vw: 1280, vh: 720, html: offen, hansSpalte: 600 });
    expect(r1280Breit.rechteKante).toBeLessThanOrEqual(1280 - 600 - 16);
    expect(r1280Breit.left).toBeGreaterThanOrEqual(172 + 16);

    // 1024x720: rail 172px, default 400px and wide dragged 614px
    const r1024 = messeHinweis({ vw: 1024, vh: 720, html: offen });
    expect(r1024.rechteKante).toBeLessThanOrEqual(1024 - 400 - 16);
    expect(r1024.left).toBeGreaterThanOrEqual(172 + 16);
    const r1024Breit = messeHinweis({ vw: 1024, vh: 720, html: offen, hansSpalte: 614 });
    expect(r1024Breit.rechteKante).toBeLessThanOrEqual(1024 - 614 - 16);
    expect(r1024Breit.left).toBeGreaterThanOrEqual(172 + 16);

    // 1024x720: widened left rail (240px) keeps clear of the dragged rail edge
    const r1024Leiste = messeHinweis({ vw: 1024, vh: 720, html: offen, reiterBreite: 240 });
    expect(r1024Leiste.rechteKante).toBeLessThanOrEqual(1024 - 400 - 16);
    expect(r1024Leiste.left).toBeGreaterThanOrEqual(240 + 16);

    // 800x720: rail open (152px), tutor capped at 35vw = 280px
    const r800 = messeHinweis({ vw: 800, vh: 720, html: offen, hansSpalte: 410 });
    expect(r800.rechteKante).toBeLessThanOrEqual(800 - 280 - 16);
    expect(r800.left).toBeGreaterThanOrEqual(152 + 16);

    // 800x720: rail closed or absent caps tutor at 38vw = 304px, left stays at viewport edge
    const r800ReiterZu = messeHinweis({ vw: 800, vh: 720, html: offenReiterZu, hansSpalte: 410 });
    expect(r800ReiterZu.rechteKante).toBeLessThanOrEqual(800 - 304 - 16);
    expect(r800ReiterZu.left).toBeGreaterThanOrEqual(16);

    const r800Ohne = messeHinweis({ vw: 800, vh: 720, html: offenOhneReiter, hansSpalte: 410 });
    expect(r800Ohne.rechteKante).toBeLessThanOrEqual(800 - 304 - 16);
    expect(r800Ohne.left).toBeGreaterThanOrEqual(16);
  });

  it("keeps the default right edge when the tutor is collapsed, docked left, in focus mode, or on the day view", () => {
    const faelle = [
      '<div class="shell"><main class="hauptbereich"></main></div>',
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite hans-spalte-zu"></div></div>',
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite hans-links"></div></div>',
      '<div class="shell fokus"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>',
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"><div class="tag-seite"></div></main><div class="hans-unten hans-seite"></div></div>',
      '<div class="shell"><main class="hauptbereich"></main><div class="hans-unten"></div></div>',
    ];
    for (const vw of [1280, 1024, 800]) {
      for (const html of faelle) {
        expect(messeHinweis({ vw, html, hansSpalte: 410 }).right).toBe(16);
      }
    }
    const ohneReiterSchmal =
      '<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';
    expect(messeHinweis({ vw: 700, html: ohneReiterSchmal, hansSpalte: 280 }).right).toBe(16);
  });

  it("keeps .buehne-hinweis in the flow inside the window header even when the tutor column is open", () => {
    const offen =
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';
    const r = messeHinweis({ vw: 1280, html: offen, hansSpalte: 410, imKopf: true });
    expect(r.position).toBe("static");
    expect(r.maxWidthRaw).toBe("none");
  });

  it("keeps clear of both .vorschlaege-panel, open left rail and open right-docked tutor without overflowing", () => {
    const html =
      '<div class="vorschlaege-panel"></div><div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';
    const r1920 = messeHinweis({ vw: 1920, vh: 1080, html, hansSpalte: 440 });
    expect(r1920.rechteKante).toBeLessThanOrEqual(1920 - 440 - 16);
    expect(r1920.left).toBeGreaterThanOrEqual(172 + 16);

    const r800 = messeHinweis({ vw: 800, vh: 720, html, hansSpalte: 410 });
    expect(r800.rechteKante).toBeLessThanOrEqual(800 - 280 - 16);
    expect(r800.left).toBeGreaterThanOrEqual(152 + 16);
    expect(r800.maxWidth).toBeGreaterThanOrEqual(200);
  });

  it("reuses --feedback-tutor-breite instead of duplicating tutor column width rules", () => {
    expect(buehneCss).toContain("--feedback-tutor-breite");
    expect(buehneCss).not.toContain("--buehne-tutor-breite");
  });

  it("never uses nested :has() selectors in buehne.css (CSS Selectors Level 4)", () => {
    const ohneKommentare = buehneCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(ohneKommentare).not.toMatch(/:has\([^)]*:has\(/);
  });
});
