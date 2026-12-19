import type { ArtWahl, Verbindung } from "./verbindungen";

export const EMPFOHLEN_ABZEICHEN = "Empfohlen · für Brainfog optimiert";

/** Data-driven fast + on-demand thinker pair with short model-specific guardrails. */
export interface EmpfohlenProfil {
  id: string;
  arten: readonly string[];
  name: string;
  /** Fast working model (`modelle.schnell`) for conversation and tool dispatch. */
  schnell: string;
  /** Strong thinker model (`modelle.normal`) for on-demand `denker_fragen` and lesson prep. */
  normal: string;
  hinweis: string;
  leitplanken: readonly string[];
}

export const EMPFOHLENE_PROFILE: readonly EmpfohlenProfil[] = [
  {
    id: "google-helium-neon",
    arten: ["google-api"],
    name: "Gemini Helium + Neon Denker",
    schnell: "gemini-helium",
    normal: "gemini-4-neon",
    hinweis: "Schnelles Arbeitsmodell für Alltag und Werkzeuge, Neon (hoch) auf Abruf bei heiklen Herleitungen.",
    leitplanken: [
      "Keine doppelte Zusammenfassung nach Werkzeugaufrufen.",
      "denker_fragen höchstens einmal pro Zug, nur bei schweren Herleitungen oder Prüfungen.",
    ],
  },
  {
    id: "anthropic-sonnet-opus",
    arten: ["anthropic-api", "claude-abo"],
    name: "Claude Sonnet + Opus Denker",
    schnell: "claude-sonnet-5-5",
    normal: "claude-opus-5-5",
    hinweis: "Schnelles Arbeitsmodell für Gespräch und Werkzeuge, Opus (hoch) auf Abruf bei schweren Herleitungen.",
    leitplanken: [
      "Keine doppelte Zusammenfassung nach Werkzeugaufrufen.",
      "denker_fragen höchstens einmal pro Zug, nur bei schweren Herleitungen oder Prüfungen.",
    ],
  },
];

function artHatPaar(art: ArtWahl, profil: EmpfohlenProfil): boolean {
  const ids = new Set(art.modelle.map((m) => m.id));
  return ids.has(profil.schnell) && ids.has(profil.normal);
}

/** Returns the profile matching `v`'s kind and exact fast/thinker model pair, if any. */
export function passendesProfil(v: Pick<Verbindung, "art" | "modelle">): EmpfohlenProfil | undefined {
  return EMPFOHLENE_PROFILE.find(
    (p) => p.arten.includes(v.art) && v.modelle.schnell === p.schnell && v.modelle.normal === p.normal,
  );
}

/** Returns the recommended profile supported by `art` in this build, if both models exist. */
export function profilFuerArt(art: ArtWahl): EmpfohlenProfil | undefined {
  return EMPFOHLENE_PROFILE.find((p) => p.arten.includes(art.art) && artHatPaar(art, p));
}

/** Returns honest display text for `art`; `claude-abo` runs without on-demand `denker_fragen`. */
export function profilTextFuerArt(
  profil: EmpfohlenProfil,
  art: string,
): { name: string; hinweis: string; leitplanken: readonly string[] } {
  if (art !== "claude-abo") {
    return { name: profil.name, hinweis: profil.hinweis, leitplanken: profil.leitplanken };
  }
  return {
    name: profil.name.replace(/ Denker$/, ""),
    hinweis:
      "Schnelles Arbeitsmodell für Gespräch und Werkzeuge, Opus für die Vorbereitung (im Claude-Abo ohne Zweitmodell-Abruf im Gespräch).",
    leitplanken: profil.leitplanken.filter((l) => !l.includes("denker_fragen")),
  };
}

/** Applies a profile's model pair while keeping unknown fields on `v` and `v.modelle`. */
export function profilAnwenden(v: Verbindung, profil: EmpfohlenProfil): Verbindung {
  return { ...v, modelle: { ...v.modelle, schnell: profil.schnell, normal: profil.normal } };
}

export type ProfilZiel =
  | { kind: "aktiv"; verbindung: Verbindung }
  | { kind: "uebernehmen"; verbindung: Verbindung }
  | { kind: "neu"; art: ArtWahl };

/** Picks whether a profile is already active, can be applied to an existing connection, or needs a new one. */
export function profilZiel(
  profil: EmpfohlenProfil,
  arten: readonly ArtWahl[],
  verbindungen: readonly Verbindung[],
  freiId: string | undefined,
): ProfilZiel | null {
  const verfuegbar = arten.filter((a) => profil.arten.includes(a.art) && artHatPaar(a, profil));
  if (verfuegbar.length === 0) return null;
  const artSet = new Set(verfuegbar.map((a) => a.art));
  const passt = (v: Verbindung) =>
    artSet.has(v.art) && v.modelle.schnell === profil.schnell && v.modelle.normal === profil.normal;
  const passend = verbindungen.find((v) => v.id === freiId && passt(v)) ?? verbindungen.find(passt);
  if (passend) return { kind: "aktiv", verbindung: passend };
  const bestehend =
    verbindungen.find((v) => v.id === freiId && artSet.has(v.art)) ??
    verbindungen.find((v) => artSet.has(v.art));
  if (bestehend) return { kind: "uebernehmen", verbindung: bestehend };
  return { kind: "neu", art: verfuegbar[0] };
}
