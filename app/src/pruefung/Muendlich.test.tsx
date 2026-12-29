// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VerbindungenStand } from "../tutor/verbindungen";
import * as pruefungApi from "./api";
import { hatKiZugang } from "./MuendlichDialog";
import { MuendlichProtokollAnsicht } from "./MuendlichProtokoll";
import { MuendlichSitzung } from "./MuendlichSitzung";
import { MuendlichStart } from "./MuendlichStart";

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

function basisStand(overrides: Partial<VerbindungenStand>): VerbindungenStand {
  return {
    daten: {
      schema: "verbindungen/1",
      verbindungen: [],
      tutoren: {},
    },
    arten: [
      {
        art: "anthropic-api",
        name: "Anthropic",
        modelle: [{ id: "claude-opus-5-5", name: "Opus", hinweis: "" }],
      },
      {
        art: "openai-abo",
        name: "ChatGPT-Abo",
        modelle: [{ id: "gpt-5", name: "GPT-5", hinweis: "" }],
      },
      {
        art: "elevenlabs",
        name: "ElevenLabs",
        modelle: [],
      },
    ],
    schluessel_da: {},
    abo_angemeldet: false,
    ...overrides,
  };
}

describe("hatKiZugang", () => {
  it("rejects ElevenLabs-only keys and keys on connections not assigned to tutoren.gefuehrt", () => {
    const nurStimme = basisStand({
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "v_el",
            name: "ElevenLabs",
            art: "elevenlabs",
            modelle: { normal: "", schnell: "" },
            schluessel: "elevenlabs-api-key",
          },
        ],
        tutoren: { gefuehrt: "v_el" },
      },
      schluessel_da: { v_el: true },
    });
    expect(hatKiZugang(nurStimme)).toBe(false);

    const falscheVerbindung = basisStand({
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "v_other",
            name: "Other",
            art: "anthropic-api",
            modelle: { normal: "m", schnell: "m" },
            schluessel: "anthropic-api-key-other",
          },
          {
            id: "v_gef",
            name: "Geführt",
            art: "anthropic-api",
            modelle: { normal: "m", schnell: "m" },
            schluessel: "anthropic-api-key",
          },
        ],
        tutoren: { gefuehrt: "v_gef" },
      },
      schluessel_da: { v_other: true, v_gef: false },
    });
    expect(hatKiZugang(falscheVerbindung)).toBe(false);

    const fallbackFrei = basisStand({
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "v_frei",
            name: "Frei",
            art: "anthropic-api",
            modelle: { normal: "m", schnell: "m" },
            schluessel: "anthropic-api-key",
          },
        ],
        tutoren: { frei: "v_frei" },
      },
      schluessel_da: { v_frei: true },
    });
    expect(hatKiZugang(fallbackFrei)).toBe(true);

    const kaputt = basisStand({
      kaputt: "JSON kaputt",
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "v_frei",
            name: "Frei",
            art: "anthropic-api",
            modelle: { normal: "m", schnell: "m" },
            schluessel: "anthropic-api-key",
          },
        ],
        tutoren: { frei: "v_frei" },
      },
      schluessel_da: { v_frei: true },
    });
    expect(hatKiZugang(kaputt)).toBe(false);
  });

  it("allows openai-abo independently of Claude abo_angemeldet and allows untested API keys after restart", () => {
    const openAiAbo = basisStand({
      abo_angemeldet: false,
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "v_chatgpt",
            name: "ChatGPT-Abo",
            art: "openai-abo",
            modelle: { normal: "gpt-5", schnell: "gpt-5" },
          },
        ],
        tutoren: { gefuehrt: "v_chatgpt" },
      },
    });
    expect(hatKiZugang(openAiAbo, true)).toBe(true);
    expect(hatKiZugang(openAiAbo, null)).toBe(true);
    expect(hatKiZugang(openAiAbo, false)).toBe(false);

    const ungetesteterKey = basisStand({
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "v_api",
            name: "Anthropic",
            art: "anthropic-api",
            modelle: { normal: "m", schnell: "m" },
            schluessel: "anthropic-api-key",
          },
        ],
        tutoren: { gefuehrt: "v_api" },
      },
      schluessel_da: {},
    });
    expect(hatKiZugang(ungetesteterKey)).toBe(true);

    const fehlenderKey = basisStand({
      ...ungetesteterKey,
      schluessel_da: { v_api: false },
    });
    expect(hatKiZugang(fehlenderKey)).toBe(false);
  });
});

describe("MuendlichStart", () => {
  it("defaults to typing, disables voice mode, and closes modal when clicking Zu Verbindungen", async () => {
    vi.mocked(pruefungApi.muendlichProtokolle).mockResolvedValue([]);
    const onVerbindungenOeffnen = vi.fn();

    await act(async () =>
      root.render(
        <MuendlichStart
          fachId="F1"
          fachTitel="Quantenmechanik"
          themen={["Tunneleffekt", "Wellenpaket"]}
          kiBereit={false}
          onGestartet={vi.fn()}
          onProtokollOeffnen={vi.fn()}
          onVerbindungenOeffnen={onVerbindungenOeffnen}
        />,
      ),
    );
    await act(async () => {});

    expect(
      wurzel
        .querySelector<HTMLButtonElement>('[data-testid="muendlich-modus-tippen"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-modus-stimme"]')?.disabled,
    ).toBe(true);

    const link = wurzel.querySelector<HTMLAnchorElement>('a[href="#einstellungen/verbindungen"]')!;
    await act(async () => link.click());
    expect(onVerbindungenOeffnen).toHaveBeenCalledTimes(1);
  });

  it("shows empty protocols state without a redundant microphone banner", async () => {
    vi.mocked(pruefungApi.muendlichProtokolle).mockResolvedValue([]);

    await act(async () =>
      root.render(
        <MuendlichStart
          fachId="F1"
          fachTitel="Quantenmechanik"
          themen={["Tunneleffekt", "Wellenpaket"]}
          kiBereit={false}
          onGestartet={vi.fn()}
          onProtokollOeffnen={vi.fn()}
        />,
      ),
    );
    await act(async () => {});

    expect(wurzel.textContent).toContain("Noch keine mündlichen Prüfungen");
    expect(wurzel.querySelector('[data-testid="muendlich-zu-tippen"]')).toBeNull();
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
      expect.objectContaining({
        sitzungId: "S1",
        konfig: expect.objectContaining({ fach: "F1", eingabe: "tippen" }),
      }),
    );
  });
});

describe("MuendlichSitzung", () => {
  it("logs every answered question exactly once across topics", async () => {
    vi.mocked(pruefungApi.muendlichKiZug)
      .mockResolvedValueOnce("Frage 1 zu Wellenpaket")
      .mockResolvedValueOnce("Nachfrage zu Wellenpaket")
      .mockResolvedValueOnce("Frage 2 zu Tunneleffekt")
      .mockResolvedValueOnce("Frage 3 zu Messung");
    const onBeenden = vi.fn();

    await act(async () =>
      root.render(
        <MuendlichSitzung
          sitzungId="S1"
          konfig={{
            fach: "F1",
            themen: ["Wellenpaket", "Tunneleffekt", "Messung"],
            dauer_min: 15,
            stil: "nachbohrend",
            eingabe: "tippen",
            mit_whiteboard: false,
            blindes_los: false,
          }}
          mikrofonDa={false}
          onBeenden={onBeenden}
        />,
      ),
    );
    await act(async () => {});

    const eingabe = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="muendlich-antwort"]')!;
    await act(async () => setValue(eingabe, "Antwort 1"));
    await act(async () =>
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-senden"]')!.click(),
    );
    await act(async () =>
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-naechstes-thema"]')!.click(),
    );
    await act(async () =>
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-naechstes-thema"]')!.click(),
    );
    await act(async () =>
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-beenden"]')!.click(),
    );

    const eintraege = vi.mocked(pruefungApi.muendlichFrageEintragen).mock.calls.map((c) => c[1]);
    expect(eintraege).toHaveLength(3);
    expect(eintraege.map((e) => e.nr)).toEqual([1, 2, 3]);
    expect(eintraege.map((e) => e.thema)).toEqual(["Wellenpaket", "Tunneleffekt", "Messung"]);
    expect(eintraege[0].nachfragen).toEqual(["Nachfrage zu Wellenpaket"]);
    expect(onBeenden).toHaveBeenCalledWith(
      expect.objectContaining({
        unbewertet: true,
        fragen: expect.arrayContaining([
          expect.objectContaining({ nr: 1, thema: "Wellenpaket", abgebrochen: false }),
          expect.objectContaining({ nr: 2, thema: "Tunneleffekt", abgebrochen: false }),
          expect.objectContaining({ nr: 3, thema: "Messung", abgebrochen: false }),
        ]),
      }),
    );
  });

  it("does not double-log a skipped question when the next AI call fails before ending", async () => {
    vi.mocked(pruefungApi.muendlichKiZug)
      .mockResolvedValueOnce("Erklär den Tunneleffekt.")
      .mockRejectedValueOnce(new Error("KI nicht erreichbar"));
    const onBeenden = vi.fn();
    const onVerbindungenOeffnen = vi.fn();

    await act(async () =>
      root.render(
        <MuendlichSitzung
          sitzungId="S1"
          konfig={{
            fach: "F1",
            themen: ["Tunneleffekt", "Wellenpaket"],
            dauer_min: 15,
            stil: "nachbohrend",
            eingabe: "stimme",
            mit_whiteboard: false,
            blindes_los: false,
          }}
          mikrofonDa={false}
          onBeenden={onBeenden}
          onVerbindungenOeffnen={onVerbindungenOeffnen}
        />,
      ),
    );
    await act(async () => {});

    expect(wurzel.textContent).toContain("Mikrofon ist aus");
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-wechsel-tippen"]')!.click();
    });

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-weiter-ohne"]')!.click();
    });

    const link = wurzel.querySelector<HTMLAnchorElement>('a[href="#einstellungen/verbindungen"]')!;
    await act(async () => link.click());
    expect(onVerbindungenOeffnen).toHaveBeenCalledTimes(1);

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-beenden"]')!.click();
    });

    expect(pruefungApi.muendlichFrageEintragen).toHaveBeenCalledTimes(1);
    expect(pruefungApi.muendlichFrageEintragen).toHaveBeenCalledWith(
      "S1",
      expect.objectContaining({ thema: "Tunneleffekt", abgebrochen: true }),
    );
    expect(onBeenden).toHaveBeenCalledWith(
      expect.objectContaining({
        fragen: [expect.objectContaining({ thema: "Tunneleffekt", abgebrochen: true })],
        haenger: ["Tunneleffekt"],
      }),
    );
  });

  it("hides the Verbindungen link for storage errors from muendlichFrageEintragen", async () => {
    vi.mocked(pruefungApi.muendlichKiZug)
      .mockResolvedValueOnce("Erklär den Tunneleffekt.")
      .mockResolvedValueOnce("Nächste Frage");
    vi.mocked(pruefungApi.muendlichFrageEintragen).mockRejectedValueOnce(new Error("Platte voll"));

    await act(async () =>
      root.render(
        <MuendlichSitzung
          sitzungId="S1"
          konfig={{
            fach: "F1",
            themen: ["Tunneleffekt", "Wellenpaket"],
            dauer_min: 15,
            stil: "nachbohrend",
            eingabe: "tippen",
            mit_whiteboard: false,
            blindes_los: false,
          }}
          mikrofonDa={false}
          onBeenden={vi.fn()}
        />,
      ),
    );
    await act(async () => {});

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-naechstes-thema"]')!.click();
    });

    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Platte voll");
    expect(wurzel.querySelector('a[href="#einstellungen/verbindungen"]')).toBeNull();
  });

  it("rolls back optimistic history entry and restores answer text on AI error for retry", async () => {
    vi.mocked(pruefungApi.muendlichKiZug)
      .mockResolvedValueOnce("Erklär den Tunneleffekt.")
      .mockRejectedValueOnce(new Error("Zeitüberschreitung"))
      .mockResolvedValueOnce("Warum fällt die Amplitude exponentiell ab?");

    await act(async () =>
      root.render(
        <MuendlichSitzung
          sitzungId="S1"
          konfig={{
            fach: "F1",
            themen: ["Tunneleffekt"],
            dauer_min: 15,
            stil: "nachbohrend",
            eingabe: "tippen",
            mit_whiteboard: false,
            blindes_los: false,
          }}
          mikrofonDa={false}
          onBeenden={vi.fn()}
        />,
      ),
    );
    await act(async () => {});

    const eingabe = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="muendlich-antwort"]')!;
    const senden = wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-senden"]')!;
    const antwortText = "Elektronen durchdringen eine Potentialbarriere.";
    await act(async () => setValue(eingabe, antwortText));
    await act(async () => senden.click());

    // Error shown, optimistic user message rolled back, answer restored for retry.
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Zeitüberschreitung");
    expect(wurzel.querySelectorAll(".muendlich-nachricht")).toHaveLength(1);
    expect(eingabe.value).toBe(antwortText);
    expect(senden.disabled).toBe(false);

    // Retry succeeds with restored text.
    await act(async () => senden.click());
    expect(wurzel.querySelectorAll(".muendlich-nachricht")).toHaveLength(3);
    expect(eingabe.value).toBe("");
    expect(wurzel.textContent).toContain("Warum fällt die Amplitude exponentiell ab?");
  });

  it("disables finish button while AI request is in flight and ignores late responses after unmount", async () => {
    let resolveStart!: (v: string) => void;
    let resolveAntwort!: (v: string) => void;
    vi.mocked(pruefungApi.muendlichKiZug)
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveStart = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveAntwort = resolve;
          }),
      );
    const onBeenden = vi.fn();

    await act(async () =>
      root.render(
        <MuendlichSitzung
          sitzungId="S1"
          konfig={{
            fach: "F1",
            themen: ["Tunneleffekt"],
            dauer_min: 15,
            stil: "nachbohrend",
            eingabe: "tippen",
            mit_whiteboard: false,
            blindes_los: false,
          }}
          mikrofonDa={false}
          onBeenden={onBeenden}
        />,
      ),
    );

    const beendenBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-beenden"]')!;
    expect(beendenBtn.disabled).toBe(true);

    await act(async () => {
      resolveStart("Erklär den Tunneleffekt.");
    });
    expect(beendenBtn.disabled).toBe(false);

    const eingabe = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="muendlich-antwort"]')!;
    await act(async () => setValue(eingabe, "Meine Antwort"));
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="muendlich-senden"]')!.click();
    });

    expect(beendenBtn.disabled).toBe(true);
    await act(async () => beendenBtn.click());
    expect(onBeenden).not.toHaveBeenCalled();

    // Unmount while in-flight, then settle late AI response without state updates.
    await act(async () => root.unmount());
    await act(async () => {
      resolveAntwort("Verspätete Nachfrage");
    });
    expect(onBeenden).not.toHaveBeenCalled();
  });
});

describe("MuendlichProtokollAnsicht", () => {
  it("shows ratings, provisional notice when unbewertet, allows adjusting stand and commits into brain log", async () => {
    const onGespeichert = vi.fn();
    await act(async () =>
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="S1"
          fachId="F1"
          dauerS={480}
          haenger={["Tunneleffekt"]}
          unbewertet
          startBewertungen={[
            { thema: "Wellenpaket", stand: "wacklig", grund: "Grundidee gut.", muster_antwort: null },
            { thema: "Tunneleffekt", stand: "nicht", grund: "Abgebrochen.", muster_antwort: "T ~ exp(-2 kappa a)." },
          ]}
          onGespeichert={onGespeichert}
          onZurueck={vi.fn()}
        />,
      ),
    );

    expect(wurzel.textContent).toContain("Noch nicht automatisch bewertet");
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

  it("shows empty state without filter bar when no ratings exist", async () => {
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
    expect(wurzel.querySelector('[data-testid="protokoll-filter"]')).toBeNull();
  });

  it("filters ratings by stand with live counts and aria-pressed state", async () => {
    await act(async () =>
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="S2"
          fachId="F1"
          dauerS={300}
          haenger={[]}
          startBewertungen={[
            { thema: "Wellenpaket", stand: "sitzt", grund: "Sicher erklärt.", muster_antwort: null },
            { thema: "Tunneleffekt", stand: "wacklig", grund: "Vorzeichen unklar.", muster_antwort: null },
            { thema: "Messung", stand: "nicht", grund: "Übersprungen.", muster_antwort: "Kollaps." },
          ]}
          onGespeichert={vi.fn()}
          onZurueck={vi.fn()}
        />,
      ),
    );

    const gruppe = wurzel.querySelector('[data-testid="protokoll-filter"]');
    expect(gruppe?.getAttribute("role")).toBe("group");

    const alleBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-filter-alle"]')!;
    const sitztBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-filter-sitzt"]')!;
    const wackligBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-filter-wacklig"]')!;
    const lueckeBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-filter-nicht"]')!;

    expect(alleBtn.getAttribute("aria-pressed")).toBe("true");
    expect(sitztBtn.getAttribute("aria-pressed")).toBe("false");
    expect(alleBtn.textContent).toContain("Alle");
    expect(alleBtn.textContent).toContain("3");
    expect(sitztBtn.textContent).toContain("1");
    expect(wackligBtn.textContent).toContain("1");
    expect(lueckeBtn.textContent).toContain("1");

    await act(async () => lueckeBtn.click());
    expect(lueckeBtn.getAttribute("aria-pressed")).toBe("true");
    expect(alleBtn.getAttribute("aria-pressed")).toBe("false");
    expect(wurzel.textContent).toContain("Messung");
    expect(wurzel.textContent).not.toContain("Wellenpaket");
    expect(wurzel.textContent).not.toContain("Tunneleffekt");

    await act(async () => wackligBtn.click());
    expect(wurzel.textContent).toContain("Tunneleffekt");
    expect(wurzel.textContent).not.toContain("Messung");

    await act(async () => sitztBtn.click());
    expect(wurzel.textContent).toContain("Wellenpaket");
    expect(wurzel.textContent).not.toContain("Tunneleffekt");

    await act(async () => alleBtn.click());
    expect(wurzel.textContent).toContain("Wellenpaket");
    expect(wurzel.textContent).toContain("Tunneleffekt");
    expect(wurzel.textContent).toContain("Messung");
  });

  it("keeps original indices consistent when changing stand under active filter and shows empty-filter reset", async () => {
    await act(async () =>
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="S3"
          fachId="F1"
          dauerS={420}
          haenger={[]}
          startBewertungen={[
            { thema: "Wellenpaket", stand: "sitzt", grund: "Klar.", muster_antwort: null },
            { thema: "Tunneleffekt", stand: "nicht", grund: "Fehlte.", muster_antwort: "T ~ exp(-2 kappa a)." },
            { thema: "Messung", stand: "wacklig", grund: "Teilweise.", muster_antwort: null },
          ]}
          onGespeichert={vi.fn()}
          onZurueck={vi.fn()}
        />,
      ),
    );

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-filter-nicht"]')!.click();
    });

    // Must address original index 1 (Tunneleffekt), not filtered index 0.
    expect(wurzel.querySelector('[data-testid="protokoll-stand-0"]')).toBeNull();
    const auswahl = wurzel.querySelector<HTMLSelectElement>('[data-testid="protokoll-stand-1"]')!;
    expect(auswahl).not.toBeNull();

    await act(async () => {
      auswahl.value = "sitzt";
      auswahl.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(wurzel.querySelector('[data-testid="protokoll-filter-sitzt"]')?.textContent).toContain("2");
    expect(wurzel.querySelector('[data-testid="protokoll-filter-nicht"]')?.textContent).toContain("0");
    expect(wurzel.querySelector('[data-testid="protokoll-filter-leer"]')?.textContent).toContain(
      "Keine Themen mit diesem Stand",
    );

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-filter-reset"]')!.click();
    });
    expect(
      wurzel.querySelector('[data-testid="protokoll-filter-alle"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(wurzel.textContent).toContain("Wellenpaket");
    expect(wurzel.textContent).toContain("Tunneleffekt");
    expect(wurzel.textContent).toContain("Messung");

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-speichern"]')!.click();
    });
    expect(pruefungApi.muendlichErgebnisEintragen).toHaveBeenCalledWith(
      "S3",
      "F1",
      420,
      [
        expect.objectContaining({ thema: "Wellenpaket", stand: "sitzt" }),
        expect.objectContaining({ thema: "Tunneleffekt", stand: "sitzt" }),
        expect.objectContaining({ thema: "Messung", stand: "wacklig" }),
      ],
      null,
    );
  });

  it("resets stand filter and state when switching to a different protocol session", async () => {
    await act(async () =>
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="S4"
          fachId="F1"
          dauerS={120}
          haenger={[]}
          startBewertungen={[
            { thema: "Alt-Thema", stand: "sitzt", grund: "Gut.", muster_antwort: null },
          ]}
          onGespeichert={vi.fn()}
          onZurueck={vi.fn()}
        />,
      ),
    );

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="protokoll-filter-nicht"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="protokoll-filter-leer"]')).not.toBeNull();

    await act(async () =>
      root.render(
        <MuendlichProtokollAnsicht
          sitzungId="S5"
          fachId="F1"
          dauerS={180}
          haenger={[]}
          startBewertungen={[
            { thema: "Neu-Thema", stand: "wacklig", grund: "Offen.", muster_antwort: null },
          ]}
          onGespeichert={vi.fn()}
          onZurueck={vi.fn()}
        />,
      ),
    );

    expect(
      wurzel.querySelector('[data-testid="protokoll-filter-alle"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(wurzel.textContent).toContain("Neu-Thema");
    expect(wurzel.textContent).not.toContain("Alt-Thema");
  });
});
