// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { chat } from "../brett/chat";
import { KACHEL_ZEIGEN } from "../brett/geometrie";
import { plan } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { hoereTutorAnfragen, setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import { ZettelAntworten, ZettelImTutor, ZettelKnoepfe, ZettelMarke, ZettelRand, ZettelRandAmBrett } from "./Zettel";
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

    // At the start of a lesson (all steps `kommend`): one clear primary button + quiet „Überspringen“, no „Sagen“.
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
    const knoepfe = [...wo.querySelectorAll("button")];
    expect(knoepfe.map((b) => b.textContent)).toEqual(["Stimmt so · Loslegen", "Überspringen"]);
    expect(knoepfe.filter((b) => b.classList.contains("primaer"))).toHaveLength(1);
    expect(knoepfe[0].classList.contains("primaer")).toBe(true);
    expect(knoepfe[1].classList.contains("hans-knopf-leise")).toBe(true);
    expect(chat.zustand().vorwissenOffen).toBe(true);

    await act(async () =>
      wo.querySelector<HTMLButtonElement>(".hans-knopf-leise")!.click(),
    );
    expect(ruf).toHaveBeenCalledWith("zettel_vorwissen_ueberspringen", {
      brett: "B1",
    });
    expect(chat.zustand().vorwissenOffen).toBe(false);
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

describe("Zettel-Filter & Live-Suche (Karte 2797)", () => {
  afterEach(() => {
    tutorBrett.setze(null);
  });

  function setzeEingabe(input: HTMLInputElement, wert: string) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, wert);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("hides filter bar and search for prior-knowledge slips with fewer than 5 entries and shows clear 1-line instruction (Karte 3475)", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [eintrag(1, "Brennweite", { stand: "unsicher" })],
    };
    tutorBrett.setze({ brett: "B" } as never);
    await zeige(<ZettelImTutor ansicht="tutor" />);
    const imTutor1 = wo.querySelector("[data-testid=zettel-tutor]")!;
    expect(imTutor1.querySelector(".zettel-hinweis")?.textContent).toBe(
      "Tippe an, was du schon kannst — dann starten wir.",
    );
    expect(imTutor1.querySelector("[data-testid=zettel-suche]")).toBeNull();
    expect(imTutor1.querySelector("[data-testid=zettel-filter-alle]")).toBeNull();
    expect(imTutor1.querySelectorAll("ul > li")).toHaveLength(1);

    // Still hidden at 4 entries.
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Eintrag 1", { stand: "neu" }),
        eintrag(2, "Eintrag 2", { stand: "neu" }),
        eintrag(3, "Eintrag 3", { stand: "unsicher" }),
        eintrag(4, "Eintrag 4", { stand: "sitzt", abgehakt: true }),
      ],
    };
    await zeige(<ZettelImTutor key="vier" ansicht="tutor" />);
    const imTutor4 = wo.querySelector("[data-testid=zettel-tutor]")!;
    expect(imTutor4.querySelector("[data-testid=zettel-suche]")).toBeNull();
    expect(imTutor4.querySelector("[data-testid=zettel-filter-alle]")).toBeNull();
    expect(imTutor4.querySelectorAll("ul > li")).toHaveLength(4);

    // Visible from 5 entries on.
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        ...stand.eintraege,
        eintrag(5, "Eintrag 5", { stand: "neu" }),
      ],
    };
    await zeige(<ZettelImTutor key="fuenf" ansicht="tutor" />);
    const imTutor5 = wo.querySelector("[data-testid=zettel-tutor]")!;
    expect(imTutor5.querySelector("[data-testid=zettel-suche]")).not.toBeNull();
    expect(imTutor5.querySelector("[data-testid=zettel-filter-alle]")).not.toBeNull();
    expect(imTutor5.querySelectorAll("ul > li")).toHaveLength(5);
  });

  it("filters by status pills (Alle/Offen/Erledigt) with counts and aria-pressed", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Brechungsgesetz", { stand: "sitzt", abgehakt: true }),
        eintrag(2, "Brennweite", { stand: "unsicher" }),
        eintrag(3, "Linsengleichung", { stand: "neu" }),
        eintrag(4, "Totalreflexion", { stand: "neu" }),
        eintrag(5, "Dispersion", { stand: "sitzt", abgehakt: true }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    const pillAlle = z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-alle]")!;
    const pillOffen = z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-offen]")!;
    const pillErledigt = z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-erledigt]")!;

    expect(pillAlle.textContent).toContain("Alle");
    expect(pillAlle.textContent).toContain("5");
    expect(pillOffen.textContent).toContain("Offen");
    expect(pillOffen.textContent).toContain("3");
    expect(pillErledigt.textContent).toContain("Erledigt");
    expect(pillErledigt.textContent).toContain("2");

    expect(pillAlle.getAttribute("aria-pressed")).toBe("true");
    expect(pillOffen.getAttribute("aria-pressed")).toBe("false");
    expect(pillErledigt.getAttribute("aria-pressed")).toBe("false");
    expect(z.querySelectorAll("ul > li")).toHaveLength(5);

    await act(async () => pillOffen.click());
    expect(pillOffen.getAttribute("aria-pressed")).toBe("true");
    expect(pillAlle.getAttribute("aria-pressed")).toBe("false");
    const offenTexte = [...z.querySelectorAll("ul > li")].map((li) => li.textContent);
    expect(offenTexte).toHaveLength(3);
    expect(offenTexte.join(" ")).toContain("Brennweite");
    expect(offenTexte.join(" ")).toContain("Linsengleichung");
    expect(offenTexte.join(" ")).not.toContain("Brechungsgesetz");

    await act(async () => pillErledigt.click());
    expect(pillErledigt.getAttribute("aria-pressed")).toBe("true");
    const erledigtTexte = [...z.querySelectorAll("ul > li")].map((li) => li.textContent);
    expect(erledigtTexte).toHaveLength(2);
    expect(erledigtTexte.join(" ")).toContain("Brechungsgesetz");

    await act(async () => pillAlle.click());
    expect(pillAlle.getAttribute("aria-pressed")).toBe("true");
    expect(z.querySelectorAll("ul > li")).toHaveLength(5);
  });

  it("filters case-insensitively via live search and combines with status filter", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Brechungsgesetz", { stand: "sitzt", abgehakt: true }),
        eintrag(2, "Brennweite", { stand: "unsicher", hinweis: "Sammellinse" }),
        eintrag(3, "Linsengleichung", { stand: "neu" }),
        eintrag(4, "Totalreflexion", { stand: "neu" }),
        eintrag(5, "Dispersion", { stand: "neu" }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    const suche = z.querySelector<HTMLInputElement>("[data-testid=zettel-suche]")!;

    await act(async () => setzeEingabe(suche, "BR"));
    expect(z.querySelectorAll("ul > li")).toHaveLength(2);
    expect(z.querySelector("[data-testid=zettel-filter-alle]")?.textContent).toContain("2");
    expect(z.querySelector("[data-testid=zettel-filter-offen]")?.textContent).toContain("1");
    expect(z.querySelector("[data-testid=zettel-filter-erledigt]")?.textContent).toContain("1");

    await act(async () =>
      z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-erledigt]")!.click(),
    );
    expect(z.querySelectorAll("ul > li")).toHaveLength(1);
    expect(z.querySelector("ul > li")?.textContent).toContain("Brechungsgesetz");

    await act(async () =>
      z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-offen]")!.click(),
    );
    expect(z.querySelectorAll("ul > li")).toHaveLength(1);
    expect(z.querySelector("ul > li")?.textContent).toContain("Brennweite");

    // Also matches entry hinweis case-insensitively.
    await act(async () => setzeEingabe(suche, "sammellinse"));
    expect(z.querySelectorAll("ul > li")).toHaveLength(1);
    expect(z.querySelector("ul > li")?.textContent).toContain("Brennweite");
  });

  it("finds umlauts and ß without typing them, in text and hinweis", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Übung zur Brechung", { stand: "neu" }),
        eintrag(2, "Größe des Bildes", { stand: "neu" }),
        eintrag(3, "Linsengleichung", { stand: "unsicher", hinweis: "Schärfe" }),
        eintrag(4, "Totalreflexion", { stand: "neu" }),
        eintrag(5, "Dispersion", { stand: "neu" }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    const suche = z.querySelector<HTMLInputElement>("[data-testid=zettel-suche]")!;
    for (const [eingabe, treffer] of [
      ["ubung", "Übung zur Brechung"],
      ["ÜBUNG", "Übung zur Brechung"],
      ["grosse", "Größe des Bildes"],
      ["Größe", "Größe des Bildes"],
      ["scharfe", "Linsengleichung"],
    ]) {
      await act(async () => setzeEingabe(suche, eingabe));
      const zeilen = z.querySelectorAll("ul > li");
      expect(zeilen, eingabe).toHaveLength(1);
      expect(zeilen[0].textContent).toContain(treffer);
      expect(z.querySelector("[data-testid=zettel-filter-alle]")?.textContent).toBe("Alle1");
    }
  });

  it("clears search with × button and Esc without propagating Esc to parent dialog", async () => {
    stand = {
      zettelart: "frage",
      offen: true,
      eintraege: [
        eintrag(1, "Warum steht da ein Minus?", { nummer: 1 }),
        eintrag(2, "Was, wenn g < f?", { nummer: 2 }),
      ],
    };
    const parentEsc = vi.fn();
    await zeige(
      <div
        onKeyDown={(ev) => {
          if (ev.key === "Escape") parentEsc();
        }}
      >
        <ZettelRand brett="B" />
      </div>,
    );
    const z = wo.querySelector("[data-testid=zettel]")!;
    const suche = z.querySelector<HTMLInputElement>("[data-testid=zettel-suche]")!;
    expect(z.querySelector("[data-testid=zettel-suche-leeren]")).toBeNull();

    await act(async () => setzeEingabe(suche, "minus"));
    expect(z.querySelectorAll("ul > li")).toHaveLength(1);
    const leeren = z.querySelector<HTMLButtonElement>("[data-testid=zettel-suche-leeren]")!;
    expect(leeren).not.toBeNull();

    await act(async () => leeren.click());
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(z.querySelector("[data-testid=zettel-suche-leeren]")).toBeNull();

    await act(async () => setzeEingabe(suche, "minus"));
    expect(suche.value).toBe("minus");
    await act(async () => {
      suche.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(parentEsc).not.toHaveBeenCalled();

    // When search is already empty, Esc bubbles normally so a parent dialog can close.
    await act(async () => {
      suche.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(parentEsc).toHaveBeenCalledOnce();
  });

  it("shows empty state with reset button when no entries match and hides filter on empty slip", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Brennweite", { stand: "unsicher" }),
        eintrag(2, "Linsengleichung", { stand: "neu" }),
        eintrag(3, "Totalreflexion", { stand: "neu" }),
        eintrag(4, "Dispersion", { stand: "neu" }),
        eintrag(5, "Beugung", { stand: "neu" }),
      ],
    };
    await zeige(<ZettelRand brett="B" />);
    const z = wo.querySelector("[data-testid=zettel]")!;
    const suche = z.querySelector<HTMLInputElement>("[data-testid=zettel-suche]")!;

    await act(async () => setzeEingabe(suche, "Optik-Quanten"));
    await act(async () =>
      z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-offen]")!.click(),
    );
    const leer = z.querySelector("[data-testid=zettel-filter-leer]")!;
    expect(leer).not.toBeNull();
    expect(leer.textContent).toBe("Keine Einträge für „Optik-Quanten“ unter „Offen“.Filter zurücksetzen");
    const reset = z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-reset]")!;
    expect(reset.textContent).toContain("Filter zurücksetzen");

    await act(async () => reset.click());
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(
      z.querySelector("[data-testid=zettel-filter-alle]")?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(z.querySelector("[data-testid=zettel-filter-leer]")).toBeNull();
    expect(z.querySelectorAll("ul > li")).toHaveLength(5);

    // Status filter alone with 0 matches (no done entries).
    await act(async () =>
      z.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-erledigt]")!.click(),
    );
    expect(z.querySelector("[data-testid=zettel-filter-leer]")?.textContent).toContain(
      "Keine Einträge unter „Erledigt“.",
    );

    // Empty slip without any entries: no filter bar and no empty state.
    stand = { zettelart: "frage", offen: true, eintraege: [] };
    await zeige(<ZettelRand brett="C" />);
    const zLeer = wo.querySelector("[data-testid=zettel]")!;
    expect(zLeer.querySelector("[data-testid=zettel-suche]")).toBeNull();
    expect(zLeer.querySelector("[data-testid=zettel-filter-leer]")).toBeNull();
  });

  it("also provides filter pills and live search inside ZettelImTutor from 5 entries on", async () => {
    stand = {
      zettelart: "vorwissen",
      offen: true,
      eintraege: [
        eintrag(1, "Brechungsgesetz", { stand: "sitzt", abgehakt: true }),
        eintrag(2, "Brennweite", { stand: "unsicher" }),
        eintrag(3, "Linsengleichung", { stand: "neu" }),
        eintrag(4, "Totalreflexion", { stand: "neu" }),
        eintrag(5, "Dispersion", { stand: "sitzt", abgehakt: true }),
      ],
    };
    tutorBrett.setze({ brett: "B" } as never);
    await zeige(<ZettelImTutor ansicht="tutor" />);
    const imTutor = wo.querySelector("[data-testid=zettel-tutor]")!;
    expect(imTutor.querySelectorAll("ul > li")).toHaveLength(5);
    await act(async () =>
      imTutor.querySelector<HTMLButtonElement>("[data-testid=zettel-filter-offen]")!.click(),
    );
    expect(imTutor.querySelectorAll("ul > li")).toHaveLength(3);
    expect(imTutor.querySelector("ul > li")?.textContent).toContain("Brennweite");
  });

  it("aligns .zettel-tutor flush above .hans-leiste in the bottom bar without affecting .hans-seite (Karte 3524)", () => {
    const zettelCss = readFileSync(new URL("./zettel.css", import.meta.url), "utf8");
    const hansLeisteCss = readFileSync(new URL("../tutor/frei/hans-leiste.css", import.meta.url), "utf8");
    const tutorSeiteCss = readFileSync(new URL("../tutor/tutor-seite.css", import.meta.url), "utf8");

    expect(zettelCss).toMatch(
      /\.hans-unten:not\(\.hans-seite\)\s*>\s*\.zettel-tutor\s*\{[^}]*width:\s*min\(100%,\s*1040px\);[^}]*box-sizing:\s*border-box;[^}]*margin:\s*0;[^}]*border-bottom:\s*0;[^}]*border-radius:\s*var\(--r-md\)\s+var\(--r-md\)\s+0\s+0;/,
    );
    expect(zettelCss).toMatch(
      /@media\s*\(max-width:\s*760px\)\s*\{\s*\.hans-unten:not\(\.hans-seite\)\s*>\s*\.zettel-tutor\s*\{[^}]*border-radius:\s*0;[^}]*border-left:\s*0;[^}]*border-right:\s*0;/,
    );
    expect(hansLeisteCss).toMatch(
      /\.hans-unten:not\(\.hans-seite\):has\(>\s*\.zettel-tutor\)\s*>\s*\.hans-leiste\s*\{[^}]*border-top-left-radius:\s*0;[^}]*border-top-right-radius:\s*0;/,
    );
    expect(tutorSeiteCss).toMatch(
      /\.shell:not\(:has\(>\s*\.hans-unten\.hans-seite\)\):has\(\.tutor-whiteboard\)\s+\.zettel-tutor\s*\{[^}]*width:\s*min\(74%,\s*900px\);/,
    );
    expect(tutorSeiteCss).toMatch(
      /\.shell:not\(:has\(>\s*\.hans-unten\.hans-seite\)\):has\(\.tutor-whiteboard\)\s+\.hans-unten:has\(>\s*\.zettel-tutor\)\s+\.hans-leiste\s*\{[^}]*border-radius:\s*0\s+0\s+var\(--r-md\)\s+var\(--r-md\);/,
    );
  });
});

