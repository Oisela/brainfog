// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Idee, IdeeGesetzt, IdeeSetzen, Ideen } from "../einstellungen/befehle";
import { ideenListe } from "../einstellungen/befehle";

// What `lern_core::ideen` sends along with every list.
const WERTE = {
  status_werte: ["vorschlag", "offen", "geplant", "in-arbeit", "erledigt", "verworfen"],
  prio_werte: ["hoch", "mittel", "niedrig"],
  aktiv_werte: ["vorschlag", "offen", "geplant", "in-arbeit"],
};
import { SeiteIdeen } from "./SeiteIdeen";

const BEISPIEL_IDEEN: Ideen = {
  vorhanden: true,
  ideen: [
    {
      id: "dark-mode",
      titel: "Dark Mode unterstützen",
      status: "in-arbeit",
      prio: "hoch",
      quelle: "nutzer",
      text: "Schont die Augen am Abend.",
      zeile: 5,
    },
    {
      id: "csv-export",
      titel: "CSV Export für Prüfungen",
      status: "vorschlag",
      prio: "mittel",
      quelle: "mcp",
      text: "Exportieren nach Excel.",
      zeile: 12,
    },
    {
      id: "alt-aufgabe",
      titel: "Alte Aufgabe archivieren",
      status: "erledigt",
      prio: null,
      quelle: null,
      text: "",
      zeile: 18,
    },
  ],
  kaputt: [
    {
      zeile: 25,
      grund: "code block is not closed",
    },
  ],
  ...WERTE,
};

let ideenStand: Ideen = BEISPIEL_IDEEN;
const mockIdeeSetzen = vi.fn(async (aenderung: IdeeSetzen): Promise<IdeeGesetzt> => {
  if (aenderung.id) {
    const i = ideenStand.ideen.find((x) => x.id === aenderung.id);
    if (!i) throw new Error("Idee nicht gefunden");
    const geaendert = { ...i, ...aenderung } as Idee;
    ideenStand = {
      ...ideenStand,
      ideen: ideenStand.ideen.map((x) => (x.id === aenderung.id ? geaendert : x)),
    };
    return { idee: geaendert, neu: false };
  } else {
    const neu: Idee = {
      id: aenderung.titel?.toLowerCase().replace(/\s+/g, "-") ?? "neu",
      titel: aenderung.titel ?? "Neu",
      status: aenderung.status ?? "offen",
      prio: aenderung.prio ?? null,
      quelle: aenderung.quelle ?? null,
      text: aenderung.text ?? "",
      zeile: 99,
    };
    ideenStand = { ...ideenStand, ideen: [...ideenStand.ideen, neu] };
    return { idee: neu, neu: true };
  }
});

vi.mock("../einstellungen/befehle", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../einstellungen/befehle")>();
  return {
    ...mod,
    ideenListe: vi.fn(async () => ideenStand),
    ideeSetzen: (a: IdeeSetzen) => mockIdeeSetzen(a),
  };
});

function tippe(feld: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value")!.set!;
  setter.call(feld, text);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("SeiteIdeen", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ideenStand = {
      ...BEISPIEL_IDEEN,
      ideen: [...BEISPIEL_IDEEN.ideen],
      kaputt: [...BEISPIEL_IDEEN.kaputt],
    };
    mockIdeeSetzen.mockClear();
    vi.mocked(ideenListe).mockClear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  async function rendere(komponente: React.ReactNode) {
    await act(async () => {
      root.render(komponente);
    });
    // Wait for async promises to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("zeigt aktive Ideen und beschädigte Abschnitte an", async () => {
    await rendere(<SeiteIdeen />);

    expect(ziel.textContent).toContain("Ideen");
    expect(ziel.textContent).toContain("2 aktiv");
    expect(ziel.textContent).toContain("Dark Mode unterstützen");
    expect(ziel.textContent).toContain("CSV Export für Prüfungen");
    // "erledigt" is not in the default "aktiv" filter
    expect(ziel.textContent).not.toContain("Alte Aufgabe archivieren");

    // Kaputt-Hinweis
    expect(ziel.querySelector('[data-testid="kaputt-hinweis"]')).not.toBeNull();
    expect(ziel.textContent).toContain("Zeile 25: code block is not closed");
  });

  it("filtert zwischen aktiv, alle und spezifischen Status", async () => {
    await rendere(<SeiteIdeen />);

    const alleKnopf = Array.from(ziel.querySelectorAll(".ideen-filter-leiste button")).find(
      (b) => b.textContent?.startsWith("Alle"),
    );
    expect(alleKnopf).toBeDefined();

    await act(async () => {
      (alleKnopf as HTMLButtonElement).click();
    });

    expect(ziel.textContent).toContain("Dark Mode unterstützen");
    expect(ziel.textContent).toContain("CSV Export für Prüfungen");
    expect(ziel.textContent).toContain("Alte Aufgabe archivieren");

    const erledigtKnopf = Array.from(ziel.querySelectorAll(".ideen-filter-leiste button")).find(
      (b) => b.textContent?.startsWith("Erledigt"),
    );
    expect(erledigtKnopf).toBeDefined();

    await act(async () => {
      (erledigtKnopf as HTMLButtonElement).click();
    });

    expect(ziel.textContent).not.toContain("Dark Mode unterstützen");
    expect(ziel.textContent).toContain("Alte Aufgabe archivieren");
  });

  it("ändert den Status einer Idee über das Auswahlfeld", async () => {
    await rendere(<SeiteIdeen />);

    const select = ziel.querySelector('[data-id="dark-mode"] select') as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.value).toBe("in-arbeit");

    await act(async () => {
      select.value = "erledigt";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(mockIdeeSetzen).toHaveBeenCalledWith({ id: "dark-mode", status: "erledigt" });
    expect(select.getAttribute("aria-label")).toBe("Status von Dark Mode unterstützen");
    expect(select.disabled).toBe(false);
  });

  it("zeigt einen unbekannten Status, wie er ist, statt ihn als Vorschlag zu überschreiben", async () => {
    ideenStand = {
      ...ideenStand,
      ideen: [{ ...BEISPIEL_IDEEN.ideen[0], id: "spaeter", titel: "Irgendwann", status: "später" }],
    };
    await rendere(<SeiteIdeen />);

    // Not active: the core's `aktiv_werte` decide, so only "Alle" and its own button show it.
    expect(ziel.textContent).toContain("0 aktiv");
    const knopf = Array.from(ziel.querySelectorAll(".ideen-filter-leiste button")).find((b) =>
      b.textContent?.startsWith("später"),
    ) as HTMLButtonElement;
    expect(knopf).toBeDefined();
    await act(async () => knopf.click());

    const select = ziel.querySelector('[data-id="spaeter"] select') as HTMLSelectElement;
    expect(select.value).toBe("später");
    expect(select.selectedOptions[0].textContent).toBe("später (unbekannt)");
    expect(mockIdeeSetzen).not.toHaveBeenCalled();
  });

  it("zeigt einen Fehler beim Statuswechsel an", async () => {
    mockIdeeSetzen.mockRejectedValueOnce("ideen.md keeps changing");
    await rendere(<SeiteIdeen />);

    const select = ziel.querySelector('[data-id="dark-mode"] select') as HTMLSelectElement;
    await act(async () => {
      select.value = "erledigt";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const meldung = ziel.querySelector('[data-id="dark-mode"] [role="alert"]');
    expect(meldung?.textContent).toContain("keeps changing");
    expect(select.value).toBe("in-arbeit");
  });

  it("behält den gedrückten Filterknopf, wenn seine Anzahl 0 wird", async () => {
    await rendere(<SeiteIdeen />);
    const knopf = () =>
      Array.from(ziel.querySelectorAll(".ideen-filter-leiste button")).find((b) =>
        b.textContent?.startsWith("Vorschlag"),
      ) as HTMLButtonElement | undefined;
    await act(async () => knopf()!.click());

    const select = ziel.querySelector('[data-id="csv-export"] select') as HTMLSelectElement;
    await act(async () => {
      select.value = "offen";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(knopf()?.textContent).toBe("Vorschlag (0)");
    expect(knopf()?.getAttribute("aria-pressed")).toBe("true");
  });

  it("legt eine neue Idee an", async () => {
    await rendere(<SeiteIdeen />);

    const summary = ziel.querySelector(".neue-idee-schalter") as HTMLElement;
    expect(summary).not.toBeNull();
    await act(async () => {
      summary.click();
    });

    const titelInput = ziel.querySelector("#neue-idee-titel") as HTMLInputElement;
    const prioSelect = ziel.querySelector("#neue-idee-prio") as HTMLSelectElement;
    const textInput = ziel.querySelector("#neue-idee-text") as HTMLTextAreaElement;
    const form = ziel.querySelector(".neue-idee-form") as HTMLFormElement;

    await act(async () => {
      tippe(titelInput, "Tastaturkürzel konfigurieren");

      prioSelect.value = "hoch";
      prioSelect.dispatchEvent(new Event("change", { bubbles: true }));

      tippe(textInput, "Jeder Nutzer sollte Kürzel anpassen können.");
    });

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mockIdeeSetzen).toHaveBeenCalledWith({
      titel: "Tastaturkürzel konfigurieren",
      prio: "hoch",
      text: "Jeder Nutzer sollte Kürzel anpassen können.",
      quelle: "nutzer",
    });

    expect(ziel.textContent).toContain("Tastaturkürzel konfigurieren");
    // Taken from the core's answer, not read again: a failing re-read cannot hide a saved idea.
    expect(ideenListe).toHaveBeenCalledTimes(1);
  });

  it("zeigt einen Hinweis, wenn die Datei noch nicht existiert", async () => {
    ideenStand = { vorhanden: false, ideen: [], kaputt: [], ...WERTE };
    await rendere(<SeiteIdeen />);

    expect(ziel.textContent).toContain("ideen.md existiert noch nicht");
  });
});
