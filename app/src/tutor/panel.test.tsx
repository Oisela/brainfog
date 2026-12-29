// @vitest-environment happy-dom
import { act } from "react";
import { readFileSync } from "node:fs";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { TutorApi } from "./api";
import { TutorSteuerung, type TutorZustand } from "./steuerung";
import { schritt } from "../lernen/testdaten";
import { budgetAusEingabe } from "./BudgetEinstellung";
import { sendeAnTutor } from "./anfrage";
import { leisteBreite, leisteStartetOffen, MAX_BREITE, MIN_BREITE, STANDARD_BREITE, TutorLeiste } from "./TutorLeiste";
import { appletSchutz, TutorAnsicht } from "./TutorPanel";
import { chat } from "../brett/chat";
import type { PanelAntwort, PanelStand } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mitFakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
    key: () => null,
    length: 0,
  };
}

const fireEvent = {
  keyDown(node: Element, init: KeyboardEventInit) {
    node.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  },
};

const OHNE_KEY = "Ohne API-Schlüssel bleibt der Tutor still. Du kannst ihn in den Einstellungen hinterlegen.";

function stand(teil: Partial<PanelStand> = {}): PanelStand {
  return { bereit: true, grund: null, budget: { budget_usd: 10, ausgegeben_usd: 0.2, rest_usd: 9.8, zeitraum: null, zeitraum_start: 1, erneuert_am: null, budget_je_verbindung: {}, ausgegeben_je_verbindung: {} }, verlauf: [], laeuft: false, ...teil };
}

function antwort(teil: Partial<PanelAntwort> = {}): PanelAntwort {
  return {
    text: "Was zieht die Masse zurück?",
    abgelehnt: false,
    hinweis_angeboten: null,
    applet_angeboten: null,
    kosten_usd: 0.001,
    warnungen: [],
    ...teil,
  };
}

/** A fake shell. `frage` streams the given pieces, then waits until `fertig` is called. */
function fakeApi(start: PanelStand, teile: string[] = [], a: PanelAntwort = antwort()) {
  const fragen: string[] = [];
  let aktuell = start;
  let fertig: (() => void) | null = null;
  const api: TutorApi = {
    stand: async () => aktuell,
    frage: (frage, stueck) => {
      fragen.push(frage);
      for (const t of teile) stueck(t);
      return new Promise((ok) => {
        fertig = () => {
          aktuell = { ...aktuell, verlauf: [...aktuell.verlauf, { frage, antwort: a.text }] };
          ok(a);
        };
      });
    },
    keyDa: async () => true,
    keySetzen: async () => {},
    keyEntfernen: async () => {},
  };
  return {
    api,
    fragen,
    fertig: () => fertig?.(),
    setze: (s: PanelStand) => {
      aktuell = s;
    },
  };
}

async function ruhe() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function html(z: TutorZustand, hinweisMoeglich = true) {
  return renderToString(
    <TutorAnsicht
      z={z}
      hinweisMoeglich={hinweisMoeglich}
      onFrage={async () => true}
      onHinweis={() => {}}
      onApplet={() => {}}
      onAppletZu={() => {}}
    />,
  );
}

describe("tutor panel", () => {
  it("is grey with one calm sentence without a key, and its field is off", async () => {
    const f = fakeApi(stand({ bereit: false, grund: OHNE_KEY }));
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const h = html(s.zustand());
    expect(h).toContain('class="tutor grau"');
    expect(h).toContain(OHNE_KEY);
    expect(h).toMatch(/<input[^>]*disabled/);
    // Nothing goes out while grey.
    expect(await s.frage("Hilfe?")).toBe(false);
    expect(f.fragen).toEqual([]);
  });

  it("shows the spent budget when it ran out", async () => {
    const f = fakeApi(
      stand({ bereit: false, grund: "Das KI-Budget ist aufgebraucht.", budget: { budget_usd: 10, ausgegeben_usd: 10, rest_usd: 0, zeitraum: null, zeitraum_start: 1, erneuert_am: null, budget_je_verbindung: {}, ausgegeben_je_verbindung: {} } }),
    );
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const h = html(s.zustand());
    expect(h).toContain("Das KI-Budget ist aufgebraucht.");
    expect(h).toContain("10.00 $ von 10.00 $");
  });

  it("streams the answer while it arrives and keeps it afterwards", async () => {
    const f = fakeApi(stand(), ["Was zieht ", "die Masse"]);
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const laeuft = s.frage("  Ich hänge.  ");
    expect(s.laeuft()).toBe(true);
    s.flush();
    expect(s.zustand().live).toBe("Was zieht die Masse");
    const h = html(s.zustand());
    expect(h).toContain("Ich hänge.");
    expect(h).toContain("Was zieht die Masse");
    expect(h).toContain('aria-busy="true"');
    expect(h).toMatch(/<input[^>]*disabled/);

    f.fertig();
    expect(await laeuft).toBe(true);
    expect(s.laeuft()).toBe(false);
    expect(s.zustand().stand?.verlauf).toEqual([{ frage: "Ich hänge.", antwort: "Was zieht die Masse zurück?" }]);
  });

  it("sends only the question: the context up to the current step is built by the core", async () => {
    const f = fakeApi(stand());
    const s = new TutorSteuerung(f.api);
    await s.lade();
    void s.frage("Warum Kosinus?");
    expect(f.fragen).toEqual(["Warum Kosinus?"]);
    // One turn at a time: a second question while the first runs does not go out.
    expect(await s.frage("Und noch was?")).toBe(false);
    expect(f.fragen).toHaveLength(1);
    f.fertig();
    await ruhe();
  });

  it("offers a hint as a button only, and only while the lesson would open it", async () => {
    const f = fakeApi(stand(), [], antwort({ hinweis_angeboten: 1 }));
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const laeuft = s.frage("Hinweis bitte");
    f.fertig();
    await laeuft;
    // Neutral wording: the level may have moved on by the time of the click.
    expect(html(s.zustand(), true)).toContain("Nächsten Hinweis öffnen");
    expect(html(s.zustand(), false)).not.toContain("Hinweis öffnen");
    s.hinweisGeoeffnet();
    expect(s.zustand().angebot).toBeNull();
    expect(html(s.zustand())).not.toContain("Hinweis öffnen");
  });

  it("offers a catalog applet as a button and opens it on click", async () => {
    const f = fakeApi(stand(), [], antwort({ applet_angeboten: { key: "test-feder", titel: "Federpendel" } }));
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const laeuft = s.frage("Kann ich das sehen?");
    f.fertig();
    await laeuft;
    expect(html(s.zustand())).toContain("Applet zeigen: Federpendel");
    expect(s.zustand().applet).toBeNull();
    s.oeffneApplet();
    expect(s.zustand().applet?.key).toBe("test-feder");
    expect(html(s.zustand())).toContain("Applet schließen");
    s.schliesseApplet();
    expect(s.zustand().applet).toBeNull();
  });

  it("a failed turn leaves a calm line and turns grey if the core says so", async () => {
    const f = fakeApi(stand());
    f.api.frage = async () => {
      f.setze(stand({ bereit: false, grund: "Das KI-Budget ist aufgebraucht." }));
      throw "Das KI-Budget reicht nicht.";
    };
    const s = new TutorSteuerung(f.api);
    await s.lade();
    expect(await s.frage("Hilfe")).toBe(false);
    expect(s.zustand().zeile).toBe("Das KI-Budget reicht nicht.");
    expect(s.zustand().stand?.bereit).toBe(false);
  });

  it("an empty answer with a warning shows the warning as its line", async () => {
    const f = fakeApi(stand(), [], antwort({ text: "", warnungen: ["Die zweite Runde ging nicht: weg"] }));
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const laeuft = s.frage("Hilfe");
    f.fertig();
    await laeuft;
    expect(s.zustand().zeile).toBe("Die zweite Runde ging nicht: weg");
  });

  it("a new lesson clears the offers of the old one", async () => {
    const f = fakeApi(stand(), [], antwort({ hinweis_angeboten: 2 }));
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const laeuft = s.frage("Hinweis");
    f.fertig();
    await laeuft;
    expect(s.zustand().angebot?.hinweis).toBe(2);
    await s.neueLektion();
    expect(s.zustand().angebot).toBeNull();
  });

  it("offers belong to their step: a new step or a new hint clears them", async () => {
    const f = fakeApi(stand(), [], antwort({ hinweis_angeboten: 1, applet_angeboten: { key: "test-feder", titel: "Feder" } }));
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const laeuft = s.frage("Hilfe");
    f.fertig();
    await laeuft;
    // A hint opened by `H` makes the offered level stale; the applet offer stays.
    s.hinweiseGeaendert();
    expect(s.zustand().angebot).toEqual({ hinweis: null, applet: { key: "test-feder", titel: "Feder" } });
    s.oeffneApplet();
    s.schrittGewechselt();
    expect(s.zustand().angebot).toBeNull();
    expect(s.zustand().applet).toBeNull();
  });

  it("the offered applet is locked during a bet and masked like the lesson's", () => {
    const offen = schritt({ wette: { frage: "?", optionen: ["a", "b"], stand: { stand: "offen" } } });
    const misst = schritt({ wette: { frage: "?", optionen: ["a", "b"], stand: { stand: "misst", wahl: 0 } } });
    const fertig = schritt({
      wette: { frage: "?", optionen: ["a", "b"], stand: { stand: "fertig", wahl: 0, gemessen: 1, richtig: true } },
    });
    expect(appletSchutz(false, [], offen).sperre).toBe(true);
    expect(appletSchutz(false, [], misst).sperre).toBe(true);
    expect(appletSchutz(false, [], fertig).sperre).toBe(false);
    expect(appletSchutz(true, [], schritt()).sperre).toBe(true);
    expect(appletSchutz(false, ["werte"], null)).toEqual({ sperre: false, ausblenden: ["werte"] });
  });

  it("ignores stale lade() responses and turns grey when lade() rejects", async () => {
    let resolveErste!: (s: PanelStand) => void;
    let resolveZweite!: (s: PanelStand) => void;
    const f = fakeApi(stand());
    f.api.stand = vi
      .fn<() => Promise<PanelStand>>()
      .mockImplementationOnce(() => new Promise((r) => { resolveErste = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveZweite = r; }))
      .mockRejectedValueOnce(new Error("Kern nicht erreichbar"));

    const s = new TutorSteuerung(f.api);
    const p1 = s.lade();
    const p2 = s.lade();

    resolveZweite(stand({ bereit: true, verlauf: [{ frage: "neu", antwort: "ok" }] }));
    await p2;
    resolveErste(stand({ bereit: false, grund: "Veraltet" }));
    await p1;
    expect(s.zustand().stand?.bereit).toBe(true);
    expect(s.zustand().stand?.verlauf).toEqual([{ frage: "neu", antwort: "ok" }]);

    await s.lade();
    expect(s.zustand().stand).toMatchObject({ bereit: false, grund: "Kern nicht erreichbar" });
  });

  it("keeps typed input in TutorAnsicht when onFrage rejects (returns false) and clears on success", async () => {
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    const onFrage = vi.fn<(text: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const z: TutorZustand = { stand: stand(), frage: null, live: null, angebot: null, applet: null, zeile: null };
    try {
      await act(async () => {
        root.render(
          <TutorAnsicht
            z={z}
            hinweisMoeglich={false}
            onFrage={onFrage}
            onHinweis={() => {}}
            onApplet={() => {}}
            onAppletZu={() => {}}
          />,
        );
      });

      const input = box.querySelector<HTMLInputElement>('form.tutor-eingabe input[type="text"]')!;
      const form = box.querySelector<HTMLFormElement>("form.tutor-eingabe")!;
      const setzeWert = (v: string) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };

      // Refused submission restores the typed text so nothing is lost.
      act(() => setzeWert("Warum bleibt die Energie erhalten?"));
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(onFrage).toHaveBeenCalledWith("Warum bleibt die Energie erhalten?");
      expect(input.value).toBe("Warum bleibt die Energie erhalten?");

      // Accepted submission clears the input.
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(onFrage).toHaveBeenCalledTimes(2);
      expect(input.value).toBe("");
    } finally {
      await act(async () => root.unmount());
      box.remove();
    }
  });
});

describe("the bar beside the lesson", () => {
  it("keeps the choice, and starts open only where there is room", () => {
    expect(leisteStartetOffen("offen", 400)).toBe(true);
    expect(leisteStartetOffen("zu", 2000)).toBe(false);
    expect(leisteStartetOffen(null, 1400)).toBe(true);
    expect(leisteStartetOffen(null, 800)).toBe(false);
  });

  it("reads stored widths within safe limits and falls back to default", () => {
    expect(leisteBreite("420")).toBe(420);
    expect(leisteBreite(null)).toBe(STANDARD_BREITE);
    expect(leisteBreite("ungueltig")).toBe(STANDARD_BREITE);
    expect(leisteBreite(String(MIN_BREITE - 1))).toBe(STANDARD_BREITE);
    expect(leisteBreite(String(MAX_BREITE + 1))).toBe(STANDARD_BREITE);
  });

  it("renders a visible icon button with tooltip and aria-label when folded", () => {
    const f = fakeApi(stand());
    const s = new TutorSteuerung(f.api);
    const htmlLeiste = renderToString(
      <TutorLeiste
        steuerung={s}
        sitzung="test-sitzung"
        stufe="C"
        hinweisMoeglich={false}
        onHinweis={() => {}}
        schritt={schritt()}
        sperre={false}
        ausblenden={[]}
      />,
    );
    expect(htmlLeiste).toContain('aria-label="Tutor öffnen"');
    expect(htmlLeiste).toContain('title="Tutor öffnen (Alt+T)"');
    expect(htmlLeiste).toContain('class="tutor-griff"');
  });

  it("renders a resize handle when the bar is open", () => {
    const fakeStore = mitFakeStorage();
    vi.stubGlobal("localStorage", fakeStore);
    try {
      fakeStore.setItem("lern.tutorLeiste", "offen");
      fakeStore.setItem("lern.tutorLeisteBreite", "400");
      const f = fakeApi(stand());
      const s = new TutorSteuerung(f.api);
      const htmlLeiste = renderToString(
        <TutorLeiste
          steuerung={s}
          sitzung="test-sitzung"
          stufe="C"
          hinweisMoeglich={false}
          onHinweis={() => {}}
          schritt={schritt()}
          sperre={false}
          ausblenden={[]}
        />,
      );
      expect(htmlLeiste).toContain('class="tutor-ziehgriff"');
      expect(htmlLeiste).toContain('role="separator"');
      expect(htmlLeiste).toContain('aria-label="Tutor-Breite anpassen"');
      expect(htmlLeiste).toContain('aria-valuenow="400"');
      const seitenDoc = document.createElement("div");
      seitenDoc.innerHTML = htmlLeiste;
      expect(seitenDoc.querySelector(".tutor-fuss")).toBeNull();
      expect(seitenDoc.querySelector('form.tutor-eingabe button[aria-label="Blatt geben"]')).not.toBeNull();
      const tutorCss = readFileSync("src/tutor/tutor.css", "utf8");
      expect(tutorCss).toMatch(/\.tutor-eingabe\s+input\[type="text"\]\s*\{[^}]*flex:\s*1\s+1\s+100%;/s);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("has live mode and reading aloud beside dictation, like the bar of the tutor page", async () => {
    const f = fakeApi(stand());
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const h = html(s.zustand());
    expect(h).toContain('title="Live-Modus (Kette): er hört immer zu"');
    expect(h).toContain('title="Vorlesen an"');
  });

  it("shows the sign of the tutor bar above the field, the voice first (live mode)", async () => {
    const f = fakeApi(stand());
    const s = new TutorSteuerung(f.api);
    await s.lade();
    const schild = (z: TutorZustand) => html(z).match(/<span class="hans-schild z-(\w+)"[^>]*>([^<]*)</)?.slice(1);
    expect(schild(s.zustand())).toBeUndefined();
    expect(schild({ ...s.zustand(), frage: "x", live: "" })).toEqual(["denkt", "denkt"]);
    try {
      for (const [stimme, text] of [["nimmt_auf", "nimmt auf"], ["hoert", "hört zu"], ["spricht", "spricht"]] as const) {
        chat.setze({ stimme });
        expect(schild({ ...s.zustand(), frage: "x", live: "" })).toEqual([stimme, text]);
      }
      expect(schild({ ...s.zustand(), stand: stand({ bereit: false }) })).toBeUndefined();
    } finally {
      chat.setze({ stimme: null });
    }
  });

  it("adjusts width via keyboard within limits and persists choice", async () => {
    const fakeStore = mitFakeStorage();
    vi.stubGlobal("localStorage", fakeStore);
    try {
      fakeStore.setItem("lern.tutorLeiste", "offen");
      fakeStore.setItem("lern.tutorLeisteBreite", "300");
      const f = fakeApi(stand());
      const s = new TutorSteuerung(f.api);

      const box = document.createElement("div");
      document.body.appendChild(box);
      const root = createRoot(box);

      await act(async () => {
        root.render(
          <TutorLeiste
            steuerung={s}
            sitzung="test-sitzung"
            stufe="C"
            hinweisMoeglich={false}
            onHinweis={() => {}}
            schritt={schritt()}
            sperre={false}
            ausblenden={[]}
          />,
        );
      });

      const griff = box.querySelector<HTMLElement>(".tutor-ziehgriff")!;
      expect(griff).not.toBeNull();
      expect(griff.getAttribute("aria-valuenow")).toBe("300");

      // ArrowRight narrows by 20 -> 280 (MIN_BREITE boundary)
      await act(async () => {
        fireEvent.keyDown(griff, { key: "ArrowRight" });
      });
      expect(griff.getAttribute("aria-valuenow")).toBe("280");
      expect(fakeStore.getItem("lern.tutorLeisteBreite")).toBe("280");

      // Cannot decrease beyond MIN_BREITE (boundary test)
      await act(async () => {
        fireEvent.keyDown(griff, { key: "ArrowRight" });
      });
      expect(griff.getAttribute("aria-valuenow")).toBe("280");
      expect(fakeStore.getItem("lern.tutorLeisteBreite")).toBe("280");

      // ArrowLeft widens by 20 -> 300
      await act(async () => {
        fireEvent.keyDown(griff, { key: "ArrowLeft" });
      });
      expect(griff.getAttribute("aria-valuenow")).toBe("300");
      expect(fakeStore.getItem("lern.tutorLeisteBreite")).toBe("300");

      await act(async () => {
        root.unmount();
      });
      box.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens and asks the tutor when text is sent to the sidebar", async () => {
    const fakeStore = mitFakeStorage();
    vi.stubGlobal("localStorage", fakeStore);
    try {
      fakeStore.setItem("lern.tutorLeiste", "zu");
      const f = fakeApi(stand());
      const s = new TutorSteuerung(f.api);
      const frageSpy = vi.spyOn(s, "frage").mockResolvedValue(true);

      const box = document.createElement("div");
      document.body.appendChild(box);
      const root = createRoot(box);

      await act(async () => {
        root.render(
          <TutorLeiste
            steuerung={s}
            sitzung="test-sitzung"
            stufe="C"
            hinweisMoeglich={false}
            onHinweis={() => {}}
            schritt={schritt()}
            sperre={false}
            ausblenden={[]}
          />,
        );
      });

      expect(box.querySelector(".tutor-leiste")?.getAttribute("hidden")).toBe("");

      await act(async () => {
        sendeAnTutor({ aktion: "erklaeren", text: "Spannung" });
      });

      expect(box.querySelector(".tutor-leiste")?.getAttribute("hidden")).toBeNull();
      expect(fakeStore.getItem("lern.tutorLeiste")).toBe("offen");
      expect(frageSpy).toHaveBeenCalledWith("Erkläre: „Spannung“");

      await act(async () => {
        root.unmount();
      });
      box.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("closes TutorLeiste with Escape inside the bar and toggles with Alt+T", async () => {
    const fakeStore = mitFakeStorage();
    vi.stubGlobal("localStorage", fakeStore);
    fakeStore.setItem("lern.tutorLeiste", "offen");
    const s = new TutorSteuerung(fakeApi(stand()).api);
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);

    try {
      await act(async () => {
        root.render(
          <TutorLeiste
            steuerung={s}
            sitzung="test-sitzung"
            stufe="C"
            hinweisMoeglich={false}
            onHinweis={() => {}}
            schritt={schritt()}
            sperre={false}
            ausblenden={[]}
          />,
        );
      });

      const leiste = box.querySelector(".tutor-leiste")!;
      expect(leiste.getAttribute("hidden")).toBeNull();
      expect(document.documentElement.style.getPropertyValue("--tutor-breite")).not.toBe("");

      // Global Escape outside the bar does not close it or steal Esc from the lesson
      await act(async () => {
        const ev = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
        window.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
      });
      expect(leiste.getAttribute("hidden")).toBeNull();

      // Escape inside the bar closes it
      await act(async () => {
        fireEvent.keyDown(leiste, { key: "Escape" });
      });
      expect(leiste.getAttribute("hidden")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tutor-breite")).toBe("");

      // Pressing Alt+T re-opens it
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", altKey: true, cancelable: true }));
      });
      expect(leiste.getAttribute("hidden")).toBeNull();

      // Pressing Alt+T again closes it (toggle)
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", altKey: true, cancelable: true }));
      });
      expect(leiste.getAttribute("hidden")).toBe("");

      await act(async () => {
        root.unmount();
      });
      box.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a used-up budget has the way to its setting right there", () => {
    const z: TutorZustand = {
      stand: stand({ bereit: false, grund: "Das KI-Budget ist aufgebraucht.", budget: { budget_usd: 1, ausgegeben_usd: 1, rest_usd: 0, zeitraum: null, zeitraum_start: 1, erneuert_am: null, budget_je_verbindung: {}, ausgegeben_je_verbindung: {} } }),
      frage: null,
      live: null,
      angebot: null,
      applet: null,
      zeile: null,
    };
    expect(html(z)).toContain("Budget einstellen");
  });

  it("ignores Escape during IME composition in the input and stops Escape propagation to window", async () => {
    const z: TutorZustand = {
      stand: stand(),
      frage: null,
      live: null,
      angebot: null,
      applet: null,
      zeile: null,
    };
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      await act(async () => {
        root.render(
          <TutorAnsicht
            z={z}
            hinweisMoeglich={false}
            onFrage={async () => true}
            onHinweis={() => {}}
            onApplet={() => {}}
            onAppletZu={() => {}}
          />,
        );
      });
      const feld = box.querySelector<HTMLInputElement>('input[aria-label="Frage an den Tutor"]')!;
      feld.focus();
      expect(document.activeElement).toBe(feld);

      const imeEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      await act(async () => {
        feld.dispatchEvent(imeEsc);
      });
      expect(document.activeElement).toBe(feld);
      expect(imeEsc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      const ime229Esc = new KeyboardEvent("keydown", {
        key: "Escape",
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        feld.dispatchEvent(ime229Esc);
      });
      expect(document.activeElement).toBe(feld);
      expect(ime229Esc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        feld.dispatchEvent(esc);
      });
      expect(document.activeElement).not.toBe(feld);
      expect(esc.defaultPrevented).toBe(true);
      expect(windowEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
      await act(async () => {
        root.unmount();
      });
      box.remove();
    }
  });
});

describe("the budget setting", () => {
  it("reads amounts the way they are typed", () => {
    expect(budgetAusEingabe("12,50")).toBe(12.5);
    expect(budgetAusEingabe(" 10 ")).toBe(10);
    expect(budgetAusEingabe("0")).toBe(0);
    expect(budgetAusEingabe("zehn")).toBeNull();
    expect(budgetAusEingabe("-1")).toBeNull();
    expect(budgetAusEingabe("")).toBeNull();
  });
});
