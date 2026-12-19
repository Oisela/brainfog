import { describe, expect, it } from "vitest";
import {
  EMPFOHLEN_ABZEICHEN,
  EMPFOHLENE_PROFILE,
  passendesProfil,
  profilAnwenden,
  profilFuerArt,
  profilTextFuerArt,
  profilZiel,
} from "./empfohleneProfile";
import type { ArtWahl, Verbindung } from "./verbindungen";

const GOOGLE_ART: ArtWahl = {
  art: "google-api",
  name: "Gemini (API-Schlüssel)",
  modelle: [
    { id: "gemini-helium", name: "Gemini Helium", hinweis: "Schnell" },
    { id: "gemini-4-neon", name: "Gemini 4 Neon", hinweis: "Stark" },
  ],
};

const ANTHROPIC_ART: ArtWahl = {
  art: "anthropic-api",
  name: "API-Schlüssel",
  modelle: [
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark" },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", hinweis: "Mittel" },
  ],
};

const CLAUDE_ABO_ART: ArtWahl = {
  art: "claude-abo",
  name: "Claude-Abo",
  modelle: ANTHROPIC_ART.modelle,
};

describe("empfohleneProfile", () => {
  it("defines Google (Helium + Neon) and Anthropic (Sonnet + Opus) pairs with guardrails", () => {
    expect(EMPFOHLEN_ABZEICHEN).toBe("Empfohlen · für Brainfog optimiert");
    const google = EMPFOHLENE_PROFILE.find((p) => p.arten.includes("google-api"));
    expect(google).toMatchObject({ schnell: "gemini-helium", normal: "gemini-4-neon" });
    expect(google?.leitplanken.some((l) => /doppel/i.test(l))).toBe(true);

    const anthropic = EMPFOHLENE_PROFILE.find((p) => p.arten.includes("anthropic-api"));
    expect(anthropic).toMatchObject({ schnell: "claude-sonnet-5-5", normal: "claude-opus-5-5" });
    expect(anthropic?.leitplanken.some((l) => /doppel/i.test(l))).toBe(true);
  });

  it("matches only connections with the exact recommended fast/thinker pair", () => {
    const passend: Verbindung = {
      id: "g1",
      name: "Gemini",
      art: "google-api",
      modelle: { schnell: "gemini-helium", normal: "gemini-4-neon" },
    };
    const anders: Verbindung = {
      id: "g2",
      name: "Gemini alt",
      art: "google-api",
      modelle: { schnell: "gemini-3.8-flash", normal: "gemini-4-argon" },
    };
    expect(passendesProfil(passend)?.id).toBe("google-helium-neon");
    expect(passendesProfil(anders)).toBeUndefined();
  });

  it("returns a profile for an art only when both models are available in this build", () => {
    expect(profilFuerArt(GOOGLE_ART)?.id).toBe("google-helium-neon");
    expect(
      profilFuerArt({
        ...GOOGLE_ART,
        modelle: [{ id: "gemini-helium", name: "Gemini Helium", hinweis: "" }],
      }),
    ).toBeUndefined();
    expect(profilFuerArt({ art: "elevenlabs", name: "ElevenLabs", modelle: [] })).toBeUndefined();
  });

  it("applies a profile without dropping unknown fields on the connection or models", () => {
    const v: Verbindung = {
      id: "v1",
      name: "Mein Gemini",
      art: "google-api",
      modelle: { normal: "gemini-4-argon", schnell: "gemini-3.8-flash", spaeter: "bleibt" },
      schluessel: "google-api-key-v1",
      extra: 42,
    };
    const profil = profilFuerArt(GOOGLE_ART)!;
    const neu = profilAnwenden(v, profil);
    expect(neu).toEqual({
      ...v,
      modelle: { normal: "gemini-4-neon", schnell: "gemini-helium", spaeter: "bleibt" },
    });
  });

  it("picks active, preferred existing, or new target cleanly across shared provider kinds", () => {
    const profil = profilFuerArt(ANTHROPIC_ART)!;
    const apiAlt: Verbindung = {
      id: "api",
      name: "API",
      art: "anthropic-api",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-haiku-5-5" },
    };
    const aboPassend: Verbindung = {
      id: "abo",
      name: "Abo",
      art: "claude-abo",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
    };
    expect(profilZiel(profil, [ANTHROPIC_ART, CLAUDE_ABO_ART], [apiAlt, aboPassend], "api")).toEqual({
      kind: "aktiv",
      verbindung: aboPassend,
    });
    const aboAlt: Verbindung = { ...aboPassend, modelle: { normal: "claude-opus-5-5", schnell: "claude-haiku-5-5" } };
    expect(profilZiel(profil, [ANTHROPIC_ART, CLAUDE_ABO_ART], [apiAlt, aboAlt], "abo")).toEqual({
      kind: "uebernehmen",
      verbindung: aboAlt,
    });
    expect(profilZiel(profil, [ANTHROPIC_ART, CLAUDE_ABO_ART], [], undefined)).toEqual({
      kind: "neu",
      art: ANTHROPIC_ART,
    });
    expect(profilZiel(profil, [], [], undefined)).toBeNull();
  });

  it("prefers the active free-tutor connection when multiple connections match the profile", () => {
    const profil = profilFuerArt(ANTHROPIC_ART)!;
    const apiPassend: Verbindung = {
      id: "api",
      name: "API-Schlüssel",
      art: "anthropic-api",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
    };
    const aboPassend: Verbindung = {
      id: "abo",
      name: "Claude-Abo",
      art: "claude-abo",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
    };
    expect(profilZiel(profil, [ANTHROPIC_ART, CLAUDE_ABO_ART], [apiPassend, aboPassend], "abo")).toEqual({
      kind: "aktiv",
      verbindung: aboPassend,
    });
    expect(profilZiel(profil, [ANTHROPIC_ART, CLAUDE_ABO_ART], [apiPassend, aboPassend], "api")).toEqual({
      kind: "aktiv",
      verbindung: apiPassend,
    });
    expect(profilZiel(profil, [ANTHROPIC_ART, CLAUDE_ABO_ART], [apiPassend, aboPassend], undefined)).toEqual({
      kind: "aktiv",
      verbindung: apiPassend,
    });
  });

  it("drops denker_fragen and on-demand wording for claude-abo while keeping it for anthropic-api (0.8.51, AT2509)", () => {
    const profil = profilFuerArt(ANTHROPIC_ART)!;
    const abo = profilTextFuerArt(profil, "claude-abo");
    expect(abo.name).toBe("Claude Sonnet + Opus");
    expect(abo.hinweis).not.toMatch(/denker_fragen|auf Abruf/i);
    expect(abo.leitplanken.join(" ")).not.toMatch(/denker_fragen|auf Abruf/i);
    expect(abo.leitplanken.some((l) => /doppel/i.test(l))).toBe(true);

    const api = profilTextFuerArt(profil, "anthropic-api");
    expect(api.name).toBe("Claude Sonnet + Opus Denker");
    expect(api.hinweis).toContain("auf Abruf");
    expect(api.leitplanken.some((l) => l.includes("denker_fragen"))).toBe(true);
  });
});
