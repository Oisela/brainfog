// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GespeichertKopf, GespeichertRahmen } from "../einstellungen/gespeichert";
import { LektionModellwahl, Modellwahl, modellwahlApi, type FreiWahl } from "./frei/modellwahl.platz";
import { freiSteuerung } from "./frei/steuerung";
import {
  ModellAuswahl,
  gruppiereModelle,
  modelleAusVerbindungen,
  modellSchluessel,
} from "./ModellAuswahl";
import { TutorModelle } from "./TutorModelle";
import type { ArtWahl, Verbindungen, VerbindungenStand } from "./verbindungen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ARTEN: ArtWahl[] = [
  {
    art: "claude-abo",
    name: "Claude-Abo",
    modelle: [
      { id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark" },
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", hinweis: "Mittel" },
    ],
  },
  {
    art: "google-api",
    name: "Gemini (API-Schlüssel)",
    modelle: [
      { id: "gemini-4-argon", name: "Gemini 4 Argon (normal)", hinweis: "Stark" },
      { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash (schnell)", hinweis: "Schnell" },
    ],
  },
  {
    art: "openrouter",
    name: "OpenRouter (API-Schlüssel)",
    modelle: [
      { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Empfehlung" },
      { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", hinweis: "Nicht gewählt" },
    ],
  },
  { art: "elevenlabs", name: "ElevenLabs (Stimme)", modelle: [] },
];

const DATEN: Verbindungen = {
  schema: "verbindungen/1",
  tutoren: { frei: "abo", vorbereiten: "or1", gefuehrt: "g1" },
  verbindungen: [
    // API listed before Abo on purpose: grouping still puts Abo first consistently.
    {
      id: "g1",
      name: "Uni-Schlüssel",
      art: "google-api",
      modelle: { normal: "gemini-4-argon", schnell: "gemini-3.8-flash" },
      schluessel: "google-api-key-g1",
    },
    {
      id: "or1",
      name: "OpenRouter",
      art: "openrouter",
      modelle: {
        normal: "deepseek/deepseek-r1:free",
        schnell: "anthropic/claude-sonnet-4",
        auswahl: [
          "anthropic/claude-sonnet-4",
          "deepseek/deepseek-r1:free",
          "meta-llama/llama-3.3-70b-instruct",
        ],
      },
      schluessel: "openrouter-api-key-or1",
    },
    {
      id: "abo",
      name: "Claude-Abo",
      art: "claude-abo",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
    },
    {
      id: "stimme",
      name: "ElevenLabs",
      art: "elevenlabs",
      modelle: { normal: "", schnell: "" },
      schluessel: "elevenlabs-api-key-stimme",
    },
  ],
};

const STAND: VerbindungenStand = {
  daten: DATEN,
  arten: ARTEN,
  schluessel_da: { g1: true, or1: true },
  kaputt: null,
};

describe("ModellAuswahl (FB3037)", () => {
  let root: Root;
  let box: HTMLDivElement;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    vi.spyOn(freiSteuerung, "lade").mockResolvedValue();
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
  });

  it("builds and groups all brain models as Abo before API -> connection -> model, including custom OpenRouter models", () => {
    const modelle = modelleAusVerbindungen(STAND);
    // ElevenLabs voice-only connection is excluded; unselected OpenRouter preset stays excluded.
    expect(modelle.some((m) => m.verbindung === "stimme")).toBe(false);
    expect(modelle.some((m) => m.modell === "google/gemini-2.5-pro")).toBe(false);

    const gruppen = gruppiereModelle(modelle);
    expect(gruppen.map((g) => g.label)).toEqual([
      "Abo · Claude-Abo",
      "API · Uni-Schlüssel (Gemini)",
      "API · OpenRouter",
    ]);
    expect(gruppen[0].modelle.map((m) => m.modell)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    expect(gruppen[1].modelle.map((m) => m.modell)).toEqual(["gemini-4-argon", "gemini-3.8-flash"]);
    expect(gruppen[2].modelle.map((m) => m.modell)).toEqual([
      "anthropic/claude-sonnet-4",
      "deepseek/deepseek-r1:free",
      "meta-llama/llama-3.3-70b-instruct",
    ]);
  });

  it("renders identical grouped options in TutorModelle, Modellwahl, and LektionModellwahl and preserves selection", async () => {
    const modelle = modelleAusVerbindungen(STAND);
    const wahl: FreiWahl = {
      modelle,
      gewaehlt: modelle.find((m) => m.verbindung === "abo" && m.modell === "claude-sonnet-5-5") ?? null,
      vorbereiten: modelle.find((m) => m.verbindung === "or1" && m.modell === "deepseek/deepseek-r1:free") ?? null,
      gefuehrt: modelle.find((m) => m.verbindung === "g1" && m.modell === "gemini-4-argon") ?? null,
      aufwand: "medium",
      vorbereiten_aufwand: "high",
      aufwaende: ["low", "medium", "high"],
    };
    vi.spyOn(modellwahlApi, "lies").mockResolvedValue(wahl);
    const verbindungenApi = {
      lesen: async () => STAND,
      speichern: vi.fn(async () => {}),
    };

    await act(async () =>
      root.render(
        <GespeichertRahmen>
          <GespeichertKopf />
          <TutorModelle api={verbindungenApi} />
          <Modellwahl />
          <LektionModellwahl
            wert={{ verbindung: "or1", modell: "deepseek/deepseek-r1:free", aufwand: "high" }}
            onWahl={() => {}}
          />
        </GespeichertRahmen>,
      ),
    );

    const signatur = (sel: HTMLSelectElement) =>
      [...sel.querySelectorAll("optgroup")].map((g) => ({
        label: g.label,
        values: [...g.querySelectorAll("option")].map((o) => o.value),
        texts: [...g.querySelectorAll("option")].map((o) => o.text),
      }));

    const tutorGespraech = box.querySelector<HTMLSelectElement>('select[aria-label="Standard-Modell für Gespräch"]')!;
    const tutorLektion = box.querySelector<HTMLSelectElement>('select[aria-label="Standard-Modell für Lektion"]')!;
    const zuordnungGespraech = box.querySelector<HTMLSelectElement>('select[aria-label="Modell fürs Gespräch"]')!;
    const zuordnungVorb = box.querySelector<HTMLSelectElement>('select[aria-label="Modell für die Vorbereitung"]')!;
    const lektionDialog = box.querySelector<HTMLSelectElement>('select[aria-label="Modell für diese Lektion"]')!;

    const erwartet = signatur(tutorGespraech);
    expect(erwartet.map((g) => g.label)).toEqual([
      "Abo · Claude-Abo",
      "API · Uni-Schlüssel (Gemini)",
      "API · OpenRouter",
    ]);
    expect(signatur(tutorLektion)).toEqual(erwartet);
    expect(signatur(zuordnungGespraech)).toEqual(erwartet);
    expect(signatur(zuordnungVorb)).toEqual(erwartet);
    expect(signatur(lektionDialog)).toEqual(erwartet);

    // Existing selections stay preselected everywhere.
    expect(tutorGespraech.value).toBe("abo\nclaude-sonnet-5-5");
    expect(zuordnungGespraech.value).toBe("abo\nclaude-sonnet-5-5");
    expect(tutorLektion.value).toBe("or1\ndeepseek/deepseek-r1:free");
    expect(zuordnungVorb.value).toBe("or1\ndeepseek/deepseek-r1:free");
    expect(lektionDialog.value).toBe("or1\ndeepseek/deepseek-r1:free");
  });

  it("keeps legacy saved selections visible and fires onWahl with the chosen model", async () => {
    const legacyStand: VerbindungenStand = {
      ...STAND,
      daten: {
        ...DATEN,
        verbindungen: [
          {
            id: "api",
            name: "Anthropic",
            art: "anthropic-api",
            modelle: { normal: "claude-legacy-custom", schnell: "claude-legacy-custom" },
            schluessel: "anthropic-api-key",
          },
        ],
        tutoren: { frei: "api", vorbereiten: "api" },
      },
      arten: [
        {
          art: "anthropic-api",
          name: "API-Schlüssel",
          modelle: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark" }],
        },
      ],
    };
    const modelle = modelleAusVerbindungen(legacyStand);
    const onWahl = vi.fn();
    await act(async () =>
      root.render(
        <ModellAuswahl
          ariaLabel="Testmodell"
          modelle={modelle}
          wert={modellSchluessel({ verbindung: "api", modell: "claude-legacy-custom" })}
          onWahl={onWahl}
        />,
      ),
    );
    const sel = box.querySelector<HTMLSelectElement>('select[aria-label="Testmodell"]')!;
    expect(sel.value).toBe("api\nclaude-legacy-custom");

    await act(async () => {
      sel.value = "api\nclaude-opus-5-5";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onWahl).toHaveBeenCalledWith(expect.objectContaining({ verbindung: "api", modell: "claude-opus-5-5" }));
  });
});
