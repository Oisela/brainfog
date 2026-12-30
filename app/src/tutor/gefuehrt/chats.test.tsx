// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GefuehrtApi, GefuehrtStand, TutorSitzungZeile } from "./api";
import { useTutorStartOffen } from "../frei/belegt";
import { modellwahlApi } from "../frei/modellwahl.platz";
import { modellSchluessel } from "../ModellAuswahl";
import { sitzungswahl } from "../sitzungswahl";
import { lektionFenster } from "../../brett/lektion";
import { MitTutor } from "./MitTutor";

/** Stands in for the shell: the running chat in memory and what the log would list. */
const hinten = vi.hoisted(() => ({
  verlauf: [] as { frage: string; antwort: string }[],
  liste: [] as unknown[],
  befehle: [] as [string, unknown][],
  frei: {} as Record<string, () => void>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(async (befehl: string, args?: unknown) => {
    hinten.befehle.push([befehl, args]);
    if (befehl === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, verlauf: hinten.verlauf, laeuft: false };
    hinten.frei[befehl]?.();
    return undefined;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALT: TutorSitzungZeile = {
  id: "C1",
  thema: "Was ist ein Gitter?",
  modus: "frei",
  zuletzt: "2026-11-02T10:00:00+01:00",
  beendet: false,
  kernaussage: null,
  kosten_usd: 0,
};
const GEFUEHRT: TutorSitzungZeile = { ...ALT, id: "S1", thema: "Bragg", modus: "ueben" };
const FRAGE = { frage: "Was ist ein Gitter?", antwort: "Eine Anordnung." };

function api(): GefuehrtApi {
  const stand = (): GefuehrtStand => ({
    bereit: true,
    grund: null,
    key_da: true,
    budget: null,
    modelle: [],
    modell: "m",
    aufwaende: [],
    aufwand: "a",
    sitzungen: hinten.liste as TutorSitzungZeile[],
    fortschritt: { sitzungen: 0, beendet: 0, schritte_verstanden: 0, aufgaben: 0, aufgaben_richtig: 0 },
    quellen: [],
  });
  return {
    stand: async () => stand(),
    suche: async () => [],
    start: vi.fn(),
    laden: vi.fn(async () => {
      throw "keine geführte Sitzung";
    }),
    aktion: vi.fn(),
    zug: vi.fn(),
    gehirnbild: vi.fn(),
    quelleLesen: vi.fn(),
    abbrechen: vi.fn(),
  };
}

let wurzel: Root;
let ort: HTMLDivElement;

async function zeige(f: GefuehrtApi = api()) {
  ort = document.createElement("div");
  document.body.append(ort);
  wurzel = createRoot(ort);
  await act(async () => wurzel.render(<MitTutor api={f} />));
  return f;
}

function knopf(text: string): HTMLButtonElement {
  const b = [...ort.querySelectorAll("button")].find((k) => k.textContent?.includes(text));
  if (!b) throw new Error(`kein Knopf: ${text}\n${ort.textContent}`);
  return b;
}

async function klick(text: string) {
  await act(async () => knopf(text).click());
}

const befohlen = (name: string) => hinten.befehle.filter(([b]) => b === name);

beforeEach(() => {
  localStorage.clear();
  hinten.verlauf = [];
  hinten.liste = [];
  hinten.befehle = [];
  hinten.frei = {};
  // These are about the list of earlier sessions, which the start keeps closed until asked for.
  sitzungswahl.setze("alle");
});

afterEach(() => {
  act(() => wurzel.unmount());
  ort.remove();
});

describe("Start der Seite Tutor", () => {
  it("zeigt am Start das Whiteboard; /sitzung öffnet Sitzungsarten und frühere Sitzungen", async () => {
    sitzungswahl.setze(null);
    hinten.liste = [ALT];
    await zeige();
    expect(ort.querySelector(".tutor-whiteboard")).not.toBeNull();
    expect(ort.textContent).not.toContain("Frühere Sitzungen");
    await act(async () => sitzungswahl.setze("begleiten"));
    expect(ort.textContent).toContain("Frühere Sitzungen");
    expect(knopf("Aufgabe begleiten").getAttribute("aria-pressed")).toBe("true");
    await klick("Schließen");
    expect(ort.querySelector(".tutor-whiteboard")).not.toBeNull();
  });

  it("hält Modellwahl, Bereitschaft und stand-Aufruf nach Schließen/Wiederöffnen und modusStart-Wechsel synchron", async () => {
    const abo = {
      verbindung: "abo",
      modell: "claude-opus-5-5",
      name: "Claude Opus 5.5 · Claude-Abo",
      art: "claude-abo",
      verbindung_name: "Claude-Abo",
      modell_name: "Claude Opus 5.5",
      kostenpflichtig: false,
    };
    const apiConn = {
      verbindung: "api-1",
      modell: "gemini-4-argon",
      name: "Gemini 4 Argon · Uni-API",
      art: "google-api",
      verbindung_name: "Uni-API",
      modell_name: "Gemini 4 Argon",
      kostenpflichtig: true,
    };
    const wahlSpy = vi.spyOn(modellwahlApi, "lies").mockResolvedValue({
      modelle: [abo, apiConn],
      gewaehlt: abo,
      vorbereiten: abo,
      gefuehrt: abo,
      aufwand: "medium",
      vorbereiten_aufwand: "medium",
      aufwaende: ["low", "medium", "high"],
    });
    const standSpy = vi.fn(async (w?: { verbindung: string; modell?: string }): Promise<GefuehrtStand> => {
      const istApi = w?.verbindung === "api-1";
      return {
        bereit: !istApi,
        grund: istApi ? "API-Schlüssel fehlt." : null,
        key_da: !istApi,
        budget: null,
        modelle: [],
        modell: istApi ? apiConn.modell : abo.modell,
        aufwaende: ["medium"],
        aufwand: "medium",
        sitzungen: [],
        fortschritt: { sitzungen: 0, beendet: 0, schritte_verstanden: 0, aufgaben: 0, aufgaben_richtig: 0 },
        quellen: [],
        verbindung: istApi ? "Uni-API" : "Claude-Abo",
        verbindung_id: istApi ? "api-1" : "abo",
      };
    });
    const customApi: GefuehrtApi = { ...api(), stand: standSpy };

    const tippe = async (wert: string) => {
      const feld = ort.querySelector<HTMLInputElement>("#gefuehrt-thema")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const pruefeApiSynchron = async () => {
      await tippe("Federpendel");
      const modellFeld = ort.querySelector<HTMLSelectElement>('select[aria-label="Modell für die geführte Sitzung"]')!;
      expect(modellFeld.value).toBe(modellSchluessel(apiConn));
      expect(knopf("Los").disabled).toBe(true);
      expect(standSpy.mock.calls.at(-1)).toEqual([{ verbindung: "api-1", modell: "gemini-4-argon" }]);
    };

    try {
      sitzungswahl.setze("lehren");
      await zeige(customApi);
      const modellFeld = ort.querySelector<HTMLSelectElement>('select[aria-label="Modell für die geführte Sitzung"]')!;
      expect(modellFeld.value).toBe(modellSchluessel(abo));
      await tippe("Federpendel");
      expect(knopf("Los").disabled).toBe(false);

      await act(async () => {
        modellFeld.value = modellSchluessel(apiConn);
        modellFeld.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await pruefeApiSynchron();

      // Schließen und wieder öffnen: Feld, Los-Bereitschaft und stand-Aufruf bleiben bei api-1.
      await klick("Schließen");
      expect(ort.querySelector(".tutor-whiteboard")).not.toBeNull();
      await act(async () => sitzungswahl.setze("lehren"));
      await pruefeApiSynchron();

      // modusStart-Wechsel baut Wunschfeld über key neu auf: bleibt ebenfalls synchron bei api-1.
      await act(async () => sitzungswahl.setze("ueben"));
      await pruefeApiSynchron();
    } finally {
      wahlSpy.mockRestore();
    }
  });

  it("geht für „Lektion daraus“ aus der Sitzungswahl auf das Whiteboard, das Fenster ist da (0.7, A5)", async () => {
    await zeige();
    expect(ort.textContent).toContain("Frühere Sitzungen");
    await act(async () => lektionFenster.oeffne({ datei: "D1" }));
    expect(sitzungswahl.zustand()).toBeNull();
    expect(ort.querySelector(".tutor-whiteboard")).not.toBeNull();
    act(() => lektionFenster.schliesse());
  });

  it("lässt /sitzung und geführte Sitzungen bei minimierter Hintergrund-Vorbereitung (klein: true) offen und schließt erst beim Sichtbarwerden", async () => {
    const key = lektionFenster.oeffne({ datei: "D1" });
    lektionFenster.setzeKlein(true, key);
    try {
      expect(lektionFenster.zustand()).not.toBeNull();
      expect(lektionFenster.gezeigt()).toBeNull();

      // 1) /sitzung (wahl) bleibt trotz minimierter Hintergrund-Vorbereitung offen.
      const f = api();
      f.laden = vi.fn<GefuehrtApi["laden"]>(async () => ({
        id: "S1",
        thema: "Federpendel",
        modus: "lehren",
        verbindung: null,
        modell: "m",
        aufwand: "a",
        phase: "probe",
        teil: null,
        plan: [],
        nachrichten: [],
        aufgabe: null,
        vault_aufgaben: 0,
        zug_offen: false,
        eingabe_moeglich: true,
        kernaussage: null,
        vorschlaege: [],
        vorschlaege_moeglich: false,
        quellen: [],
        kosten_usd: 0,
        angebote: [],
        seite: null,
        seite_moeglich: false,
        last_moeglich_min: 0,
        last_vorschlaege_min: 0,
        pdf: null,
      }));
      hinten.liste = [GEFUEHRT];
      await zeige(f);
      expect(sitzungswahl.zustand()).toBe("alle");
      expect(ort.textContent).toContain("Frühere Sitzungen");
      expect(ort.querySelector(".tutor-whiteboard")).toBeNull();

      // 2) Eine geöffnete geführte Sitzung (offen) bleibt ebenfalls offen.
      await klick("Bragg");
      expect(f.laden).toHaveBeenCalledWith("S1");
      expect(ort.textContent).toContain("Federpendel");
      expect(ort.querySelector(".tutor-whiteboard")).toBeNull();

      // 3) Wieder-Aufklappen macht das Fenster sichtbar -> zurück aufs Whiteboard.
      await act(async () => lektionFenster.setzeKlein(false, key));
      expect(sitzungswahl.zustand()).toBeNull();
      expect(ort.querySelector(".tutor-whiteboard")).not.toBeNull();
    } finally {
      act(() => lektionFenster.leere());
    }
  });
});

describe("frühere Chats auf der Seite Tutor", () => {
  it("„Neuer Chat“ fängt leer an, und der alte Chat steht danach in der Liste", async () => {
    hinten.verlauf = [FRAGE];
    hinten.frei.tutor_frei_leeren = () => {
      hinten.verlauf = [];
      hinten.liste = [ALT];
    };
    await zeige();
    expect(ort.textContent).toContain("Eine Anordnung.");
    expect(ort.textContent).not.toContain("Frühere Sitzungen");

    await klick("+ Neuer Chat");

    expect(ort.textContent).not.toContain("Eine Anordnung.");
    expect(ort.textContent).toContain("Frühere Sitzungen");
    expect(ort.textContent).toContain("Was ist ein Gitter?");
    expect(ort.textContent).toContain("Chat · 02.11.2026");
  });

  it("ein Klick öffnet den Chat im Feld, nicht als geführte Sitzung", async () => {
    hinten.liste = [ALT];
    hinten.frei.tutor_frei_oeffnen = () => {
      hinten.verlauf = [FRAGE];
    };
    const f = await zeige();

    await klick("Chat · 02.11.2026");

    expect(befohlen("tutor_frei_oeffnen")).toEqual([["tutor_frei_oeffnen", { id: "C1" }]]);
    expect(f.laden).not.toHaveBeenCalled();
    expect(ort.textContent).toContain("Eine Anordnung.");
  });

  it("eine geführte Sitzung geht weiter ihren Weg", async () => {
    hinten.liste = [GEFUEHRT];
    const f = await zeige();
    await klick("Bragg");
    expect(f.laden).toHaveBeenCalledWith("S1");
    expect(befohlen("tutor_frei_oeffnen")).toEqual([]);
  });

  it("löschen braucht einen zweiten Klick und lädt die Liste neu", async () => {
    hinten.liste = [ALT];
    hinten.frei.tutor_frei_loeschen = () => {
      hinten.liste = [];
    };
    await zeige();

    await klick("Löschen");
    expect(befohlen("tutor_frei_loeschen")).toEqual([]);
    await klick("Behalten");
    await klick("Löschen");
    await klick("Wirklich löschen");

    expect(befohlen("tutor_frei_loeschen")).toEqual([["tutor_frei_loeschen", { id: "C1" }]]);
    expect(ort.textContent).not.toContain("Was ist ein Gitter?");
  });

  it("does not request the redundant Hans start card while /sitzung (Einstieg) is open (#1732)", async () => {
    let offen = false;
    function Beobachter() {
      offen = useTutorStartOffen();
      return null;
    }
    ort = document.createElement("div");
    document.body.append(ort);
    wurzel = createRoot(ort);
    await act(async () =>
      wurzel.render(
        <>
          <MitTutor api={api()} />
          <Beobachter />
        </>,
      ),
    );
    expect(ort.querySelector(".tutor-start")).not.toBeNull();
    expect(offen).toBe(false);
  });

  it("verdeckt interne Karten-Verbesserungs-Aufträge in imGespraech und Frühere Sitzungen (#1726)", async () => {
    const thema = "Diese Karten hat er beim Lernen als schlecht markiert; bei jeder steht, was…";
    hinten.verlauf = [{ frage: thema, antwort: '[{"karte":"01ARZ3NDEKTSV4RRFFQ69G5FAV"}]' }];
    hinten.liste = [{ ...ALT, id: "C-VERB", thema }, ALT];
    await zeige();
    expect(ort.querySelector(".im-gespraech")).toBeNull();
    expect(ort.textContent).toContain("Frühere Sitzungen");
    expect(ort.textContent).toContain("Was ist ein Gitter?");
    expect(ort.textContent).not.toContain("01ARZ3NDEKTSV4RRFFQ69G5FAV");
    expect(ort.textContent).not.toContain("schlecht markiert");
  });

  it("zeigt Wunschfeld und Schließen auch bei bestehendem freien Chat nach /sitzung-lernen und /sitzung (#1741)", async () => {
    hinten.verlauf = [FRAGE];
    sitzungswahl.setze(null);
    await zeige();
    expect(ort.querySelector(".tutor-whiteboard")).not.toBeNull();

    await act(async () => sitzungswahl.setze("lehren"));
    expect(ort.textContent).toContain("Eine Anordnung.");
    expect(ort.querySelector("form.gefuehrt-wunsch")).not.toBeNull();
    expect(knopf("Lernen").getAttribute("aria-pressed")).toBe("true");
    expect(ort.textContent).toContain("Was willst du lernen?");
    expect(knopf("+ Neuer Chat")).toBeDefined();
    expect(knopf("Schließen")).toBeDefined();
    expect(ort.textContent).not.toContain("Frühere Sitzungen");

    await act(async () => sitzungswahl.setze("alle"));
    expect(ort.querySelector("form.gefuehrt-wunsch")).not.toBeNull();
    expect(knopf("Schließen")).toBeDefined();

    await klick("Schließen");
    expect(ort.querySelector(".tutor-whiteboard")).not.toBeNull();
  });

  it("clears source and session search on Escape and stops propagation only while non-empty", async () => {
    hinten.liste = [ALT, GEFUEHRT];
    const basis = api();
    const quellen = Array.from({ length: 22 }, (_, i) => ({
      id: null,
      titel: `Skript ${i}`,
      datei: `Uni/Skript${i}.pdf`,
      seiten: 10,
      mit_text: true,
      vorhanden: true,
    }));
    const customApi: GefuehrtApi = {
      ...basis,
      stand: async () => ({ ...(await basis.stand()), quellen }),
    };
    const elternEsc = vi.fn();
    ort = document.createElement("div");
    document.body.append(ort);
    wurzel = createRoot(ort);
    await act(async () =>
      wurzel.render(
        <div onKeyDown={(e) => e.key === "Escape" && elternEsc()}>
          <MitTutor api={customApi} />
        </div>,
      ),
    );
    const tippe = async (feld: HTMLInputElement, wert: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    // Session search
    const sitzSuche = ort.querySelector<HTMLInputElement>('input[aria-label="Sitzungen durchsuchen"]')!;
    await tippe(sitzSuche, "Bragg");
    expect(sitzSuche.value).toBe("Bragg");
    await act(async () => {
      sitzSuche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(sitzSuche.value).toBe("");
    expect(elternEsc).not.toHaveBeenCalled();

    await act(async () => {
      sitzSuche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(elternEsc).toHaveBeenCalledTimes(1);

    // Source search (mode "quelle")
    await klick("Frage zur Quelle");
    const quellSuche = ort.querySelector<HTMLInputElement>('input[aria-label="Quelle suchen"]')!;
    await tippe(quellSuche, "Skript 5");
    expect(quellSuche.value).toBe("Skript 5");
    await act(async () => {
      quellSuche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(quellSuche.value).toBe("");
    expect(elternEsc).toHaveBeenCalledTimes(1);

    await act(async () => {
      quellSuche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(elternEsc).toHaveBeenCalledTimes(2);
  });

  it("renders English session kinds, budget wording, and earlier sessions when EN is active (EN-06)", async () => {
    const { setzeAppSprache } = await import("../../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      hinten.liste = [
        {
          id: "1",
          thema: "Sheet 3",
          modus: "begleiten",
          zuletzt: "2026-10-30T10:00:00+01:00",
          beendet: false,
          kernaussage: null,
          kosten_usd: 0.25,
        },
      ];
      const base = api();
      const customApi: GefuehrtApi = {
        ...base,
        stand: async () => ({
          ...(await base.stand()),
          budget: {
            budget_usd: 10,
            ausgegeben_usd: 1.5,
            rest_usd: 8.5,
            zeitraum: "monat",
            zeitraum_start: 1,
            erneuert_am: null,
            budget_je_verbindung: {},
            ausgegeben_je_verbindung: {},
          },
        }),
      };
      await zeige(customApi);
      expect(ort.textContent).toContain("Learn");
      expect(ort.textContent).toContain("Practice");
      expect(ort.textContent).toContain("Work on a task");
      expect(ort.textContent).toContain("Ask a source");
      expect(ort.textContent).toContain("$1.50 of $10.00 budget this month spent");
      expect(ort.textContent).toContain("Set budget");
      expect(ort.textContent).toContain("Earlier sessions");
      expect(ort.textContent).toContain("continue");
    } finally {
      setzeAppSprache("de");
    }
  });
});
