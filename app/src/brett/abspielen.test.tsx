// @vitest-environment happy-dom
import { werkzeug } from "./werkzeug";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettAbspielen } from "./BrettAbspielen";
import { chat, meldeSprecher, spricht } from "./chat";
import { KACHEL_FAHREN, KACHEL_ZEIGEN } from "./geometrie";
import { abspiel, lektionApi, plan, planWeiter } from "./lektion";
import { tutorBrett } from "./seite";
import { lesezeit } from "./block";
import { tempo } from "./tempo";
import { Bruecke } from "../applet/bruecke";
import { Dialog, obersterDialog } from "../design/Dialog";
import { bezug, eigenerText, kurzText, schrittAn, verschoben, weiterTat, WEITER } from "./stand";
import { appZustand, meldeBuehne } from "../buehne/zustand";
import { hoereTutorAnfragen, setzeTutorAnfragenZurueck, type TutorAnfrage } from "../tutor/anfrage";
import { freiSteuerung, type FreiZustand } from "../tutor/frei/steuerung";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Schritte abspielen", () => {
  it("goes by the steps that lie, not by their numbers", () => {
    const luecke = { ...BEISPIEL, schritte: [{ nr: 1 }, { nr: 3, satz: "drei" }] };
    expect(schrittAn(luecke, 0)).toEqual({ pos: 0, nr: 1, satz: undefined, anzahl: 2 });
    expect(schrittAn(luecke, 1)).toEqual({ pos: 1, nr: 3, satz: "drei", anzahl: 2 });
  });

  it("stays within the steps when some went away", () => {
    expect(schrittAn(BEISPIEL, 9).pos).toBe(3);
    expect(schrittAn(BEISPIEL, -1).pos).toBe(0);
  });

  it("shows everything on a board without steps", () => {
    expect(schrittAn({ ...BEISPIEL, schritte: [] }, 0)).toEqual({ pos: 0, nr: undefined, satz: undefined, anzahl: 0 });
  });
});

describe("Weiter und Frage dazu", () => {
  it("sends Weiter to the tutor only at the last step, and not while he works", () => {
    expect(weiterTat({ pos: 0, anzahl: 4 }, false)).toBe("naechster");
    expect(weiterTat({ pos: 2, anzahl: 4 }, true)).toBe("naechster");
    expect(weiterTat({ pos: 3, anzahl: 4 }, false)).toBe("tutor");
    expect(weiterTat({ pos: 3, anzahl: 4 }, true)).toBeNull();
    expect(weiterTat({ pos: 0, anzahl: 0 }, false)).toBeNull();
  });

  it("names an element by its short text and ID, cut like brett_lesen", () => {
    const [titel, kasten, formel] = BEISPIEL.elemente;
    expect(kurzText(titel)).toBe("Brewster-Winkel");
    expect(kurzText(kasten)).toBe("Reflexion an Glas");
    expect(kurzText(formel)).toBe("$\\tan\\theta_B = \\fra…");
    expect(bezug(titel)).toBe("Zu „Brewster-Winkel“: ");
  });

  it("names a cutout and a question by their text, a board by its target", () => {
    const basis = { wer: "tutor", id: "k1", x: 0, y: 0, b: 4, h: 3 } as const;
    const els: BrettLiegend[] = [
      { ...basis, art: "ausschnitt", quelle: "blatt.pdf", seite: 2, bereich: { x: 0, y: 0, b: 1, h: 1 }, text: "Skizze zu 3b" },
      { ...basis, art: "frage", text: "Welcher Winkel?", optionen: [], richtig: [] },
      { ...basis, art: "tafel", ziel: "brewster" },
    ];
    expect(els.map(kurzText)).toEqual(["Skizze zu 3b", "Welcher Winkel?", "brewster"]);
  });

  it("names a PDF tile too: without a name a played board with one left the app blank (#956)", () => {
    const pdf = { wer: "ich", id: "p1", art: "pdf", ziel: "0000000000WW4JC1W2AN9F1FDE", x: 0, y: 0, b: 7, h: 9 } as unknown as BrettLiegend;
    expect(kurzText(pdf)).toBe("PDF");
    expect(bezug(pdf)).toBe("Zu „PDF“: ");
  });
});

describe("Selbst schreiben und schieben", () => {
  it("moves by whole units, once, and only what has x and y", () => {
    const [titel, , , , pfeil] = BEISPIEL.elemente;
    expect(verschoben(titel, 4, -3)).toBeNull();
    expect(verschoben(titel, 26, -14)).toEqual({ art: "brett_aendere", wer: "ich", id: titel.id, felder: { x: 7, y: 1 } });
    expect(verschoben(pfeil, 100, 100)).toBeNull();
  });

  it("lays his own text in whole units, nothing for a blank one", () => {
    expect(eigenerText("  Meine Notiz ", 123, -47, "ID")).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "text", id: "ID", text: "Meine Notiz", x: 12, y: -5 },
    });
    expect(eigenerText("   ", 0, 0, "ID")).toBeNull();
  });
});

describe("BrettAbspielen", () => {
  let box: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });
  const zeige = (stand: BrettStand) => act(async () => root.render(<BrettAbspielen stand={stand} />));
  const anzahl = () => box.querySelectorAll(".brett-welt > [data-id]").length;
  const knopf = (name: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.includes(name))!;
  const klick = (name: string) => act(async () => knopf(name).click());
  const enter = (ziel: Element) => act(async () => ziel.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

  it("starts at step 1 with its sentence, Weiter and Enter show the next, Zurück goes back", async () => {
    await zeige(BEISPIEL);
    expect(anzahl()).toBe(2);
    expect(box.textContent).toContain("Schritt 1 von 4");
    expect(box.textContent).toContain("Wann ist reflektiertes Licht ganz polarisiert?");
    expect(knopf("Zurück").disabled).toBe(true);
    await klick("Weiter");
    expect(anzahl()).toBe(3);
    expect(box.textContent).toContain("fehlt der p-Anteil");
    await enter(box.querySelector(".brett-raum")!);
    expect(anzahl()).toBe(5);
    expect(box.textContent).toContain("Schritt 3 von 4");
    await klick("Zurück");
    expect(box.textContent).toContain("Schritt 2 von 4");
  });

  it("on the Tutor page the steps go into the tutor and back and on are arrows with their names (3. 12.)", async () => {
    const platz = document.createElement("div");
    platz.className = "hans-schritte-platz";
    document.body.append(platz);
    const seite = document.createElement("div");
    seite.className = "tutor-whiteboard";
    box.append(seite);
    const innen = createRoot(seite);
    await act(async () => innen.render(<BrettAbspielen stand={BEISPIEL} />));
    const pfeile = [...platz.querySelectorAll<HTMLButtonElement>(".brett-schritte > .schritt-pfeil")];
    expect(pfeile.map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([
      ["←", "Zurück"],
      ["→", "Weiter"],
    ]);
    expect(platz.querySelector("kbd")).toBeNull();
    await act(async () => pfeile[1].click());
    expect(platz.textContent).toContain("Schritt 2 von 4");
    await act(async () => innen.unmount());
    platz.remove();
  });

  it("plays a finished board again from the start", async () => {
    await zeige(BEISPIEL);
    for (let i = 0; i < 3; i++) await klick("Weiter");
    expect(box.textContent).toContain("Schritt 4 von 4");
    await klick("Von vorn");
    expect(box.textContent).toContain("Schritt 1 von 4");
    expect(anzahl()).toBe(2);
  });

  it("leaves Enter on a button to the button", async () => {
    await zeige(BEISPIEL);
    await enter(knopf("Weiter"));
    expect(box.textContent).toContain("Schritt 1 von 4");
  });

  const bis = (n: number) => ({ ...BEISPIEL, elemente: BEISPIEL.elemente.filter((e) => (e.schritt ?? 0) <= n), schritte: BEISPIEL.schritte.slice(0, n) });

  it("goes along with a step laid live when he stands at the last one", async () => {
    await zeige(bis(1));
    expect(box.textContent).toContain("Schritt 1 von 1");
    await zeige(bis(2));
    expect(box.textContent).toContain("Schritt 2 von 2");
    expect(anzahl()).toBe(3);
  });

  it("keeps its step when a step is laid live while he is further back", async () => {
    await zeige(bis(2));
    await zeige(bis(3));
    expect(box.textContent).toContain("Schritt 1 von 3");
    expect(anzahl()).toBe(2);
  });

  it("reports the step he sees for the tutor, and nothing once it is gone", async () => {
    await zeige(BEISPIEL);
    await klick("Weiter");
    expect(appZustand().brett).toBeNull(); // only beside the board on the stage
    meldeBuehne({ art: "brett", brett: BEISPIEL.id, titel: "B" });
    // With where the surface shows its tiles (R4); happy-dom has no layout, so all at 0.
    expect(appZustand().brett).toMatchObject({ id: BEISPIEL.id, schritt: 2, schritte: 4, kisten: { [BEISPIEL.elemente[0].id]: [0, 0, 0, 0] } });
    await act(async () => root.unmount());
    expect(appZustand().brett).toBeNull();
    meldeBuehne(null);
    root = createRoot(box);
  });

  it("leaves Enter to fields, to keys with a modifier and to a held key", async () => {
    await zeige(BEISPIEL);
    const welt = box.querySelector(".brett-welt")!;
    const feld = document.createElement("textarea");
    const editierbar = document.createElement("div");
    editierbar.contentEditable = "true";
    welt.append(feld, editierbar);
    await enter(feld);
    await enter(editierbar);
    const raum = box.querySelector(".brett-raum")!;
    for (const mehr of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { repeat: true }]) {
      await act(async () => raum.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...mehr })));
    }
    expect(box.textContent).toContain("Schritt 1 von 4");
    feld.remove();
    editierbar.remove();
  });

  describe("zum Tutor", () => {
    let gesendet: TutorAnfrage[];
    let arbeitet: boolean;
    beforeEach(() => {
      gesendet = [];
      arbeitet = false;
      // What Hans' bar does with it: the free tutor runs from now on.
      hoereTutorAnfragen((a) => {
        gesendet.push(a);
        arbeitet = true;
      });
      vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => arbeitet);
    });
    afterEach(() => {
      setzeTutorAnfragenZurueck();
      vi.restoreAllMocks();
    });
    const amEnde = async () => {
      await zeige(BEISPIEL);
      for (let i = 0; i < 3; i++) await klick("Weiter");
    };

    it("sends Weiter at the last step once, by Enter and by the button", async () => {
      await zeige(BEISPIEL);
      await enter(box.querySelector(".brett-raum")!);
      expect(gesendet).toEqual([]);
      for (let i = 0; i < 2; i++) await klick("Weiter");
      expect(gesendet).toEqual([]);
      const raum = box.querySelector(".brett-raum")!;
      await enter(raum);
      await enter(raum);
      await klick("Weiter");
      expect(gesendet).toEqual([{ aktion: "weiter", text: WEITER }]);
      expect(box.textContent).toContain("Schritt 4 von 4");
    });

    it("shows that the tutor lays the next step and holds Weiter meanwhile", async () => {
      const z: FreiZustand = { stand: null, frage: WEITER, live: null, karten: [], vorhaben: [], blatt: null, zeile: null };
      vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => z);
      await amEnde();
      expect(box.textContent).toContain("Tutor legt den nächsten Schritt");
      expect(knopf("Weiter").disabled).toBe(true);
      expect(knopf("Stopp")).toBeUndefined();
    });

    it("stops the tutor while he lays the next step, where he can be stopped", async () => {
      const z: FreiZustand = { stand: { abbrechbar: true } as FreiZustand["stand"], frage: WEITER, live: null, karten: [], vorhaben: [], blatt: null, zeile: null };
      vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => z);
      const stopp = vi.spyOn(freiSteuerung, "abbrechen").mockImplementation(() => {});
      await amEnde();
      await klick("Stopp");
      expect(stopp).toHaveBeenCalledTimes(1);
    });

    it("goes to the next old step first, even with the tutor's proposal for a plan standing (0.7, A5)", async () => {
      const vorschlag = "Daraus mache ich drei Schritte:\n1. Eins\n2. Zwei\n3. Drei\nPasst das?";
      const z = { stand: { verlauf: [{ frage: "Erklär.", antwort: vorschlag }] }, frage: null } as unknown as FreiZustand;
      vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => z);
      const frage = vi.spyOn(freiSteuerung, "frage");
      await zeige(BEISPIEL);
      await klick("Weiter");
      expect(box.textContent).toContain("Schritt 2 von 4");
      expect(frage).not.toHaveBeenCalled();
      expect(gesendet).toEqual([]);
    });

    it("names Weiter at the last step after the tutor", async () => {
      await amEnde();
      expect(knopf("Weiter").textContent).toContain("Weiter mit Tutor");
      expect(knopf("Weiter").disabled).toBe(false);
    });

    it("greys Weiter out at the last step when no tutor listens, Enter says why (UI-KLEIN V4)", async () => {
      setzeTutorAnfragenZurueck();
      await zeige(BEISPIEL);
      expect(knopf("Weiter").disabled).toBe(false);
      for (let i = 0; i < 3; i++) await klick("Weiter");
      expect(knopf("Weiter").disabled).toBe(true);
      await enter(box.querySelector(".brett-raum")!);
      expect(box.textContent).toContain("Der Tutor ist hier gerade nicht da.");
    });

    it("does not send Weiter past an open question on screen, it goes to the question", async () => {
      const frage: BrettLiegend = { art: "frage", id: "f", text: "Gesucht?", optionen: [{ text: "a" }, { text: "b" }], richtig: [0], x: 0, y: 60, b: 30, h: 12, wer: "tutor" };
      const mit = (antworten?: BrettStand["antworten"]) => ({ ...BEISPIEL, elemente: [...BEISPIEL.elemente, frage], antworten });
      await zeige(mit());
      for (let i = 0; i < 3; i++) await klick("Weiter");
      await enter(box.querySelector(".brett-raum")!);
      expect(gesendet).toEqual([]);
      expect(box.textContent).toContain("Beantworte zuerst die Frage.");
      expect(document.activeElement?.getAttribute("data-id")).toBe("f");
      await zeige(mit([{ id: "f", gewaehlt: 0, text: "a", ist_richtig: true, t: "2026-11-12T09:00:00+01:00" }]));
      await enter(box.querySelector(".brett-raum")!);
      expect(gesendet).toEqual([{ aktion: "weiter", text: WEITER }]);
    });

    it("shows the notice and pans to an open question on a step-less plan board", async () => {
      vi.spyOn(lektionApi, "stand").mockResolvedValue({
        plan: "P1",
        ablauf: "lektion",
        fertig: false,
        selbst: true,
        schritte: [{ titel: "Eins", stand: "aktuell", teile: [] }],
      });
      const frage: BrettLiegend = { art: "frage", id: "f", text: "Gesucht?", optionen: [{ text: "a" }, { text: "b" }], richtig: [0], x: 0, y: 60, b: 30, h: 12, wer: "tutor" };
      const stand: BrettStand = { ...BEISPIEL, elemente: [frage], schritte: [] };
      const gefahren: unknown[] = [];
      const hoere = (e: Event) => gefahren.push((e as CustomEvent).detail);
      document.addEventListener(KACHEL_FAHREN, hoere);
      try {
        await act(async () => plan.lies(stand.id));
        await zeige(stand);
        expect(chat.zustand().weiter?.titel).toBe("Der Tutor erklärt den nächsten Punkt");
        await act(async () => chat.zustand().weiter?.los());
        expect(box.textContent).toContain("Beantworte zuerst die Frage.");
        expect(document.activeElement?.getAttribute("data-id")).toBe("f");
        expect(gefahren).toContain("f");
      } finally {
        document.removeEventListener(KACHEL_FAHREN, hoere);
        plan.leere();
      }
    });

    it("shows an error notice when planWeiter cannot start a turn on a step-less plan board", async () => {
      vi.spyOn(lektionApi, "stand").mockResolvedValue({
        plan: "P1",
        ablauf: "lektion",
        fertig: false,
        selbst: true,
        schritte: [{ titel: "Eins", stand: "aktuell", teile: [] }],
      });
      const z: FreiZustand = {
        stand: { bereit: false, grund: "Kein Schlüssel hinterlegt.", budget: null, verlauf: [], laeuft: false },
        frage: null,
        live: null,
        karten: [],
        vorhaben: [],
        blatt: null,
        zeile: null,
      };
      vi.spyOn(freiSteuerung, "zustand").mockReturnValue(z);
      vi.spyOn(freiSteuerung, "frage").mockResolvedValue(false);
      const stand: BrettStand = { ...BEISPIEL, elemente: [BEISPIEL.elemente[0]], schritte: [] };
      try {
        await act(async () => plan.lies(stand.id));
        await zeige(stand);
        await act(async () => chat.zustand().weiter?.los());
        await vi.waitFor(() => expect(box.textContent).toContain("Kein Schlüssel hinterlegt."));
      } finally {
        plan.leere();
      }
    });

    it("shows the error notice on the board when tutor_lektion_weiter rejects (FB3449)", async () => {
      const fehler =
        "Gewählte Verbindung (Claude-Abo 2) nicht verfügbar: Ihr Limit war vor Kurzem erreicht, sie wird noch übersprungen. Ausweichen auf ChatGPT-Abo 3 ebenfalls fehlgeschlagen: Bitte unter Einstellungen › Verbindungen neu mit ChatGPT anmelden. Kostenpflichtiger API-Fallback ist durch den Kostenschutz gesperrt (Einstellungen › Verbindungen & MCP).";
      vi.spyOn(lektionApi, "stand").mockResolvedValue({
        plan: "P1",
        ablauf: "lektion",
        fertig: false,
        selbst: true,
        schritte: [{ titel: "Eins", stand: "aktuell", teile: [] }],
      });
      vi.spyOn(lektionApi, "weiter").mockRejectedValue(fehler);
      const standDaten = { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      let akt: FreiZustand = { stand: standDaten, frage: null, live: null, karten: [], vorhaben: [], blatt: null, zeile: null };
      let runde = 0;
      vi.spyOn(freiSteuerung, "runde").mockImplementation(() => runde);
      vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => akt);
      vi.spyOn(freiSteuerung, "frage").mockImplementation(async (_eingabe, k, ruf) => {
        runde++;
        try {
          await ruf?.("", k, () => {});
          return true;
        } catch (e) {
          akt = { ...akt, zeile: typeof e === "string" ? e : String(e), hinweis: false };
          return false;
        }
      });
      const stand: BrettStand = { ...BEISPIEL, elemente: [BEISPIEL.elemente[0]], schritte: [] };
      try {
        await act(async () => plan.lies(stand.id));
        await zeige(stand);
        await act(async () => chat.zustand().weiter?.los());
        await vi.waitFor(() => {
          expect(box.textContent).toContain("Gewählte Verbindung (Claude-Abo 2) nicht verfügbar");
          expect(box.textContent).toContain("Kostenschutz gesperrt");
        });
      } finally {
        plan.leere();
      }
    });

    it("does not leak a stale error from an earlier round when planWeiter advances locally without starting a tutor turn (FB3449)", async () => {
      vi.spyOn(lektionApi, "stand").mockResolvedValue({
        plan: "P1",
        ablauf: "lektion",
        fertig: false,
        selbst: true,
        schritte: [{ titel: "Eins", stand: "aktuell", teile: [] }],
      });
      const standDaten = { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      const akt: FreiZustand = {
        stand: standDaten,
        frage: null,
        live: null,
        karten: [],
        vorhaben: [],
        blatt: null,
        zeile: "Alter Fehler aus vorheriger Runde.",
        hinweis: false,
      };
      vi.spyOn(freiSteuerung, "runde").mockReturnValue(3);
      vi.spyOn(freiSteuerung, "zustand").mockReturnValue(akt);
      const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
      const stand: BrettStand = { ...BEISPIEL, elemente: [BEISPIEL.elemente[0]], schritte: [] };
      abspiel.beginne(stand.id, [
        {
          punkt: 0,
          tafel: "T1",
          fragen: [],
          formeln: [],
          drehbuch: [
            { satz: "Satz eins.", befehle: [] },
            { satz: "Satz zwei.", befehle: [] },
          ],
        },
      ]);
      vi.spyOn(lektionApi, "abschnitt").mockResolvedValue(0);
      try {
        await act(async () => plan.lies(stand.id));
        await zeige(stand);
        await act(async () => chat.zustand().weiter?.los());
        expect(frageSpy).not.toHaveBeenCalled();
        expect(box.textContent).not.toContain("Alter Fehler aus vorheriger Runde.");
      } finally {
        abspiel.leere();
        plan.leere();
      }
    });

    it("leaves Enter to an open choice and a dialog on the board", async () => {
      await amEnde();
      const welt = box.querySelector(".brett-welt")!;
      const wahl = document.createElement("div");
      wahl.setAttribute("role", "radio");
      wahl.tabIndex = 0;
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      const drin = document.createElement("p");
      dialog.append(drin);
      welt.append(wahl, dialog);
      await enter(wahl);
      await enter(drin);
      expect(gesendet).toEqual([]);
      wahl.remove();
      dialog.remove();
    });
  });

  describe("auf dem Brett schreiben", () => {
    const aendern = vi.fn(async (_e: Record<string, unknown>) => BEISPIEL);
    beforeEach(() => aendern.mockClear());
    const schreibbar = () => act(async () => root.render(<BrettAbspielen stand={BEISPIEL} aendern={aendern} />));
    const zoom = () => Number(/scale\(([^)]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)![1]);
    const zeiger = (ziel: Element, typ: string, x: number, y = 0) =>
      act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: typ === "pointerup" ? 0 : 1, pointerId: 1, clientX: x, clientY: y })));

    it("moves an element by dragging, with one brett_aendere on release", async () => {
      await schreibbar();
      const titel = BEISPIEL.elemente[0] as BrettLiegend & { x: number; y: number };
      const el = box.querySelector(`[data-id="${titel.id}"]`)!;
      const k = zoom();
      await zeiger(el, "pointerdown", 10);
      await zeiger(el, "pointermove", 60);
      await zeiger(el, "pointermove", 10 + 300 * k);
      expect(aendern).not.toHaveBeenCalled();
      await zeiger(el, "pointerup", 10 + 300 * k);
      expect(aendern.mock.calls).toEqual([[{ art: "brett_aendere", wer: "ich", id: titel.id, felder: { x: titel.x + 30, y: titel.y } }]]);
    });

    it("puts a moved element back when the core refuses", async () => {
      aendern.mockRejectedValueOnce("abgelehnt");
      await schreibbar();
      const el = box.querySelector<HTMLElement>(`[data-id="${BEISPIEL.elemente[0].id}"]`)!;
      const vorher = el.style.left;
      const k = zoom();
      await zeiger(el, "pointerdown", 10);
      await zeiger(el, "pointermove", 10 + 300 * k);
      expect(el.style.transform).toContain("translate(");
      await zeiger(el, "pointerup", 10 + 300 * k);
      expect(aendern).toHaveBeenCalledTimes(1);
      expect(el.style.transform).toBe("");
      expect(el.style.left).toBe(vorher);
      expect(box.querySelector('[role="alert"]')?.textContent).toContain("abgelehnt");
    });

    it("cancels a stuck tile drag when pointermove arrives without primary button pressed (#2623)", async () => {
      await schreibbar();
      const el = box.querySelector<HTMLElement>(`[data-id="${BEISPIEL.elemente[0].id}"]`)!;
      const vorher = el.style.left;
      const k = zoom();
      await zeiger(el, "pointerdown", 10);
      await zeiger(el, "pointermove", 10 + 200 * k);
      expect(el.style.transform).toContain("translate(");
      await act(async () => void el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: -1, buttons: 0, pointerId: 1, clientX: 10 + 300 * k, clientY: 0 })));
      expect(el.style.transform).toBe("");
      expect(el.style.left).toBe(vorher);
      await zeiger(el, "pointerup", 10 + 300 * k);
      expect(aendern).not.toHaveBeenCalled();
    });

    it("pans, not moves, on the empty plane and on a box away from its title", async () => {
      await schreibbar();
      const kasten = box.querySelector(`[data-id="${BEISPIEL.elemente[1].id}"]`)!;
      for (const ziel of [box.querySelector(".brett-raum")!, kasten]) {
        await zeiger(ziel, "pointerdown", 10);
        await zeiger(ziel, "pointerup", 500);
      }
      expect(aendern).not.toHaveBeenCalled();
    });

    it("lays a text where he clicks with the text tool, and Esc drops it; a double click on the plane lays nothing", async () => {
      await schreibbar();
      const raum = box.querySelector(".brett-raum")!;
      await act(async () => void raum.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 40, clientY: 20 })));
      expect(box.querySelector(".brett-eigen")).toBeNull();
      await act(async () => werkzeug.setze("text"));
      const doppel = () => act(async () => void raum.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
      await doppel();
      let feld = box.querySelector<HTMLTextAreaElement>(".brett-eigen")!;
      feld.value = "Esc";
      await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      expect(box.querySelector(".brett-eigen")).toBeNull();
      expect(aendern).not.toHaveBeenCalled();
      await act(async () => werkzeug.setze("text"));
      await doppel();
      feld = box.querySelector<HTMLTextAreaElement>(".brett-eigen")!;
      feld.value = "Meine Notiz 0";
      await enter(feld);
      expect(box.textContent).toContain("Schritt 1 von 4");
      expect(aendern).toHaveBeenCalledTimes(1);
      expect(aendern.mock.calls[0][0]).toMatchObject({ art: "brett_lege", wer: "ich", element: { art: "text", text: "Meine Notiz 0" } });
    });

    it("shows a refused write", async () => {
      aendern.mockRejectedValueOnce("`brett_lege` abgelehnt: `x` liegt außerhalb.");
      await schreibbar();
      await act(async () => werkzeug.setze("text"));
      await act(async () => void box.querySelector(".brett-raum")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      const feld = box.querySelector<HTMLTextAreaElement>(".brett-eigen")!;
      feld.value = "weit weg";
      await enter(feld);
      expect(box.querySelector('[role="alert"]')?.textContent).toContain("liegt außerhalb");
    });
  });

  it("has no step controls on a board without steps", async () => {
    const ohne = { ...BEISPIEL, elemente: BEISPIEL.elemente.map(({ schritt: _s, ...e }) => e), schritte: [] };
    await zeige(ohne);
    expect(anzahl()).toBe(8);
    expect(knopf("Weiter")).toBeUndefined();
  });

  it("drops Weiter in the tutor bar once the plan is finished (0.7, Z3-A)", async () => {
    vi.spyOn(lektionApi, "stand").mockResolvedValue({
      plan: "P1",
      ablauf: "lektion",
      fertig: true,
      selbst: true,
      schritte: [{ titel: "Eins", stand: "besucht", teile: [] }],
    });
    await act(async () => plan.lies(BEISPIEL.id));
    hoereTutorAnfragen(() => {});
    const block = { id: "BL1", kacheln: [BEISPIEL.elemente[0].id], schritte: [{ kachel: BEISPIEL.elemente[0].id }] };
    await act(async () => root.render(<BrettAbspielen stand={BEISPIEL} block={block} bestaetigt />));
    expect(chat.zustand().weiter).toBeNull();
    // On a board with steps, Zurück then Weiter still steps forward even after the plan is finished.
    await zeige(BEISPIEL);
    expect(box.textContent).toContain("Schritt 1 von 4");
    await klick("Weiter");
    expect(box.textContent).toContain("Schritt 2 von 4");
    await klick("Zurück");
    expect(box.textContent).toContain("Schritt 1 von 4");
    await klick("Weiter");
    expect(box.textContent).toContain("Schritt 2 von 4");
    plan.leere();
    setzeTutorAnfragenZurueck();
    vi.restoreAllMocks();
  });

  it("jumps to a newly laid step on a step board when the tutor just answered (0.7, Z3-A, point 48)", async () => {
    let laeuft = false;
    let runde = 0;
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => laeuft);
    vi.spyOn(freiSteuerung, "runde").mockImplementation(() => runde);
    await zeige(BEISPIEL);
    expect(box.textContent).toContain("Schritt 1 von 4");
    // The learner asks the tutor to lay a PDF cut-out while standing at step 1.
    laeuft = true;
    runde = 1;
    const ausschnitt: BrettLiegend = {
      art: "ausschnitt",
      id: "A48",
      quelle: "skript.pdf",
      seite: 3,
      bereich: { x: 0.1, y: 0.1, b: 0.5, h: 0.3 },
      text: "Abb. 1",
      x: 0,
      y: 80,
      b: 30,
      h: 20,
      wer: "tutor",
      schritt: 5,
    };
    const mitAusschnitt: BrettStand = {
      ...BEISPIEL,
      elemente: [...BEISPIEL.elemente, ausschnitt],
      schritte: [...BEISPIEL.schritte, { nr: 5, satz: "Hier der Ausschnitt." }],
    };
    await zeige(mitAusschnitt);
    laeuft = false;
    await zeige(mitAusschnitt);
    expect(box.textContent).toContain("Schritt 5 von 5");
    expect(box.querySelector('[data-id="A48"]')).not.toBeNull();
    vi.restoreAllMocks();
  });

  it("debounces repeated Enter presses so a double Enter never skips multiple steps (AB1)", async () => {
    vi.useFakeTimers();
    try {
      await zeige(BEISPIEL);
      const raum = box.querySelector(".brett-raum")!;
      expect(box.textContent).toContain("Schritt 1 von 4");
      // Two rapid Enters within the debounce window must only advance one step.
      await enter(raum);
      await enter(raum);
      expect(box.textContent).toContain("Schritt 2 von 4");
      // After the debounce window passes, the next Enter advances normally.
      vi.advanceTimersByTime(400);
      await enter(raum);
      expect(box.textContent).toContain("Schritt 3 von 4");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not intercept Space, Enter or Arrow keys inside the chat input (.hans-unten) even when submit is disabled (#2613)", async () => {
    await zeige(BEISPIEL);
    const leiste = document.createElement("div");
    leiste.className = "hans-unten";
    leiste.innerHTML = `<form><textarea></textarea><input type="text" /><div contenteditable="true"><span></span></div><button type="submit" disabled>Senden</button></form>`;
    document.body.appendChild(leiste);
    try {
      const ziele = [
        leiste.querySelector("textarea")!,
        leiste.querySelector("input")!,
        leiste.querySelector("[contenteditable]")!,
        leiste.querySelector("[contenteditable] span")!,
      ];
      for (const ziel of ziele) {
        for (const key of [" ", "Enter", "ArrowLeft", "ArrowRight"]) {
          const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
          await act(async () => void ziel.dispatchEvent(ev));
          expect(ev.defaultPrevented, `${ziel.tagName} key=${JSON.stringify(key)}`).toBe(false);
        }
      }
      expect(box.textContent).toContain("Schritt 1 von 4");
    } finally {
      leiste.remove();
    }
  });

  it("VF-03: ignores Enter/Space while a modal Dialog is open and registers keydown listener once across re-renders", async () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    try {
      await zeige(BEISPIEL);
      const keydownAnmeldungen = () => addSpy.mock.calls.filter(([typ]) => typ === "keydown").length;
      const nachMount = keydownAnmeldungen();
      expect(nachMount).toBe(1);

      // Re-rendering BrettAbspielen must not re-register the window keydown listener.
      await zeige({ ...BEISPIEL });
      expect(keydownAnmeldungen()).toBe(1);

      // While a modal Dialog is open, Enter and Space on window must not advance the board.
      const dialogBox = document.createElement("div");
      document.body.appendChild(dialogBox);
      const dialogRoot = createRoot(dialogBox);
      try {
        await act(async () =>
          dialogRoot.render(
            <Dialog label="Test-Dialog" onSchliessen={() => {}}>
              <p>Inhalt</p>
            </Dialog>,
          ),
        );
        expect(obersterDialog()).not.toBeNull();
        for (const key of ["Enter", " "]) {
          await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
        }
        expect(box.textContent).toContain("Schritt 1 von 4");
      } finally {
        await act(async () => dialogRoot.unmount());
        dialogBox.remove();
      }
    } finally {
      addSpy.mockRestore();
    }
  });

  it("VF-03: does not resume paused lesson playback as ghost audio after tile unmount, board switch, or BrettAbspielen unmount", async () => {
    vi.useFakeTimers();
    const standSpy = vi.spyOn(lektionApi, "stand").mockResolvedValue(null);
    const abschnittSpy = vi.spyOn(lektionApi, "abschnitt").mockResolvedValue(0);
    try {
      abspiel.leere();
      chat.setze({ satz: null, angehalten: false, halt: false });
      tutorBrett.setze({ art: "brett", brett: BEISPIEL.id, titel: BEISPIEL.titel });
      await zeige(BEISPIEL);
      abspiel.beginne(BEISPIEL.id, [
        {
          punkt: 0,
          tafel: "T_GHOST",
          fragen: [],
          formeln: [],
          drehbuch: [
            { satz: "Satz eins.", befehle: [] },
            { satz: "Satz zwei.", befehle: [] },
          ],
        },
      ]);
      const fakeApi = {
        lesen: async () => ({ ...BEISPIEL, elemente: [] }),
        anhaengen: async () => ({}),
      } as never;
      abspiel.kachel("T_GHOST", new Bruecke({ postMessage: () => {} } as never));
      await act(async () => planWeiter(BEISPIEL.id, fakeApi));
      expect(abspiel.laeuft()).toBe(true);
      expect(chat.zustand().satz).toBe("Satz eins.");

      // Pause playback, then leave: tile unmounts and BrettAbspielen unmounts (which resets angehalten: false).
      await act(async () => chat.setze({ angehalten: true }));
      expect(abspiel.laeuft()).toBe(false);
      abspiel.kachel("T_GHOST", null);
      await act(async () => root.unmount());
      root = createRoot(box);

      expect(abspiel.laeuft()).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(lesezeit("Satz eins.", tempo.wert()) + 5000));
      expect(abspiel.laeuft()).toBe(false);
      expect(chat.zustand().satz).toBeNull();

      // Also guard against resume when another board is active in tutorBrett.
      abspiel.kachel("T_GHOST", new Bruecke({ postMessage: () => {} } as never));
      await act(async () => planWeiter(BEISPIEL.id, fakeApi));
      await act(async () => chat.setze({ angehalten: true }));
      tutorBrett.setze({ art: "brett", brett: "ANDERES_BRETT", titel: "Anderes" });
      await act(async () => chat.setze({ angehalten: false }));
      expect(abspiel.laeuft()).toBe(false);
    } finally {
      abspiel.leere();
      tutorBrett.setze(null);
      standSpy.mockRestore();
      abschnittSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("chat.ts spricht() Abbruch & Listener-Bereinigung (VF-03)", () => {
  it("resolves immediately on abort and for already-aborted signals without calling speaker, and removes abort listener after timeout", async () => {
    vi.useFakeTimers();
    const sprecherSpy = vi.fn(() => Promise.resolve());
    try {
      // 1. Already-aborted signal resolves immediately and never invokes the speaker.
      meldeSprecher(sprecherSpy);
      const schonAb = new AbortController();
      schonAb.abort();
      let sofortFertig = false;
      await spricht("Wird nicht gesprochen.", schonAb.signal).then(() => {
        sofortFertig = true;
      });
      expect(sofortFertig).toBe(true);
      expect(sprecherSpy).not.toHaveBeenCalled();

      // 2. Aborting mid-wait resolves the promise instead of leaving it pending forever.
      meldeSprecher(null);
      const mitteAb = new AbortController();
      let abgebrochenFertig = false;
      const pAb = spricht("Langer Satz für Abbruch.", mitteAb.signal).then(() => {
        abgebrochenFertig = true;
      });
      mitteAb.abort();
      await pAb;
      expect(abgebrochenFertig).toBe(true);

      // 3. Normal timer completion removes the abort listener (no leak).
      const normalAb = new AbortController();
      const removeSpy = vi.spyOn(normalAb.signal, "removeEventListener");
      const pNormal = spricht("Kurz.", normalAb.signal);
      await vi.advanceTimersByTimeAsync(lesezeit("Kurz.", tempo.wert()) + 10);
      await pNormal;
      expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));
    } finally {
      meldeSprecher(null);
      vi.useRealTimers();
    }
  });
});

describe("Tutor-Mauszeiger am Whiteboard (Karte 3457)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  it("shows the tutor mouse pointer without a block and glides it to newly laid, updated, and focused tiles", async () => {
    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: () => 200,
      offsetHeight: () => 100,
      clientWidth: () => 1000,
      clientHeight: () => 700,
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    const maus = () => box.querySelector<SVGGElement>("svg.brett-mausbahn .brett-maus");
    try {
      const k1: BrettLiegend = { art: "text", id: "M1", text: "Einstieg", x: 0, y: 0, wer: "tutor" };
      const stand1: BrettStand = { id: "MAUS3457", titel: "Maus", elemente: [k1], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => root.render(<BrettAbspielen stand={stand1} />));
      // Visible even without a wb_block, resting beside the initial tutor tile.
      expect(maus()).not.toBeNull();
      const posStart = maus()!.style.transform;

      // Tutor lays a new tile (brett_lege) -> pointer glides actively onto the new tile.
      const k2: BrettLiegend = { art: "text", id: "M2", text: "Neue Kachel", x: 50, y: 20, wer: "tutor" };
      await act(async () => root.render(<BrettAbspielen stand={{ ...stand1, elemente: [k1, k2] }} />));
      const posK2 = maus()!.style.transform;
      expect(posK2).not.toBe(posStart);
      expect(posK2).toContain("translate(");

      // KACHEL_FAHREN (e.g. kachel_zeigen reveal) -> pointer glides onto M1.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: "M1" })));
      const posM1 = maus()!.style.transform;
      expect(posM1).not.toBe(posK2);

      // KACHEL_ZEIGEN -> pointer glides back onto M2.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: ["M2"] })));
      expect(maus()!.style.transform).toBe(posK2);
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });
});

describe("Seitenast & restStack (Karte 3352)", () => {
  let box: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.useFakeTimers();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    chat.setze({ satz: null, angehalten: false, spielt: null, weiter: null, halt: false, seitenast: null });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    chat.setze({ satz: null, angehalten: false, spielt: null, weiter: null, halt: false, seitenast: null });
    vi.useRealTimers();
  });

  const stand: BrettStand = {
    id: "SA_BRETT",
    titel: "Seitenast",
    elemente: [
      { art: "text", id: "K1", text: "Haupt 1", x: 0, y: 0, wer: "tutor" },
      { art: "text", id: "K2", text: "Haupt 2", x: 10, y: 0, wer: "tutor" },
      { art: "text", id: "Z1", text: "Zwischen 1", x: 20, y: 0, wer: "tutor" },
      { art: "text", id: "Z2", text: "Zwischen 2", x: 30, y: 0, wer: "tutor" },
    ],
    fremde: [],
    verbindungen: [],
    schritte: [],
    gemeldet: [],
  };

  const vor = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms + 10)));

  it("preserves the paused main block across 2 consecutive side questions and resumes it cleanly", async () => {
    const haupt = {
      id: "B_HAUPT",
      kacheln: ["K1", "K2"],
      schritte: [
        { kachel: "K1", satz: "Haupt eins." },
        { kachel: "K1", satz: "Haupt zwei." },
        { kachel: "K2", satz: "Haupt drei." },
      ],
    };
    const zwischen1 = {
      id: "B_Z1",
      kacheln: ["Z1"],
      schritte: [
        { kachel: "Z1", satz: "Zwischen eins a." },
        { kachel: "Z1", satz: "Zwischen eins b." },
      ],
    };
    const zwischen2 = {
      id: "B_Z2",
      kacheln: ["Z2"],
      schritte: [{ kachel: "Z2", satz: "Zwischen zwei." }],
    };

    await act(async () => root.render(<BrettAbspielen stand={stand} block={haupt} />));
    expect(chat.zustand().satz).toBe("Haupt eins.");
    // Advance to step 2 of main block, then interrupt with side question 1.
    await vor(lesezeit("Haupt eins.", tempo.wert()));
    expect(chat.zustand().satz).toBe("Haupt zwei.");

    await act(async () => chat.setze({ angehalten: true }));
    await act(async () => root.render(<BrettAbspielen stand={stand} block={zwischen1} />));
    expect(chat.zustand().seitenast).not.toBeNull();
    expect(chat.zustand().seitenast?.tiefe).toBe(1);

    // Unpause so side question 1 plays step 1, then interrupt with side question 2.
    await act(async () => chat.setze({ angehalten: false }));
    expect(chat.zustand().satz).toBe("Zwischen eins a.");

    await act(async () => chat.setze({ angehalten: true }));
    await act(async () => root.render(<BrettAbspielen stand={stand} block={zwischen2} />));
    expect(chat.zustand().seitenast?.tiefe).toBe(2);

    // Unpause: zwischen2 finishes -> zwischen1 resumes & finishes -> haupt resumes at step 2 & finishes step 3.
    await act(async () => chat.setze({ angehalten: false }));
    expect(chat.zustand().satz).toBe("Zwischen zwei.");
    await vor(lesezeit("Zwischen zwei.", tempo.wert()));
    expect(chat.zustand().satz).toBe("Zwischen eins a.");
    await vor(lesezeit("Zwischen eins a.", tempo.wert()));
    expect(chat.zustand().satz).toBe("Zwischen eins b.");
    await vor(lesezeit("Zwischen eins b.", tempo.wert()));

    // Back in the main block at step 2 (not dropped!), side-question badge clears.
    expect(chat.zustand().satz).toBe("Haupt zwei.");
    expect(chat.zustand().seitenast).toBeNull();
    await vor(lesezeit("Haupt zwei.", tempo.wert()));
    expect(chat.zustand().satz).toBe("Haupt drei.");
  });

  it("returns directly to the paused main block on 1-click seitenast.zurueck()", async () => {
    const haupt = {
      id: "B_HAUPT_2",
      kacheln: ["K1", "K2"],
      schritte: [
        { kachel: "K1", satz: "Schritt eins." },
        { kachel: "K2", satz: "Schritt zwei." },
      ],
    };
    const zwischen1 = {
      id: "B_Z1_2",
      kacheln: ["Z1"],
      schritte: [
        { kachel: "Z1", satz: "Seitenast eins." },
        { kachel: "Z1", satz: "Seitenast eins b." },
      ],
    };
    const zwischen2 = {
      id: "B_Z2_2",
      kacheln: ["Z2"],
      schritte: [{ kachel: "Z2", satz: "Seitenast zwei." }],
    };

    await act(async () => root.render(<BrettAbspielen stand={stand} block={haupt} />));
    await act(async () => chat.setze({ angehalten: true }));
    await act(async () => root.render(<BrettAbspielen stand={stand} block={zwischen1} />));
    await act(async () => root.render(<BrettAbspielen stand={stand} block={zwischen2} />));
    expect(chat.zustand().seitenast).not.toBeNull();

    // 1-click return closes the side branch and resumes main block directly.
    await act(async () => chat.zustand().seitenast!.zurueck());
    expect(chat.zustand().angehalten).toBe(false);
    expect(chat.zustand().seitenast).toBeNull();
    expect(chat.zustand().satz).toBe("Schritt eins.");
    await vor(lesezeit("Schritt eins.", tempo.wert()));
    expect(chat.zustand().satz).toBe("Schritt zwei.");
  });
});

