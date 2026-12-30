// "Was ist neu": what each release brings, kept in `neuigkeiten.json` beside this file so the
// app and `lern_core::neuigkeiten` (bridge tool `neuerungen`) read the exact same entries.
//
// Key: the app version (app/package.json) of the release that first contains the entries.
// Einstellungen › Über lists every entry the running version contains, newest first, until the
// learner ticks it off; a new release adds its entries on top of what is still open.
//
// Per entry: a stable `id`, a short title, one friendly sentence in Du-Form, and optionally where
// "Zeigen" leads: a view (`dateien`, `ablage`, `heute`, `faecher`, `lernen`, `wiederholen`, `eingang`, `tutor`, `notizen`, `gehirn`, `bau`, `einstellungen`),
// a settings page as `einstellungen/<seite>` (darstellung, lernen, daten, dateien, sprache, verbindungen, tutor, mcp, ueber)
// or a Bau page as `bau/<seite>` (stand, neuerungen, ideen, feedback, einblick, features), and
// optionally `probier`: one sentence what to try, shown in Bau › Neuerungen and the update popup.
// Optional `art` ("feature" | "bug", defaults to "feature") separates highlights from bug fixes;
// optional `kurz` supplies a short tab teaser in the 2-column showcase;
// optional `grafik` picks a built-in themed SVG preview;
// optional `medien` points to a relative preview image/GIF inside the app asset folder.
// The ticks are stored by `id` in the vault (docs/format/neuigkeiten.md): never change or reuse
// one, or an entry comes back or stays hidden. Titles and sentences may be corrected freely.

import type { AppSprache } from "../einstellungen/appSprache";
import daten from "./neuigkeiten.json";

export type NeuigkeitArt = "feature" | "bug";

export const NEUIGKEIT_GRAFIKEN = ["stift", "whiteboard", "gehirn", "wiederholen", "dokument", "allgemein"] as const;
export type NeuigkeitGrafik = (typeof NEUIGKEIT_GRAFIKEN)[number];

export interface Neuigkeit {
  id: string;
  titel: string;
  satz: string;
  kurz?: string;
  ziel?: string;
  probier?: string;
  titel_en?: string;
  satz_en?: string;
  kurz_en?: string;
  probier_en?: string;
  art?: NeuigkeitArt;
  grafik?: NeuigkeitGrafik;
  medien?: string;
}

/** Resolves localized release-note fields with automatic German fallback when EN fields are absent. */
export function neuigkeitText(
  n: Pick<Neuigkeit, "titel" | "satz" | "kurz" | "probier" | "titel_en" | "satz_en" | "kurz_en" | "probier_en">,
  sprache: AppSprache,
): { titel: string; satz: string; kurz?: string; probier?: string } {
  if (sprache !== "en") {
    return { titel: n.titel, satz: n.satz, kurz: n.kurz, probier: n.probier };
  }
  return {
    titel: n.titel_en || n.titel,
    satz: n.satz_en || n.satz,
    kurz: n.kurz_en || n.kurz,
    probier: n.probier_en || n.probier,
  };
}

export const NEUIGKEITEN: Readonly<Record<string, readonly Neuigkeit[]>> = daten as Readonly<
  Record<string, readonly Neuigkeit[]>
>;
