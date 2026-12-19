// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { halten, lang, LANG_AB_MS } from "./halten";
import { vorschau, type Vorschau } from "./vorschau";
import { theorieKommt, type AnsatzStand } from "./uebung";
import type { PlanStand } from "../../../typen/PlanStand";
import { FreiSteuerung } from "../tutor/frei/steuerung";
import type { FreiApi } from "../tutor/frei/api";
import { Statusleiste } from "../layout/Statusleiste";
import { tutorBrett } from "./seite";
import { naechsteKachel, rahmenOrt, RAHMEN } from "./halten.platz";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));
vi.mock("../sprache/MikrofonPegel", () => ({ MikrofonPegel: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A round for something bigger (Theorie, Go) on `brett`. */
const gross = (n: number, brett: string, nochmal: () => void = () => {}) => {
  halten.gross(brett);
  halten.beginne(n, brett, nochmal);
};
const vor = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("Vorbereitung im Hintergrund (BG1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    halten.leere();
    vorschau.setze(null);
  });
  afterEach(() => {
    halten.leere();
    vi.useRealTimers();
  });

  it("has the core's threshold of ten seconds", () => {
    const kern = fs.readFileSync(path.resolve(__dirname, "../../../crates/lern-core/src/bretter/vorbereitung.rs"), "utf-8");
    const wert = /pub const LANG_AB_MS: u64 = ([\d_]+);/.exec(kern)?.[1];
    expect(Number(wert?.replaceAll("_", ""))).toBe(LANG_AB_MS);
    expect(LANG_AB_MS).toBe(10_000);
    expect(lang(LANG_AB_MS - 1)).toBe(false);
    expect(lang(LANG_AB_MS)).toBe(true);
  });

  it("a bigger free question without a board runs in the background and the tutor stays free to talk (BG2)", async () => {
    let fertig: (v: Awaited<ReturnType<FreiApi["frage"]>>) => void = () => {};
    const aufrufe: string[] = [];
    // The saved chat, as the shell keeps it: it is what `lade()` shows after every turn.
    const gespeichert: { frage: string; antwort: string }[] = [];
    const api = {
      stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [...gespeichert], laeuft: false }),
      hintergrundAnsage: async (f: string) => (/theorie/i.test(f) ? "Da brauche ich länger." : null),
      vorbereiten: (_id: string, f: string) => {
        aufrufe.push(f);
        gespeichert.push({ frage: f, antwort: "Da brauche ich länger." });
        return new Promise((ja) => (fertig = (v) => {
          gespeichert.push({ frage: `Fertig: ${f}`, antwort: (v as { text: string }).text });
          ja(v);
        }));
      },
      frage: async (f: string) => {
        gespeichert.push({ frage: f, antwort: "Ja." });
        return { text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
      },
      abbrechen: async () => {},
    } as unknown as FreiApi;
    const s = new FreiSteuerung(api);
    await s.lade();
    const k = { ansicht: "tutor", fach: null, blatt: null };
    const gross = s.frage("Erklär mir die Theorie dazu", k);
    await act(async () => {
      await vor(0);
    });
    // At once: his line, the tutor's announcement, the hint; the input is not taken.
    expect(s.zustand().frage).toBeNull();
    expect(s.zustand().stand?.verlauf).toEqual([{ frage: "Erklär mir die Theorie dazu", antwort: "Da brauche ich länger." }]);
    expect(halten.zustand()).toMatchObject({ brett: "", art: "laeuft" });
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith("tutor_halt_beginne", expect.anything());
    // He talks on meanwhile.
    expect(await act(async () => s.frage("Und was ist Impuls?", k))).toBe(true);
    expect(halten.zustand()).toMatchObject({ brett: "", art: "laeuft" });
    // The answer comes: it joins the talk, the hint goes.
    fertig({ text: "Hier die Theorie.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => void (await gross));
    expect(halten.zustand()).toBeNull();
    expect(s.zustand().stand?.verlauf.at(-1)).toEqual({ frage: "Fertig: Erklär mir die Theorie dazu", antwort: "Hier die Theorie." });
    // The next ordinary question loads the saved chat again: announcement and answer are still in it.
    await act(async () => void (await s.frage("Danke, und weiter?", k)));
    expect(s.zustand().stand?.verlauf.map((a) => a.frage)).toEqual([
      "Erklär mir die Theorie dazu",
      "Und was ist Impuls?",
      "Fertig: Erklär mir die Theorie dazu",
      "Danke, und weiter?",
    ]);
    expect(aufrufe).toEqual(["Erklär mir die Theorie dazu"]);
  });

  it("never appends a duplicate Fertig: bubble when the saved chat already loaded the finished turn (#1925)", async () => {
    const gespeichert: { frage: string; antwort: string }[] = [];
    const api = {
      stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [...gespeichert], laeuft: false }),
      hintergrundAnsage: async () => "Da brauche ich länger.",
      vorbereiten: async (_id: string, f: string) => {
        gespeichert.push({ frage: f, antwort: "Da brauche ich länger." });
        gespeichert.push({ frage: `Fertig: ${f}`, antwort: "Antwort fertig." });
        // Simulate a concurrent lade() having already populated Fertig: before vorbereiten resolves.
        await s.lade();
        return { text: "Antwort fertig.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
      },
      abbrechen: async () => {},
    } as unknown as FreiApi;
    const s = new FreiSteuerung(api);
    await s.lade();
    const geseheneVerlaeufe: number[] = [];
    const aus = s.abonniere(() => {
      const fertige = (s.zustand().stand?.verlauf ?? []).filter((e) => e.frage.startsWith("Fertig:"));
      geseheneVerlaeufe.push(fertige.length);
    });
    await act(async () => void (await s.frage("Erklär mir die Theorie", { ansicht: "tutor", fach: null, blatt: null })));
    aus();
    expect(Math.max(0, ...geseheneVerlaeufe)).toBe(1);
    expect(s.zustand().stand?.verlauf.filter((e) => e.frage.startsWith("Fertig:"))).toHaveLength(1);
  });

  it("a failed background question says why and the hint goes (BG2)", async () => {
    const api = {
      stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [], laeuft: false }),
      hintergrundAnsage: async () => "Da brauche ich länger.",
      vorbereiten: async () => {
        throw new Error("Kein Netz.");
      },
      abbrechen: async () => {},
    } as unknown as FreiApi;
    const s = new FreiSteuerung(api);
    await s.lade();
    expect(await act(async () => s.frage("Eine Simulation bitte", { ansicht: "tutor", fach: null, blatt: null }))).toBe(false);
    expect(s.zustand().zeile).toContain("Kein Netz.");
    expect(halten.zustand()).toBeNull();
  });

  it("a background run does not disturb a round that prepares on a board (BG2)", async () => {
    gross(1, "B1");
    await vor(LANG_AB_MS);
    halten.hintergrundEnde("fremd");
    expect(halten.zustand()).toMatchObject({ brett: "B1", art: "laeuft" });
    halten.ende(1);
    expect(halten.zustand()?.art).toBe("fertig");
  });

  it("a round that shows nothing for ten seconds runs in the background, then waits for „Start“", async () => {
    gross(1, "B1");
    await vor(LANG_AB_MS - 1);
    expect(halten.zustand()).toBeNull();
    await vor(1);
    expect(halten.zustand()).toMatchObject({ brett: "B1", art: "laeuft" });
    expect(halten.haelt("B1")).toBe(true);
    expect(halten.haelt("B2")).toBe(false);
    halten.ende(1);
    expect(halten.zustand()?.art).toBe("fertig");
    halten.start();
    expect(halten.zustand()).toBeNull();
  });

  it("leaves a short round, a round without a board and one that talks already alone", async () => {
    gross(1, "B1");
    await vor(5_000);
    halten.ende(1);
    await vor(LANG_AB_MS);
    expect(halten.zustand()).toBeNull();
    halten.beginne(2, null, () => {});
    await vor(LANG_AB_MS);
    expect(halten.zustand()).toBeNull();
    halten.ende(2);
    // A preview plays: the tutor is talking already, this is no waiting.
    vorschau.setze({ stand: { id: "B1" }, block: { id: "V" } } as unknown as Vorschau);
    gross(3, "B1");
    await vor(LANG_AB_MS);
    expect(halten.zustand()).toBeNull();
  });

  it("shows an error with „Nochmal“, which asks the same again", async () => {
    const nochmal = vi.fn();
    gross(1, "B1", nochmal);
    await vor(LANG_AB_MS);
    halten.ende(1, "Kein Netz.");
    expect(halten.zustand()).toMatchObject({ art: "fehler", fehler: "Kein Netz." });
    expect(halten.haelt("B1")).toBe(false);
    halten.start();
    expect(halten.zustand()?.art).toBe("fehler");
    halten.nochmal();
    expect(nochmal).toHaveBeenCalledOnce();
    expect(halten.zustand()).toBeNull();
  });

  it("a question in between keeps the frame for the round that replaces it", async () => {
    gross(1, "B1");
    await vor(LANG_AB_MS);
    halten.beginne(2, "B1", () => {}, false);
    halten.ende(1);
    expect(halten.zustand()?.art).toBe("laeuft");
    halten.ende(2);
    expect(halten.zustand()?.art).toBe("fertig");
  });

  it("every round of the tutor on a board goes through it, also a failed one", async () => {
    let fertig: (v: Awaited<ReturnType<FreiApi["frage"]>>) => void = () => {};
    const api = {
      stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [], laeuft: false }),
      hintergrundAnsage: async () => null,
      frage: () => new Promise((ja) => (fertig = ja)),
      abbrechen: async () => {},
    } as unknown as FreiApi;
    const s = new FreiSteuerung(api);
    await s.lade();
    const k = { ansicht: "tutor", fach: null, blatt: null, brett: { id: "B1", schritt: null, schritte: 0 } };
    halten.gross("B1");
    const runde = s.frage("Weiter", k);
    await vor(LANG_AB_MS);
    expect(halten.zustand()?.art).toBe("laeuft");
    fertig({ text: "", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => void (await runde));
    expect(halten.zustand()?.art).toBe("fertig");
    halten.start();
    const s2 = new FreiSteuerung({ ...api, hintergrundAnsage: async () => "Da brauche ich länger.", frage: () => new Promise((_ja, nein) => setTimeout(() => nein(new Error("Kein Netz.")), LANG_AB_MS + 10)) } as FreiApi);
    await s2.lade();
    // His own question asks for theory: bigger by its words.
    const r2 = s2.frage("Erklär mir die Theorie dazu", k);
    await vor(LANG_AB_MS + 10);
    await act(async () => void (await r2));
    expect(halten.zustand()).toMatchObject({ art: "fehler" });
    expect(halten.zustand()?.fehler).toContain("Kein Netz.");
  });

  it("an ordinary long round on the board plays through: no frame, no „Start“ (LA1)", async () => {
    halten.beginne(1, "B1", () => {}, false);
    await vor(LANG_AB_MS * 3);
    expect(halten.zustand()).toBeNull();
    halten.ende(1);
    expect(halten.zustand()).toBeNull();
    halten.beginne(2, "B1", () => {}, false);
    await vor(LANG_AB_MS);
    expect(halten.zustand()).toBeNull();
  });

  it("a round without a board leaves a frame that waits for „Start“ alone", async () => {
    gross(1, "B1");
    await vor(LANG_AB_MS);
    halten.ende(1);
    halten.beginne(2, null, () => {}, false);
    expect(halten.zustand()?.art).toBe("fertig");
  });

  it("writes the run to the log and brings a ready frame back after a reload", async () => {
    const log = vi.mocked(invoke);
    log.mockClear();
    gross(1, "B1");
    await vor(LANG_AB_MS);
    const id = halten.zustand()!.id;
    expect(log).toHaveBeenCalledWith("tutor_halt_beginne", expect.objectContaining({ id, brett: "B1" }));
    halten.ende(1);
    expect(log).toHaveBeenCalledWith("tutor_halt_ende", { id, fehler: null });
    halten.start();
    expect(log).toHaveBeenCalledWith("tutor_halt_weg", { id });
    // After a reload: ready comes back as „Start“, a lost or failed round as an error with „Nochmal“ without hiding an existing block.
    log.mockResolvedValueOnce({ id: "H1", brett: "B2", seit: "2026-12-05T10:00:00.000Z", art: "bereit", fehler: null });
    await halten.zurueck();
    expect(halten.zustand()).toMatchObject({ id: "H1", brett: "B2", art: "fertig" });
    expect(halten.haelt("B2")).toBe(true);
    halten.leere();
    log.mockResolvedValueOnce({ id: "H2", brett: "B2", seit: "2026-12-05T10:00:00.000Z", art: "unterbrochen", fehler: "Die App wurde beendet." });
    await halten.zurueck();
    expect(halten.zustand()).toMatchObject({ art: "fehler", fehler: "Die App wurde beendet." });
    expect(halten.haelt("B2")).toBe(false);
    halten.leere();
    log.mockResolvedValueOnce({ id: "H3", brett: "B2", seit: "2026-12-05T10:00:00.000Z", art: "fehler", fehler: "Kein Netz." });
    await halten.zurueck();
    expect(halten.zustand()).toMatchObject({ art: "fehler", fehler: "Kein Netz." });
    expect(halten.haelt("B2")).toBe(false);
  });

  it("a step of the short lesson on the theory is bigger, part a is not (UE5)", () => {
    const s = { plan: "P1" } as PlanStand;
    const a = (teil: Partial<AnsatzStand>): AnsatzStand => ({ offen: true, lesen: false, theorie: null, stufe: 0, urteil: null, allein: 0, ...teil });
    const zuerst = [{ art: "wb_plan", plan: "P1", theorie_zuerst: true }];
    expect(theorieKommt(zuerst, s, a({ lesen: true }))).toBe(true);
    expect(theorieKommt([{ art: "wb_plan", plan: "P1" }], s, a({ lesen: true }))).toBe(false);
    expect(theorieKommt([], s, a({ theorie: 2 }))).toBe(true);
    expect(theorieKommt(zuerst, s, a({}))).toBe(false);
    expect(theorieKommt(zuerst, s, null)).toBe(false);
  });

  describe("where the frame lies and what it names (T6d)", () => {
    const sheet = { x: 0, y: 0, b: 600, h: 300 };
    // The way keeps room for a1 beside the sheet; the frame lay in it (test 6. 12.).
    const a1 = { x: 640, y: 0, b: 960, h: 540 };
    const plan = {
      plan: "P1",
      ablauf: "uebung",
      fertig: false,
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
      theorie: [{ titel: "a1", stand: "offen", teile: [], weg: { nummer: "a1", zustand: "kommt", nebenkacheln: [], platz: [64, 0, 96, 54] } }],
    } as unknown as PlanStand;

    it("lies below the last tile, past every tile and the room of a tile to come", () => {
      expect(rahmenOrt(undefined, [])).toEqual({ left: 0, top: 0 });
      expect(rahmenOrt(sheet, [sheet])).toEqual({ left: 0, top: 300 + RAHMEN.abstand });
      // Laid last beside the sheet, inside a1's room: the frame goes below that room.
      const merksatz = { x: 640, y: 0, b: 300, h: 100 };
      const ort = rahmenOrt(merksatz, [sheet, merksatz, a1]);
      expect(ort).toEqual({ left: 640, top: 540 + RAHMEN.abstand });
      const k = { x: ort.left, y: ort.top, b: RAHMEN.b, h: RAHMEN.h };
      for (const a of [sheet, merksatz, a1]) expect(a.y + a.h <= k.y || k.x + k.b <= a.x || a.x + a.b <= k.x).toBe(true);
    });

    it("names the tile to come, else the step he is at", () => {
      expect(naechsteKachel(plan, new Map())).toBe("a1");
      const laid = { ...plan, theorie: [{ ...plan.theorie![0], weg: { ...plan.theorie![0].weg!, hauptkachel: "K1" } }] } as PlanStand;
      expect(naechsteKachel(laid, new Map([["K1", a1]]))).toBe("Aufgabe 1");
      const lesson = { ...plan, ablauf: "lektion", theorie: [], schritte: [{ titel: "Fluss", stand: "offen", teile: [], weg: { nummer: "2", zustand: "kommt", nebenkacheln: [], platz: [0, 60, 96, 54] } }] } as unknown as PlanStand;
      expect(naechsteKachel(lesson, new Map())).toBe("2 Fluss");
      expect(naechsteKachel(null, new Map())).toBeNull();
    });
  });

  describe("in the status bar", () => {
    let el: HTMLDivElement;
    let root: Root;
    beforeEach(() => {
      el = document.createElement("div");
      document.body.appendChild(el);
      root = createRoot(el);
    });
    afterEach(() => {
      act(() => root.unmount());
      el.remove();
    });

    it("names the failed preparation's board after another board opens", async () => {
      await act(async () => {
        tutorBrett.setze({ art: "brett", brett: "B2", titel: "Optik" });
        root.render(<Statusleiste onWaehle={() => {}} />);
      });
      // Restore a failed preparation after a reload; its board is not open.
      vi.mocked(invoke).mockImplementation(async (befehl) => {
        if (befehl === "tutor_halt_offen") return { id: "H1", brett: "B1", art: "fehler", seit: "" } as never;
        if (befehl === "whiteboards_liste") return [{ id: "B1", titel: "Wellen" }] as never;
        return null as never;
      });
      try {
        await act(async () => halten.zurueck());
        expect(el.querySelector('[data-testid="status-halten"] [role="status"]')?.textContent).toBe("Wellen: abgebrochen");
      } finally {
        vi.mocked(invoke).mockReset().mockResolvedValue(null);
        await act(async () => tutorBrett.setze(null));
      }
    });

    it("says that it runs and he may leave, then that it is ready; a click goes to the frame", async () => {
      const waehle = vi.fn();
      await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
      expect(el.querySelector('[data-testid="status-halten"]')).toBeNull();
      gross(1, "B1");
      await vor(LANG_AB_MS);
      const chip = () => el.querySelector<HTMLButtonElement>('[data-testid="status-halten"]');
      expect(chip()?.textContent).toBe("Tutor bereitet vor");
      expect(chip()?.title).toBe("Du kannst weggehen, ich sage Bescheid");
      await act(async () => halten.ende(1));
      expect(chip()?.querySelector('[role="status"]')?.textContent).toBe("Nächste Kachel bereit");
      expect(chip()?.dataset.art).toBe("bereit");
      await act(async () => chip()!.querySelector<HTMLButtonElement>("button")!.click());
      expect(waehle).toHaveBeenCalledWith("tutor");
      expect(halten.nimmZeigen()).toBe(true);
      await act(async () => chip()!.querySelector<HTMLButtonElement>('[aria-label="Wegnehmen"]')!.click());
      expect(chip()).toBeNull();
    });
  });
});
