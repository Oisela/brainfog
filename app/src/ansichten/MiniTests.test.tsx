// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { miniAntworten, miniBeenden, miniStarten, type MiniRueckmeldung, type MiniTest } from "../api";
import { Dialog } from "../design/Dialog";
import { MiniTests } from "./MiniTests";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  miniStarten: vi.fn(async () => ({
    sitzung: "S1",
    fragen: [{ karte: "K1", frage: "Was bricht Licht?", optionen: [{ index: 0, text: "Linse" }], mehrfach: false, thema_titel: null }],
  })),
  miniAntworten: vi.fn(),
  miniBeenden: vi.fn(),
}));

function knopf(wurzel: HTMLElement, text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}`);
  return b;
}

describe("Mini-Test", () => {
  it("writes one answer on a double click, and the button comes back after an error", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    const stand = { frei: [{ thema: "T1", titel: "Optik", fragen: 1 }], warten: [], zuletzt: null };
    await act(async () => root.render(<MiniTests fachId="F1" stand={stand} onFertig={() => {}} />));
    await act(async () => knopf(wurzel, "Mini-Test starten").click());
    await act(async () => knopf(wurzel, "Linse").click());

    vi.mocked(miniAntworten).mockRejectedValueOnce("Vault gesperrt");
    await act(async () => knopf(wurzel, "Prüfen").click());
    expect(wurzel.textContent).toContain("Vault gesperrt");
    expect(knopf(wurzel, "Prüfen").disabled).toBe(false);

    vi.mocked(miniAntworten).mockClear();
    let antworten: (r: MiniRueckmeldung) => void = () => {};
    vi.mocked(miniAntworten).mockImplementationOnce(() => new Promise((r) => (antworten = r)));
    await act(async () => {
      knopf(wurzel, "Prüfen").click();
      knopf(wurzel, "Prüfen").click();
    });
    expect(miniAntworten).toHaveBeenCalledTimes(1);
    expect(knopf(wurzel, "Prüfen").disabled).toBe(true);
    await act(async () => antworten({ richtig: true, richtige: [0], erklaerung: "" }));
    expect(wurzel.textContent).toContain("Richtig.");
    await act(async () => root.unmount());
    wurzel.remove();
  });
});

describe("Mini-Test per Tastatur", () => {
  // The places in the file (`index`) differ from the places on screen on purpose.
  const optionen = [
    { index: 2, text: "Prisma" },
    { index: 0, text: "Linse" },
    { index: 1, text: "Spiegel" },
  ];
  const frage = (karte: string, mehrfach = false) => ({ karte, frage: `Frage ${karte}?`, optionen, mehrfach, thema_titel: null });
  const stand = { frei: [{ thema: "T1", titel: "Optik", fragen: 2 }], warten: [], zuletzt: null };
  let wurzel: HTMLElement;
  let root: ReturnType<typeof createRoot>;
  const onFertig = vi.fn();

  async function starte(fragen: MiniTest["fragen"], dazu?: React.ReactNode) {
    vi.mocked(miniStarten).mockResolvedValueOnce({ sitzung: "S1", fragen });
    await act(async () =>
      root.render(
        <>
          <MiniTests fachId="F1" stand={stand} onFertig={onFertig} />
          {dazu}
        </>,
      ),
    );
    await act(async () => knopf(wurzel, "Mini-Test starten").click());
  }

  /** Like the browser: the key goes to the focused element, and Enter on a button clicks it unless prevented. */
  async function taste(key: string, mehr: KeyboardEventInit = {}) {
    const ziel = document.activeElement ?? document.body;
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mehr });
    await act(async () => {
      ziel.dispatchEvent(e);
      if (key === "Enter" && !e.defaultPrevented && ziel instanceof HTMLButtonElement) ziel.click();
    });
    return e;
  }

  const gewaehlt = () => [...wurzel.querySelectorAll('.mini-option[aria-pressed="true"]')].map((b) => b.textContent?.replace(/^\D?\d/, "").trim());
  const klick = (text: string) =>
    act(async () => {
      knopf(wurzel, text).focus();
      knopf(wurzel, text).click();
    });

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.mocked(miniAntworten).mockReset().mockResolvedValue({ richtig: true, richtige: [2], erklaerung: "" });
    vi.mocked(miniBeenden).mockReset().mockResolvedValue({ am: "2026-01-01", richtig: 1, gesamt: 1, haken: [] } as never);
    onFertig.mockReset();
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    wurzel.remove();
  });

  it("runs from the first to the last question on digits and Enter, with the progress bar", async () => {
    await starte([frage("K1"), frage("K2")]);
    const balken = () => wurzel.querySelector('[role="progressbar"]')!;
    expect(["aria-valuemin", "aria-valuenow", "aria-valuemax"].map((a) => balken().getAttribute(a))).toEqual(["0", "1", "2"]);
    expect(wurzel.querySelector(".mini-kuerzel")!.textContent).toBe("1–3 wählen · Enter weiter");

    await taste("Enter");
    expect(miniAntworten).not.toHaveBeenCalled();
    await taste("3");
    await taste("1");
    expect(gewaehlt()).toEqual(["Prisma"]);
    await taste("Enter");
    expect(miniAntworten).toHaveBeenCalledExactlyOnceWith("S1", "K1", [2], false);
    expect(wurzel.querySelector(".mini-kuerzel")!.textContent).toBe("Enter weiter");
    await taste("2");
    expect(gewaehlt()).toEqual(["Prisma"]);

    await taste("Enter");
    expect(balken().getAttribute("aria-valuenow")).toBe("2");
    expect(gewaehlt()).toEqual([]);
    await taste("2");
    await taste("Enter");
    expect(miniAntworten).toHaveBeenLastCalledWith("S1", "K2", [0], false);
    await taste("Enter");
    expect(miniBeenden).toHaveBeenCalledTimes(1);
    expect(onFertig).toHaveBeenCalledTimes(1);
  });

  it("toggles several options and keeps every digit from the tabs of the subject", async () => {
    await starte([frage("K1", true)]);
    await taste("1");
    await taste("2");
    await taste("1");
    expect(gewaehlt()).toEqual(["Linse"]);
    // Without an option the digit still must not leave the running test (Faecher listens on window).
    expect((await taste("7")).defaultPrevented).toBe(true);
    expect((await taste("0")).defaultPrevented).toBe(false);
    expect(gewaehlt()).toEqual(["Linse"]);
  });

  it("checks with Enter after a click on an option, and Enter picks an option reached by Tab", async () => {
    await starte([frage("K1"), frage("K2")]);
    await klick("Linse");
    await taste("Enter");
    expect(miniAntworten).toHaveBeenCalledExactlyOnceWith("S1", "K1", [0], false);
    await taste("Enter");

    knopf(wurzel, "Spiegel").focus();
    await taste("Enter");
    expect(gewaehlt()).toEqual(["Spiegel"]);
    expect(miniAntworten).toHaveBeenCalledTimes(1);
    // A digit takes the focus along: Enter must not go back to the option focused before.
    await taste("1");
    await taste("Enter");
    expect(miniAntworten).toHaveBeenLastCalledWith("S1", "K2", [2], false);
  });

  it("leaves Enter on the other buttons to them, once each", async () => {
    await starte([frage("K1"), frage("K2")]);
    await taste("1");
    knopf(wurzel, "Weiß ich nicht").focus();
    await taste("Enter");
    expect(miniAntworten).toHaveBeenCalledExactlyOnceWith("S1", "K1", [], true);
    knopf(wurzel, "Weiter").focus();
    await taste("Enter");
    expect(wurzel.textContent).toContain("Frage 2 von 2");
    expect(document.activeElement).toBe(wurzel.querySelector(".mini-frage"));

    await taste("1");
    knopf(wurzel, "Prüfen").focus();
    await taste("Enter");
    expect(miniAntworten).toHaveBeenCalledTimes(2);
    knopf(wurzel, "Beenden").focus();
    await taste("Enter");
    expect(miniBeenden).toHaveBeenCalledTimes(1);
  });

  it("a held key does nothing, also on a focused button", async () => {
    await starte([frage("K1"), frage("K2")]);
    await taste("1", { repeat: true });
    expect(gewaehlt()).toEqual([]);
    await taste("1");
    await taste("Enter");
    await taste("Enter", { repeat: true });
    knopf(wurzel, "Weiter").focus();
    await taste("Enter", { repeat: true });
    expect(wurzel.textContent).toContain("Frage 1 von 2");
  });

  it("one answer and one end while the core is still working, and both come back after an error", async () => {
    await starte([frage("K1")]);
    let ab: (e: unknown) => void = () => {};
    vi.mocked(miniAntworten).mockImplementationOnce(() => new Promise((_, r) => (ab = r)));
    await taste("1");
    await taste("Enter");
    await taste("Enter");
    await taste("2");
    expect(miniAntworten).toHaveBeenCalledTimes(1);
    expect(gewaehlt()).toEqual(["Prisma"]);
    await act(async () => ab("Vault gesperrt"));
    await taste("Enter");
    expect(miniAntworten).toHaveBeenCalledTimes(2);

    vi.mocked(miniBeenden).mockImplementationOnce(() => new Promise((_, r) => (ab = r)));
    await taste("Enter");
    await taste("Enter");
    await klick("Beenden");
    expect(miniBeenden).toHaveBeenCalledTimes(1);
    await act(async () => ab("Vault gesperrt"));
    await klick("Beenden");
    expect(miniBeenden).toHaveBeenCalledTimes(2);
    expect(onFertig).toHaveBeenCalledTimes(1);
  });

  it("stays out of text fields, modifiers, composition, handled keys and open dialogs", async () => {
    await starte([frage("K1")], <input aria-label="Suche" />);
    for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey", "isComposing"]) {
      expect((await taste("1", { [mod]: true })).defaultPrevented).toBe(false);
    }
    const nimm = (e: Event) => e.preventDefault();
    wurzel.addEventListener("keydown", nimm);
    await taste("1");
    wurzel.removeEventListener("keydown", nimm);
    const feld = wurzel.querySelector("input")!;
    feld.focus();
    expect((await taste("1")).defaultPrevented).toBe(false);
    expect(gewaehlt()).toEqual([]);

    feld.blur();
    await act(async () =>
      root.render(
        <>
          <MiniTests fachId="F1" stand={stand} onFertig={onFertig} />
          <Dialog label="Offen">Text</Dialog>
        </>,
      ),
    );
    await taste("1");
    expect(gewaehlt()).toEqual([]);
    await act(async () => root.render(<><MiniTests fachId="F1" stand={stand} onFertig={onFertig} /></>));
    await taste("1");
    expect(gewaehlt()).toEqual(["Prisma"]);
  });
});
