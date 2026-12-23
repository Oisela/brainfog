// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Teilaufgabe } from "../api";
import { lektionFenster } from "../brett/lektion";
import { MuendlichProtokollAnsicht } from "./MuendlichProtokoll";
import { PruefbilanzKachel } from "./PruefbilanzKachel";
import { PruefWhiteboard } from "./PruefWhiteboard";

const mockState = vi.hoisted(() => ({
  isTauri: false,
  freiFrage: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  nachuebungListe: vi.fn<(...args: unknown[]) => Promise<Array<{ nr: string }>>>(async () => []),
  nachuebungFrage: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ antwort: "ok" })),
  oeffneTutorLeiste: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...orig,
    isTauri: () => mockState.isTauri,
    Channel: class {
      onmessage?: (m: unknown) => void;
    },
    invoke: vi.fn(async (cmd: string, args: unknown) => {
      if (cmd === "nachuebung_liste") return mockState.nachuebungListe(args);
      if (cmd === "tutor_nachuebung") return mockState.nachuebungFrage(args);
      return null;
    }),
  };
});

vi.mock("../tutor/frei/steuerung", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../tutor/frei/steuerung")>();
  return {
    ...orig,
    freiSteuerung: {
      ...orig.freiSteuerung,
      frage: (...args: unknown[]) => mockState.freiFrage(...args),
    },
  };
});

vi.mock("../tutor/anfrage", () => ({
  oeffneTutorLeiste: () => mockState.oeffneTutorLeiste(),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mockState.isTauri = false;
  mockState.freiFrage.mockReset();
  mockState.freiFrage.mockImplementation(async (_frage, kontext, aufruf) => {
    if (typeof aufruf === "function") {
      await aufruf(_frage, kontext, () => {});
    }
    return true;
  });
  mockState.nachuebungListe.mockReset();
  mockState.nachuebungListe.mockResolvedValue([]);
  mockState.nachuebungFrage.mockReset();
  mockState.nachuebungFrage.mockResolvedValue({ antwort: "ok" });
  mockState.oeffneTutorLeiste.mockReset();
  lektionFenster.leere();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  lektionFenster.leere();
});

describe("Gezielte 1-Klick-Nachübung in der Probeprüfungs-Auswertung", () => {
  it("zeigt 'Gezielt nachüben' nur für schwache Themen und öffnet die Übungsnavigation mit dem Thema", async () => {
    await act(async () => {
      root.render(
        <PruefbilanzKachel
          titel="Auswertung · Elektrostatik"
          cortex="Elektrostatik"
          aufgaben={[
            { nr: "1", titel: "Vollkugel", thema: "Gaußscher Satz", erreicht: 4, max: 10 },
            { nr: "2", titel: "Kondensator", thema: "Kapazität", erreicht: 8, max: 8 },
            { nr: "3", titel: "Bonus", erreicht: 0, max: 0 },
          ]}
        />,
      );
    });

    const btn1 = host.querySelector<HTMLButtonElement>('[data-testid="pruefbilanz-nachueben-1"]');
    expect(btn1).not.toBeNull();
    expect(btn1?.textContent).toBe("Gezielt nachüben");
    expect(host.querySelector('[data-testid="pruefbilanz-nachueben-2"]')).toBeNull();
    expect(host.querySelector('[data-testid="pruefbilanz-nachueben-3"]')).toBeNull();

    await act(async () => {
      btn1!.click();
    });

    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "Elektrostatik",
      was: "Gaußscher Satz",
      aufgabe: "1",
    });
  });

  it("nutzt in Tauri mit korrigierter Backend-Probe den bestehenden Nachübungs-Tutor-Befehl", async () => {
    mockState.isTauri = true;
    mockState.nachuebungListe.mockResolvedValue([{ nr: "2a" }]);
    const onGestartet = vi.fn();
    await act(async () => {
      root.render(
        <PruefbilanzKachel
          probeId="01JPROBE000000000000000001"
          cortex="Elektrostatik"
          aufgaben={[
            { nr: "2a", titel: "Feldlinien", thema: "Elektrisches Feld", erreicht: 2, max: 6 },
          ]}
          onNachuebungGestartet={onGestartet}
        />,
      );
    });

    const btn = host.querySelector<HTMLButtonElement>('[data-testid="pruefbilanz-nachueben-2a"]')!;
    await act(async () => {
      btn.click();
    });

    expect(mockState.nachuebungListe).toHaveBeenCalledWith({ probe: "01JPROBE000000000000000001" });
    expect(mockState.freiFrage).toHaveBeenCalledTimes(1);
    expect(mockState.nachuebungFrage).toHaveBeenCalledTimes(1);
    expect(mockState.nachuebungFrage.mock.calls[0][0]).toMatchObject({
      probe: "01JPROBE000000000000000001",
      nr: "2a",
    });
    expect(mockState.oeffneTutorLeiste).toHaveBeenCalledTimes(1);
    expect(onGestartet).toHaveBeenCalledTimes(1);
  });

  it("fällt in Tauri bei frisch abgegebener (unkorrigierter) Probe oder nicht bereitem Tutor sauber auf lektionFenster zurück", async () => {
    mockState.isTauri = true;
    mockState.nachuebungListe.mockResolvedValue([]);
    const onGestartet = vi.fn();

    await act(async () => {
      root.render(
        <PruefbilanzKachel
          probeId="01JPROBE000000000000000002"
          cortex="Elektrostatik"
          aufgaben={[
            { nr: "1", titel: "Vollkugel", thema: "Gaußscher Satz", erreicht: 0, max: 12 },
          ]}
          onNachuebungGestartet={onGestartet}
        />,
      );
    });

    const btn = host.querySelector<HTMLButtonElement>('[data-testid="pruefbilanz-nachueben-1"]')!;
    await act(async () => {
      btn.click();
    });

    expect(mockState.nachuebungFrage).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="pruefbilanz-nachuebung-fehler"]')).toBeNull();
    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "Elektrostatik",
      was: "Gaußscher Satz",
      aufgabe: "1",
    });
    expect(onGestartet).toHaveBeenCalledTimes(1);

    // Also falls back cleanly if part is in liste but tutor rejects / is unavailable.
    lektionFenster.leere();
    mockState.nachuebungListe.mockResolvedValue([{ nr: "1" }]);
    mockState.freiFrage.mockResolvedValueOnce(false);
    await act(async () => {
      btn.click();
    });

    expect(host.querySelector('[data-testid="pruefbilanz-nachuebung-fehler"]')).toBeNull();
    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "Elektrostatik",
      was: "Gaußscher Satz",
      aufgabe: "1",
    });
  });

  it("zeigt keinen Nachübungs-Knopf und einen ruhigen Hinweis, wenn alle Aufgaben sitzen", async () => {
    await act(async () => {
      root.render(
        <PruefbilanzKachel
          cortex="Optik"
          aufgaben={[
            { nr: "1", titel: "Brechung", thema: "Snellius", erreicht: 10, max: 10 },
            { nr: "2", titel: "Beugung", thema: "Spalt", erreicht: 6, max: 6 },
          ]}
        />,
      );
    });

    expect(host.querySelector('[data-testid^="pruefbilanz-nachueben-"]')).toBeNull();
    const hinweis = host.querySelector('[data-testid="pruefbilanz-keine-luecken"]');
    expect(hinweis?.textContent).toContain("Alle Aufgaben sitzen");
  });

  it("schützt vor Doppelklicks, zeigt Ladezustand und meldet Fehler sauber", async () => {
    let verwerfen!: (err: Error) => void;
    const onNachueben = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          verwerfen = reject;
        }),
    );

    await act(async () => {
      root.render(
        <PruefbilanzKachel
          cortex="Mechanik"
          aufgaben={[
            { nr: "1", titel: "Drehimpuls", thema: "Drehimpuls", erreicht: 3, max: 10 },
            { nr: "2", titel: "Schwingung", thema: "Pendel", erreicht: 1, max: 8 },
          ]}
          onGezieltNachueben={onNachueben}
        />,
      );
    });

    const btn1 = host.querySelector<HTMLButtonElement>('[data-testid="pruefbilanz-nachueben-1"]')!;
    const btn2 = host.querySelector<HTMLButtonElement>('[data-testid="pruefbilanz-nachueben-2"]')!;

    await act(async () => {
      btn1.click();
      btn1.click();
      btn2.click();
    });

    expect(onNachueben).toHaveBeenCalledTimes(1);
    expect(btn1.disabled).toBe(true);
    expect(btn2.disabled).toBe(true);
    expect(btn1.textContent).toBe("Startet …");

    await act(async () => {
      verwerfen(new Error("Der Tutor ist gerade nicht bereit."));
    });

    const fehler = host.querySelector('[data-testid="pruefbilanz-nachuebung-fehler"]');
    expect(fehler?.textContent).toContain("Der Tutor ist gerade nicht bereit.");
    expect(btn1.disabled).toBe(false);
    expect(btn1.textContent).toBe("Gezielt nachüben");
  });

  it("reicht Themen aus PruefWhiteboard nach Abgabe weiter und schließt das Overlay beim Start", async () => {
    const onSchliessen = vi.fn();
    const teile: Teilaufgabe[] = [
      {
        nr: "1",
        titel: "Kugelsymmetrie",
        punkte: 12,
        typ: null,
        familie: "Maxwell",
        hauptknoten: null,
        themen: ["Gaußscher Satz"],
      },
    ];

    await act(async () => {
      root.render(
        <PruefWhiteboard
          probeId="probe_wb_1"
          titel="Probeprüfung · Elektrostatik"
          cortex="Elektrostatik"
          teile={teile}
          hilfsmittel={[]}
          initialZeitAktiv={false}
          onSchliessen={onSchliessen}
        />,
      );
    });

    const abgeben = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Abgeben")!;
    await act(async () => {
      abgeben.click();
    });
    const trotzdem = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "Trotzdem abgeben",
    )!;
    await act(async () => {
      trotzdem.click();
    });

    const nachuebenBtn = host.querySelector<HTMLButtonElement>('[data-testid="pruefbilanz-nachueben-1"]')!;
    expect(nachuebenBtn).not.toBeNull();
    await act(async () => {
      nachuebenBtn.click();
    });

    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "Elektrostatik",
      was: "Gaußscher Satz",
      aufgabe: "1",
    });
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("bietet im mündlichen Abschluss-Protokoll 'Gezielt nachüben' für wacklige Themen und Lücken und meldet Start", async () => {
    const onGestartet = vi.fn();
    await act(async () => {
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="mp_1"
          fachId="Thermodynamik"
          dauerS={420}
          haenger={["Carnot-Prozess"]}
          startBewertungen={[
            { thema: "Erster Hauptsatz", stand: "sitzt", grund: "Sicher erklärt", muster_antwort: null },
            { thema: "Entropie", stand: "wacklig", grund: "Vorzeichen unsicher", muster_antwort: "dS >= dQ/T" },
            { thema: "Carnot-Prozess", stand: "nicht", grund: "Wirkungsgrad offen", muster_antwort: null },
          ]}
          onGespeichert={() => {}}
          onZurueck={() => {}}
          onNachuebungGestartet={onGestartet}
        />,
      );
    });

    expect(host.querySelector('[data-testid="protokoll-nachueben-0"]')).toBeNull();
    const btn1 = host.querySelector<HTMLButtonElement>('[data-testid="protokoll-nachueben-1"]')!;
    const btn2 = host.querySelector<HTMLButtonElement>('[data-testid="protokoll-nachueben-2"]')!;
    expect(btn1.textContent).toBe("Gezielt nachüben");
    expect(btn2.textContent).toBe("Gezielt nachüben");

    await act(async () => {
      btn1.click();
    });
    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "Thermodynamik",
      was: "Entropie",
    });
    expect(onGestartet).toHaveBeenCalledTimes(1);

    // Changing topic 0 from "sitzt" to "nicht" reveals the button immediately.
    const select0 = host.querySelector<HTMLSelectElement>('[data-testid="protokoll-stand-0"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      setter.call(select0, "nicht");
      select0.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="protokoll-nachueben-0"]')).not.toBeNull();
  });
});
