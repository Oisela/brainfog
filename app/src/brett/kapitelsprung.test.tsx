// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { PlanStand } from "../../../typen/PlanStand";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { BrettFlaeche } from "./BrettFlaeche";
import { chat } from "./chat";
import { abspiel, plan, planWeiter } from "./lektion";
import { PunkteUebersicht } from "./PunkteLeiste";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const text = (id: string, x: number) => ({ art: "text", id, text: id, wer: "tutor", x, y: 0 }) as BrettLiegend;
const blatt = (id: string, aufgabe: string, x: number) =>
  ({ art: "loesungsblatt", id, ziel: "01M61H2D000000000000000X01", aufgabe, x, y: 0, b: 20, h: 10, wer: "tutor" }) as unknown as BrettLiegend;
const schritt = (titel: string, stand: string, kacheln: string[] = [], teile: unknown[] = []) => ({ titel, stand, kacheln, teile });
const teil = (titel: string, hauptkachel?: string) => ({ titel, stand: "kommend", teile: [], weg: { nummer: "", hauptkachel, zustand: "kommt", nebenkacheln: [], platz: [0, 0, 1, 1] } });

describe("Kapitelsprung: das Whiteboard geht mit", () => {
  let box: HTMLDivElement;
  let root: Root;
  let st: PlanStand;
  let elemente: BrettLiegend[];
  let blick: { id: string; schritt: string; gruppe: string[] } | undefined;
  const masse = { offsetLeft: "left", offsetTop: "top" } as const;
  const alt = ["offsetLeft", "offsetTop", "offsetWidth", "offsetHeight"].map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);

  beforeEach(() => {
    for (const [k, s] of Object.entries(masse))
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return parseFloat(this.style[s]) || 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 200 });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 100 });
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    // He jumped back to step 1: step 2 is „to come“ again, its tiles still lie there. Step 3 has none.
    st = {
      plan: "P", ablauf: "lektion", fertig: false, selbst: true,
      schritte: [schritt("Eins", "aktuell", ["K1"]), schritt("Zwei", "kommend", ["K2"], [teil("a", "K2"), teil("b", "K2B")]), schritt("Drei", "kommend")],
    } as unknown as PlanStand;
    elemente = [text("K1", 0), text("K2", 300), text("K2B", 600)];
    blick = { id: "K1", schritt: "B1:1", gruppe: ["K1"] };
    vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "tutor_lektion_stand") return st;
      if (befehl === "brett_lesen") return { elemente };
      if (befehl === "brett_anhaengen") {
        elemente = [...elemente, (args as { ereignis: { element: BrettLiegend } }).ereignis.element];
        return { elemente };
      }
      return null;
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    plan.leere();
    abspiel.leere();
    vi.restoreAllMocks();
    for (const [k, d] of alt) {
      if (d) Object.defineProperty(HTMLElement.prototype, k, d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    }
  });

  const male = () =>
    act(async () =>
      root.render(
        <>
          <PunkteUebersicht stand={st} titel="Lektion" brett="B" />
          <BrettFlaeche stand={{ id: "B", titel: "Lektion", elemente, fremde: [], verbindungen: [], schritte: [], gemeldet: [] }} blick={blick} />
        </>,
      ),
    );
  /** World x in the middle of the 800 px view. */
  const mitte = () => {
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
    return (400 - Number(m[1])) / Number(m[3]);
  };
  const waehle = async (eintrag: string) => {
    await act(async () => box.querySelector<HTMLButtonElement>(".plan-schritt")!.click());
    const knopf = [...box.querySelectorAll<HTMLButtonElement>(".plan-menue button")].find((b) => b.textContent!.endsWith(eintrag))!;
    await act(async () => knopf.click());
  };
  const zumTutor = () => box.querySelector<HTMLButtonElement>(".brett-zum-tutor");
  const wische = () => act(async () => void box.querySelector(".brett-raum")!.dispatchEvent(new WheelEvent("wheel", { deltaX: 900, bubbles: true, cancelable: true })));

  it("goes to a later step that still has its tiles, and to the tile of a part", async () => {
    await male();
    expect(mitte()).toBeCloseTo(100, 0);
    await waehle("Zwei");
    expect(mitte()).toBeCloseTo(3100, 0);
    await waehle("b");
    expect(mitte()).toBeCloseTo(6100, 0);
  });

  it("stays where it is for a step with nothing on the board, then goes with the tutor's next block", async () => {
    await male();
    await waehle("Drei");
    expect(mitte()).toBeCloseTo(100, 0);
    elemente = [...elemente, text("K3", 900)];
    blick = { id: "K3", schritt: "B3:1", gruppe: ["K3"] };
    await male();
    expect(mitte()).toBeCloseTo(9100, 0);
  });

  it("takes the view back after he moved it, and „Zum Tutor“ leads to the chapter, not to the old block", async () => {
    await male();
    await wische();
    expect(zumTutor()).not.toBeNull();
    await waehle("Zwei");
    expect(mitte()).toBeCloseTo(3100, 0);
    expect(zumTutor()).toBeNull();
    await wische();
    await act(async () => zumTutor()!.click());
    expect(mitte()).toBeCloseTo(3100, 0);
    // The old block plays on: the view stays at the chapter. The next block takes it.
    blick = { id: "K1", schritt: "B1:2", gruppe: ["K1"] };
    await male();
    expect(mitte()).toBeCloseTo(3100, 0);
    blick = { id: "K2B", schritt: "B2:1", gruppe: ["K2B"] };
    await male();
    expect(mitte()).toBeCloseTo(6100, 0);
  });

  it("lays the prepared tile of a chapter not reached yet and goes there", async () => {
    blick = undefined;
    abspiel.beginne("B", [{ punkt: 2, tafel: "T3", fragen: [], formeln: [], drehbuch: [{ satz: "Drittes Kapitel.", befehle: [] }] }]);
    await male();
    await waehle("Drei");
    expect(elemente.at(-1)).toMatchObject({ art: "tafel", ziel: "T3" });
    await male();
    const x = (elemente.at(-1) as unknown as { x: number }).x;
    expect(mitte()).toBeCloseTo(x * 10 + 100, 0);
  });

  it("starts a task with prepared theory as if he came to it: its order first, the theory laid by the core on „Weiter“", async () => {
    blick = undefined;
    elemente = [blatt("L1", "1", 0), blatt("L2", "2", 300)];
    st = { ...st, ablauf: "uebung", schritte: [schritt("Aufgabe 1", "aktuell", ["L1", "L2"]), schritt("Aufgabe 2", "kommend")] } as unknown as PlanStand;
    abspiel.beginne("B", [{ punkt: 1, tafel: "T2", fragen: [], formeln: [], drehbuch: [{ satz: "Theorie zu Aufgabe 2.", befehle: [] }] }]);
    vi.mocked(freiSteuerung.frage).mockImplementation(async (f, k, ruf) => {
      await ruf!(f, k, () => {});
      return true;
    });
    const rufe: unknown[] = [];
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "wb_ab_punkt") st = { ...st, schritte: [{ ...st.schritte[0], stand: "besucht" }, { ...st.schritte[1], stand: "aktuell" }] };
      if (befehl === "tutor_lektion_weiter") rufe.push((args as { nochmal: boolean }).nochmal ? "Aufgabe nochmal" : "weiter");
      if (["brett_anhaengen", "tutor_uebung_theorie_abschnitt"].includes(befehl)) rufe.push(befehl);
      if (befehl === "tutor_uebung_theorie_abschnitt") return 1;
      if (befehl === "brett_lesen") return { elemente };
      return befehl === "tutor_lektion_stand" ? st : null;
    });
    await male();
    await waehle("Aufgabe 2");
    expect(rufe).toEqual(["Aufgabe nochmal"]);
    expect(mitte()).toBeCloseTo(3100, 0);
    await act(async () => planWeiter("B"));
    // The core lays the tile left of the sheet and logs it; the app lays nothing itself.
    expect(rufe).toEqual(["Aufgabe nochmal", "tutor_uebung_theorie_abschnitt"]);
    expect(chat.zustand().satz).toBe("Theorie zu Aufgabe 2.");
  });

  it("goes to the sheet of the task in an exercise", async () => {
    blick = undefined;
    elemente = [blatt("L1", "1", 0), blatt("L2", "2", 300)];
    st = { ...st, ablauf: "uebung", schritte: [schritt("Aufgabe 1", "aktuell", ["L1", "L2"]), schritt("Aufgabe 2", "kommend")] } as unknown as PlanStand;
    await male();
    vi.mocked(invoke).mockImplementation(async (befehl) => {
      if (befehl === "wb_ab_punkt") st = { ...st, schritte: [{ ...st.schritte[0], stand: "besucht" }, { ...st.schritte[1], stand: "aktuell" }] };
      return befehl === "tutor_lektion_stand" ? st : null;
    });
    await waehle("Aufgabe 2");
    expect(mitte()).toBeCloseTo(3100, 0);
  });
});
