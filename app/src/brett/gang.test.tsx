// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BrettStand } from "../../../typen/BrettStand";
import { Verdeckt } from "./gang.platz";
import { fahrziel, inTauschReihe } from "./gang";
import { KACHEL_FAHREN, entzerre } from "./geometrie";
import { chat } from "./chat";
import { ChatFrage, VORHER_UNKLAR, WEISS_NICHT } from "../tutor/frei/ChatFrage";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { hoereTutorAnfragen } from "../tutor/anfrage";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), isTauri: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KISTEN = new Map([
  ["K1", { x: 0, y: 0, b: 300, h: 80 }],
  ["K2", { x: 0, y: 100, b: 300, h: 80 }],
]);
const gang = (nummer: number, denkfrage: boolean, aufgedeckt: boolean, mehr: { tafeln?: string[]; fassung?: string; fruehere?: string[] } = {}) => ({ nummer, denkfrage, aufgedeckt, anlaeufe: 1, weiss_nicht: 0, vorher_unklar: 0, tafeln: [] as string[], fruehere: [] as string[], nebenkacheln: 0, ...mehr });
const punkt = (n: number, zustand: string, g: ReturnType<typeof gang>) => ({
  titel: `S${n}`,
  stand: "aktuell",
  teile: [],
  weg: { nummer: String(n), hauptkachel: `K${n}`, zustand, nebenkacheln: [], platz: [0, 0, 1, 1], gang: g },
});
const planStand = (zweiteAktuell: boolean) => ({
  plan: "P",
  ablauf: "lektion",
  fertig: false,
  selbst: true,
  schritte: [punkt(1, zweiteAktuell ? "fertig" : "aktuell", gang(1, true, true)), punkt(2, zweiteAktuell ? "aktuell" : "kommt", gang(2, true, false))],
});

let box: HTMLDivElement;
let root: Root;
let protokoll: Record<string, unknown>[];
beforeEach(() => {
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
  protokoll = [];
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  chat.setze({ frage: null, spielt: null });
  setzeAppSprache("de");
});

const mitPlan = (zweiteAktuell: boolean) =>
  vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
    if (befehl === "tutor_lektion_stand") return planStand(zweiteAktuell);
    if (befehl === "wb_protokoll") protokoll.push((args as { ereignis: Record<string, unknown> }).ereignis);
    if (befehl === "wb_verlauf") return [];
    return null;
  });

describe("Feste Kacheln (NO8)", () => {
  it("blurs a tile whose thinking question waits, and only that one", async () => {
    mitPlan(true);
    const stand: BrettStand = { id: "B1", titel: "Brewster", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    await act(async () => root.render(<Verdeckt stand={stand} kisten={KISTEN} />));
    await act(async () => {});
    const schleier = [...box.querySelectorAll<HTMLElement>('[data-testid="gang-schleier"]')];
    expect(schleier).toHaveLength(1);
    expect(schleier[0].style.top).toBe("100px");
  });

  it("offers „Das Vorherige ist mir noch nicht klar“ at a later tile, logs it and tells the tutor", async () => {
    mitPlan(true);
    const gesagt: string[] = [];
    const weg = hoereTutorAnfragen((a) => gesagt.push(a.text));
    const frage = { brett: "B2", frage: "F2", text: "Was fehlt?", optionen: [{ text: "a" }, { text: "b" }], form: "denkfrage" };
    chat.setze({ frage });
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={() => {}} onFehler={() => {}} />));
    await act(async () => {});
    const knopf = [...box.querySelectorAll("button")].find((b) => b.textContent === VORHER_UNKLAR)!;
    expect([...box.querySelectorAll("button")].some((b) => b.textContent === WEISS_NICHT)).toBe(true);
    await act(async () => knopf.click());
    expect(protokoll).toEqual([{ art: "wb_frage_uebergangen", brett: "B2", frage: "F2", vorher_unklar: true }]);
    expect(gesagt[0]).toContain(VORHER_UNKLAR);
    expect(chat.zustand().frage).toBeNull();
    weg();
  });

  it("has no „Vorherige“ answer at the first tile", async () => {
    mitPlan(false);
    const frage = { brett: "B3", frage: "F1", text: "Wohin?", optionen: [{ text: "a" }, { text: "b" }], form: "denkfrage" };
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={() => {}} onFehler={() => {}} />));
    await act(async () => {});
    const texte = [...box.querySelectorAll("button")].map((b) => b.textContent);
    expect(texte).toContain(WEISS_NICHT);
    expect(texte).not.toContain(VORHER_UNKLAR);
  });

  it("has no „Vorherige“ answer before step 1 (no aktuell step or no plan loaded)", async () => {
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "tutor_lektion_stand") {
        return {
          plan: "P",
          ablauf: "lektion",
          fertig: false,
          selbst: true,
          schritte: [punkt(1, "kommt", gang(1, true, false)), punkt(2, "kommt", gang(2, false, false))],
        };
      }
      if (befehl === "wb_verlauf") return [];
      return null;
    });
    const frage = { brett: "B3a", frage: "F0", text: "Was passiert?", optionen: [{ text: "a" }, { text: "b" }], form: "denkfrage" };
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={() => {}} onFehler={() => {}} />));
    await act(async () => {});
    const texte = [...box.querySelectorAll("button")].map((b) => b.textContent);
    expect(texte).toContain(WEISS_NICHT);
    expect(texte).not.toContain(VORHER_UNKLAR);
  });

  it("waits with a denkfrage while spielt is active and shows localized header (Karte 3527)", async () => {
    mitPlan(false);
    const frage = { brett: "B5", frage: "F5", text: "Was vermutest du?", optionen: [{ text: "a" }, { text: "b" }], form: "denkfrage" };
    chat.setze({ frage, spielt: { brett: "B5", block: "BL1", kachel: "K1" } });
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={() => {}} onFehler={() => {}} />));
    expect(box.querySelector('[data-testid="chat-frage"]')).toBeNull();
    await act(async () => chat.setze({ spielt: null }));
    expect(box.querySelector(".chat-frage-kopf")?.textContent).toBe("Kurz vermuten");
    await act(async () => setzeAppSprache("en"));
    expect(box.querySelector(".chat-frage-kopf")?.textContent).toBe("Quick guess");
  });

  it("signals brief resolution and direct move to tile on „Weiß ich nicht“ (Karte 3527)", async () => {
    mitPlan(false);
    const gesagt: string[] = [];
    const weg = hoereTutorAnfragen((a) => gesagt.push(a.text));
    const frage = { brett: "B6", frage: "F6", text: "Was passiert?", optionen: [{ text: "a" }, { text: "b" }], form: "denkfrage" };
    chat.setze({ frage });
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={() => {}} onFehler={() => {}} />));
    await act(async () => {});
    const knopf = [...box.querySelectorAll("button")].find((b) => b.textContent === WEISS_NICHT)!;
    await act(async () => knopf.click());
    expect(protokoll).toEqual([{ art: "wb_frage_uebergangen", brett: "B6", frage: "F6", weiss_nicht: true }]);
    expect(gesagt[0]).toContain(WEISS_NICHT);
    expect(gesagt[0]).toContain("1–2 Sätzen");
    expect(gesagt[0]).toContain("Kachel");
    expect(chat.zustand().frage).toBeNull();
    weg();
  });

  it("goes to a new tafel, to the tafel made the tile, and to a tile just uncovered (NO8b)", () => {
    const zu = [{ weg: { hauptkachel: "K1", gang: gang(1, true, false) } }];
    const offen = [{ weg: { hauptkachel: "K1", gang: gang(1, true, true) } }];
    const mitTafel = [{ weg: { hauptkachel: "K1", gang: gang(1, true, true, { tafeln: ["T1"] }) } }];
    const getauscht = [{ weg: { hauptkachel: "T1", gang: gang(1, true, true, { tafeln: ["T1"], fassung: "T1", fruehere: ["K1"] }) } }];
    expect(fahrziel(null, zu)).toBeNull();
    expect(fahrziel(zu, offen)).toBe("K1");
    expect(fahrziel(offen, mitTafel)).toBe("T1");
    expect(fahrziel(mitTafel, getauscht)).toBe("T1");
    expect(fahrziel(getauscht, getauscht)).toBeNull();
    // Back from a tafel beside tile 1: the next thinking question takes the view to tile 2.
    const zwei = (frage: boolean) => [{ weg: { hauptkachel: "K1", gang: gang(1, true, true, { tafeln: ["T1"] }) } }, { weg: { hauptkachel: "K2", gang: gang(2, frage, false) } }];
    expect(fahrziel(zwei(false), zwei(true))).toBe("K2");
  });

  it("moves the view to the tafel once it is measured and marks the earlier version (NO8b)", async () => {
    let tafel = false;
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl !== "tutor_lektion_stand") return null;
      const g = tafel ? gang(1, true, true, { tafeln: ["K2"], fassung: "K2", fruehere: ["K1"] }) : gang(1, true, true);
      return { plan: "P", ablauf: "lektion", fertig: false, selbst: true, schritte: [{ titel: "S1", stand: "aktuell", teile: [], weg: { nummer: "1", hauptkachel: tafel ? "K2" : "K1", zustand: "aktuell", nebenkacheln: [], platz: [0, 0, 1, 1], gang: g } }] };
    });
    const ziele: string[] = [];
    const hoer = (e: Event) => ziele.push((e as CustomEvent<string>).detail);
    document.addEventListener(KACHEL_FAHREN, hoer);
    const stand: BrettStand = { id: "B4", titel: "Brewster", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    await act(async () => root.render(<Verdeckt stand={stand} kisten={KISTEN} />));
    await act(async () => {});
    tafel = true;
    const { plan } = await import("./lektion");
    await act(async () => void (await plan.lies("B4")));
    await act(async () => {});
    expect(ziele).toEqual(["K2"]);
    const mark = box.querySelector<HTMLElement>('[data-testid="gang-frueher"]');
    expect(mark?.style.top).toBe("-22px");
    document.removeEventListener(KACHEL_FAHREN, hoer);
  });

  it("lays a taller tafel out in the order of the tile it replaced, so it pushes the next tile, not itself below it (NO8b, Kann 2)", () => {
    // K1 tile, K2 next tile below, T tafel laid last; after the swap T stands where K1 stood, taller.
    const kisten: Record<string, { x: number; y: number; b: number; h: number }> = {
      K1: { x: 400, y: 0, b: 300, h: 80 },
      K2: { x: 0, y: 100, b: 300, h: 80 },
      T: { x: 0, y: 0, b: 300, h: 160 },
    };
    const elemente = ["K1", "K2", "T"].map((id) => ({ id, art: "text", wer: "tutor" }));
    const schritte = [{ weg: { hauptkachel: "T", gang: gang(1, true, true, { tafeln: ["T"], fassung: "T", fruehere: ["K1"] }) } }];
    const schub = (reihe: { id: string; art: string; wer: string }[]) => entzerre(reihe.map((e) => ({ ...e, kiste: kisten[e.id] })));
    // In log order the tafel would be pushed below the next tile …
    expect(schub(elemente).get("T")?.[1]).toBeGreaterThan(0);
    // … in the tile's order it stays where the tile stood and the next tile moves down.
    const getauscht = schub(inTauschReihe(elemente, schritte));
    expect(getauscht.has("T")).toBe(false);
    expect(getauscht.get("K2")?.[1]).toBeGreaterThan(0);
  });

  it("reports tiles uncovered via kachel_zeigen or right answer in aufgedeckte (Karte 3482)", async () => {
    const { aufgedeckte } = await import("./gang");
    const schritte = [
      { weg: { hauptkachel: "K1", gang: gang(1, true, true) } },
      { weg: { hauptkachel: "K2", gang: gang(2, true, false) } },
      { weg: { hauptkachel: "K3", gang: gang(3, false, true) } },
    ];
    expect([...aufgedeckte(schritte)]).toEqual(["K1", "K3"]);
  });
});
