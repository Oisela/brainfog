// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Notiz } from "../../../typen/PdfNotiz";
import { PdfNotizen, useNotizen } from "./PdfNotizen";

const api = vi.hoisted(() => ({
  pdfNotizen: vi.fn(async (_datei: string): Promise<Notiz[]> => []),
  pdfNotizSetzen: vi.fn(),
  pdfNotizBearbeiten: vi.fn(),
  pdfNotizLoeschen: vi.fn(),
}));
vi.mock("../api", () => api);
const protokolliere = vi.hoisted(() => vi.fn(async (_e: Record<string, unknown>) => {}));
vi.mock("../brett/api", () => ({ protokolliere }));
const sendeAnTutor = vi.hoisted(() => vi.fn((_a: { aktion: string; text: string }) => true));
vi.mock("../tutor/anfrage", () => ({ sendeAnTutor }));
// The tutor's round: `laeuft` while he answers, and the listeners told when that changes.
const tutor = vi.hoisted(() => ({ laeuft: false, hoerer: new Set<() => void>() }));
vi.mock("../tutor/frei/steuerung", () => ({
  freiSteuerung: {
    laeuft: () => tutor.laeuft,
    abonniere: (h: () => void) => {
      tutor.hoerer.add(h);
      return () => tutor.hoerer.delete(h);
    },
  },
}));

const FRAGE: Notiz = { notiz: "N1", seite: 42, x: 0.25, y: 0.5, text: "@Tutor woher kommt der Faktor 4π?", wer: "ich" };
const WO = { datei: "K-SKRIPT", brett: "B1" };

let root: Root;
let wurzel: HTMLElement;
const onGesetzt = vi.fn();
const onFehler = vi.fn();

// As PdfFenster has it: the notes read once for the file, drawn on a page.
function Seite({ seite, setzen }: { seite: number; setzen: boolean }) {
  const [notizen, neu, aktualisiert, geloescht] = useNotizen("Skript.pdf");
  return (
    <PdfNotizen
      datei="Skript.pdf"
      seite={seite}
      notizen={notizen}
      onNeu={neu}
      onAktualisiert={aktualisiert}
      onGeloescht={geloescht}
      setzen={setzen}
      wo={WO}
      onGesetzt={onGesetzt}
      onFehler={onFehler}
    />
  );
}

async function zeige(setzen: boolean, seite = 42) {
  await act(async () => root.render(<Seite seite={seite} setzen={setzen} />));
}

async function schreibe(text: string) {
  const feld = wurzel.querySelector<HTMLTextAreaElement>('[aria-label="Notiz"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => wurzel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

beforeEach(() => {
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  vi.clearAllMocks();
  api.pdfNotizen.mockResolvedValue([]);
  sendeAnTutor.mockReturnValue(true);
  tutor.laeuft = false;
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

describe("PdfNotizen", () => {
  it("sets a note where he clicked and sends @Tutor to the tutor (point 30)", async () => {
    api.pdfNotizSetzen.mockResolvedValue([FRAGE, "PDF-Notiz (Skript.pdf, Seite 42, `notiz` N1): @Tutor woher kommt der Faktor 4π?"]);
    await zeige(true);
    const flaeche = wurzel.querySelector<HTMLElement>(".pdf-notiz-flaeche")!;
    vi.spyOn(flaeche, "getBoundingClientRect").mockReturnValue({ left: 100, top: 100, width: 400, height: 600 } as DOMRect);
    await act(async () => flaeche.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 200, clientY: 400, detail: 1 })));
    await schreibe(FRAGE.text);

    expect(api.pdfNotizSetzen).toHaveBeenCalledWith("Skript.pdf", 42, 0.25, 0.5, FRAGE.text);
    expect(protokolliere.mock.calls.map((c) => c[0])).toEqual([
      { art: "wb_pdf_notiz", seite: 42, wer: "ich", notiz: "N1", ...WO },
      { art: "wb_pdf_frage", seite: 42, notiz: "N1", ...WO },
    ]);
    expect(sendeAnTutor).toHaveBeenCalledWith({ aktion: "weiter", text: expect.stringContaining("`notiz` N1") });
    expect(onGesetzt).toHaveBeenCalled();
    // The new note stands open at its place with `.pdf-notiz-text[role="note"]` for ui-bilder/accessibility.
    const notiz = wurzel.querySelector<HTMLElement>(".pdf-notiz")!;
    expect([notiz.style.left, notiz.style.top]).toEqual(["25%", "50%"]);
    expect(wurzel.querySelector('.pdf-notiz-text[role="note"]')!.textContent).toBe(FRAGE.text);
    expect(wurzel.querySelector("form")).toBeNull();
  });

  it("reads the notes again when the tutor's round ends: his answer stands in the same note", async () => {
    api.pdfNotizen.mockResolvedValue([FRAGE, { ...FRAGE, notiz: "N2", seite: 7, text: "andere Seite" }]);
    await zeige(false);
    // Only the notes of this page, closed until he clicks one.
    expect(wurzel.querySelectorAll(".pdf-notiz-marke")).toHaveLength(1);
    expect(wurzel.querySelector('[role="note"]')).toBeNull();
    await act(async () => wurzel.querySelector<HTMLElement>(".pdf-notiz-marke")!.click());
    expect(wurzel.querySelector('[role="note"]')!.textContent).toBe(FRAGE.text);

    api.pdfNotizen.mockResolvedValue([{ ...FRAGE, text: `${FRAGE.text}\n\nTutor: Aus der Kugeloberfläche.` }]);
    tutor.laeuft = true;
    await act(async () => tutor.hoerer.forEach((h) => h()));
    expect(api.pdfNotizen).toHaveBeenCalledTimes(1);
    tutor.laeuft = false;
    await act(async () => tutor.hoerer.forEach((h) => h()));
    expect(api.pdfNotizen).toHaveBeenCalledTimes(2);
    expect(wurzel.querySelector('[role="note"]')!.textContent).toContain("Tutor: Aus der Kugeloberfläche.");
  });

  it("says so when no tutor listens, and logs no question for a plain note", async () => {
    sendeAnTutor.mockReturnValue(false);
    api.pdfNotizSetzen.mockResolvedValueOnce([FRAGE, "PDF-Notiz …"]);
    await zeige(true);
    // By keyboard: the middle of the page.
    await act(async () => wurzel.querySelector<HTMLElement>(".pdf-notiz-flaeche")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    await schreibe(FRAGE.text);
    expect(api.pdfNotizSetzen).toHaveBeenCalledWith("Skript.pdf", 42, 0.5, 0.5, FRAGE.text);
    expect(wurzel.textContent).toContain("Der Tutor hört hier gerade nicht zu");

    protokolliere.mockClear();
    api.pdfNotizSetzen.mockResolvedValueOnce([{ ...FRAGE, notiz: "N3", text: "Merken!" }, null]);
    await zeige(false);
    await zeige(true);
    await act(async () => wurzel.querySelector<HTMLElement>(".pdf-notiz-flaeche")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    await schreibe("Merken!");
    expect(protokolliere.mock.calls.map((c) => c[0].art)).toEqual(["wb_pdf_notiz"]);
    expect(sendeAnTutor).toHaveBeenCalledTimes(1);

    // What the core refuses reaches him.
    api.pdfNotizSetzen.mockRejectedValueOnce("Das PDF ist verschlüsselt; Notizen gehen dort nicht.");
    await zeige(false);
    await zeige(true);
    await act(async () => wurzel.querySelector<HTMLElement>(".pdf-notiz-flaeche")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    await schreibe("x");
    expect(onFehler).toHaveBeenCalledWith(expect.stringContaining("verschlüsselt"));
  });

  it("places the marker above the spot and shifts it left at the right edge while keeping its name", async () => {
    api.pdfNotizen.mockResolvedValue([{ ...FRAGE, x: 0.9, y: 0.4 }]);
    await zeige(false);
    const marke = wurzel.querySelector<HTMLButtonElement>(".pdf-notiz-marke")!;
    expect(marke.textContent).toBe("Notiz");
    expect(marke.style.transform).toBe("translate(-90%, -100%)");
  });

  it("keeps readable PDF note badge hover/focus colours over generic button:hover (#1744)", () => {
    const css = readFileSync("src/ansichten/probepruefung.css", "utf8");
    const regel = /button\.pdf-notiz-marke:hover,\s*button\.pdf-notiz-marke:focus-visible\s*\{([^}]*)\}/.exec(css);
    expect(regel).not.toBeNull();
    expect(regel![1]).toContain("background:");
    expect(regel![1]).toContain("--pdf-marke");
    expect(regel![1]).toContain("color: var(--pdf-text);");
  });

  it("allows editing (with Esc cancel and @Tutor re-ask) and deleting notes (#1746c)", async () => {
    const eigen: Notiz = { ...FRAGE, text: "Alter Text" };
    api.pdfNotizen.mockResolvedValue([eigen]);
    api.pdfNotizBearbeiten.mockResolvedValue([
      { ...eigen, text: "@Tutor neue Frage" },
      "PDF-Notiz (Skript.pdf, Seite 42, `notiz` N1): @Tutor neue Frage",
    ]);
    api.pdfNotizLoeschen.mockResolvedValue(undefined);
    await zeige(false);

    await act(async () => wurzel.querySelector<HTMLElement>(".pdf-notiz-marke")!.click());
    const knopf = (name: string) =>
      [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name)!;

    // Open editor, cancel via Esc without saving.
    await act(async () => knopf("Bearbeiten").click());
    const feld = wurzel.querySelector<HTMLTextAreaElement>('[aria-label="Notiz bearbeiten"]')!;
    expect(feld.value).toBe("Alter Text");
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(api.pdfNotizBearbeiten).not.toHaveBeenCalled();
    expect(wurzel.querySelector('[role="note"]')!.textContent).toBe("Alter Text");

    // Edit and save.
    await act(async () => knopf("Bearbeiten").click());
    const feld2 = wurzel.querySelector<HTMLTextAreaElement>('[aria-label="Notiz bearbeiten"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld2, "@Tutor neue Frage");
      feld2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => wurzel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api.pdfNotizBearbeiten).toHaveBeenCalledWith("Skript.pdf", "N1", "@Tutor neue Frage");
    expect(wurzel.querySelector('[role="note"]')!.textContent).toBe("@Tutor neue Frage");
    expect(sendeAnTutor).toHaveBeenCalledWith({ aktion: "weiter", text: expect.stringContaining("neue Frage") });

    // Delete removes the note from the page.
    await act(async () => knopf("Löschen").click());
    expect(api.pdfNotizLoeschen).toHaveBeenCalledWith("Skript.pdf", "N1");
    expect(wurzel.querySelector(".pdf-notiz-marke")).toBeNull();
  });

  it("blocks duplicate parallel saves, edits, and deletes while a request is in flight", async () => {
    let loeseSetzen!: (v: [Notiz, string | null]) => void;
    let loeseBearbeiten!: (v: [Notiz, string | null]) => void;
    let loeseLoeschen!: () => void;
    api.pdfNotizen.mockResolvedValue([FRAGE]);
    api.pdfNotizSetzen.mockImplementationOnce(
      () => new Promise<[Notiz, string | null]>((ok) => { loeseSetzen = ok; }),
    );
    api.pdfNotizBearbeiten.mockImplementationOnce(
      () => new Promise<[Notiz, string | null]>((ok) => { loeseBearbeiten = ok; }),
    );
    api.pdfNotizLoeschen.mockImplementationOnce(
      () => new Promise<void>((ok) => { loeseLoeschen = ok; }),
    );

    const knopf = (name: string) =>
      [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name)!;

    // 1) New note double-submit
    await zeige(true);
    await act(async () => wurzel.querySelector<HTMLElement>(".pdf-notiz-flaeche")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    const neuFeld = wurzel.querySelector<HTMLTextAreaElement>('[aria-label="Notiz"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(neuFeld, "Einmal");
      neuFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const neuForm = wurzel.querySelector("form")!;
    await act(async () => {
      neuForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      neuForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(api.pdfNotizSetzen).toHaveBeenCalledTimes(1);
    expect(knopf("Speichern").disabled).toBe(true);
    expect(knopf("Abbrechen").disabled).toBe(true);
    await act(async () => {
      neuFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(wurzel.querySelector("form")).not.toBeNull();
    expect(neuFeld.value).toBe("Einmal");
    await act(async () => loeseSetzen([{ ...FRAGE, notiz: "N2", text: "Einmal" }, null]));
    expect(wurzel.querySelector("form")).toBeNull();

    // 2) Edit double-submit (N2 is already open)
    await act(async () => knopf("Bearbeiten").click());
    const editFeld = wurzel.querySelector<HTMLTextAreaElement>('[aria-label="Notiz bearbeiten"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editFeld, "Geändert");
      editFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const editForm = wurzel.querySelector("form")!;
    await act(async () => {
      editForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      editForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(api.pdfNotizBearbeiten).toHaveBeenCalledTimes(1);
    expect(knopf("Speichern").disabled).toBe(true);
    expect(knopf("Abbrechen").disabled).toBe(true);
    await act(async () => {
      editFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(wurzel.querySelector("form")).not.toBeNull();
    expect(editFeld.value).toBe("Geändert");
    await act(async () => loeseBearbeiten([{ ...FRAGE, notiz: "N2", text: "Geändert" }, null]));

    // 3) Delete double-click
    const loeschKnopf = knopf("Löschen");
    await act(async () => {
      loeschKnopf.click();
      loeschKnopf.click();
    });
    expect(api.pdfNotizLoeschen).toHaveBeenCalledTimes(1);
    expect(loeschKnopf.disabled).toBe(true);
    expect(knopf("Bearbeiten").disabled).toBe(true);
    await act(async () => loeseLoeschen());
    expect(wurzel.querySelector('[role="note"]')).toBeNull();
  });
});
