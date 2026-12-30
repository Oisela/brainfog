// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "../design/Dialog";
import { ansichtStand } from "../layout/ansichtStand";
import { Shell } from "../layout/Shell";
import { useLernt } from "./lernt";
import { PausenUhr } from "./PausenUhr";
import { TimerKnopf } from "./TimerKnopf";

const befehle = vi.hoisted(() => ({
  pomodoroLesen: vi.fn(async () => ({ an: true, arbeit_min: 25, pause_min: 5 })),
  lernpauseMerken: vi.fn(async () => {}),
}));

vi.mock("../einstellungen/befehle", async (original) => ({
  ...(await original<typeof import("../einstellungen/befehle")>()),
  ...befehle,
}));

const erfolg = vi.hoisted(() => vi.fn<(seitMs: number) => Promise<{
  allein: number;
  gesamt: number;
  satz: string | null;
}>>());
vi.mock("./erfolg", () => ({ pausenErfolg: erfolg }));

const MIN = 60_000;

let root: Root;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  vi.useFakeTimers();
  erfolg.mockReset().mockResolvedValue({ allein: 3, gesamt: 5, satz: "Den Anfang hast du allein gefunden." });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(async () => {
  await act(async () => root.unmount());
  wurzel.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  befehle.pomodoroLesen.mockImplementation(async () => ({ an: true, arbeit_min: 25, pause_min: 5 }));
  befehle.lernpauseMerken.mockClear();
});

/** A place of learning with a text field, like the thinking field of a lesson. */
function Lernort({ aktiv = true }: { aktiv?: boolean }) {
  useLernt(aktiv);
  return <input data-testid="denkfeld" />;
}

/** Time passes with the learner still at it: a sign of life each minute. */
async function vergeht(ms: number) {
  for (let t = 0; t < ms; t += MIN) {
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
      await vi.advanceTimersByTimeAsync(Math.min(MIN, ms - t));
    });
  }
}

const flaeche = () => document.querySelector<HTMLElement>('[data-testid="pause-flaeche"]');

function taste(key: string, ziel: EventTarget = document.activeElement ?? window) {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => {
    ziel.dispatchEvent(e);
  });
  return e;
}

describe("PausenUhr", () => {
  async function zeige(inhalt = <Lernort />, gesperrt = false) {
    await act(async () =>
      root.render(
        <>
          {inhalt}
          <PausenUhr gesperrt={gesperrt} />
        </>,
      ),
    );
  }

  it("shows nothing during work and darkens the screen when it is over", async () => {
    await zeige();
    await vergeht(24 * MIN);
    expect(flaeche()).toBeNull();
    await vergeht(MIN + 2000);
    expect(flaeche()!.textContent).toContain("Pause · noch");
    expect(flaeche()!.textContent).toContain("Den Anfang hast du allein gefunden.");
    expect(flaeche()!.textContent).toContain("3 allein heute");
    expect(flaeche()!.querySelector('[data-testid="pause-baum"]')).not.toBeNull();
    expect(erfolg).toHaveBeenCalledTimes(1);
    await vergeht(2000);
    expect(erfolg).toHaveBeenCalledTimes(1);
    expect(flaeche()!.getAttribute("role")).toBe("dialog");
  });

  it("grows the tree across the break and drops the fruit near the end", async () => {
    erfolg.mockResolvedValue({ allein: 0, gesamt: 0, satz: null });
    await zeige();
    await vergeht(25 * MIN + 2000);
    expect(flaeche()!.textContent).toContain("0 allein heute");
    expect(flaeche()!.querySelector('[data-testid="pause-baum"]')?.getAttribute("data-gefallen")).toBe("nein");
    // Near the end of the 5-minute break, the ripe fruit has detached and landed.
    await act(async () => vi.advanceTimersByTimeAsync(4 * MIN + 56_000));
    expect(flaeche()!.querySelector('[data-testid="pause-baum"]')?.getAttribute("data-gefallen")).toBe("ja");
    const button = flaeche()!.querySelector("button")!;
    expect(button.textContent).toContain("Pause beenden");
    await act(async () => button.click());
    expect(flaeche()).toBeNull();
  });

  it("does not count without a place of learning: no break in the mock exam", async () => {
    await zeige(<Lernort aktiv={false} />);
    await vergeht(60 * MIN);
    expect(flaeche()).toBeNull();
  });

  it("does not count in the background or when the window has no focus", async () => {
    await zeige();
    vi.mocked(document.hasFocus).mockReturnValue(false);
    await vergeht(30 * MIN);
    expect(flaeche()).toBeNull();
  });

  it("stops after ten minutes without a sign of life", async () => {
    await zeige();
    await act(async () => vi.advanceTimersByTimeAsync(40 * MIN));
    expect(flaeche()).toBeNull();
  });

  it("waits for the feedback dialog", async () => {
    await zeige(<Lernort />, true);
    await vergeht(30 * MIN);
    expect(flaeche()).toBeNull();
  });

  it("stays away when the breaks are switched off", async () => {
    befehle.pomodoroLesen.mockImplementation(async () => ({ an: false, arbeit_min: 25, pause_min: 5 }));
    await zeige();
    await vergeht(60 * MIN);
    expect(flaeche()).toBeNull();
  });

  it("uses lengths changed in the settings at the next start of learning", async () => {
    function Wechsel() {
      const [aktiv, setAktiv] = useState(false);
      return (
        <>
          <Lernort aktiv={aktiv} />
          <button data-testid="los" onClick={() => setAktiv(true)} />
        </>
      );
    }
    await zeige(<Wechsel />);
    befehle.pomodoroLesen.mockImplementation(async () => ({ an: true, arbeit_min: 2, pause_min: 1 }));
    await act(async () => wurzel.querySelector<HTMLElement>('[data-testid="los"]')!.click());
    await vergeht(2.5 * MIN);
    expect(flaeche()!.querySelector('[role="timer"]')?.textContent).toContain("0:");
  });

  it("ends with one click anywhere and keeps the time of the break out of the learning time", async () => {
    await zeige();
    await vergeht(26 * MIN);
    await act(async () => vi.advanceTimersByTimeAsync(9000));
    await act(async () => flaeche()!.click());
    expect(flaeche()).toBeNull();
    const [sekunden] = befehle.lernpauseMerken.mock.calls[0] as unknown as [number];
    expect(sekunden).toBeGreaterThanOrEqual(10);
    expect(sekunden).toBeLessThan(3 * 60);
  });

  it("ends by itself after its length", async () => {
    await zeige();
    await vergeht(25 * MIN + 2000);
    await act(async () => vi.advanceTimersByTimeAsync(5 * MIN));
    expect(flaeche()).toBeNull();
    expect(befehle.lernpauseMerken).toHaveBeenCalledTimes(1);
  });

  it("takes every key: what is underneath does not react, and a typed Enter does not end it", async () => {
    await zeige();
    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="denkfeld"]')!;
    feld.focus();
    await vergeht(25 * MIN + 2000);
    const darunter = vi.fn();
    window.addEventListener("keydown", darunter);
    try {
      expect(document.activeElement).toBe(flaeche());
      taste("Enter");
      taste(" ");
      taste("b");
      expect(flaeche()).not.toBeNull();
      expect(darunter).not.toHaveBeenCalled();

      taste("Escape");
      expect(flaeche()).toBeNull();
      expect(darunter).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(feld);
    } finally {
      window.removeEventListener("keydown", darunter);
    }
  });
});

describe("PausenUhr in the shell", () => {
  it("mounts the break above the full shell with its menu", async () => {
    await act(async () => root.render(<Shell inhalt={() => <Lernort />} />));
    expect(wurzel.querySelector(".shell")?.textContent).toContain("Home");
    await vergeht(25 * MIN + 2000);
    expect(document.querySelector('[data-testid="pause-flaeche"]')?.parentElement).toBe(document.body);
  });

  it("Esc ends the break and leaves focus mode on, the next Esc ends focus mode", async () => {
    await act(async () => root.render(<Shell inhalt={() => <Lernort />} />));
    const shell = () => wurzel.querySelector(".shell")!;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, cancelable: true }));
    });
    expect(shell().classList.contains("fokus")).toBe(true);

    await vergeht(25 * MIN + 2000);
    expect(flaeche()).not.toBeNull();
    taste("Escape", window);
    expect(flaeche()).toBeNull();
    expect(shell().classList.contains("fokus")).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(shell().classList.contains("fokus")).toBe(false);
  });

  it("opens the header Timer popup in document.body and switches to Pomodoro without error", async () => {
    await act(async () => root.render(<Shell inhalt={() => <Lernort />} />));
    const knopf = wurzel.querySelector<HTMLButtonElement>(".timer-knopf")!;
    await act(async () => knopf.click());
    const feld = document.body.querySelector<HTMLElement>(".timer-feld");
    expect(feld).not.toBeNull();
    expect(feld?.parentElement).toBe(document.body);
    const tabs = [...feld!.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const pomo = tabs.find((b) => b.textContent === "Pomodoro")!;
    await act(async () => pomo.click());
    expect(pomo.getAttribute("aria-selected")).toBe("true");
    await act(async () => feld!.querySelector<HTMLButtonElement>('[aria-label="Starten"]')!.click());
    expect(document.body.querySelector(".timer-feld")).not.toBeNull();
    await act(async () => feld!.querySelector<HTMLButtonElement>('[aria-label="Zurücksetzen"]')!.click());
  });

  it("is usable by keyboard and announces the phases", async () => {
    await act(async () => root.render(<Shell inhalt={() => <Lernort />} />));
    const ansage = () => wurzel.querySelector('[aria-live="polite"][data-testid="timer-ansage"]')!.textContent;
    const knopf = wurzel.querySelector<HTMLButtonElement>(".timer-knopf")!;
    knopf.focus();
    await act(async () => knopf.click());
    const feld = document.body.querySelector<HTMLElement>(".timer-feld")!;
    const reiter = (name: string) =>
      [...feld.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name)!;
    await act(async () => reiter("Fokus").click());
    reiter("Fokus").focus();
    taste("ArrowRight");
    expect(document.activeElement).toBe(reiter("Pomodoro"));
    expect(reiter("Fokus").getAttribute("aria-selected")).toBe("true");
    await act(async () => reiter("Pomodoro").click());
    expect(reiter("Pomodoro").tabIndex).toBe(0);
    expect(reiter("Fokus").tabIndex).toBe(-1);

    const druecke = (name: string) =>
      act(async () => feld.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!.click());
    await druecke("Starten");
    expect(ansage()).toBe("Pomodoro läuft");
    await druecke("Anhalten");
    expect(ansage()).toBe("Timer angehalten");
    await druecke("Zurücksetzen");
    expect(ansage()).toBe("Timer bereit");
    expect(document.activeElement).toBe(feld.querySelector('[aria-label="Starten"]'));

    await druecke("Starten");
    await druecke("Stoppen und 5 min Pause starten");
    expect(ansage()).toBe("Pause läuft");
    expect(document.activeElement).toBe(flaeche());
    taste("Escape");
    expect(ansage()).toBe("Timer bereit");
    expect(document.activeElement).toBe(knopf);

    await act(async () => knopf.click());
    taste("Escape");
    expect(document.body.querySelector(".timer-feld")).toBeNull();
    expect(document.activeElement).toBe(knopf);
  });

  it("labels Fokus break button with exact 1/5 duration and keeps fixed label only in Pomodoro (#3063)", async () => {
    await act(async () => root.render(<Shell inhalt={() => <Lernort />} />));
    const knopf = wurzel.querySelector<HTMLButtonElement>(".timer-knopf")!;
    await act(async () => knopf.click());
    const feld = () => document.body.querySelector<HTMLElement>(".timer-feld")!;
    const reiter = (name: string) =>
      [...feld().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name)!;
    const pauseKnopf = () =>
      [...feld().querySelectorAll<HTMLButtonElement>(".timer-knoepfe > button")].find((b) => b.textContent === "Pause")!;
    const hinweis = () => feld().querySelector<HTMLElement>(".timer-hinweis")?.textContent;

    // Fokus mode (< 10 min): minimum 2 min, clearly marked as 1/5.
    await act(async () => reiter("Fokus").click());
    await act(async () => feld().querySelector<HTMLButtonElement>('[aria-label="Starten"]')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(pauseKnopf().getAttribute("aria-label")).toBe("Stoppen und 2 min Pause starten (1/5)");
    expect(pauseKnopf().title).toBe("Stopp → 2 min Pause (1/5)");
    expect(hinweis()).toBe("Stopp → 2 min Pause (1/5 der Fokuszeit)");

    // At 12:30 focus: 1/5 is 2:30 min (not rounded to 3 min).
    await act(async () => vi.advanceTimersByTimeAsync(12 * MIN + 25_000));
    expect(pauseKnopf().getAttribute("aria-label")).toBe("Stoppen und 2:30 min Pause starten (1/5)");
    expect(pauseKnopf().title).toBe("Stopp → 2:30 min Pause (1/5)");
    expect(hinweis()).toBe("Stopp → 2:30 min Pause (1/5 der Fokuszeit)");

    // At 22:30 focus: 1/5 is 4:30 min (not prematurely shown as Pomodoro's 5 min).
    await act(async () => vi.advanceTimersByTimeAsync(10 * MIN));
    expect(pauseKnopf().getAttribute("aria-label")).toBe("Stoppen und 4:30 min Pause starten (1/5)");
    expect(pauseKnopf().title).toBe("Stopp → 4:30 min Pause (1/5)");

    // At 25:00 focus: 1/5 is 5 min and stays clearly marked as 1/5.
    await act(async () => vi.advanceTimersByTimeAsync(2 * MIN + 30_000));
    expect(pauseKnopf().getAttribute("aria-label")).toBe("Stoppen und 5 min Pause starten (1/5)");
    expect(pauseKnopf().title).toBe("Stopp → 5 min Pause (1/5)");

    // Pausing preserves the exact 1/5 duration.
    await act(async () => feld().querySelector<HTMLButtonElement>('[aria-label="Anhalten"]')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(5 * MIN));
    expect(pauseKnopf().getAttribute("aria-label")).toBe("Stoppen und 5 min Pause starten (1/5)");

    // Starting the break and ending it restarts Fokus at 0:00 (2 min min break).
    await act(async () => pauseKnopf().click());
    expect(flaeche()!.querySelector(".pause-fokus-info")?.textContent).toBe("25 min Fokus → 5 min Pause");
    taste("Escape");
    await act(async () => knopf.click());
    expect(pauseKnopf().getAttribute("aria-label")).toBe("Stoppen und 2 min Pause starten (1/5)");

    // Exact 2:30 break info matches countdown in the break overlay.
    await act(async () => feld().querySelector<HTMLButtonElement>('[aria-label="Zurücksetzen"]')!.click());
    await act(async () => feld().querySelector<HTMLButtonElement>('[aria-label="Starten"]')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(12 * MIN + 30_000));
    await act(async () => pauseKnopf().click());
    expect(flaeche()!.querySelector(".pause-rest")?.textContent).toContain("2:30");
    expect(flaeche()!.querySelector(".pause-fokus-info")?.textContent).toBe("13 min Fokus → 2:30 min Pause");
    taste("Escape");

    // Pomodoro mode keeps the fixed break label without (1/5).
    await act(async () => knopf.click());
    await act(async () => reiter("Pomodoro").click());
    await act(async () => feld().querySelector<HTMLButtonElement>('[aria-label="Starten"]')!.click());
    expect(pauseKnopf().getAttribute("aria-label")).toBe("Stoppen und 5 min Pause starten");
    expect(pauseKnopf().title).toBe("Stopp → 5 min Pause");
    await act(async () => feld().querySelector<HTMLButtonElement>('[aria-label="Zurücksetzen"]')!.click());
    taste("Escape");
  });

  it("leaves the focus where a click outside the timer popup puts it", async () => {
    const zeige = (dialog: boolean) =>
      act(async () =>
        root.render(
          <>
            <TimerKnopf />
            <input data-testid="aussen" />
            {dialog && (
              <Dialog label="Feedback">
                <textarea data-testid="im-dialog" />
              </Dialog>
            )}
          </>,
        ),
      );
    const klickIn = (id: string) =>
      act(async () => {
        const ziel = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
        ziel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        ziel.focus();
      });
    const fokus = () => (document.activeElement as HTMLElement).dataset.testid;
    const feld = () => document.querySelector(".timer-feld");
    await zeige(false);
    const knopf = wurzel.querySelector<HTMLButtonElement>(".timer-knopf")!;
    knopf.focus();
    await act(async () => knopf.click());

    // Opening a modal dialog automatically closes the timer popover and keeps focus in the dialog (#2758).
    await zeige(true);
    expect(feld()).toBeNull();
    await klickIn("im-dialog");
    expect(fokus()).toBe("im-dialog");

    await zeige(false);
    knopf.focus();
    await act(async () => knopf.click());
    expect(feld()).not.toBeNull();
    await klickIn("aussen");
    expect(feld()).toBeNull();
    expect(fokus()).toBe("aussen");

    // Switching views automatically closes the timer popover too (#2758).
    ansichtStand.setze("heute");
    knopf.focus();
    await act(async () => knopf.click());
    expect(feld()).not.toBeNull();
    await act(async () => ansichtStand.setze("einstellungen"));
    expect(feld()).toBeNull();

    // The next Esc still hands the focus back to the opener.
    knopf.focus();
    await act(async () => knopf.click());
    taste("Escape");
    expect(document.activeElement).toBe(knopf);
  });

  it("clears its interval on unmount", async () => {
    await act(async () => root.render(<PausenUhr gesperrt={false} />));
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => root.render(null));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resets invalid Pomodoro duration inputs (0, -5, empty) back to current store lengths on blur (#1757)", async () => {
    await act(async () => root.render(<Shell inhalt={() => <Lernort />} />));
    await act(async () => wurzel.querySelector<HTMLButtonElement>(".timer-knopf")!.click());
    const feld = document.body.querySelector<HTMLElement>(".timer-feld")!;
    const pomo = [...feld.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === "Pomodoro")!;
    await act(async () => pomo.click());

    const inputs = [...feld.querySelectorAll<HTMLInputElement>('.timer-laengen input[type="number"]')];
    const [arbeitInput, pauseInput] = inputs;
    const tippe = (inp: HTMLInputElement, val: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(inp, val);
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const unscharf = (inp: HTMLInputElement) =>
      act(async () => {
        inp.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      });

    for (const ungueltig of ["0", "-5", ""]) {
      await tippe(arbeitInput, ungueltig);
      await unscharf(arbeitInput);
      expect(arbeitInput.value).toBe("25");
    }
    await tippe(pauseInput, "0");
    await unscharf(pauseInput);
    expect(pauseInput.value).toBe("5");
    // Enter on invalid input resets too without mutating the store.
    await tippe(pauseInput, "-3");
    await act(async () => {
      pauseInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(pauseInput.value).toBe("5");
  });

  it("switches Pomodoro presets with one click, tracks aria-pressed, and keeps running/paused time intact", async () => {
    await act(async () => root.render(<Shell inhalt={() => <Lernort />} />));
    await act(async () => wurzel.querySelector<HTMLButtonElement>(".timer-knopf")!.click());
    const feld = document.body.querySelector<HTMLElement>(".timer-feld")!;
    const reiter = (name: string) =>
      [...feld.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name)!;

    // Focus mode hides Pomodoro presets.
    await act(async () => reiter("Fokus").click());
    expect(feld.querySelector(".timer-presets")).toBeNull();

    // Pomodoro mode shows 15/3, 25/5, 50/10 with 25/5 active by default.
    await act(async () => reiter("Pomodoro").click());
    const presets = () => [...feld.querySelectorAll<HTMLButtonElement>(".timer-presets > button")];
    const preset = (text: string) => presets().find((b) => b.textContent === text)!;
    expect(presets().map((b) => b.textContent)).toEqual(["15/3", "25/5", "50/10"]);
    expect(preset("25/5").getAttribute("aria-pressed")).toBe("true");
    expect(preset("15/3").getAttribute("aria-pressed")).toBe("false");
    expect(preset("50/10").getAttribute("aria-pressed")).toBe("false");

    const inputs = () => [...feld.querySelectorAll<HTMLInputElement>('.timer-laengen input[type="number"]')];
    const zeit = () => feld.querySelector(".timer-zeit")!.textContent;

    // 1-click switch to 15/3
    await act(async () => preset("15/3").click());
    expect(preset("15/3").getAttribute("aria-pressed")).toBe("true");
    expect(preset("25/5").getAttribute("aria-pressed")).toBe("false");
    expect(inputs().map((i) => i.value)).toEqual(["15", "3"]);
    expect(zeit()).toBe("15:00");

    // 1-click switch to 50/10
    await act(async () => preset("50/10").click());
    expect(preset("50/10").getAttribute("aria-pressed")).toBe("true");
    expect(inputs().map((i) => i.value)).toEqual(["50", "10"]);
    expect(zeit()).toBe("50:00");

    // Manual deviation clears aria-pressed on all presets.
    const [arbeitInput] = inputs();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(arbeitInput, "35");
      arbeitInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      arbeitInput.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(presets().every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(zeit()).toBe("35:00");

    // Running timer keeps elapsed time when switching presets.
    await act(async () => preset("25/5").click());
    await act(async () => feld.querySelector<HTMLButtonElement>('[aria-label="Starten"]')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(5 * MIN));
    expect(zeit()).toBe("20:00");
    await act(async () => preset("50/10").click());
    expect(preset("50/10").getAttribute("aria-pressed")).toBe("true");
    expect(zeit()).toBe("45:00");

    // Paused timer keeps elapsed time when switching presets.
    await act(async () => feld.querySelector<HTMLButtonElement>('[aria-label="Anhalten"]')!.click());
    await act(async () => preset("15/3").click());
    expect(preset("15/3").getAttribute("aria-pressed")).toBe("true");
    expect(zeit()).toBe("10:00");
    expect(feld.querySelector('[aria-label="Weiter"]')).not.toBeNull();

    await act(async () => feld.querySelector<HTMLButtonElement>('[aria-label="Zurücksetzen"]')!.click());
  });

  it("renders English break dialog copy when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      await act(async () =>
        root.render(
          <>
            <Lernort />
            <PausenUhr gesperrt={false} />
          </>,
        ),
      );
      await vergeht(25 * MIN + 2000);
      const box = flaeche();
      expect(box).not.toBeNull();
      expect(box!.getAttribute("aria-label")).toBe("Break");
      expect(box!.textContent).toContain("Break ·");
      expect(box!.textContent).toContain("3 solo today");
      expect(box!.textContent).toContain("End break");
    } finally {
      await act(async () => setzeAppSprache("de"));
    }
  });
});
