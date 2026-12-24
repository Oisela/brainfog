// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { NotizGeschrieben, NotizSeite, NotizStand } from "../api";
import { NotizNavigationKontext } from "../layout/navigation";
import { istBeschaeftigt } from "../buehne/vorrang";
import type { AufnahmeApi } from "../sprache/api";
import { neueAufnahme } from "../sprache/aufnahme";
import { ThemaNotiz } from "./ThemaNotiz";

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel.remove();
  vi.useRealTimers();
});

const OK: NotizGeschrieben = { art: "ok", stand: "s2" };

async function zeige(stand: NotizStand, schreiben = vi.fn(async (..._: unknown[]) => OK)) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  const laden = vi.fn(async () => stand);
  await act(async () => root!.render(<ThemaNotiz themaId="T-1" titel="Federn" laden={laden} schreiben={schreiben} />));
  await act(async () => {});
  return { laden, schreiben };
}

/** Types into the controlled textarea the way React notices it. */
function tippe(feld: HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value")!.set!;
  setter.call(feld, text);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("ThemaNotiz", () => {
  it("shows a written note as reading text with formulas, a click edits it", async () => {
    const { laden } = await zeige({
      text: "Kraft $F = -kx$",
      stand: "s1",
      weitere: 0,
    });
    expect(laden).toHaveBeenCalledWith("T-1");
    const vorschau = wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!;
    expect(vorschau.querySelector(".katex")).not.toBeNull();
    expect(wurzel.querySelector("textarea")).toBeNull();

    await act(async () => vorschau.click());
    expect(wurzel.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Kraft $F = -kx$");
  });

  it("Enter on the reading text edits it", async () => {
    await zeige({ text: "Hooke", stand: "s1", weitere: 0 });
    const vorschau = wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!;
    await act(async () => vorschau.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(wurzel.querySelector("textarea")).not.toBeNull();
  });

  it("an empty note opens as a field; typing saves after the pause and says so quietly", async () => {
    vi.useFakeTimers();
    const { schreiben } = await zeige({ text: "", stand: "s1", weitere: 0 });
    const feld = wurzel.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(feld.getAttribute("aria-label")).toBe("Notiz zu Federn");
    await act(async () => tippe(feld, "Eigene Worte"));
    expect(schreiben).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(schreiben).toHaveBeenCalledWith("T-1", "Eigene Worte", "s1");
    await act(async () => {});
    expect(wurzel.querySelector('[role="status"]')!.textContent).toBe("Gespeichert");
  });

  it("carries data-gesendet on the textarea to avoid false alarms of ongoing editing", async () => {
    await zeige({ text: "Gedanke", stand: "s1", weitere: 0 });
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    const feld = wurzel.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(feld.value).toBe("Gedanke");
    expect(feld.hasAttribute("data-gesendet")).toBe(true);
    expect(istBeschaeftigt(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it("leaving the topic writes what is still open", async () => {
    vi.useFakeTimers();
    const { schreiben } = await zeige({ text: "alt", stand: "s1", weitere: 0 });
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    await act(async () => tippe(wurzel.querySelector("textarea")!, "neu"));
    await act(async () => root!.unmount());
    root = null;
    expect(schreiben).toHaveBeenCalledTimes(1);
    expect(schreiben).toHaveBeenCalledWith("T-1", "neu", "s1");
  });

  it("does not overwrite a change from outside (a sync): it asks, and keeps the own text on request", async () => {
    vi.useFakeTimers();
    const schreiben = vi.fn(async (..._: unknown[]): Promise<NotizGeschrieben> => OK);
    schreiben.mockResolvedValueOnce({
      art: "geaendert",
      text: "vom anderen Gerät",
      stand: "s9",
    });
    await zeige({ text: "alt", stand: "s1", weitere: 0 }, schreiben);
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    await act(async () => tippe(wurzel.querySelector("textarea")!, "mein neuer Text"));
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    await act(async () => {});
    expect(schreiben).toHaveBeenLastCalledWith("T-1", "mein neuer Text", "s1");
    expect(wurzel.querySelector('[data-testid="thema-notiz-konflikt"]')).not.toBeNull();
    expect(wurzel.querySelector('[role="status"]')!.textContent).toContain("Nicht gespeichert");

    const behalten = [...wurzel.querySelectorAll("button")].find((b) => b.textContent === "Meine Fassung behalten")!;
    await act(async () => behalten.click());
    await act(async () => {});
    expect(schreiben).toHaveBeenLastCalledWith("T-1", "mein neuer Text", "s9");
    expect(wurzel.querySelector('[data-testid="thema-notiz-konflikt"]')).toBeNull();
  });

  it("loads the other text on request and goes on from its state", async () => {
    vi.useFakeTimers();
    const schreiben = vi.fn(async (..._: unknown[]): Promise<NotizGeschrieben> => OK);
    schreiben.mockResolvedValueOnce({
      art: "geaendert",
      text: "vom anderen Gerät",
      stand: "s9",
    });
    await zeige({ text: "alt", stand: "s1", weitere: 0 }, schreiben);
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    await act(async () => tippe(wurzel.querySelector("textarea")!, "mein neuer Text"));
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    await act(async () => {});
    const laden = [...wurzel.querySelectorAll("button")].find((b) => b.textContent === "Andere Fassung laden")!;
    await act(async () => laden.click());
    expect(wurzel.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("vom anderen Gerät");
    await act(async () => tippe(wurzel.querySelector("textarea")!, "vom anderen Gerät und meins"));
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    await act(async () => {});
    expect(schreiben).toHaveBeenLastCalledWith("T-1", "vom anderen Gerät und meins", "s9");
  });

  it("leaving with an open conflict keeps the own text in a copy instead of losing it", async () => {
    const schreiben = vi.fn(async (..._: unknown[]): Promise<NotizGeschrieben> => ({
      art: "geaendert",
      text: "vom anderen Gerät",
      stand: "s9",
    }));
    const anlegen = vi.fn(async () => ({ id: "N-K", stand: "k0" }) as NotizSeite);
    const seiteSpeichern = vi.fn(async () => ({
      art: "ok" as const,
      stand: "k1",
      knoten: [],
    }));
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    const laden = async () => ({ text: "alt", stand: "s1", weitere: 0 });
    await act(async () =>
      root!.render(
        <ThemaNotiz
          themaId="T-1"
          titel="Federn"
          laden={laden}
          schreiben={schreiben}
          anlegen={anlegen}
          seiteSpeichern={seiteSpeichern}
        />,
      ),
    );
    await act(async () => {});
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    await act(async () => tippe(wurzel.querySelector("textarea")!, "mein neuer Text"));
    await act(async () => root!.unmount());
    root = null;
    await act(async () => {});
    expect(anlegen).toHaveBeenCalledWith("Notiz: Federn (Konfliktkopie)", null, [], []);
    expect(seiteSpeichern).toHaveBeenCalledWith("N-K", "mein neuer Text", "k0");
  });

  it("arrow keys in the field stay in the field", async () => {
    // The topic list around it moves the focus on arrow keys.
    const aussen = vi.fn();
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    const laden = async () => ({ text: "", stand: "s1", weitere: 0 });
    await act(async () =>
      root!.render(
        <ol onKeyDown={aussen}>
          <li>
            <ThemaNotiz themaId="T-1" titel="Federn" laden={laden} />
          </li>
        </ol>,
      ),
    );
    await act(async () => {});
    const feld = wurzel.querySelector("textarea")!;
    await act(async () => feld.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(aussen).not.toHaveBeenCalled();
  });

  it("opens the same file as a whole page, after writing what is open", async () => {
    const oeffneNotiz = vi.fn();
    const schreiben = vi.fn(async (..._: unknown[]) => OK);
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    const laden = vi.fn(async () => ({
      id: "N-1",
      text: "alt",
      stand: "s1",
      weitere: 0,
    }));
    await act(async () =>
      root!.render(
        <NotizNavigationKontext.Provider value={{ oeffneNotiz, notizZiel: null }}>
          <ThemaNotiz themaId="T-1" titel="Federn" laden={laden} schreiben={schreiben} />
        </NotizNavigationKontext.Provider>,
      ),
    );
    await act(async () => {});
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    await act(async () => tippe(wurzel.querySelector("textarea")!, "neu"));
    await act(async () => wurzel.querySelector<HTMLElement>('[data-testid="notiz-als-seite"]')!.click());
    await act(async () => {});
    expect(schreiben).toHaveBeenCalledWith("T-1", "neu", "s1");
    expect(oeffneNotiz).toHaveBeenCalledWith("N-1");
  });

  it("creates the note when the topic has none yet, so the page has a file", async () => {
    const oeffneNotiz = vi.fn();
    const anlegen = vi.fn(async () => ({ id: "N-2" }) as NotizSeite);
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    const laden = async () => ({ text: "", stand: "s1", weitere: 0 });
    await act(async () =>
      root!.render(
        <NotizNavigationKontext.Provider value={{ oeffneNotiz, notizZiel: null }}>
          <ThemaNotiz themaId="T-1" titel="Federn" laden={laden} anlegen={anlegen} />
        </NotizNavigationKontext.Provider>,
      ),
    );
    await act(async () => {});
    await act(async () => wurzel.querySelector<HTMLElement>('[data-testid="notiz-als-seite"]')!.click());
    await act(async () => {});
    expect(anlegen).toHaveBeenCalledWith("Notiz: Federn", null, ["T-1"], []);
    expect(oeffneNotiz).toHaveBeenCalledWith("N-2");
  });

  it("adopting the other version does not write back, and alsSeite stays put on write failure", async () => {
    vi.useFakeTimers();
    const oeffneNotiz = vi.fn();
    const schreiben = vi.fn(async (): Promise<NotizGeschrieben> => ({
      art: "geaendert",
      text: "vom anderen Gerät",
      stand: "s9",
    }));
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <NotizNavigationKontext.Provider value={{ oeffneNotiz, notizZiel: null }}>
          <ThemaNotiz themaId="T-1" titel="Federn" laden={async () => ({ id: "N-1", text: "alt", stand: "s1", weitere: 0 })} schreiben={schreiben} />
        </NotizNavigationKontext.Provider>,
      ),
    );
    await act(async () => {});
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    await act(async () => tippe(wurzel.querySelector("textarea")!, "lokal"));
    await act(async () => wurzel.querySelector<HTMLElement>('[data-testid="notiz-als-seite"]')!.click());
    expect(oeffneNotiz).not.toHaveBeenCalled();

    schreiben.mockClear();
    const ladenKnopf = [...wurzel.querySelectorAll("button")].find((b) => b.textContent === "Andere Fassung laden")!;
    await act(async () => ladenKnopf.click());
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(schreiben).not.toHaveBeenCalled();
  });

  it("points out further notes about the topic", async () => {
    await zeige({ text: "eins", stand: "s1", weitere: 1 });
    expect(wurzel.textContent).toContain("noch eine weitere Notiz im Vault");
  });

  it("does not offer a field when the note could not be read", async () => {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    const laden = vi.fn(async (): Promise<NotizStand> => {
      throw "Vault fehlt";
    });
    await act(async () => root!.render(<ThemaNotiz themaId="T-1" titel="Federn" laden={laden} />));
    await act(async () => {});
    expect(wurzel.querySelector("textarea")).toBeNull();
    expect(wurzel.textContent).toContain("Die Notiz konnte nicht gelesen werden: Vault fehlt");
  });

  it("dictates at the cursor position inside ThemaNotiz with clean spacing and auto-saves (#2786)", async () => {
    vi.useFakeTimers();
    let sage = (_t: string) => {};
    const diktatApi: AufnahmeApi = {
      start: vi.fn(async () => {}),
      abbruch: vi.fn(async () => {}),
      stopp: vi.fn(() => new Promise<string>((res) => (sage = res))),
    };
    const aufnahme = neueAufnahme(diktatApi);
    const schreiben = vi.fn(async (..._: unknown[]) => OK);
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <ThemaNotiz
          themaId="T-1"
          titel="Federn"
          laden={async () => ({ text: "Kraft wirkt.", stand: "s1", weitere: 0 })}
          schreiben={schreiben}
          aufnahme={aufnahme}
        />,
      ),
    );
    await act(async () => {});

    // Open editor and place cursor between "Kraft" and "wirkt."
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    const feld = wurzel.querySelector<HTMLTextAreaElement>("textarea")!;
    feld.focus();
    feld.setSelectionRange(5, 5);

    const mikro = wurzel.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!;
    expect(mikro.getAttribute("aria-label")).toBe("Diktieren (Alt+D)");
    expect(mikro.getAttribute("title")).toBe("Diktieren (Alt+D)");

    await act(async () => mikro.click());
    await act(async () => mikro.click());
    await act(async () => sage("rückstellend"));

    expect(feld.value).toBe("Kraft rückstellend wirkt.");
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(schreiben).toHaveBeenCalledWith("T-1", "Kraft rückstellend wirkt.", "s1");
  });

  it("dictates from preview mode in ThemaNotiz by appending at the end with spacing and opening the editor (#2786)", async () => {
    let sage = (_t: string) => {};
    const diktatApi: AufnahmeApi = {
      start: vi.fn(async () => {}),
      abbruch: vi.fn(async () => {}),
      stopp: vi.fn(() => new Promise<string>((res) => (sage = res))),
    };
    const aufnahme = neueAufnahme(diktatApi);
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <ThemaNotiz
          themaId="T-1"
          titel="Federn"
          laden={async () => ({ text: "Erster Satz.", stand: "s1", weitere: 0 })}
          schreiben={vi.fn(async () => OK)}
          aufnahme={aufnahme}
        />,
      ),
    );
    await act(async () => {});
    expect(wurzel.querySelector("textarea")).toBeNull();

    const mikro = wurzel.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!;
    await act(async () => mikro.click());
    await act(async () => mikro.click());
    await act(async () => sage("Zweiter Satz."));

    const feld = wurzel.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(feld).not.toBeNull();
    expect(feld.value).toBe("Erster Satz. Zweiter Satz.");
  });

  it("ignores Escape and Ctrl+Enter during IME and stops Escape propagation to window", async () => {
    await zeige({ text: "Hooke", stand: "s1", weitere: 0 });
    await act(async () => wurzel.querySelector<HTMLElement>(".thema-notiz-vorschau")!.click());
    const feld = wurzel.querySelector<HTMLTextAreaElement>("textarea")!;
    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      const imeEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      await act(async () => {
        feld.dispatchEvent(imeEsc);
      });
      expect(wurzel.querySelector("textarea")).not.toBeNull();
      expect(imeEsc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      const ime229Esc = new KeyboardEvent("keydown", {
        key: "Escape",
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        feld.dispatchEvent(ime229Esc);
      });
      expect(wurzel.querySelector("textarea")).not.toBeNull();
      expect(ime229Esc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      await act(async () => {
        feld.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
            isComposing: true,
          }),
        );
      });
      expect(wurzel.querySelector("textarea")).not.toBeNull();

      windowEsc.mockClear();
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        feld.dispatchEvent(esc);
      });
      expect(wurzel.querySelector("textarea")).toBeNull();
      expect(esc.defaultPrevented).toBe(true);
      expect(windowEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
  });
});
