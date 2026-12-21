// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { VaultSummary } from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { VaultContext } from "../vault";
import type { Karte, McAntwort, SitzungsWirkung, Wiederholen as Heute, WiederholenApi } from "./api";
import { Wiederholen } from "./Wiederholen";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ text: "ok", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] })),
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

vi.mock("../notizen/SeitenEditor", () => ({
  default: ({ anfang, bereich, onAendern }: { anfang: string; bereich: string; onAendern: (t: string) => void }) => (
    <textarea aria-label={bereich} defaultValue={anfang} onChange={(e) => onAendern(e.target.value)} />
  ),
}));

function mcKarte(id: string, frage: string): Karte {
  return {
    id,
    art: "mc",
    frage,
    auftrag: "Erst eigene Stichworte, dann die Optionen",
    antwort: "Vollständige Erklärung.",
    gueltig_wenn: null,
    grenzfaelle: [],
    fallen: [],
    optionen: [
      { index: 2, text: "Option A" },
      { index: 0, text: "Option B (richtig)" },
      { index: 1, text: "Option C" },
    ],
    richtig: [0],
    stichworte_zuerst: true,
    ohne_optionen: false,
    thema_titel: "Mechanik",
    quelle: null,
    luecke: null,
    thema: "T1",
    eintippen: false,
  };
}

const OHNE_OPTIONEN: Karte = {
  id: "K_FREI",
  art: "formel",
  frage: "Wie lautet der Impulssatz?",
  auftrag: "",
  antwort: "$F = dp/dt$",
  gueltig_wenn: null,
  grenzfaelle: [],
  fallen: [],
  optionen: [],
  richtig: [],
  stichworte_zuerst: false,
  ohne_optionen: false,
  thema_titel: "Mechanik",
  quelle: null,
  luecke: null,
  thema: "T1",
  eintippen: false,
};

const WIRKUNG: SitzungsWirkung = { karten: 2, haelt_tage: 7, gewusst: 2, muehe: 0, nicht_gewusst: 0, hakte: [] };

function mockApi(karten: Karte[]) {
  const heute: Heute = { karten, minuten: 2, neue_pausiert: false, rueckstand: false, wartet_auf_stufe: false };
  return {
    heute: vi.fn(async () => heute),
    starten: vi.fn(async () => "S1"),
    bewerten: vi.fn(async () => null),
    mc: vi.fn(async (_s: string, _k: string, a: McAntwort) => ({
      richtig: a.gewaehlt.includes(0),
      note: a.gewaehlt.includes(0) ? 3 : 1,
    })),
    eintippen: vi.fn(async () => ({ richtig: true, note: 3, erwartet: "" })),
    eintippenKorrigieren: vi.fn(async () => ({ richtig: true, note: 3, erwartet: "" })),
    beenden: vi.fn(async () => WIRKUNG),
    schlecht: vi.fn(async () => {}),
    markieren: vi.fn(async () => {}),
    entwurf: vi.fn(async () => ({ id: "K1", felder: [], gesperrt: null, stand: "s1" })),
    speichern: vi.fn(async () => ({ karte: karten[0], stand: "s2" })),
  } satisfies WiederholenApi;
}

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel.remove();
});

async function zeige(a: WiederholenApi) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  const nav = { geheZu: vi.fn(), lernpfad: vi.fn() } as unknown as Navigation;
  const vault = { vault: { root: "/vault" } as VaultSummary, wechsle: () => {}, fehler: null };
  await act(async () =>
    root!.render(
      <VaultContext.Provider value={vault}>
        <NavigationKontext.Provider value={nav}>
          <Wiederholen api={a} />
        </NavigationKontext.Provider>
      </VaultContext.Provider>,
    ),
  );
  await act(async () => {});
}

async function taste(key: string, mods: KeyboardEventInit = {}) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...mods }));
  });
  await act(async () => {});
}

const knopf = (name: string) =>
  [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name)) as HTMLButtonElement | undefined;

describe("Abfrage-Modus & Auf-und-Ab-Rhythmus (#2641)", () => {
  it("switches directly between Auswahl (leicht) and Frei antworten (schwer) and moves focus cleanly", async () => {
    const a = mockApi([mcKarte("K1", "Frage 1")]);
    await zeige(a);

    // Mode bar is present for MC-capable cards.
    const leiste = wurzel.querySelector('[data-testid="abfrage-modus"]')!;
    expect(leiste).not.toBeNull();

    // Switch to Auswahl (leicht): options appear immediately, focus lands on the first option.
    await act(async () => knopf("Auswahl (leicht)")!.click());
    expect(knopf("Auswahl (leicht)")!.getAttribute("aria-pressed")).toBe("true");
    const optionen = [...wurzel.querySelectorAll<HTMLButtonElement>("button.karte-option")];
    expect(optionen).toHaveLength(3);
    expect(document.activeElement).toBe(optionen[0]);

    // Switch to Frei antworten (schwer): options disappear, open recall + Auswahl-Hilfe appear, focus lands on Antwort zeigen.
    await act(async () => knopf("Frei antworten (schwer)")!.click());
    expect(knopf("Frei antworten (schwer)")!.getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelectorAll("button.karte-option")).toHaveLength(0);
    const zeigen = knopf("Antwort zeigen")!;
    expect(zeigen).toBeTruthy();
    expect(knopf("Auswahl-Hilfe")).toBeTruthy();
    expect(document.activeElement).toBe(zeigen);

    // Answering open recall rates via api.bewerten (no format change).
    await act(async () => zeigen.click());
    await taste("3");
    expect(a.bewerten).toHaveBeenCalledWith("S1", "K1", 3);
    expect(a.mc).not.toHaveBeenCalled();
  });

  it("steps up to open recall after a confident MC answer in Auf & Ab rhythm, and drops back with Auswahl-Hilfe on a struggle", async () => {
    const a = mockApi([mcKarte("K1", "Frage 1"), mcKarte("K2", "Frage 2"), mcKarte("K3", "Frage 3")]);
    await zeige(a);

    // Enable Auf & Ab rhythm: starts on Auswahl (leicht).
    await act(async () => knopf("Auf & Ab")!.click());
    expect(knopf("Auf & Ab")!.getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelectorAll("button.karte-option")).toHaveLength(3);

    // Confident correct MC answer on K1 (option 2 has index 0 = right).
    await taste("2");
    await taste("Enter", { ctrlKey: true });
    expect(a.mc).toHaveBeenCalledWith("S1", "K1", { stichworte: "", weiss_nicht: false, gewaehlt: [0] });
    // Advance to K2: rhythm stepped up to open recall (Frei antworten).
    await taste(" ");
    expect(wurzel.querySelector('[data-testid="frage"]')?.textContent).toContain("Frage 2");
    expect(wurzel.querySelectorAll("button.karte-option")).toHaveLength(0);
    expect(knopf("Antwort zeigen")).toBeTruthy();
    expect(wurzel.querySelector('[data-testid="rhythmus-hinweis"]')?.textContent).toContain("frei aus dem Kopf");

    // Struggle on K2: click Auswahl-Hilfe to gently reveal options.
    await act(async () => knopf("Auswahl-Hilfe")!.click());
    const k2Optionen = [...wurzel.querySelectorAll<HTMLButtonElement>("button.karte-option")];
    expect(k2Optionen).toHaveLength(3);
    expect(document.activeElement).toBe(k2Optionen[0]);
    expect(wurzel.querySelector('[data-testid="rhythmus-hinweis"]')?.textContent).toContain("Auswahl-Hilfe");

    // Even if K2 is now answered right with Auswahl-Hilfe, K3 stays on Auswahl (does not immediately escalate).
    await taste("2");
    await taste("Enter", { ctrlKey: true });
    await taste(" ");
    expect(wurzel.querySelector('[data-testid="frage"]')?.textContent).toContain("Frage 3");
    expect(wurzel.querySelectorAll("button.karte-option")).toHaveLength(3);
  });

  it("drops back to Auswahl-Hilfe on the next card after a low self-rating (1 or 2) in Auf & Ab rhythm", async () => {
    const a = mockApi([mcKarte("K1", "Frage 1"), mcKarte("K2", "Frage 2"), mcKarte("K3", "Frage 3")]);
    await zeige(a);

    await act(async () => knopf("Auf & Ab")!.click());
    // Solve K1 cleanly -> escalates K2 to open recall.
    await taste("2");
    await taste("Enter", { ctrlKey: true });
    await taste(" ");
    expect(knopf("Antwort zeigen")).toBeTruthy();

    // Rate K2 as 2 ("Mit Mühe" = struggle) -> K3 comes with Auswahl-Hilfe.
    await act(async () => knopf("Antwort zeigen")!.click());
    await taste("2");
    expect(a.bewerten).toHaveBeenCalledWith("S1", "K2", 2);
    expect(wurzel.querySelector('[data-testid="frage"]')?.textContent).toContain("Frage 3");
    expect(wurzel.querySelectorAll("button.karte-option")).toHaveLength(3);
    expect(wurzel.querySelector('[data-testid="rhythmus-hinweis"]')?.textContent).toContain("Auswahl-Hilfe");
  });

  it("supports full keyboard navigation: ArrowDown/ArrowUp, digits, Enter/Ctrl+Enter, Alt+M and Alt+A", async () => {
    const a = mockApi([mcKarte("K1", "Frage 1")]);
    await zeige(a);

    // Alt+M switches directly to Auswahl (leicht) when in stichworte.
    const feld = wurzel.querySelector("textarea");
    feld?.blur();
    await taste("m", { altKey: true });
    const optionen = [...wurzel.querySelectorAll<HTMLButtonElement>("button.karte-option")];
    expect(optionen).toHaveLength(3);
    expect(document.activeElement).toBe(optionen[0]);

    // ArrowDown moves focus through options cyclically, ArrowUp moves back.
    await taste("ArrowDown");
    expect(document.activeElement).toBe(optionen[1]);
    await taste("ArrowDown");
    expect(document.activeElement).toBe(optionen[2]);
    await taste("ArrowDown");
    expect(document.activeElement).toBe(optionen[0]);
    await taste("ArrowUp");
    expect(document.activeElement).toBe(optionen[2]);

    // Alt+M toggles to Frei antworten (schwer), Alt+A opens Auswahl-Hilfe again.
    await taste("m", { altKey: true });
    expect(wurzel.querySelectorAll("button.karte-option")).toHaveLength(0);
    expect(document.activeElement).toBe(knopf("Antwort zeigen"));

    await taste("a", { altKey: true });
    const wiederOptionen = [...wurzel.querySelectorAll<HTMLButtonElement>("button.karte-option")];
    expect(wiederOptionen).toHaveLength(3);
    expect(document.activeElement).toBe(wiederOptionen[0]);

    // Digit selects option 2, Ctrl+Enter submits while focus is on an option button.
    await taste("2");
    await taste("Enter", { ctrlKey: true });
    expect(a.mc).toHaveBeenCalledWith("S1", "K1", { stichworte: "", weiss_nicht: false, gewaehlt: [0] });
  });

  it("gives every new mode and Auswahl-Hilfe button a non-empty hover tooltip (title) and aria-label", async () => {
    const a = mockApi([mcKarte("K1", "Frage 1")]);
    await zeige(a);

    const modusKnoepfe = [...wurzel.querySelectorAll<HTMLButtonElement>('[data-testid="abfrage-modus"] button')];
    expect(modusKnoepfe).toHaveLength(3);
    for (const b of modusKnoepfe) {
      expect(b.getAttribute("title")?.trim().length).toBeGreaterThan(0);
      expect(b.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
    }

    await act(async () => knopf("Frei antworten (schwer)")!.click());
    const hilfe = knopf("Auswahl-Hilfe")!;
    expect(hilfe).toBeTruthy();
    expect(hilfe.getAttribute("title")?.trim().length).toBeGreaterThan(0);
    expect(hilfe.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
  });

  it("does not show the mode bar on cards without multiple-choice options", async () => {
    const a = mockApi([OHNE_OPTIONEN]);
    await zeige(a);
    expect(wurzel.querySelector('[data-testid="abfrage-modus"]')).toBeNull();
    expect(knopf("Auswahl-Hilfe")).toBeUndefined();
  });
});
