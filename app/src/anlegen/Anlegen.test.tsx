// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import type { AnlegeArt } from "./ablauf";
import type { AnlegenApi } from "./api";
import { Anlegen } from "./Anlegen";

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn(async () => { throw new Error("nicht in Tauri"); }) }));

const BESTAND = { fach: "F1", titel: "Analysis", da: ["Termin: 1. 2. 2027"], fehlt: ["Skript"], auftrag: "Baue Inhalte." };

function attrappe(): AnlegenApi {
  return {
    fachAnlegen: vi.fn(async () => "F1"),
    fachZuruecknehmen: vi.fn(async () => {}),
    terminSetzen: vi.fn(async () => {}),
    prueferSetzen: vi.fn(async () => {}),
    hilfsmittelSetzen: vi.fn(async () => {}),
    lernbeginnSetzen: vi.fn(async () => {}),
    dateienWaehlen: vi.fn(async () => ["C:/a/alt.pdf"]),
    dateiAufnehmen: vi.fn(async () => ({ quelle: "Q1", datei: "alt.pdf", neu: true, kopiert: true })),
    dateiZuruecknehmen: vi.fn(async () => {}),
    bestand: vi.fn(async () => BESTAND),
  };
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
});

async function zeige(art: AnlegeArt, api: AnlegenApi, onFertig = vi.fn(), onAbbrechen = vi.fn()) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () => root!.render(<Anlegen art={art} api={api} onFertig={onFertig} onAbbrechen={onAbbrechen} />));
}

function knopf(text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}: ${wurzel.textContent}`);
  return b;
}

async function klicke(text: string) {
  await act(async () => knopf(text).click());
}

async function tippe(el: HTMLInputElement, wert: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, wert);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function absenden() {
  const form = wurzel.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

const frage = () => wurzel.querySelector("h2")?.textContent;

describe("Anlegen", () => {
  it("walks through an exam and writes each answer at once", async () => {
    const api = attrappe();
    const fertig = vi.fn();
    await zeige("pruefung", api, fertig);
    expect(frage()).toBe("Wie heißt die Prüfung?");

    await tippe(wurzel.querySelector("input")!, "Analysis 3");
    await absenden();
    expect(api.fachAnlegen).toHaveBeenCalledWith("Analysis 3", true);
    expect(wurzel.textContent).toContain("„Analysis 3“ ist angelegt.");

    expect(frage()).toBe("Wann ist die Prüfung?");
    await tippe(wurzel.querySelector("input")!, "2027-02-01");
    await absenden();
    expect(api.terminSetzen).toHaveBeenCalledWith("F1", "2027-02-01");

    await klicke("Überspringen");
    expect(api.prueferSetzen).not.toHaveBeenCalled();
    await klicke("Überspringen");
    await klicke("Überspringen");

    expect(frage()).toBe("Hast du Altprüfungen?");
    await klicke("Dateien wählen");
    expect(api.dateiAufnehmen).toHaveBeenCalledWith("F1", "altpruefung", "C:/a/alt.pdf");
    expect(wurzel.textContent).toContain("alt.pdf");
    await klicke("Weiter");
    await klicke("Weiter");
    await klicke("Weiter");

    expect(api.bestand).toHaveBeenCalledWith("F1", true);
    expect(wurzel.querySelector("[data-testid=bestand]")?.textContent).toContain("Termin: 1. 2. 2027");
    expect(wurzel.querySelector("pre")?.textContent).toBe("Baue Inhalte.");
    await klicke("Zum Fach");
    expect(fertig).toHaveBeenCalledWith("F1");
  });

  it("copies the task for a model", async () => {
    const api = attrappe();
    const kopiert = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: kopiert }, configurable: true });
    await zeige("gebiet", api);
    await klicke("Überspringen");
    await klicke("Weiter");
    await klicke("Weiter");
    await klicke("Auftrag kopieren");
    expect(kopiert).toHaveBeenCalledWith("Baue Inhalte.");
    expect(wurzel.textContent).toContain("Kopiert");
  });

  it("uses Tauri clipboard when navigator.clipboard fails and mentions Verbindungen & MCP (#1701)", async () => {
    const api = attrappe();
    vi.mocked(writeText).mockResolvedValueOnce();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => { throw new Error("NotAllowedError"); }) },
      configurable: true,
    });
    await zeige("gebiet", api);
    await klicke("Überspringen");
    await klicke("Weiter");
    await klicke("Weiter");
    expect(wurzel.textContent).toContain("Einstellungen › Verbindungen & MCP");
    await klicke("Auftrag kopieren");
    expect(writeText).toHaveBeenCalledWith("Baue Inhalte.");
    expect(wurzel.textContent).toContain("Kopiert");
  });

  it("takes a skipped title as a name that can be changed later", async () => {
    const api = attrappe();
    await zeige("pruefung", api);
    await klicke("Überspringen");
    expect(api.fachAnlegen).toHaveBeenCalledWith("Neue Prüfung", true);
  });

  it("asks a field only for its name and its files", async () => {
    const api = attrappe();
    await zeige("gebiet", api);
    expect(frage()).toBe("Wie heißt der Bereich?");
    await klicke("Überspringen");
    expect(frage()).toContain("Unterlagen");
    await klicke("Weiter");
    expect(frage()).toBe("Hast du Übungsblätter?");
    await klicke("Weiter");
    expect(api.bestand).toHaveBeenCalledWith("F1", false);
  });

  it("takes every step back, down to the subject", async () => {
    const api = attrappe();
    const fertig = vi.fn();
    const ab = vi.fn();
    await zeige("pruefung", api, fertig, ab);
    await tippe(wurzel.querySelector("input")!, "Analysis 3");
    await absenden();
    await tippe(wurzel.querySelector("input")!, "2027-02-01");
    await absenden();
    expect(frage()).toBe("Wer prüft?");

    await klicke("Rückgängig");
    expect(api.terminSetzen).toHaveBeenLastCalledWith("F1", "");
    expect(frage()).toBe("Wann ist die Prüfung?");
    expect(wurzel.querySelector("input")!.value).toBe("2027-02-01");

    await klicke("Rückgängig");
    expect(api.fachZuruecknehmen).toHaveBeenCalledWith("F1");
    expect(frage()).toBe("Wie heißt die Prüfung?");
    expect(wurzel.textContent).not.toContain("Rückgängig");

    await klicke("Abbrechen");
    expect(ab).toHaveBeenCalled();
    expect(fertig).not.toHaveBeenCalled();
  });

  it("takes files back and keeps what a broken file left behind", async () => {
    const api = attrappe();
    api.dateienWaehlen = vi.fn(async () => ["a.pdf", "kaputt.pdf"]);
    api.dateiAufnehmen = vi
      .fn()
      .mockResolvedValueOnce({ quelle: "Q1", datei: "a.pdf", neu: true, kopiert: true })
      .mockRejectedValueOnce(new Error("Das ist keine PDF-Datei."));
    await zeige("gebiet", api);
    await klicke("Überspringen");
    await klicke("Dateien wählen");
    expect(wurzel.textContent).toContain("Das ist keine PDF-Datei.");
    expect(wurzel.querySelector("ul")?.textContent).toContain("a.pdf");

    await klicke("Rückgängig");
    expect(api.dateiZuruecknehmen).toHaveBeenCalledWith("Q1", true);
    expect(wurzel.querySelector("ul")?.textContent).not.toContain("a.pdf");
  });

  it("leaves a failed answer on the screen", async () => {
    const api = attrappe();
    api.terminSetzen = vi.fn(async () => {
      throw new Error("kaputt");
    });
    await zeige("pruefung", api);
    await klicke("Überspringen");
    await tippe(wurzel.querySelector("input")!, "2027-02-01");
    await absenden();
    expect(wurzel.textContent).toContain("kaputt");
    expect(frage()).toBe("Wann ist die Prüfung?");
  });
});
