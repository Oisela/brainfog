import { invoke } from "@tauri-apps/api/core";
import type { AlteAufgabe } from "../../../typen/AlteAufgabe";
import type { Empfehlung } from "../../../typen/Empfehlung";
import type { FehlerMuster } from "../../../typen/FehlerMuster";
import type { Schwaeche } from "../../../typen/Schwaeche";
import type { SteuerKnoten } from "../../../typen/SteuerKnoten";
import type { SteuerLage } from "../../../typen/SteuerLage";
import type { SteuerZiel } from "../../../typen/SteuerZiel";
import type { Stunde } from "../../../typen/Stunde";
import type { Uebung } from "../../../typen/Uebung";
import type { Weg } from "../../../typen/Weg";

export type { AlteAufgabe, Empfehlung, FehlerMuster, Schwaeche, SteuerKnoten, SteuerLage, SteuerZiel, Stunde, Uebung, Weg };

/** Where it stumbles and what comes next, for one subject or for everything. */
export function steuerungLage(fach: string | null): Promise<SteuerLage> {
  return invoke<SteuerLage>("steuerung_lage", { fach });
}

/** Old tasks that come again for due topics, one per topic, without chapter names (0.8.5). */
export function uebungenWiederholen(fach: string | null = null): Promise<AlteAufgabe[]> {
  return invoke<AlteAufgabe[]>("uebungen_wiederholen", { fach });
}

/** The same for one mock exam: only what its parts found. */
export function steuerungProbe(probe: string): Promise<SteuerLage> {
  return invoke<SteuerLage>("steuerung_probe", { probe });
}

/** The start of a lesson (`stunde::start`): where to go on, what is next and the ways to it. */
export function stundeStart(fach: string | null): Promise<Stunde> {
  return invoke<Stunde>("stunde_start", { fach });
}
