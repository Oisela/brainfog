// @vitest-environment happy-dom
import { act } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Statusleiste } from "./Statusleiste";
import { useStatusPlatz } from "./statusPlatz";
import { sprachFeedback } from "../feedback/sprachFeedback";
import { tutorBrett } from "../brett/seite";
import { halten } from "../brett/halten";
import { plan, lektionFenster } from "../brett/lektion";
import { LektionFenster } from "../brett/LektionFenster";
import { messen, messenApi } from "../brett/messen/messen";
import { MessenFenster } from "../brett/messen/MessenFenster";
import { ansichtStand } from "./ansichtStand";
import { beobachteTutorWartet, tutorWartet } from "../brett/wartet";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { liveModus } from "../sprache/live";
import { vorlesungAufnahme } from "../vorlesung/aufnahme";
import { tutorFund } from "../tutor/frei/tutorFund";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { vorlesungText, type TextStand } from "../vorlesung/text";

vi.mock("../sprache/MikrofonPegel", () => ({ MikrofonPegel: () => <span data-testid="pegel" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A piece elsewhere on the page that hands a chip to the bar, like the exercise bar does. */
function Fremd() {
  const ziel = useStatusPlatz();
  return ziel ? createPortal(<span data-testid="chip">Hilfe 1</span>, ziel) : <span data-testid="chip-unten">Hilfe 1</span>;
}

describe("Statusleiste", () => {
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

  it("takes the chips of other places into the middle of the bar (SL1)", async () => {
    await act(async () => root.render(<><Fremd /><Statusleiste onWaehle={() => {}} /></>));
    const gruppe = el.querySelector('[aria-label="Status"]')!;
    expect(gruppe.querySelector('[data-testid="chip"]')?.textContent).toBe("Hilfe 1");
    expect(el.querySelector('[data-testid="chip-unten"]')).toBeNull();
  });

  it("shows live mode while it is on, and a click ends it (LI1)", async () => {
    const aus = vi.spyOn(liveModus, "aus").mockResolvedValue(undefined);
    const zustand = vi.spyOn(liveModus, "zustand");
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    expect(el.querySelector('[data-testid="status-live"]')).toBeNull();
    zustand.mockReturnValue({ ...liveModus.zustand(), an: true });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="an" />));
    const chip = el.querySelector<HTMLButtonElement>('[data-testid="status-live"]')!;
    expect(chip.textContent).toBe("Live");
    act(() => chip.click());
    expect(aus).toHaveBeenCalled();
    zustand.mockRestore();
    aus.mockRestore();
  });

  it("shows the running recording with its level, Marke button and stops it", async () => {
    const stoppe = vi.spyOn(sprachFeedback, "stoppe").mockResolvedValue(undefined as never);
    const marke = vi.spyOn(sprachFeedback, "marke").mockReturnValue(true);
    const zustand = vi.spyOn(sprachFeedback, "zustand").mockReturnValue({ phase: "laeuft", seit: Date.now(), meldung: null, marken: 0 });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    const chip = el.querySelector('[data-testid="status-aufnahme"]')!;
    expect(chip.textContent).toContain("Aufnahme läuft");
    expect(chip.querySelector('[data-testid="pegel"]')).not.toBeNull();
    act(() => chip.querySelector<HTMLButtonElement>("button")!.click());
    expect(stoppe).toHaveBeenCalled();
    const markeKnopf = [...chip.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Marke"));
    expect(markeKnopf).toBeDefined();
    act(() => markeKnopf!.click());
    expect(marke).toHaveBeenCalled();
    zustand.mockRestore();
    stoppe.mockRestore();
    marke.mockRestore();
  });

  it("shows starting, transcribing/saving, saved and error voice feedback states in the header (#3046)", async () => {
    const zustand = vi.spyOn(sprachFeedback, "zustand");
    const zeige = (key: string) => act(async () => root.render(<Statusleiste onWaehle={() => {}} key={key} />));
    const chip = () => el.querySelector<HTMLElement>('[data-testid="status-aufnahme"]');
    const fehlerFeld = () => document.body.querySelector<HTMLElement>('[data-testid="status-aufnahme-fehler"]');
    const langerFehler = "Nichts verstanden. Ist das Sprachmodell geladen und das Mikrofon an?";

    try {
      zustand.mockReturnValue({ phase: "startet", seit: null, meldung: null });
      await zeige("startet");
      expect(chip()?.textContent).toContain("Startet …");
      expect(chip()?.getAttribute("aria-label")).toBe("Mikrofon startet …");
      expect(chip()?.querySelector(".dreht")).not.toBeNull();
      expect(chip()?.hasAttribute("data-feedback-ui")).toBe(true);
      expect(fehlerFeld()).toBeNull();

      zustand.mockReturnValue({ phase: "speichert", seit: Date.now(), meldung: null });
      await zeige("speichert");
      expect(chip()?.textContent).toContain("Speichert …");
      expect(chip()?.querySelector(".dreht")).not.toBeNull();
      expect(chip()?.getAttribute("aria-label")).toBe("Wird aufgeschrieben und gespeichert …");
      expect(chip()?.hasAttribute("data-feedback-ui")).toBe(true);
      expect(fehlerFeld()).toBeNull();

      zustand.mockReturnValue({ phase: "ruhe", seit: null, meldung: { art: "ok", text: "Sprach-Feedback gespeichert." } });
      await zeige("ok");
      expect(chip()?.textContent).toContain("Gespeichert");
      expect(chip()?.getAttribute("aria-label")).toBe("Sprach-Feedback gespeichert.");
      expect(chip()?.dataset.art).toBe("bereit");
      expect(chip()?.hasAttribute("data-feedback-ui")).toBe(true);
      expect(fehlerFeld()).toBeNull();

      zustand.mockReturnValue({ phase: "ruhe", seit: null, meldung: { art: "fehler", text: langerFehler } });
      await zeige("fehler");
      expect(chip()?.textContent).toContain("Fehler");
      expect(chip()?.dataset.art).toBe("wartet");
      expect(chip()?.getAttribute("aria-label")).toBe(langerFehler);
      expect(chip()?.hasAttribute("data-feedback-ui")).toBe(true);
      expect(fehlerFeld()?.classList.contains("kopf-plan")).toBe(true);
      expect(fehlerFeld()?.getAttribute("role")).toBe("alert");
      expect(fehlerFeld()?.hasAttribute("data-feedback-ui")).toBe(true);
      expect(fehlerFeld()?.textContent).toBe(langerFehler);

      // Covered header (.probe / .pruef-wb-overlay / .tag-seite): do not show a stray error portal; corner fallback shows it.
      for (const klasse of ["probe", "pruef-wb-overlay", "tag-seite"]) {
        const decke = document.createElement("div");
        decke.className = klasse;
        await act(async () => {
          document.body.appendChild(decke);
        });
        expect(fehlerFeld()).toBeNull();
        await act(async () => decke.remove());
        expect(fehlerFeld()?.textContent).toBe(langerFehler);
      }

      zustand.mockReturnValue({ phase: "ruhe", seit: null, meldung: null });
      await zeige("ruhe");
      expect(chip()).toBeNull();
      expect(fehlerFeld()).toBeNull();
    } finally {
      zustand.mockRestore();
      document.querySelectorAll(".probe, .pruef-wb-overlay, .tag-seite").forEach((n) => n.remove());
    }
  });

  it("shows a lecture that records with its clock, pause and stop; else what a crash left (VL3)", async () => {
    const pause = vi.spyOn(vorlesungAufnahme, "pause").mockResolvedValue();
    const stopp = vi.spyOn(vorlesungAufnahme, "stopp").mockResolvedValue();
    const retten = vi.spyOn(vorlesungAufnahme, "retten").mockResolvedValue();
    const pruefe = vi.spyOn(vorlesungAufnahme, "pruefe").mockResolvedValue();
    const stand = { id: "A", titel: "VO 03 · 07.12.", sekunden: 3723, audio_ms: 3723000, pausiert: false, abgebrochen: false };
    const zustand = vi.spyOn(vorlesungAufnahme, "zustand").mockReturnValue({ stand, angefangene: [], meldung: null, marker: [], fenster: false });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    expect(pruefe).toHaveBeenCalled();
    const chip = el.querySelector('[data-testid="status-vorlesung"]')!;
    expect(chip.textContent).toContain("VO 03 · 07.12. 1:02:03");
    const [p, s] = chip.querySelectorAll<HTMLButtonElement>("button");
    expect(p.textContent).toBe("Pause");
    act(() => p.click());
    expect(pause).toHaveBeenCalledWith(true);
    act(() => s.click());
    expect(stopp).toHaveBeenCalled();

    zustand.mockReturnValue({ stand: { ...stand, pausiert: true }, angefangene: [], meldung: null, marker: [], fenster: false });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="pause" />));
    const weiter = el.querySelector<HTMLButtonElement>('[data-testid="status-vorlesung"] button')!;
    expect(weiter.textContent).toBe("Weiter");
    expect(el.querySelector('[data-testid="status-vorlesung"]')!.textContent).toContain("Pause");

    zustand.mockReturnValue({ stand: null, angefangene: [{ id: "B", titel: "VO 02 · 30.11." }], meldung: null, marker: [], fenster: false });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="retten" />));
    expect(el.querySelector('[data-testid="status-vorlesung"]')).toBeNull();
    const r = el.querySelector<HTMLButtonElement>('[data-testid="status-vorlesung-retten"]')!;
    expect(r.textContent).toBe("Aufnahme VO 02 · 30.11. retten");
    act(() => r.click());
    expect(retten).toHaveBeenCalledWith("B");
    for (const m of [pause, stopp, retten, pruefe, zustand]) m.mockRestore();
  });

  it("shows how far the text of a lecture is, and offers Scribe with its price once it is done (VL4)", async () => {
    const abbrechen = vi.spyOn(vorlesungText, "abbrechen").mockResolvedValue();
    const start = vi.spyOn(vorlesungText, "start").mockResolvedValue();
    const frag = vi.spyOn(vorlesungText, "fragScribe").mockResolvedValue();
    const pruefe = vi.spyOn(vorlesungText, "pruefe").mockResolvedValue();
    const s: TextStand = { id: "A", titel: "VO 03 · 07.12.", weg: "lokal", bis: 2700, dauer: 5400, fertig: false, abgebrochen: false, fehler: null };
    const leer = { stand: null, offen: [], frage: null, meldung: null };
    const zustand = vi.spyOn(vorlesungText, "zustand").mockReturnValue({ ...leer, stand: s });
    const zeige = async (key: string) => act(async () => root.render(<Statusleiste onWaehle={() => {}} key={key} />));
    const chip = () => el.querySelector('[data-testid="status-text"]')!;
    const knopf = (t: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === t)!;

    await zeige("laeuft");
    expect(chip().textContent).toContain("VO 03 · 07.12.: Text 50 %");
    act(() => knopf("Abbrechen").click());
    expect(abbrechen).toHaveBeenCalled();

    zustand.mockReturnValue({ ...leer, stand: { ...s, fertig: true, abgebrochen: true } });
    await zeige("halb");
    expect(chip().textContent).toContain("Text angehalten bei 50 %");
    act(() => knopf("Weiter").click());
    expect(start).toHaveBeenCalledWith("A", "lokal");

    zustand.mockReturnValue({ ...leer, stand: { ...s, bis: 5400, fertig: true } });
    await zeige("fertig");
    expect(chip().textContent).toContain("Text fertig");
    act(() => knopf("Mit Scribe neu schreiben").click());
    expect(frag).toHaveBeenCalledWith("A");

    zustand.mockReturnValue({ ...leer, frage: { id: "A", preis: { usd: 0.375, fachwoerter: 3, ausgegeben_usd: 1, grenze_usd: 5 } } });
    await zeige("frage");
    expect(el.querySelector('[data-testid="status-text-scribe"]')!.textContent).toContain("Mit Scribe schreiben für 0,38 $ (mit 3 Fachwörtern)?");
    act(() => knopf("Ja").click());
    expect(start).toHaveBeenCalledWith("A", "scribe");

    zustand.mockReturnValue({ ...leer, frage: { id: "A", preis: { usd: 0.375, fachwoerter: 0, ausgegeben_usd: 4.9, grenze_usd: 5 } } });
    await zeige("grenze");
    expect(el.querySelector('[data-testid="status-text-scribe"]')!.textContent).toContain("Monatslimit");
    expect(knopf("Ja")).toBeUndefined();

    zustand.mockReturnValue({ ...leer, offen: [{ id: "B", titel: "VO 02 · 30.11.", bis: 540, dauer: 5400 }] });
    await zeige("offen");
    const offen = el.querySelector<HTMLButtonElement>('[data-testid="status-text-offen"]')!;
    expect(offen.textContent).toBe("VO 02 · 30.11.: Text weiterschreiben (10 %)");
    act(() => offen.click());
    expect(start).toHaveBeenCalledWith("B", "lokal");
    for (const m of [abbrechen, start, frag, pruefe, zustand]) m.mockRestore();
  });

  it("shows the open lesson or exercise with its step on every page; a click goes to Tutor", async () => {
    const waehle = vi.fn();
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 5" });
    const stand = (fertig = false) => ({
      plan: "P1", ablauf: "uebung", fertig, selbst: true,
      schritte: [
        { titel: "A1", stand: "besucht", teile: [] },
        { titel: "A2", stand: "aktuell", teile: [] },
        { titel: "A3", stand: "kommend", teile: [] },
      ],
    });
    const mit = (s: unknown) => vi.spyOn(plan, "stand").mockReturnValue(s as never);
    let spion = mit(stand());
    await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
    const chip = el.querySelector<HTMLButtonElement>(".kopf-offen")!;
    expect(chip.textContent).toBe("Übung 2 von 3");
    act(() => chip.click());
    expect(waehle).toHaveBeenCalledWith("tutor");
    // Done, or a free board: nothing to come back to.
    spion.mockRestore();
    spion = mit(stand(true));
    await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
    expect(el.querySelector(".kopf-offen")).toBeNull();
    spion.mockRestore();
    tutorBrett.setze(null);
  });

  it("SL2: away from the board the tutor waits, begins when he is on Tutor, and the chip says so", async () => {
    beobachteTutorWartet();
    tutorWartet.leere();
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 5" });
    const spion = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P1", ablauf: "lektion", fertig: false, selbst: true,
      schritte: [{ titel: "A1", stand: "kommend", teile: [] }],
    } as never);
    const waehle = vi.fn();
    const los = vi.fn(async () => {});
    ansichtStand.setze("heute");
    await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
    await act(async () => void tutorWartet.starte("B1", los));
    // Not started away from the board; the chip says what waits.
    expect(los).not.toHaveBeenCalled();
    expect(el.querySelector(".kopf-offen")!.textContent).toBe("Lektion wartet auf dich");
    // On the page Tutor it begins by itself.
    await act(async () => ansichtStand.setze("tutor"));
    expect(los).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".kopf-offen")!.textContent).toBe("Lektion noch nicht begonnen");
    // On the board it starts at once.
    await act(async () => void tutorWartet.starte("B1", los));
    expect(los).toHaveBeenCalledTimes(2);
    spion.mockRestore();
    tutorBrett.setze(null);
    ansichtStand.setze("heute");
  });

  it("SL2: a free question in the bar of another page does not mark the exercise „Antwort fertig“", async () => {
    beobachteTutorWartet();
    tutorWartet.leere();
    ansichtStand.setze("heute");
    const laeuft = vi.spyOn(freiSteuerung, "laeuft");
    const lauscher = (freiSteuerung as unknown as { lauscher: Set<() => void> }).lauscher;
    const wirf = () => lauscher.forEach((f) => f());
    laeuft.mockReturnValue(true);
    wirf();
    laeuft.mockReturnValue(false);
    wirf();
    expect(tutorWartet.stand().fertig).toBe(false);
    // A turn that began on Tutor and ends while he is away does.
    await act(async () => ansichtStand.setze("tutor"));
    laeuft.mockReturnValue(true);
    wirf();
    await act(async () => ansichtStand.setze("heute"));
    laeuft.mockReturnValue(false);
    wirf();
    expect(tutorWartet.stand().fertig).toBe(true);
    laeuft.mockRestore();
    tutorWartet.leere();
  });

  it("shows nothing while nothing runs", async () => {
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    expect(el.querySelector(".kopf-lauf")).toBeNull();
    expect(el.querySelector('[data-testid="status-aufnahme"]')).toBeNull();
  });

  it("LK8: Los in Statusleiste opens MessenFenster first when check questions are still waiting", async () => {
    const start = vi.fn();
    let key = "";
    await act(async () =>
      root.render(
        <>
          <Statusleiste onWaehle={() => {}} />
          <MessenFenster />
        </>,
      ),
    );
    act(() => {
      key = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, key);
      lektionFenster.setzeStart(key, start);
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, key);
      messen.frage(key, "01LAUF", {
        thema: { id: "vorwissen", titel: "Planck" },
        luecken: true,
        fragen: [
          { id: "vorwissen:stand", knoten: [], frage: "Was bringst du mit?", optionen: [{ index: 0, text: "Neu" }], richtig: [0], eingabe: false, antwort: "Neu" },
        ],
      });
    });
    act(() => el.querySelector<HTMLButtonElement>(".kopf-marke")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    const los = [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")].find((b) => b.textContent === "Los")!;
    act(() => los.click());
    expect(start).not.toHaveBeenCalled();
    expect(document.body.querySelector(".messen-fenster")).not.toBeNull();
    act(() => {
      messen.weg(key);
      lektionFenster.leere();
    });
  });

  it("LK8: Los in Statusleiste does not silently skip unanswered plan.fragen of a minimized lesson", async () => {
    const bereit = {
      id: "01LAUF",
      was: "lektion" as const,
      art: "bereit" as const,
      zeilen: [],
      wunsch: { cortex: null, quellen: [], was: "Planck", stil: { sprache: "normal", naehe: "genau", genauigkeit: "normal" } },
      ergebnis: {
        plan: {
          titel: "Planck",
          schritte: [{ titel: "Einstieg", teile: [] }],
          fragen: [{ schritt: 0, text: "Was beschreibt das Gesetz?", optionen: ["A", "B"], richtig: 0 }],
        },
        gelesen: [],
        antwort: { text: "", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] },
        chat: null,
      },
      fehler: null,
    };
    let key = "";
    act(() => {
      key = lektionFenster.oeffne({ was: "Planck", wieder: bereit });
      lektionFenster.setzeKlein(true, key);
    });
    await act(async () =>
      root.render(
        <>
          <Statusleiste onWaehle={() => {}} />
          <LektionFenster wo={{ was: "Planck", wieder: bereit }} schluessel={key} />
        </>,
      ),
    );
    expect(lektionFenster.klein(key)).toBe(true);
    act(() => el.querySelector<HTMLButtonElement>(".kopf-marke")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    const los = [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")].find((b) => b.textContent === "Los")!;
    act(() => los.click());
    // Must open the minimized window to show plan.fragen instead of calling Go silently.
    expect(lektionFenster.klein(key)).toBe(false);
    expect(document.body.querySelector(".lektion-fragen")).not.toBeNull();
    act(() => lektionFenster.leere());
  });

  it("#2022: Los in Statusleiste starts directly without duplicate plan.fragen after MessenFenster finished", async () => {
    const abgeben = vi.spyOn(messenApi, "abgeben").mockResolvedValue({
      fragen: [{ frage: "q1", richtig: false, loesung: "A" }],
      fehlt: [],
      sitzt: [],
    });
    const starteSpy = vi.spyOn(lektionFenster, "starte");
    const bereit = {
      id: "01LAUF2022",
      was: "lektion" as const,
      art: "bereit" as const,
      zeilen: [],
      wunsch: { cortex: null, quellen: [], was: "Planck", stil: { sprache: "normal", naehe: "genau", genauigkeit: "normal" } },
      ergebnis: {
        plan: {
          titel: "Planck",
          schritte: [{ titel: "Einstieg", teile: [] }],
          fragen: [{ schritt: 0, text: "Doppelte Vorab-Frage?", optionen: ["A", "B"], richtig: 0 }],
        },
        gelesen: [],
        antwort: { text: "", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] },
        chat: null,
      },
      fehler: null,
    };
    let key = "";
    try {
      act(() => {
        key = lektionFenster.oeffne({ was: "Planck", wieder: bereit });
        lektionFenster.setzeKlein(true, key);
        messen.frage(key, "01MESS2022", {
          thema: { id: "vorwissen", titel: "Planck" },
          luecken: true,
          fragen: [
            { id: "q1", knoten: [], frage: "Was ist $h\\nu$?", optionen: [{ index: 0, text: "Energie" }], richtig: [0], eingabe: false, antwort: "Energie" },
          ],
        });
      });
      await act(async () =>
        root.render(
          <>
            <Statusleiste onWaehle={() => {}} />
            <LektionFenster wo={{ was: "Planck", wieder: bereit }} schluessel={key} />
          </>,
        ),
      );
      await act(async () => void (await messen.abgeben(key, [{ frage: "q1", gewaehlt: [0] }])));
      act(() => el.querySelector<HTMLButtonElement>(".kopf-marke")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const los = [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")].find((b) => b.textContent === "Los")!;
      act(() => los.click());
      // Direct start succeeded (starte returned true) and did not reopen LektionFenster for duplicate plan.fragen.
      expect(starteSpy).toHaveReturnedWith(true);
      expect(lektionFenster.klein(key)).toBe(true);
      expect(document.body.querySelector(".lektion-fragen")).toBeNull();
    } finally {
      abgeben.mockRestore();
      starteSpy.mockRestore();
      act(() => {
        messen.weg(key);
        lektionFenster.leere();
      });
    }
  });

  it("offers a cancel button on the free background preparation status pill (#1747)", async () => {
    const abbrechen = vi.spyOn(freiSteuerung, "abbrechen").mockImplementation(() => {});
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      act(() => halten.hintergrund("bg-42"));
      const pill = el.querySelector<HTMLElement>('[data-testid="status-halten"]')!;
      expect(pill).not.toBeNull();
      expect(pill.querySelector('[role="status"]')?.textContent).toBe("Tutor bereitet vor");
      const abbruch = pill.querySelector<HTMLButtonElement>('button[aria-label="Vorbereitung abbrechen"]')!;
      expect(abbruch).not.toBeNull();
      act(() => abbruch.click());
      expect(abbrechen).toHaveBeenCalledWith("bg-42");
    } finally {
      halten.leere();
      abbrechen.mockRestore();
    }
  });

  it("LV1976: never shows green ready when a preparation step failed (0 theory tiles) and offers „Theorie erneut bauen“", async () => {
    let key = "";
    const wiederholen = vi.fn();
    act(() => {
      key = lektionFenster.oeffne({ datei: "D5", uebung: true });
      lektionFenster.melde({ was: "Übung", art: "bereit" }, key, {
        vid: "V-LV1976",
        fertig: 2,
        gesamt: 3,
        schritte: [
          { text: "Gelesen: Blatt 5.pdf", stand: "fertig" },
          { text: "Aufgaben geplant", stand: "fertig" },
          { text: "Theorie-Kacheln fehlgeschlagen (keine Kachel gebaut)", stand: "fehler" },
        ],
        fehler: null,
      });
      lektionFenster.setzeWiederholen(key, wiederholen);
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const marke = el.querySelector<HTMLButtonElement>(".kopf-marke")!;
      expect(marke.getAttribute("data-art")).toBe("fehler");
      expect(marke.getAttribute("aria-label")).not.toContain("ist bereit");
      act(() => marke.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const retry = [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")].find(
        (b) => b.textContent?.trim() === "Theorie erneut bauen",
      );
      expect(retry).not.toBeUndefined();
      act(() => retry!.click());
      expect(wiederholen).toHaveBeenCalledTimes(1);
    } finally {
      act(() => lektionFenster.leere());
    }
  });

  it("#2708: a theory step that timed out shows its reason, no spinner, and starts without theory", async () => {
    let key = "";
    const start = vi.fn();
    const grund = "Theorie-Kacheln fehlgeschlagen (0 von 2 fertig): seit 120 Sekunden kam nichts Neues, ich habe abgebrochen.";
    act(() => {
      key = lektionFenster.oeffne({ datei: "D5", uebung: true });
      lektionFenster.melde({ was: "Übung", art: "bereit" }, key, {
        vid: "V-2708",
        fertig: 2,
        gesamt: 3,
        schritte: [
          { text: "Gelesen: Blatt 5.pdf", stand: "fertig" },
          { text: "Aufgaben geplant", stand: "fertig" },
          { text: grund, stand: "fehler" },
        ],
        fehler: null,
      });
      lektionFenster.setzeStart(key, start);
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      act(() => el.querySelector<HTMLButtonElement>(".kopf-marke")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const plan = document.body.querySelector(".kopf-plan")!;
      expect(plan.querySelector('[role="alert"]')?.textContent).toContain(grund);
      expect(plan.querySelector(".dreht")).toBeNull();
      const ohne = [...plan.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ohne Theorie starten")!;
      act(() => ohne.click());
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      act(() => lektionFenster.leere());
    }
  });

  it("LV1982: shows silence warning calmly in header and pop-up (not red error) with Retry and Model switch", async () => {
    let key = "";
    const wiederholen = vi.fn();
    const modellWechsel = vi.fn();
    act(() => {
      key = lektionFenster.oeffne({ datei: "D5", uebung: true });
      lektionFenster.melde({ was: "Übung", art: "laeuft" }, key, {
        vid: "V-LV1982",
        fertig: 1,
        gesamt: 3,
        schritte: [
          { text: "Gelesen: Blatt 5.pdf", stand: "fertig" },
          { text: "Aufgaben planen", stand: "laeuft" },
        ],
        fehler: null,
        warnung: "Claude Opus 5.5 antwortet seit 185 s nicht.",
      });
      lektionFenster.setzeWiederholen(key, wiederholen);
      lektionFenster.setzeModellWechsel(key, modellWechsel);
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const marke = el.querySelector<HTMLButtonElement>(".kopf-marke")!;
      // Calm running chip with warning indicator, never red "fehler".
      expect(marke.getAttribute("data-art")).toBe("laeuft");
      expect(marke.getAttribute("data-warnung")).toBe("ja");
      expect(marke.getAttribute("aria-label")).not.toContain("fehlgeschlagen");
      expect(marke.querySelector(".dreht")).not.toBeNull();
      expect(marke.querySelector(".kopf-fehler")).toBeNull();

      act(() => marke.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      expect(document.body.querySelector(".kopf-plan-fehler")).toBeNull();
      const warn = document.body.querySelector(".kopf-plan-warnung");
      expect(warn?.getAttribute("role")).toBe("status");
      expect(warn?.textContent).toContain("Claude Opus 5.5 antwortet seit 185 s nicht.");

      const knoepfe = [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")];
      const neu = knoepfe.find((b) => b.textContent?.trim() === "Neu versuchen");
      const modell = knoepfe.find((b) => b.textContent?.trim() === "Anderes Modell");
      expect(neu).not.toBeUndefined();
      expect(modell).not.toBeUndefined();
      act(() => neu!.click());
      expect(wiederholen).toHaveBeenCalledTimes(1);
    } finally {
      act(() => lektionFenster.leere());
    }
  });

  it("LV1974: shows an active step as error (not spinning) when the run failed", async () => {
    let key = "";
    act(() => {
      key = lektionFenster.oeffne({ datei: "D5", uebung: true });
      lektionFenster.melde({ was: "Übung", art: "fehler" }, key, {
        vid: "V-LV1974-ERR",
        fertig: 1,
        gesamt: 2,
        schritte: [
          { text: "Gelesen: Skript.pdf", stand: "fertig" },
          { text: "Aufgaben planen", stand: "laeuft" },
        ],
        fehler: "Rückfrage des Tutors: Soll ich Aufgaben erzeugen?",
      });
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const marke = el.querySelector<HTMLButtonElement>(".kopf-marke")!;
      expect(marke.getAttribute("data-art")).toBe("fehler");
      act(() => marke.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const schritte = [...document.body.querySelectorAll<HTMLLIElement>(".kopf-plan li")];
      expect(schritte).toHaveLength(2);
      expect(schritte[1].getAttribute("data-stand")).toBe("fehler");
      expect(schritte[1].querySelector(".kopf-fehler")).not.toBeNull();
      expect(schritte[1].querySelector(".dreht")).toBeNull();
    } finally {
      act(() => lektionFenster.leere());
    }
  });

  it("LV2014: never shows green ready or „Mit 0 von 4 starten“ when 0 chapters were built, and wraps long filenames", async () => {
    let key = "";
    const wiederholen = vi.fn();
    const modellWechsel = vi.fn();
    act(() => {
      key = lektionFenster.oeffne({ datei: "D5" });
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, key, {
        vid: "V-LV2014",
        fertig: 2,
        gesamt: 3,
        schritte: [
          { text: "Gelesen: Bildschirmfoto_20261213_104029.png", stand: "fertig" },
          { text: "Gliederung geplant", stand: "fertig" },
          { text: "Schritte fehlgeschlagen (kein Kapitel gebaut)", stand: "fehler" },
        ],
        fehler: null,
      });
      lektionFenster.meldeAbschnitte({ geplant: 4, bereitePunkte: [] }, key);
      lektionFenster.setzeWiederholen(key, wiederholen);
      lektionFenster.setzeModellWechsel(key, modellWechsel);
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const marke = el.querySelector<HTMLButtonElement>(".kopf-marke")!;
      expect(marke.getAttribute("data-art")).toBe("fehler");
      expect(marke.textContent).not.toContain("(0/4)");
      expect(marke.getAttribute("aria-label")).not.toContain("ist bereit");
      expect(marke.getAttribute("aria-label")).not.toContain("0 von 4 Kapiteln bereit");

      act(() => marke.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const planText = document.body.querySelector(".kopf-plan")?.textContent ?? "";
      expect(planText).not.toContain("Mit 0 von 4 starten");
      expect(planText).not.toContain("0 von 4 Kapiteln bereit");
      expect(document.body.querySelector(".kopf-plan-fehler")?.getAttribute("role")).toBe("alert");

      const textSpans = [...document.body.querySelectorAll<HTMLElement>(".kopf-plan li .kopf-plan-text")];
      expect(textSpans[0]?.textContent).toBe("Gelesen: Bildschirmfoto_20261213_104029.png");

      const knoepfe = [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")];
      const neu = knoepfe.find((b) => b.textContent?.trim() === "Neu versuchen");
      const modell = knoepfe.find((b) => b.textContent?.trim() === "Anderes Modell");
      expect(neu).not.toBeUndefined();
      expect(modell).not.toBeUndefined();
      act(() => neu!.click());
      expect(wiederholen).toHaveBeenCalledTimes(1);
    } finally {
      act(() => lektionFenster.leere());
    }
  });

  it("LV2014 NB1: while section status is still loading (laedt: true, bereitePunkte: []), shows running instead of error or „Mit 0 von N starten“", async () => {
    let key = "";
    act(() => {
      key = lektionFenster.oeffne({ datei: "D5" });
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, key, {
        vid: "V-LV2014-LAEDT",
        fertig: 2,
        gesamt: 3,
        schritte: [
          { text: "Gelesen: Skript.pdf", stand: "fertig" },
          { text: "Gliederung geplant", stand: "fertig" },
        ],
        fehler: null,
      });
      lektionFenster.meldeAbschnitte({ geplant: 4, bereitePunkte: [], laedt: true }, key);
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const marke = el.querySelector<HTMLButtonElement>(".kopf-marke")!;
      expect(marke.getAttribute("data-art")).toBe("laeuft");
      expect(marke.querySelector(".dreht")).not.toBeNull();
      expect(marke.querySelector(".kopf-fehler")).toBeNull();
      act(() => marke.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      expect(document.body.querySelector(".kopf-plan-fehler")).toBeNull();
      const planText = document.body.querySelector(".kopf-plan")?.textContent ?? "";
      expect(planText).not.toContain("Mit 0 von 4 starten");
      expect(planText).not.toContain("Es wurden keine Kapitel gebaut");
    } finally {
      act(() => lektionFenster.leere());
    }
  });

  it("FB2367: partial chapters with a failure reason show why chapters are missing and keep Neu starten", async () => {
    let key = "";
    act(() => {
      key = lektionFenster.oeffne({ datei: "D6" });
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, key, {
        vid: "V-FB2367",
        fertig: 3,
        gesamt: 3,
        schritte: [
          { text: "Gelesen: Skript.pdf", stand: "fertig" },
          { text: "Gliederung geplant", stand: "fertig" },
          { text: "3 von 5 bereit · 2 fehlgeschlagen: Verbindung unterbrochen", stand: "fertig" },
        ],
        fehler: null,
      });
      lektionFenster.meldeAbschnitte({ geplant: 5, bereitePunkte: [0, 1, 2] }, key);
    });
    const vonVorn = vi.spyOn(lektionFenster, "vonVorn");
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const marke = el.querySelector<HTMLButtonElement>(".kopf-marke")!;
      expect(marke.getAttribute("data-art")).toBe("bereit");
      expect(marke.getAttribute("aria-label")).toContain("3 von 5 bereit · 2 fehlgeschlagen: Verbindung unterbrochen");

      act(() => marke.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const planText = document.body.querySelector(".kopf-plan")?.textContent ?? "";
      expect(planText).toContain("3 von 5 bereit · 2 fehlgeschlagen: Verbindung unterbrochen");
      const knoepfe = [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")];
      expect(knoepfe.some((b) => b.textContent?.trim() === "Mit 3 von 5 starten")).toBe(true);
      const neuStarten = knoepfe.find((b) => b.textContent?.trim() === "Neu starten");
      expect(neuStarten).not.toBeUndefined();
      expect(neuStarten!.title).toBe("Vorbereitung schließen und neu einrichten");
      act(() => neuStarten!.click());
      expect(vonVorn).toHaveBeenCalledWith(key);
    } finally {
      vonVorn.mockRestore();
      act(() => lektionFenster.leere());
    }
  });

  it("FB3031: provides descriptive hover tooltips (title) on status chips and action buttons", async () => {
    const liveZustand = vi.spyOn(liveModus, "zustand").mockReturnValue({ ...liveModus.zustand(), an: true });
    const aufnahmeZustand = vi.spyOn(sprachFeedback, "zustand").mockReturnValue({ phase: "laeuft", seit: Date.now(), meldung: null, marken: 1 });
    const vlZustand = vi.spyOn(vorlesungAufnahme, "zustand").mockReturnValue({
      stand: { id: "A", titel: "VO 03", sekunden: 120, audio_ms: 120000, pausiert: false, abgebrochen: false },
      angefangene: [],
      meldung: null,
      marker: [],
      fenster: false,
    });
    const textZustand = vi.spyOn(vorlesungText, "zustand").mockReturnValue({
      stand: { id: "A", titel: "VO 03", weg: "lokal", bis: 300, dauer: 600, fertig: false, abgebrochen: false, fehler: null },
      offen: [],
      frage: null,
      meldung: null,
    });
    let key = "";
    act(() => {
      key = lektionFenster.oeffne({ datei: "D-TT" });
      lektionFenster.melde({ was: "Lektion", art: "laeuft" }, key, {
        vid: "V-TT",
        fertig: 1,
        gesamt: 3,
        schritte: [{ text: "Gliederung", stand: "laeuft" }],
        fehler: null,
      });
    });

    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const live = el.querySelector<HTMLButtonElement>('[data-testid="status-live"]')!;
      expect(live.title).toBe("Live-Modus aktiv – klicken zum Beenden");

      const fensterMarke = el.querySelector<HTMLButtonElement>(`button.kopf-marke[data-key="${key}"]`)!;
      expect(fensterMarke.title).toContain("wird vorbereitet");
      expect(fensterMarke.title).toContain("klicken zum Öffnen");
      act(() => fensterMarke.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const fensterAb = document.body.querySelector<HTMLButtonElement>(".kopf-plan .kopf-plan-ab")!;
      expect(fensterAb.title).toBeTruthy();

      const aufnahme = el.querySelector<HTMLElement>('[data-testid="status-aufnahme"]')!;
      expect(aufnahme.title).toBeTruthy();
      const [stopp, marke] = aufnahme.querySelectorAll<HTMLButtonElement>("button");
      expect(stopp.title).toBeTruthy();
      expect(marke.title).toContain("Alt+K");

      const vl = el.querySelector<HTMLElement>('[data-testid="status-vorlesung"]')!;
      expect(vl.title).toBeTruthy();
      for (const b of vl.querySelectorAll<HTMLButtonElement>("button")) {
        expect(b.title).toBeTruthy();
      }

      const txt = el.querySelector<HTMLElement>('[data-testid="status-text"]')!;
      for (const b of txt.querySelectorAll<HTMLButtonElement>("button")) {
        expect(b.title).toBeTruthy();
      }

      aufnahmeZustand.mockReturnValue({ phase: "startet", seit: null, meldung: null });
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="startet-tt" />));
      expect(el.querySelector<HTMLElement>('[data-testid="status-aufnahme"]')?.title).toBe("Mikrofon startet …");

      aufnahmeZustand.mockReturnValue({ phase: "ruhe", seit: null, meldung: { art: "ok", text: "Sprach-Feedback gespeichert." } });
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="ok-tt" />));
      expect(el.querySelector<HTMLElement>('[data-testid="status-aufnahme"]')?.title).toBe("Sprach-Feedback gespeichert.");
    } finally {
      liveZustand.mockRestore();
      aufnahmeZustand.mockRestore();
      vlZustand.mockRestore();
      textZustand.mockRestore();
      act(() => lektionFenster.leere());
    }
  });

  it("FB3111: TutorFundStatus labels its animation replay honestly instead of claiming to restart preparation", async () => {
    act(() => {
      tutorFund.zeigeFund("Lektion", [{ id: "t1", kurz: "Thema", detail: "Optik gefunden" }], { autoKompakt: false });
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const dialog = document.body.querySelector(".kopf-plan")!;
      const knoepfe = [...dialog.querySelectorAll<HTMLButtonElement>("button")];
      expect(knoepfe.some((b) => b.textContent?.trim() === "Neu starten")).toBe(false);
      const replay = knoepfe.find((b) => b.textContent?.trim() === "Nochmal abspielen");
      expect(replay).toBeDefined();
      expect(replay!.title).toBe("Fortschrittsanzeige erneut abspielen");
    } finally {
      act(() => tutorFund.leere());
    }
  });

  it("VF-11: TutorFundStatus popover closes on Escape (restoring focus) and outside pointerdown", async () => {
    act(() => {
      tutorFund.zeigeFund("Lektion", [{ id: "t1", kurz: "Thema", detail: "Optik gefunden" }], { autoKompakt: false });
    });
    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
      const knopf = el.querySelector<HTMLButtonElement>('[data-testid="status-tutor-fund"] button.kopf-marke')!;
      expect(document.body.querySelector(".kopf-plan")).not.toBeNull();

      // Clicking inside the popover must not close it.
      act(() => {
        document.body.querySelector(".kopf-plan strong")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      });
      expect(document.body.querySelector(".kopf-plan")).not.toBeNull();

      // Pressing Escape closes the popover and returns focus to the status bar chip.
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(document.body.querySelector(".kopf-plan")).toBeNull();
      expect(document.activeElement).toBe(knopf);

      // Reopen via chip click, then click outside to close.
      act(() => knopf.click());
      expect(document.body.querySelector(".kopf-plan")).not.toBeNull();
      const aussen = document.createElement("div");
      document.body.appendChild(aussen);
      try {
        act(() => {
          aussen.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        });
        expect(document.body.querySelector(".kopf-plan")).toBeNull();
      } finally {
        aussen.remove();
      }
    } finally {
      act(() => tutorFund.leere());
    }
  });

  it("localizes status chips and popovers in EN mode", async () => {
    setzeAppSprache("en");
    const liveZustand = vi.spyOn(liveModus, "zustand").mockReturnValue({ ...liveModus.zustand(), an: true });
    const aufnahmeZustand = vi.spyOn(sprachFeedback, "zustand").mockReturnValue({ phase: "laeuft", seit: Date.now(), meldung: null, marken: 1 });
    const vlZustand = vi.spyOn(vorlesungAufnahme, "zustand").mockReturnValue({
      stand: { id: "A", titel: "VO 03", sekunden: 120, audio_ms: 120000, pausiert: false, abgebrochen: false },
      angefangene: [],
      meldung: null,
      marker: [],
      fenster: false,
    });
    const textZustand = vi.spyOn(vorlesungText, "zustand").mockReturnValue({
      stand: { id: "A", titel: "VO 03", weg: "lokal", bis: 300, dauer: 600, fertig: false, abgebrochen: false, fehler: null },
      offen: [],
      frage: null,
      meldung: null,
    });
    const haltZustand = vi.spyOn(halten, "zustand").mockReturnValue({ id: "h-1", art: "fertig", brett: "b-1", seit: Date.now() });
    let key = "";
    act(() => {
      key = lektionFenster.oeffne({ datei: "D-EN" });
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, key, {
        vid: "V-EN",
        fertig: 1,
        gesamt: 1,
        schritte: [{ text: "Plan", stand: "fertig" }],
        fehler: null,
      });
      tutorFund.zeigeFund("Lesson", [{ id: "thema", kurz: "Topic", detail: "Mechanics" }], { autoKompakt: false });
    });

    try {
      await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));

      const live = el.querySelector<HTMLButtonElement>('[data-testid="status-live"]')!;
      expect(live.title).toBe("Live mode active – click to stop");

      const vorb = el.querySelector<HTMLButtonElement>(`.kopf-marke[data-key="${key}"]`)!;
      expect(vorb.textContent).toContain("Lesson 1");
      expect(vorb.getAttribute("aria-label")).toBe("Lesson 1 ready");

      const halt = el.querySelector<HTMLElement>('[data-testid="status-halten"]')!;
      expect(halt.textContent).toContain("Next tile ready");
      expect(halt.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')).not.toBeNull();

      const aufnahme = el.querySelector<HTMLElement>('[data-testid="status-aufnahme"]')!;
      expect(aufnahme.getAttribute("aria-label")).toBe("Recording");
      expect(aufnahme.textContent).toContain("Stop");
      expect(aufnahme.textContent).toContain("Marker");

      const vl = el.querySelector<HTMLElement>('[data-testid="status-vorlesung"]')!;
      expect(vl.getAttribute("aria-label")).toBe("Lecture recording");
      expect(vl.textContent).toContain("Stop");

      const txt = el.querySelector<HTMLElement>('[data-testid="status-text"]')!;
      expect(txt.getAttribute("aria-label")).toBe("Lecture transcript");
      expect(txt.textContent).toContain("Transcript 50%");
      expect(txt.textContent).toContain("Cancel");

      const fund = el.querySelector<HTMLElement>('[data-testid="status-tutor-fund"]')!;
      expect(fund.querySelector("button")?.getAttribute("aria-label")).toBe("Lesson 1 preparing");
      const popover = document.body.querySelector(".kopf-plan")!;
      expect(popover.textContent).toContain("Replay");
      expect(popover.textContent).toContain("Cancel");
    } finally {
      liveZustand.mockRestore();
      aufnahmeZustand.mockRestore();
      vlZustand.mockRestore();
      textZustand.mockRestore();
      haltZustand.mockRestore();
      act(() => {
        lektionFenster.leere();
        tutorFund.leere();
        setzeAppSprache("de");
      });
    }
  });
});
