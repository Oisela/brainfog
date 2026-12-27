// @vitest-environment happy-dom
import { act, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BrettStand } from "../../../typen/BrettStand";
import { ChatFrage } from "../tutor/frei/ChatFrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { chat } from "./chat";
import { FrageKarte } from "./FrageKarte";
import { BrettKontext } from "./karten";
import { useKartenPlatz } from "./kontrollkarte";
import { tutorBrett } from "./seite";
import { BrettFenster } from "./BrettFenster";
import type { BrettApi } from "./api";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAND = { id: "B1", titel: "Wellen", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
const KARTE = {
  id: "K1",
  art: "frage" as const,
  frage: "F1",
  text: "Was läuft?",
  optionen: [{ text: "die Phase" }, { text: "das Paket" }],
  richtig: [0],
  x: 0,
  y: 0,
  b: 36,
  h: 20,
};
const FRAGE = { art: "wb_frage", brett: "B1", frage: "F1", form: "kontrollfrage", text: "Was läuft?", optionen: KARTE.optionen, kachel: "H" };

let box: HTMLDivElement;
let wurzel: Root;
beforeEach(() => {
  box = document.createElement("div");
  document.body.append(box);
  wurzel = createRoot(box);
});
afterEach(() => {
  act(() => wurzel.unmount());
  box.remove();
  tutorBrett.setze(null);
  chat.setze({ frage: null, satz: null, angehalten: false, halt: false, spielt: null });
});

function Platz() {
  return <span data-testid="platz">{useKartenPlatz("F1") ? "da" : "weg"}</span>;
}

async function zeige(verlauf: Record<string, unknown>[]) {
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === "wb_verlauf" ? verlauf : undefined));
  await act(async () => {
    wurzel.render(
      <BrettKontext.Provider value={STAND}>
        <FrageKarte el={KARTE} style={{}} />
        <Platz />
      </BrettKontext.Provider>,
    );
  });
}

describe("Kontrollkarte (KW4, point 6)", () => {
  it("gives the tutor bar its inside while the question is open", async () => {
    await zeige([FRAGE]);
    expect(box.querySelector('[data-testid="platz"]')?.textContent).toBe("da");
    expect(box.querySelector(".brett-kontrolle")?.getAttribute("data-offen")).toBe("true");
  });

  it("stays with its result once answered: the wrong try struck out, the right one marked", async () => {
    await zeige([
      FRAGE,
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 1, richtig: false },
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 0, richtig: true },
    ]);
    expect(box.querySelector('[data-testid="platz"]')?.textContent).toBe("weg");
    const li = [...box.querySelectorAll(".brett-kontrolle li")];
    expect(li.map((l) => l.className)).toEqual(["richtig", "falsch"]);
  });

  it("keeps the question and options rendered in Kontrollkarte when freiSteuerung.frisch() runs after BrettFenster loads wb_verlauf (#3079)", async () => {
    const stand = { ...STAND, elemente: [KARTE] } as unknown as BrettStand;
    const brettApi: BrettApi = {
      liste: async () => [],
      lesen: async () => stand,
      anlegen: async () => {
        throw new Error("unused");
      },
      anhaengen: async () => stand,
      wache: async () => {},
      bei: async () => () => {},
      verlauf: async () => [FRAGE],
      beiVerlauf: async () => () => {},
    };
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "wb_verlauf") return [FRAGE];
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      return null;
    });

    function PortalHost() {
      const f = useSyncExternalStore(chat.abonniere, () => chat.zustand().frage);
      const platz = useKartenPlatz(f?.frage);
      if (!f || !platz) return null;
      return createPortal(<ChatFrage frage={f} onBeantwortet={() => {}} onFehler={() => {}} />, platz);
    }

    await act(async () => {
      tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
      wurzel.render(
        <>
          <BrettFenster id="B1" api={brettApi} />
          <PortalHost />
        </>,
      );
    });
    await act(() => vi.waitFor(() => expect(chat.zustand().frage?.frage).toBe("F1")));

    // Simulate the racing frisch() call right after BrettFenster populated chat.frage.
    await act(async () => {
      await freiSteuerung.frisch();
    });

    expect(chat.zustand().frage?.frage).toBe("F1");
    const karte = box.querySelector(".brett-kontrolle");
    expect(karte?.textContent).toContain("Was läuft?");
    expect(karte?.textContent).toContain("die Phase");
    expect(karte?.textContent).toContain("das Paket");
  });
});
