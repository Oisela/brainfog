// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CortexAngaben } from "../../../typen/CortexAngaben";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import { CortexDetailAnsicht } from "./CortexDetailAnsicht";
import { NotationsTabelle } from "./NotationsTabelle";
import { SteckbriefAssistent } from "./SteckbriefAssistent";
import {
  aufgespartUmschalten,
  berechneLuecken,
  cortexAuffrischenSicher,
  dateiRolleLesen,
  dateiRolleSetzen,
  hilfsmittelFuerWF3,
  renderKatexSicher,
  toggleHilfsmittel,
} from "./steckbrief";

vi.mock("../api", () => ({
  fachAnlegen: vi.fn(async () => "f-neu"),
  hilfsmittelSetzen: vi.fn(async () => undefined),
  prueferSetzen: vi.fn(async () => undefined),
  pruefungsdatumSetzen: vi.fn(async () => undefined),
}));

vi.mock("../brett/lektion", () => ({
  lektionFenster: { oeffne: vi.fn() },
}));

vi.mock("../layout/navigation", () => ({
  useNavigation: () => ({
    geheZu: vi.fn(),
    oeffneFach: vi.fn(),
    lernpfad: vi.fn(),
    lernZiel: null,
    alleLektionen: vi.fn(),
    fachZiel: null,
    oeffneKnoten: vi.fn(),
    knotenZiel: null,
    leistenKlick: 0,
  }),
}));

let wurzel: HTMLDivElement;
let root: Root;

beforeEach(() => {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
  vi.clearAllMocks();
});

function beispielDurchsicht(): CortexDurchsicht {
  return {
    dateien: [
      { kennung: "id-skript", pfad: "Elektrostatik/skript-edyn.pdf", art: "skript" },
      { kennung: "id-buch", pfad: "Elektrostatik/buch-jackson.pdf", art: "skript" },
      { kennung: "id-blatt1", pfad: "Elektrostatik/blatt-01.pdf", art: "uebungsblatt" },
      { kennung: "id-alt1", pfad: "Elektrostatik/klausur-2025.pdf", art: "altpruefung" },
    ],
    angaben: {
      art: "fach",
      hauptskriptum: "id-skript",
      zweitskript: ["id-buch"],
      loesung_zu: {},
      ignorieren: [],
      hilfsmittel: ["cheatsheet"],
      relevant: ["id-skript", "id-buch", "id-blatt1"],
      altpruefungen: [{ datei: "id-alt1", jahr: 2025, von: "gleich", aufgaben: [] }],
      aufgespart: ["id-alt1"],
      notation: [
        { symbol: "\\vec{E}", bedeutung: "Elektrisches Feld", einheit: "V/m", standard_abweichung: null, quelle: "Skript" },
        { symbol: "\\varphi", bedeutung: "Elektrisches Potential", einheit: "V", standard_abweichung: "V im Buch", quelle: "Skript" },
      ],
      entwurf: false,
    },
    gespeichert: true,
    hinweise: [],
    andere_cortexe: ["Vektoranalysis"],
  };
}

describe("WF6 steckbrief pure logic", () => {
  it("enforces nichts exclusivity and maps hilfsmittel for WF3", () => {
    expect(toggleHilfsmittel(["cheatsheet", "taschenrechner"], "nichts")).toEqual(["nichts"]);
    expect(toggleHilfsmittel(["nichts"], "skript")).toEqual(["skript"]);
    expect(toggleHilfsmittel(["skript"], "cheatsheet")).toEqual(["skript", "cheatsheet"]);

    expect(hilfsmittelFuerWF3(["nichts"])).toEqual({ modus: "keine", text: null });
    expect(hilfsmittelFuerWF3(["skript"])).toEqual({ modus: "eigene", text: "Skript / Open-Book" });
    expect(hilfsmittelFuerWF3(["formelsammlung"])).toEqual({ modus: "gestellt", text: "Formelsammlung" });
  });

  it("demotes previous hauptskriptum to zweitskript and toggles aufgespart", () => {
    const basis: CortexAngaben = {
      art: "fach",
      hauptskriptum: "id-skript",
      zweitskript: [],
      altpruefungen: [{ datei: "id-alt1", von: "gleich", aufgaben: [] }],
      aufgespart: [],
    };
    const neu = dateiRolleSetzen(basis, "id-buch", "hauptskriptum");
    expect(neu.hauptskriptum).toBe("id-buch");
    expect(neu.zweitskript).toContain("id-skript");
    expect(dateiRolleLesen({ kennung: "id-skript", art: "skript" }, neu)).toBe("zweitskript");

    const gesperrt = aufgespartUmschalten(neu, "id-alt1", true);
    expect(gesperrt.aufgespart).toEqual(["id-alt1"]);
    expect(aufgespartUmschalten(gesperrt, "id-alt1", false).aufgespart).toEqual([]);
  });

  it("computes deterministic Was-fehlt-noch gaps and renders KaTeX safely", () => {
    const luecken = berechneLuecken({ art: "fach", hilfsmittel: [], notation: [] }, 0);
    expect(luecken.map((l) => l.id)).toEqual(["dateien", "termin", "form", "hilfsmittel", "notation"]);

    expect(renderKatexSicher("")).toEqual({ html: "", fehler: false });
    const ok = renderKatexSicher("\\vec{E}");
    expect(ok.fehler).toBe(false);
    expect(ok.html).toContain("katex");

    const kaputt = renderKatexSicher("\\frac{1}{");
    expect(kaputt.fehler).toBe(true);
    expect(kaputt.html).toContain("cortex-katex-fallback");
  });

  it("cortexAuffrischenSicher adds only new files without overwriting manual roles or aufgespart", async () => {
    const vorher = beispielDurchsicht();
    const nachher: CortexDurchsicht = {
      ...vorher,
      dateien: [
        ...vorher.dateien,
        { kennung: "id-neu", pfad: "Elektrostatik/blatt-02.pdf", art: "uebungsblatt" },
      ],
    };
    const cortexDurchsehen = vi.fn(async () => nachher);
    const cortexEinrichten = vi.fn(async () => ({}));

    const res = await cortexAuffrischenSicher({ cortexDurchsehen, cortexEinrichten }, "v1", "Elektrostatik", vorher);
    expect(res.neueDateien).toHaveLength(1);
    expect(res.neueDateien[0].kennung).toBe("id-neu");
    expect(cortexEinrichten).toHaveBeenCalledWith(
      "v1",
      "Elektrostatik",
      expect.objectContaining({
        hauptskriptum: "id-skript",
        zweitskript: ["id-buch"],
        aufgespart: ["id-alt1"],
        relevant: expect.arrayContaining(["id-skript", "id-blatt1", "id-neu"]),
      }),
    );
  });
});

describe("WF6 NotationsTabelle, SteckbriefAssistent & CortexDetailAnsicht", () => {
  it("renders KaTeX symbols and adds/removes notation entries", async () => {
    const onAendern = vi.fn();
    await act(async () => {
      root.render(
        <NotationsTabelle
          eintraege={[{ symbol: "\\varepsilon_0", bedeutung: "Feldkonstante", einheit: "F/m" }]}
          onAendern={onAendern}
        />,
      );
    });
    expect(wurzel.querySelectorAll("[data-testid='cortex-notation-zeile']")).toHaveLength(1);
    expect(wurzel.innerHTML).toContain("katex");

    const sym = wurzel.querySelector<HTMLInputElement>("input[aria-label='Notations-Symbol (KaTeX)']")!;
    const bed = wurzel.querySelector<HTMLInputElement>("input[aria-label='Notations-Bedeutung']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(sym, "\\vec{B}");
      sym.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(bed, "Magnetfeld");
      bed.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>("[data-testid='cortex-notation-add']")!.click();
    });
    expect(onAendern).toHaveBeenCalledWith([
      { symbol: "\\varepsilon_0", bedeutung: "Feldkonstante", einheit: "F/m" },
      expect.objectContaining({ symbol: "\\vec{B}", bedeutung: "Magnetfeld" }),
    ]);
  });

  it("walks through all 5 steps of SteckbriefAssistent including aufgespart, hilfsmittel, KaTeX & save", async () => {
    const durch = beispielDurchsicht();
    const api = {
      cortexDurchsehen: vi.fn(async () => durch),
      cortexEinrichten: vi.fn(async () => ({})),
    };
    const onFertig = vi.fn();
    await act(async () => {
      root.render(
        <SteckbriefAssistent
          api={api}
          vault="v1"
          ordner="Elektrostatik"
          onSchliessen={vi.fn()}
          onFertig={onFertig}
        />,
      );
    });

    // Step 1: Info-Balken visible
    expect(wurzel.querySelector("[data-testid='steckbrief-info-balken']")?.textContent).toContain("4 Dateien");
    const weiter = () => wurzel.querySelector<HTMLButtonElement>("[data-testid='steckbrief-weiter']")!;

    // Step 2: Quellen & Aufgespart
    await act(async () => weiter().click());
    const aufgespartBtn = wurzel.querySelector<HTMLButtonElement>("[data-testid='aufgespart-id-alt1']")!;
    expect(aufgespartBtn.getAttribute("aria-checked")).toBe("true");
    expect(wurzel.textContent).toContain("Aufgabentexte werden in Lektionen");

    // Step 3: Hilfsmittel (nichts / skript)
    await act(async () => weiter().click());
    await act(async () => wurzel.querySelector<HTMLButtonElement>("[data-testid='hilfsmittel-skript']")!.click());

    // Step 4: Notation & Was fehlt noch
    await act(async () => weiter().click());
    expect(wurzel.querySelector("[data-testid='cortex-notation-tabelle']")).not.toBeNull();
    expect(wurzel.querySelector("[data-testid='was-fehlt-noch-banner']")).not.toBeNull();

    // Step 5: Save
    await act(async () => weiter().click());
    await act(async () => weiter().click());
    expect(api.cortexEinrichten).toHaveBeenCalledWith(
      "v1",
      "Elektrostatik",
      expect.objectContaining({
        aufgespart: ["id-alt1"],
        hilfsmittel: ["cheatsheet", "skript"],
        entwurf: false,
      }),
    );
    expect(onFertig).toHaveBeenCalledTimes(1);
  });

  it("renders unified CortexDetailAnsicht with WF3 Probeprüfung event, Auffrischen & tooltips on every button", async () => {
    const durch = beispielDurchsicht();
    const api = {
      cortexDurchsehen: vi.fn(async () => durch),
      cortexEinrichten: vi.fn(async () => ({})),
    };
    const probeEvents: CustomEvent[] = [];
    const listener = (e: Event) => probeEvents.push(e as CustomEvent);
    window.addEventListener("brainfog:probepruefung-starten", listener);

    await act(async () => {
      root.render(
        <CortexDetailAnsicht
          cortex={{ id: "ordner-cortex:v1:Elektrostatik", vaultId: "v1", ordner: "Elektrostatik", dateien: [] }}
          api={api}
          onZurueck={vi.fn()}
        />,
      );
    });

    // Tooltip check: every rendered button has both title and aria-label.
    const buttons = [...wurzel.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.length).toBeGreaterThan(5);
    for (const b of buttons) {
      expect(b.getAttribute("title")?.trim().length, `Missing title on button: ${b.textContent}`).toBeGreaterThan(0);
      expect(b.getAttribute("aria-label")?.trim().length, `Missing aria-label on button: ${b.textContent}`).toBeGreaterThan(0);
    }

    // Direct-start Probeprüfung passes WF3 hilfsmittel.
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>("[data-testid='cortex-direkt-probe']")!.click();
    });
    expect(probeEvents).toHaveLength(1);
    expect(probeEvents[0].detail).toEqual(
      expect.objectContaining({
        cortex: "Elektrostatik",
        hilfsmittel: ["cheatsheet"],
        hilfsmittelText: "1-Seiten-Merkblatt",
      }),
    );

    // Auffrischen button works and shows status feedback.
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>("[data-testid='cortex-auffrischen-btn']")!.click();
    });
    expect(wurzel.querySelector("[data-testid='cortex-status-meldung']")?.textContent).toContain("Manuelle Rollen blieben erhalten");

    window.removeEventListener("brainfog:probepruefung-starten", listener);
  });
});
