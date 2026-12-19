// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pruefungApi from "./api";
import { MuendlichStart } from "./MuendlichStart";
import { MuendlichSitzung } from "./MuendlichSitzung";
import { MuendlichProtokollAnsicht } from "./MuendlichProtokoll";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  muendlichProtokolle: vi.fn(),
  muendlichPrompt: vi.fn(async () => "System-Prompt"),
  muendlichStarten: vi.fn(async () => "S1"),
  muendlichFrageEintragen: vi.fn(async () => {}),
  muendlichErgebnisEintragen: vi.fn(async () => {}),
  muendlichKiZug: vi.fn(),
}));

let wurzel: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

function setValue(el: HTMLTextAreaElement, wert: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, wert);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("MuendlichStart", () => {
  it("shows empty protocols state, handles missing AI access link and microphone fallback", async () => {
    vi.mocked(pruefungApi.muendlichProtokolle).mockResolvedValue([]);
    const onGestartet = vi.fn();

    await act(async () =>
      root.render(
        <MuendlichStart
          fachId="F1"
          fachTitel="Quantenmechanik"
          themen={["Tunneleffekt", "Wellenpaket"]}
          kiBereit={false}
          mikrofonDa={false}
          onGestartet={onGestartet}
          onProtokollOeffnen={vi.fn()}
        />,
      ),
    );
    await act(async () => {});

    expect(wurzel.textContent).toContain("Noch keine mündlichen Prüfungen");
    expect(wurzel.querySelector('a[href="#einstellungen/verbindungen"]')).not.toBeNull();
    expect(wurzel.textContent).toContain("Mikrofon nicht verfügbar");

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-zu-tippen"]')!.click();
    });
    expect(wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-modus-tippen"]')?.getAttribute("aria-pressed")).toBe("true");
  });

  it("starts a session when AI is ready", async () => {
    vi.mocked(pruefungApi.muendlichProtokolle).mockResolvedValue([]);
    const onGestartet = vi.fn();

    await act(async () =>
      root.render(
        <MuendlichStart
          fachId="F1"
          fachTitel="Quantenmechanik"
          themen={["Tunneleffekt"]}
          kiBereit={true}
          mikrofonDa={true}
          onGestartet={onGestartet}
          onProtokollOeffnen={vi.fn()}
        />,
      ),
    );
    await act(async () => {});

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-start-btn"]')!.click();
    });
    expect(pruefungApi.muendlichStarten).toHaveBeenCalledTimes(1);
    expect(onGestartet).toHaveBeenCalledWith(
      expect.objectContaining({ sitzungId: "S1", konfig: expect.objectContaining({ fach: "F1" }) }),
    );
  });
});

describe("MuendlichSitzung", () => {
  it("runs question, follow-up, skip without answer, rephrase and microphone fallback", async () => {
    vi.mocked(pruefungApi.muendlichKiZug)
      .mockResolvedValueOnce("Erklär mir, warum ein Wellenpaket zerfließt.")
      .mockResolvedValueOnce("Was passiert im Grenzfall großer Masse?")
      .mockResolvedValueOnce("Anders formuliert: Wie breitet sich ein lokalisiertes Teilchen aus?")
      .mockResolvedValueOnce("Erklär den Tunneleffekt an einer endlichen Potentialbarriere.");
    const onBeenden = vi.fn();

    await act(async () =>
      root.render(
        <MuendlichSitzung
          sitzungId="S1"
          konfig={{
            fach: "F1",
            themen: ["Wellenpaket", "Tunneleffekt"],
            dauer_min: 15,
            stil: "realistisch",
            eingabe: "stimme",
            mit_whiteboard: false,
            blindes_los: false,
          }}
          mikrofonDa={false}
          onBeenden={onBeenden}
        />,
      ),
    );
    await act(async () => {});

    expect(wurzel.textContent).toContain("Erklär mir, warum ein Wellenpaket zerfließt.");
    expect(wurzel.textContent).toContain("Mikrofon ist aus");
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-wechsel-tippen"]')!.click();
    });

    const eingabe = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="muendlich-antwort"]')!;
    await act(async () => {
      setValue(eingabe, "Wegen der Dispersion unterschiedlicher k-Anteile.");
    });
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-senden"]')!.click();
    });
    expect(wurzel.textContent).toContain("Was passiert im Grenzfall großer Masse?");

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-umformulieren"]')!.click();
    });
    expect(wurzel.textContent).toContain("Anders formuliert");

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-weiter-ohne"]')!.click();
    });
    expect(pruefungApi.muendlichFrageEintragen).toHaveBeenCalledWith(
      "S1",
      expect.objectContaining({ abgebrochen: true }),
    );

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-beenden"]')!.click();
    });
    expect(onBeenden).toHaveBeenCalledTimes(1);
  });
});

describe("MuendlichProtokollAnsicht", () => {
  it("shows ratings, allows adjusting a topic stand and commits into the brain log", async () => {
    const onGespeichert = vi.fn();
    await act(async () =>
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="S1"
          fachId="F1"
          dauerS={480}
          haenger={["Tunneleffekt"]}
          startBewertungen={[
            { thema: "Wellenpaket", stand: "wacklig", grund: "Grundidee gut.", muster_antwort: null },
            { thema: "Tunneleffekt", stand: "nicht", grund: "Abgebrochen.", muster_antwort: "T ~ exp(-2 kappa a)." },
          ]}
          onGespeichert={onGespeichert}
          onZurueck={vi.fn()}
        />,
      ),
    );

    expect(wurzel.textContent).toContain("T ~ exp(-2 kappa a).");
    const auswahl = wurzel.querySelector<HTMLSelectElement>('[data-testid="protokoll-stand-0"]')!;
    await act(async () => {
      auswahl.value = "sitzt";
      auswahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-speichern"]')!.click();
    });
    expect(pruefungApi.muendlichErgebnisEintragen).toHaveBeenCalledWith(
      "S1",
      "F1",
      480,
      expect.arrayContaining([expect.objectContaining({ thema: "Wellenpaket", stand: "sitzt" })]),
      null,
    );
    expect(onGespeichert).toHaveBeenCalledTimes(1);
  });

  it("shows empty state when no ratings exist", async () => {
    await act(async () =>
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="S1"
          fachId="F1"
          dauerS={60}
          haenger={[]}
          startBewertungen={[]}
          onGespeichert={vi.fn()}
          onZurueck={vi.fn()}
        />,
      ),
    );
    expect(wurzel.textContent).toContain("Keine Bewertungen vorhanden");
  });
});
