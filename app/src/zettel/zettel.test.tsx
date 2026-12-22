// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { KACHEL_ZEIGEN } from "../brett/geometrie";
import { plan } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { hoereTutorAnfragen, setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import { SUCHE_AB, SUCHE_ENTPRELL_MS, ZettelAntworten, ZettelImTutor, ZettelKnoepfe, ZettelMarke, ZettelRand, ZettelRandAmBrett } from "./Zettel";
import { useZettel } from "./zettel.api";
import type { BrettApi } from "../brett/api";
import type { BrettStand } from "../../../typen/BrettStand";
import type { PlanStand } from "../../../typen/PlanStand";
import type { ZettelStand } from "../../../typen/ZettelStand";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);
let stand: ZettelStand | null;
let root: Root;
let wo: HTMLDivElement;

const eintrag = (
  n: number,
  text: string,
  mehr: Partial<ZettelStand["eintraege"][number]> = {},
) => ({
  eintrag: `E${n}`,
  text,
  stand: null,
  nummer: null,
  kachel: null,
  abgehakt: false,
  ...mehr,
});

async function zeige(el: React.ReactElement) {
  await act(async () => root.render(el));
  await act(async () => {});
}

beforeEach(() => {
  ruf.mockReset();
  ruf.mockImplementation(async (cmd) =>
    cmd === "zettel_stand" ? stand : undefined,
  );
  wo = document.createElement("div");
  document.body.append(wo);
  root = createRoot(wo);
});
afterEach(() => {
  act(() => root.unmount());
  wo.remove();
});

describe("Zettel am Rand (0.8, I1)", () => {
  it("shows prior knowledge as circles with a word, a tap on the circle changes it", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Brechungsgesetz", { stand: "sitzt", abgehakt: true }),
        eintrag(2, "Brennweite", { stand: "unsicher" }),
        eintrag(3, "Linsengleichung", { stand: "neu" }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    expect(z.textContent).toContain("Zettel · Vorwissen");
    expect(z.textContent).toContain("1 / 3");
    expect(
      z.querySelectorAll(
        ".zettel-kreis.sitzt, .zettel-kreis.unsicher, .zettel-kreis.neu",
      ),
    ).toHaveLength(3);
    expect(z.textContent).toContain("lange her oder mit Hilfe");
    await act(async () =>
      z.querySelectorAll<HTMLButtonElement>(".zettel-zeichen")[1].click(),
    );
    expect(ruf).toHaveBeenCalledWith("zettel_tippen", {
      brett: "B",
      eintrag: "E2",
    });
  });

  it("numbers questions, a question with an answer tile jumps to it", async () => {
    stand = {
      zettelart: "frage",
      offen: true,
      eintraege: [
        eintrag(1, "Warum das Minus?", { nummer: 1, kachel: "K1" }),
        eintrag(2, "Was, wenn g < f?", { nummer: 2 }),
      ],
    };
    const sprung = vi.fn();
    document.addEventListener(KACHEL_ZEIGEN, (e) =>
      sprung((e as CustomEvent).detail),
    );
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    expect(z.textContent).toContain("Deine Fragen");
    expect(z.textContent).toContain("nächste Frage");
    await act(async () =>
      z.querySelector<HTMLButtonElement>(".zettel-text")!.click(),
    );
    expect(sprung).toHaveBeenCalledWith("K1");
  });

  it("is not there while it is in, and the bar counts until all are ticked", async () => {
    stand = {
      zettelart: "frage",
      offen: false,
      eintraege: [
        eintrag(1, "A", { nummer: 1, abgehakt: true }),
        eintrag(2, "B", { nummer: 2, abgehakt: true }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    expect(wo.innerHTML).toBe("");
    await zeige(<ZettelMarke brett="B" stand={{} as PlanStand} />);
    expect(wo.textContent).toBe("Fragen 2 von 2 ✓");
    stand = null;
    await zeige(<ZettelMarke brett="C" stand={{} as PlanStand} />);
    expect(wo.innerHTML).toBe("");
  });

  it("shows what the tutor does with each prior-knowledge state and his sentence when ticked off (0.8, I3)", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Brechungsgesetz", { stand: "sitzt", abgehakt: true }),
        eintrag(2, "Brennweite", {
          stand: "unsicher",
          abgehakt: true,
          hinweis: "von dir: „wo parallele Strahlen sich treffen“",
        }),
        eintrag(3, "Linsengleichung", {
          stand: "neu",
          hinweis: "noch kein Beleg",
        }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    expect(z.textContent).toContain("sitzt · überspringe ich");
    expect(z.textContent).toContain(
      "von dir: „wo parallele Strahlen sich treffen“",
    );
    // The reason from the brain's table, then what the tutor does.
    expect(z.textContent).toContain("noch kein Beleg · erkläre ich von Grund auf");
    // Ticked-off `unsicher` entry renders as a full green circle (`sitzt`).
    expect(z.querySelectorAll(".zettel-kreis.sitzt")).toHaveLength(2);
  });

  it("shows prior-knowledge buttons only at the start of a lesson, never in free mode or once started (0.8, I3)", async () => {
    const planStand = (ablauf: string, schrittStand: "kommend" | "aktuell" = "kommend"): PlanStand => ({
      plan: "P1",
      ablauf,
      fertig: false,
      selbst: true,
      schritte: [{ titel: "Linsen", stand: schrittStand, teile: [] }],
    });
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [eintrag(1, "Brennweite", { stand: "unsicher" })],
    };
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Linsen" });
    ruf.mockImplementation(async (cmd) => {
      if (cmd === "zettel_stand") return stand;
      if (cmd === "tutor_lektion_stand") return planStand("frei");
      return undefined;
    });
    plan.leere();
    await zeige(<ZettelKnoepfe ansicht="tutor" />);
    // In „Frei“: no buttons at all (test point 10).
    expect(wo.querySelectorAll("button")).toHaveLength(0);

    // Once a step is `aktuell`: no prior-knowledge buttons anymore.
    ruf.mockImplementation(async (cmd) => {
      if (cmd === "zettel_stand") return stand;
      if (cmd === "tutor_lektion_stand") return planStand("lektion", "aktuell");
      return undefined;
    });
    plan.leere();
    await act(async () => {
      await plan.lies("B1");
    });
    await zeige(<ZettelKnoepfe ansicht="tutor" />);
    expect(wo.querySelectorAll("button")).toHaveLength(0);

    // At the start of a lesson (all steps `kommend`): „Sagen“, „Stimmt so“, „Überspringen ›“.
    ruf.mockImplementation(async (cmd) => {
      if (cmd === "zettel_stand") return stand;
      if (cmd === "tutor_lektion_stand") return planStand("lektion", "kommend");
      return undefined;
    });
    plan.leere();
    await act(async () => {
      await plan.lies("B1");
    });
    await zeige(<ZettelKnoepfe ansicht="tutor" />);
    const texte = [...wo.querySelectorAll("button")].map((b) => b.textContent);
    expect(texte).toEqual(["Sagen", "Stimmt so", "Überspringen ›"]);
    // „Sagen“ starts dictation like „Frage sagen“.
    const mik = document.createElement("button");
    mik.dataset.testid = "diktat-knopf";
    const diktat = vi.fn();
    mik.addEventListener("click", diktat);
    document.body.append(mik);
    await act(async () => wo.querySelector<HTMLButtonElement>("button")!.click());
    expect(diktat).toHaveBeenCalledOnce();
    mik.remove();
    await act(async () =>
      wo.querySelector<HTMLButtonElement>(".hans-knopf-leise")!.click(),
    );
    expect(ruf).toHaveBeenCalledWith("zettel_vorwissen_ueberspringen", {
      brett: "B1",
    });
    tutorBrett.setze(null);
    plan.leere();
  });
});

describe("Fragen-Zettel bei Verwirrung (0.8, I2)", () => {
  afterEach(() => {
    tutorBrett.setze(null);
    setzeTutorAnfragenZurueck();
  });

  it("highlights the question currently being discussed and adapts the hint", async () => {
    stand = {
      zettelart: "frage",
      offen: true,
      eintraege: [
        eintrag(1, "Warum steht da ein Minus?", { nummer: 1, kachel: "K1" }),
        eintrag(2, "Was, wenn g < f?", { nummer: 2 }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    const aktuell = z.querySelector("li.zettel-aktuell")!;
    expect(aktuell.textContent).toContain("Warum steht da ein Minus?");
    expect(aktuell.textContent).toContain("wird gerade besprochen");
    expect(z.querySelector(".zettel-hinweis")?.textContent).toContain(
      "Antippen springt zur Antwort",
    );
  });

  it("shows collecting buttons before an answer tile and tick-off buttons while discussing", async () => {
    tutorBrett.setze({ art: "brett", brett: "B", titel: "Optik" });
    const gesendet: string[] = [];
    hoereTutorAnfragen((a) => gesendet.push(a.text));

    // Collecting phase: no entry has an answer tile yet.
    stand = {
      zettelart: "frage",
      offen: true,
      eintraege: [eintrag(1, "Warum ein Minus?", { nummer: 1 })],
    };
    await zeige(<ZettelKnoepfe ansicht="tutor" />);
    const knoepfe = [...wo.querySelectorAll("button")].map((b) =>
      b.textContent?.trim(),
    );
    expect(knoepfe).toContain("Frage sagen");
    expect(knoepfe).toContain("Das waren alle");
    expect(knoepfe.some((k) => k?.includes("Doch klar"))).toBe(true);

    await act(async () => {
      wo.querySelectorAll("button")
        .forEach((b) => b.textContent?.includes("Das waren alle") && b.click());
    });
    expect(gesendet[0]).toContain("Das waren alle");

    await act(async () => {
      wo.querySelectorAll("button")
        .forEach((b) => b.textContent?.includes("Doch klar") && b.click());
    });
    expect(ruf).toHaveBeenCalledWith("zettel_schliessen", { brett: "B" });

    // Discussing phase: question 1 has an answer tile `K1`.
    stand = {
      zettelart: "frage",
      offen: true,
      eintraege: [
        eintrag(1, "Warum ein Minus?", { nummer: 1, kachel: "K1" }),
        eintrag(2, "Was, wenn g < f?", { nummer: 2 }),
      ],
    };
    await zeige(<ZettelKnoepfe key="besprechen" ansicht="tutor" />);
    const k2 = [...wo.querySelectorAll("button")].map((b) =>
      b.textContent?.trim(),
    );
    expect(k2).toEqual(["Klar, abhaken", "Noch nicht"]);
    await act(async () => wo.querySelector<HTMLButtonElement>("button")!.click());
    expect(ruf).toHaveBeenCalledWith("zettel_tippen", {
      brett: "B",
      eintrag: "E1",
    });
    expect(gesendet.at(-1)).toContain("Frage 1");
  });

  it("keeps numbered violet badges on answer tiles even after the slip closes", async () => {
    // What the core folds from the history (`zettel::antworten`); the app only draws.
    const antworten = [
      { kachel: "K1", nummer: 1, text: "Warum ein Minus?" },
      { kachel: "K2", nummer: 2, text: "Was, wenn g < f?" },
    ];
    ruf.mockImplementation(async (cmd) =>
      cmd === "zettel_antworten" ? antworten : stand,
    );
    const kisten = new Map([
      ["K1", { x: 10, y: 20, b: 200, h: 80 }],
      ["K2", { x: 10, y: 120, b: 200, h: 80 }],
    ]);
    await zeige(
      <ZettelAntworten stand={{ id: "B" } as BrettStand} kisten={kisten} />,
    );
    const marken = wo.querySelectorAll(".zettel-antwort");
    expect(marken).toHaveLength(2);
    expect(marken[0].textContent).toContain("1");
    expect(marken[1].textContent).toContain("2");
  });

  it("can collapse to a slim edge tab and expand again without blocking the whiteboard (AB1)", async () => {
    stand = {
      zettelart: "frage",
      offen: true,
      eintraege: [eintrag(1, "Warum ein Minus?", { nummer: 1 })],
    };
    await zeige(<ZettelRand brett="B" />);
    const klappen = wo.querySelector<HTMLButtonElement>(".zettel-klappen")!;
    expect(klappen).not.toBeNull();
    expect(klappen.getAttribute("aria-expanded")).toBe("true");
    await act(async () => klappen.click());
    expect(wo.querySelector("[data-testid=zettel]")).toBeNull();
    const reiter = wo.querySelector<HTMLButtonElement>("[data-testid=zettel-zu]")!;
    expect(reiter).not.toBeNull();
    expect(reiter.textContent).toContain("Deine Fragen");
    expect(reiter.textContent).toContain("0 / 1");
    await act(async () => reiter.click());
    expect(wo.querySelector("[data-testid=zettel]")).not.toBeNull();
  });

  it("moves Vorwissen out of the whiteboard drawer into the collapsible Tutor header", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Brechungsgesetz", { stand: "sitzt", abgehakt: true }),
        eintrag(2, "Brennweite", { stand: "unsicher" }),
      ],
    };
    tutorBrett.setze({ brett: "B" } as never);
    await zeige(
      <>
        <ZettelRandAmBrett brett="B" />
        <ZettelImTutor ansicht="tutor" />
      </>,
    );
    expect(wo.querySelector("[data-testid=zettel]")).toBeNull();
    const imTutor = wo.querySelector("[data-testid=zettel-tutor]")!;
    expect(imTutor).not.toBeNull();
    expect(imTutor.textContent).toContain("Vorwissen");
    expect(imTutor.textContent).toContain("1 / 2");
    expect(imTutor.querySelector(".zettel-tutor-koerper")).not.toBeNull();

    await act(async () => imTutor.querySelector<HTMLButtonElement>(".zettel-tutor-kopf")!.click());
    expect(imTutor.querySelector(".zettel-tutor-koerper")).toBeNull();
    tutorBrett.setze(null);
  });
});

describe("Suche im Zettel (0.8.61)", () => {
  const viele = (n: number): ZettelStand => ({
    zettelart: "frage",
    offen: true,
    eintraege: Array.from({ length: n }, (_, i) =>
      eintrag(i + 1, i === 0 ? "Brennweite" : `Frage ${i + 1}`, { nummer: i + 1 }),
    ),
  });
  const feld = () => wo.querySelector<HTMLInputElement>("input[type=search]");
  const zeilen = () => wo.querySelectorAll(".zettel-zeichen").length;
  const tippe = (text: string) =>
    act(async () => {
      const el = feld()!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const warte = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const escape = async () => {
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => {
      feld()!.dispatchEvent(e);
    });
    return e;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    stand = viele(SUCHE_AB);
  });
  afterEach(() => {
    vi.useRealTimers();
    tutorBrett.setze(null);
  });

  it("only offers the field on a long slip", async () => {
    stand = viele(SUCHE_AB - 1);
    await zeige(<ZettelRand brett="B" />);
    expect(zeilen()).toBe(SUCHE_AB - 1);
    expect(feld()).toBeNull();
  });

  it("filters once typing rests, the count stays that of the whole slip", async () => {
    await zeige(<ZettelRand brett="B" />);
    await tippe("frage");
    await warte(SUCHE_ENTPRELL_MS - 10);
    await tippe(" BRENN ");
    await warte(SUCHE_ENTPRELL_MS - 10);
    expect(zeilen()).toBe(SUCHE_AB);
    await warte(10);
    expect(zeilen()).toBe(1);
    expect(wo.querySelector(".zettel-text")!.textContent).toContain("Brennweite");
    expect(wo.querySelector(".zettel-zahl")!.textContent).toBe(`0 / ${SUCHE_AB}`);
    await tippe("gibt es nicht");
    await warte(SUCHE_ENTPRELL_MS);
    expect(zeilen()).toBe(0);
    expect(wo.querySelector("[role=status]")!.textContent).toBe("Kein Eintrag passt.");
  });

  it("clears at once on Escape and keeps that Escape, an empty field lets it through", async () => {
    const aussen = vi.fn();
    window.addEventListener("keydown", aussen);
    await zeige(<ZettelRand brett="B" />);
    await tippe("brenn");
    await warte(SUCHE_ENTPRELL_MS);
    // A pending input must not come back after the reset either.
    await tippe("brennw");
    expect((await escape()).defaultPrevented).toBe(true);
    expect(aussen).not.toHaveBeenCalled();
    expect(feld()!.value).toBe("");
    expect(zeilen()).toBe(SUCHE_AB);
    await warte(SUCHE_ENTPRELL_MS * 2);
    expect(zeilen()).toBe(SUCHE_AB);
    expect((await escape()).defaultPrevented).toBe(false);
    expect(aussen).toHaveBeenCalledOnce();
    window.removeEventListener("keydown", aussen);
  });

  it("leaves no timer behind on unmount and starts empty on another board", async () => {
    await zeige(<ZettelRand brett="B" />);
    await tippe("brenn");
    await zeige(<ZettelRand brett="C" />);
    expect(feld()!.value).toBe("");
    await warte(SUCHE_ENTPRELL_MS);
    expect(zeilen()).toBe(SUCHE_AB);
    const vorher = vi.getTimerCount();
    await tippe("brenn");
    expect(vi.getTimerCount()).toBeGreaterThan(vorher);
    await zeige(<></>);
    expect(vi.getTimerCount()).toBe(vorher);
  });

  it("searches the prior knowledge in the tutor column too", async () => {
    stand = { ...viele(SUCHE_AB), zettelart: "vorwissen" };
    tutorBrett.setze({ art: "brett", brett: "B", titel: "Optik" });
    await zeige(<ZettelImTutor ansicht="tutor" />);
    await tippe("brenn");
    await warte(SUCHE_ENTPRELL_MS);
    expect(zeilen()).toBe(1);
  });
});

describe("Race-Guard beim Lesen (0.8.61)", () => {
  type Antwort = { brett: string; gib: (s: ZettelStand) => void; scheitere: () => void };
  let offen: Antwort[];
  let verlauf: () => void;
  const api = {
    beiVerlauf: async (fn: () => void) => {
      verlauf = fn;
      return () => {};
    },
  } as unknown as BrettApi;
  const mit = (text: string): ZettelStand => ({
    zettelart: "frage",
    offen: true,
    eintraege: [eintrag(1, text)],
  });
  function Probe({ brett }: { brett: string }) {
    return <>{useZettel(brett, api)?.eintraege[0].text ?? "leer"}</>;
  }

  beforeEach(() => {
    offen = [];
    ruf.mockImplementation(
      (_cmd, args) =>
        new Promise((gib, nein) =>
          offen.push({
            brett: (args as { brett: string }).brett,
            gib,
            scheitere: () => nein(new Error("weg")),
          }),
        ),
    );
  });

  it("drops an older read of the same board that arrives late, also a failed one", async () => {
    await zeige(<Probe brett="B" />);
    await act(async () => verlauf());
    await act(async () => verlauf());
    expect(offen).toHaveLength(3);
    await act(async () => offen[2].gib(mit("neu")));
    await act(async () => offen[0].gib(mit("alt")));
    await act(async () => offen[1].scheitere());
    expect(wo.textContent).toBe("neu");
  });

  it("shows reads that arrive in order while newer ones are still running", async () => {
    await zeige(<Probe brett="B" />);
    await act(async () => verlauf());
    await act(async () => offen[0].gib(mit("eins")));
    expect(wo.textContent).toBe("eins");
    await act(async () => offen[1].gib(mit("zwei")));
    expect(wo.textContent).toBe("zwei");
  });

  it("drops the answer of the board left behind", async () => {
    await zeige(<Probe brett="A" />);
    await zeige(<Probe brett="B" />);
    expect(offen.map((o) => o.brett)).toEqual(["A", "B"]);
    await act(async () => offen[1].gib(mit("von B")));
    await act(async () => offen[0].gib(mit("von A")));
    expect(wo.textContent).toBe("von B");
  });
});
