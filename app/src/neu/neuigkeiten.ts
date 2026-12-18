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
// optional `medien` points to a relative preview image/GIF inside the app asset folder.
// The ticks are stored by `id` in the vault (docs/format/neuigkeiten.md): never change or reuse
// one, or an entry comes back or stays hidden. Titles and sentences may be corrected freely.

import daten from "./neuigkeiten.json";

export type NeuigkeitArt = "feature" | "bug";

export interface Neuigkeit {
  id: string;
  titel: string;
  satz: string;
  ziel?: string;
  probier?: string;
  art?: NeuigkeitArt;
  medien?: string;
}

export const NEUIGKEITEN: Readonly<Record<string, readonly Neuigkeit[]>> = daten;
