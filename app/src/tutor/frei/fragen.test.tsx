// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { chat } from "../../brett/chat";
import { Nachsehen } from "../../brett/nachsehen.platz";
import { tutorBrett } from "../../brett/seite";
import { gefuellt } from "../../design/steckplatz";
import { ChatFrage } from "./ChatFrage";
import { FragenImFenster } from "./fragen.platz";
import { freiSteuerung } from "./steuerung";
import type { BrettEreignis } from "../../brett/api";

const { hoerer } = vi.hoisted(() => ({ hoerer: new Set<() => void>() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name: string, f: () => void) => {
    hoerer.add(f);
    return () => hoerer.delete(f);
  }),
}));
/** The shell says the board's log may have grown. */
const gewachsen = () => act(async () => hoerer.forEach((f) => f()));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BLOCK = { art: "wb_block", brett: "B1", block: "BL1", kacheln: ["R"], schritte: [] };
const KF = {
  art: "wb_frage",
  brett: "B1",
  frage: "K1",
  text: "Was läuft mit der Gruppengeschwindigkeit?",
  optionen: [{ text: "ein Berg" }, { text: "das Paket" }],
  richtig: [1],
  form: "kontrollfrage",
  nachsehen: { kachel: "R" },
};

describe("Fragen im Tutor-Fenster (0.7, A4)", () => {
  let root: Root;
  let box: HTMLDivElement;
  // The board's log as the core keeps it: what the app writes is appended, `richtig` set as the core does.
  let verlauf: BrettEreignis[];
  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    verlauf = [BLOCK, KF];
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "wb_verlauf") return verlauf;
      if (befehl === "wb_protokoll") {
        const e = (args as { ereignis: BrettEreignis }).ereignis;
        verlauf = [...verlauf, e.art === "wb_frage_beantwortet" ? { ...e, richtig: e.gewaehlt === 1 } : e];
      }
      return null;
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    tutorBrett.setze(null);
    chat.setze({ frage: null, spielt: null });
    vi.restoreAllMocks();
  });

  it("sit in their slots", () => {
    expect(gefuellt("inhalt")).toBe(true);
    expect(gefuellt("ebene")).toBe(true);
  });

  it("keeps a check question after a wrong answer, tells nothing, rings where to look, and goes once right (test point 6)", async () => {
    const beantwortet = vi.fn();
    const frage = { ...KF, brett: "B1" };
    chat.setze({ frage });
    const zeige = () =>
      act(async () =>
        root.render(
          <>
            <ChatFrage frage={frage} onBeantwortet={beantwortet} onFehler={() => {}} />
            <Nachsehen stand={{ id: "B1", elemente: [] } as never} kisten={new Map([["R", { x: 0, y: 0, b: 200, h: 100 }]])} />
          </>,
        ),
      );
    await zeige();
    const knoepfe = () => [...box.querySelectorAll<HTMLButtonElement>(".chat-frage-knopf")];
    expect(box.querySelector(".chat-frage-kopf")?.textContent).toBe("Kontrollfrage");
    expect(box.querySelector(".brett-zeichen")).toBeNull();

    await act(async () => knoepfe()[0].click());
    expect(beantwortet).not.toHaveBeenCalled();
    expect(chat.zustand().frage?.frage).toBe("K1");
    expect(knoepfe()[0].className).toContain("falsch");
    expect(knoepfe()[0].disabled).toBe(true);
    expect(box.querySelector(".chat-frage-hinweis")?.textContent).toBe("Nicht ganz. Schau auf die markierte Stelle.");
    expect(box.querySelector(".chat-frage-kopf")?.textContent).toBe("Kontrollfrage1. Versuch");
    // Nothing tells the right answer: no explanation, no "Falsch." to the tutor.
    expect(box.textContent).not.toContain("Paket als");
    // The shell says the log grew: the board rings the place.
    await gewachsen();
    expect(box.querySelector("svg.brett-zeichen rect.rahmen")).not.toBeNull();

    await act(async () => knoepfe()[1].click());
    expect(beantwortet).toHaveBeenCalledWith("das Paket", true, undefined);
    expect(chat.zustand().frage).toBeNull();
    await gewachsen();
    expect(box.querySelector(".brett-zeichen")).toBeNull();
  });

  it("lists the answers one below the other with A, B, C as in the design, keys a, b, c, and keeps wrong tries from the log", async () => {
    verlauf = [BLOCK, KF, { art: "wb_frage_beantwortet", brett: "B1", frage: "K1", gewaehlt: 0, richtig: false }];
    const beantwortet = vi.fn();
    const frage = { ...KF, brett: "B1" };
    chat.setze({ frage });
    // Mounted anew (another board and back, or a restart): the wrong try still shows.
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={beantwortet} onFehler={() => {}} />));
    const knoepfe = () => [...box.querySelectorAll<HTMLButtonElement>(".chat-frage-knopf")];
    expect(knoepfe().map((b) => b.querySelector(".chat-frage-nr")?.textContent)).toEqual(["A", "B"]);
    expect(knoepfe()[0].className).toContain("falsch");
    expect(box.querySelector(".chat-frage-hinweis")?.textContent).toBe("Nicht ganz. Schau auf die markierte Stelle.");
    expect(box.querySelector(".chat-frage-kopf")?.textContent).toBe("Kontrollfrage1. Versuch");
    // The struck one takes no key; "b" answers.
    const cf = box.querySelector<HTMLElement>('[data-testid="chat-frage"]')!;
    await act(async () => cf.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })));
    expect(vi.mocked(invoke).mock.calls.filter((c) => c[0] === "wb_protokoll")).toHaveLength(0);
    await act(async () => cf.dispatchEvent(new KeyboardEvent("keydown", { key: "B", bubbles: true })));
    expect(beantwortet).toHaveBeenCalledWith("das Paket", true, undefined);
  });

  it("waits with a check question until the block it follows is played (design: the question after the block)", async () => {
    const frage = { ...KF, brett: "B1" };
    chat.setze({ frage, spielt: { brett: "B1", block: "BL1", kachel: "R" } });
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={() => {}} onFehler={() => {}} />));
    expect(box.querySelector('[data-testid="chat-frage"]')).toBeNull();
    await act(async () => chat.setze({ spielt: null }));
    expect(box.querySelector('[data-testid="chat-frage"]')).not.toBeNull();
  });

  it("shows In eigenen Worten with empty connected points that fill with what he said (test point 7)", async () => {
    verlauf = [BLOCK, { art: "wb_frage_offen", brett: "B1", frage: "E1", form: "eigene_worte", text: "Der Unterschied?", punkte: ["Phase", "Gruppe", "verschieden"] }];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
    // While the block before it plays, the question waits.
    chat.setze({ spielt: { brett: "B1", block: "BL1", kachel: "R" } });
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelector('[data-testid="frage-offen"]')).toBeNull();
    await act(async () => chat.setze({ spielt: null }));
    const punkte = () => [...box.querySelectorAll(".frage-punkt")];
    expect(punkte().map((p) => p.textContent)).toEqual(["noch offen", "noch offen", "noch offen"]);
    expect(box.querySelector(".frage-kopf")?.textContent).toBe("In eigenen Worten0 von 3");

    verlauf = [...verlauf, { art: "wb_frage_bewertet", brett: "B1", frage: "E1", urteil: "allein", punkt: 0, text: "ein Berg" }, { art: "wb_frage_bewertet", brett: "B1", frage: "E1", urteil: "allein", punkt: 1, text: "das Paket" }];
    await gewachsen();
    expect(punkte().map((p) => p.textContent)).toEqual(["ein Berg", "das Paket", "noch offen"]);
    expect(punkte().map((p) => p.className)).toEqual(["frage-punkt voll", "frage-punkt voll", "frage-punkt"]);
    expect(box.querySelector(".frage-kopf")?.textContent).toBe("In eigenen Worten2 von 3");

    // Elsewhere than the page Tutor the board's questions do not show.
    await act(async () => root.render(<FragenImFenster ansicht="lernen" />));
    expect(box.querySelector('[data-testid="frage-offen"]')).toBeNull();
  });

  it("does not duplicate normal tutor chat messages into IN EIGENEN WORTEN (#1929)", async () => {
    verlauf = [BLOCK, { art: "wb_frage_offen", brett: "B1", frage: "E1", form: "eigene_worte", text: "Begründe die Niveauabstoßung.", punkte: ["Kopplung", "Abstand"] }];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Störungstheorie" });
    let frage: string | null = null;
    const z = freiSteuerung.zustand();
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => ({ ...z, frage }));
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelector(".frage-kopf")?.textContent).toBe("In eigenen Worten0 von 2");

    // Normal chat/sketch requests sent via „oder schreib hier …“ must stay in the main chat only.
    frage = "Zeichne mir bitte kurz auf der Tafel eine Skizze zur Niveauabstoßung.";
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    frage = "Warum ist die Energiekorrektur zweiter Ordnung negativ?";
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelectorAll(".frage-du")).toHaveLength(0);
    expect(box.textContent).not.toContain("Zeichne mir bitte");
    expect(box.textContent).not.toContain("Energiekorrektur");

    // Evaluated points still fill the box as intended.
    verlauf = [...verlauf, { art: "wb_frage_bewertet", brett: "B1", frage: "E1", urteil: "allein", punkt: 0, text: "Off-Diagonalelemente koppeln" }];
    await gewachsen();
    expect(box.querySelector(".frage-kopf")?.textContent).toBe("In eigenen Worten1 von 2");
    expect(box.querySelector(".frage-punkt.voll")?.textContent).toBe("Off-Diagonalelemente koppeln");
  });

  it("keeps what he sends while a question stands as its transcript, not what asked it (test point 28)", async () => {
    verlauf = [BLOCK, { art: "wb_frage_offen", brett: "B1", frage: "W1", form: "was_waere_wenn", text: "Und wenn die Ladung negativ ist?" }];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
    // The message that made the tutor ask is still running when the question comes.
    let frage: string | null = "Zeig mir das Feld einer Punktladung.";
    const z = freiSteuerung.zustand();
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => ({ ...z, frage }));
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelector(".frage-kopf")?.textContent).toBe("Was wäre wenn");
    expect(box.querySelector(".frage-du")).toBeNull();
    frage = null;
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    frage = "Dann zeigt das Feld hinein.";
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelector(".frage-du")?.textContent).toBe("Du Dann zeigt das Feld hinein.");
  });

  it("shows Feynman large: the talk on the left, the questions with short answer and tick on the right (test point 27)", async () => {
    verlauf = [
      BLOCK,
      { art: "wb_frage_offen", brett: "B1", frage: "N1", form: "feynman", text: "Wieso zerläuft ein Wellenpaket?" },
      { art: "wb_frage_bewertet", brett: "B1", frage: "N1", urteil: "allein", text: "verschieden schnell" },
      { art: "wb_frage_offen", brett: "B1", frage: "N2", form: "feynman", text: "Welche Teile, wieso?" },
    ];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    const f = box.querySelector('[data-testid="frage-offen"]')!;
    expect(f.className).toBe("frage-offen frage-feynman");
    expect([...f.querySelectorAll(".frage-gespraech .frage-text")].map((p) => p.textContent)).toEqual(["Wieso zerläuft ein Wellenpaket?", "Welche Teile, wieso?"]);
    const zeilen = [...f.querySelectorAll(".frage-liste li")];
    expect(zeilen.map((li) => li.querySelector(".frage-zeichen")?.getAttribute("aria-label"))).toEqual(["allein gewusst", "offen"]);
    expect(zeilen[0].textContent).toBe("✓Wieso zerläuft ein Wellenpaket?verschieden schnell");
  });

  it("gives way to a plan proposal that came after it: one thing in the window (test Z2, Z-E3)", async () => {
    verlauf = [BLOCK, { art: "wb_frage_offen", brett: "B1", frage: "N1", form: "feynman", text: "Wieso zerläuft ein Wellenpaket?" }];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelector('[data-testid="frage-offen"]')).not.toBeNull();
    // "Mach mir eine Lektion über das Gaußsche Gesetz." during the talk: his proposal is the newest answer.
    const z = freiSteuerung.zustand();
    const antwort = "Daraus mache ich drei Schritte:\n1. Fluss\n2. Gaußfläche\n3. Beispiele\nPasst das?";
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => ({
      ...z,
      stand: { bereit: true, grund: null, budget: null, laeuft: false, verlauf: [{ frage: "Mach mir eine Lektion über das Gaußsche Gesetz.", antwort }] },
    }));
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelector('[data-testid="frage-offen"]')).toBeNull();
  });

  it("makes the window small again once every question of the talk is judged and his turn is over (0.7, A5)", async () => {
    verlauf = [
      BLOCK,
      { art: "wb_frage_offen", brett: "B1", frage: "N1", form: "feynman", text: "Wieso zerläuft ein Wellenpaket?" },
      { art: "wb_frage_bewertet", brett: "B1", frage: "N1", urteil: "allein", text: "verschieden schnell" },
      { art: "wb_frage_offen", brett: "B1", frage: "N2", form: "feynman", text: "Welche Teile, wieso?" },
      { art: "wb_frage_bewertet", brett: "B1", frage: "N2", urteil: "korrigiert", text: "die Wellen der Summe" },
    ];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    expect(box.querySelector('[data-testid="frage-offen"]')).toBeNull();
  });
});
