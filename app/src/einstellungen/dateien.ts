import { invoke } from "@tauri-apps/api/core";
import type { EinordnenVorschlag } from "../../../typen/EinordnenVorschlag";
import type { OrdnerSchalter } from "../../../typen/OrdnerSchalter";
import type { Schalter } from "../../../typen/Schalter";
import { dateienApi } from "../ansichten/ersterStartLogik";
import { explorerApi } from "../explorer/api";
import { leseAppSprache, type AppSprache } from "./appSprache";

export type { EinordnenVorschlag, OrdnerSchalter, Schalter };

/** What `dateien_einordnen_vorschlagen` brings: proposals of Claude, not yet filed. */
export interface Eingeordnet {
  vorschlaege: EinordnenVorschlag[];
  /** Files of the folder left for the next turn. */
  mehr: number;
  kosten_usd: number;
  warnungen: string[];
}

/** Commands of Settings › Dateien (`app/src-tauri/src/dateien.rs`); rules live in `lern_core::dateien`. */
export const einstellungenDateienApi = {
  vaults: dateienApi.vaults,
  einrichten: dateienApi.einrichten,
  entfernen: dateienApi.entfernen,
  einlesen: dateienApi.einlesen,
  baum: explorerApi.baum,
  schalter: (vault: string, ordner: string) => invoke<OrdnerSchalter>("dateien_schalter", { vault, ordner }),
  schalterSetzen: (vault: string, ordner: string, schalter: Schalter, an: boolean) =>
    invoke<void>("dateien_schalter_setzen", { vault, ordner, schalter, an }),
  einordnenVorschlagen: (vault: string, ordner: string) =>
    invoke<Eingeordnet>("dateien_einordnen_vorschlagen", { vault, ordner }),
  einordnenBestaetigen: (vault: string, datei: string, art: string, herkunft: string | null, geaendert: boolean) =>
    invoke<void>("dateien_einordnen_bestaetigen", { vault, datei, art, herkunft, geaendert }),
  driveBefehl: () => invoke<string[]>("dateien_drive_befehl"),
  driveBefehlSetzen: (befehl: string[]) => invoke<void>("dateien_drive_befehl_setzen", { befehl }),
};

export type EinstellungenDateienApi = typeof einstellungenDateienApi;

/** The four switches as the page shows them; `cortex` only for top-level folders. */
export const SCHALTER: readonly { schalter: Schalter; titel: string; text: string }[] = [
  { schalter: "cortex", titel: "Ist ein Cortex", text: "Aus: bleibt sichtbar, wird aber nicht gelernt. An legt Whiteboards, Applets und Lektionen an." },
  { schalter: "lesen", titel: "Tutor darf hier lesen", text: "Aus: Der Tutor sieht diese Dateien nicht." },
  { schalter: "ablegen", titel: "Tutor darf hier ablegen", text: "Notizen, Whiteboards und Applets hier speichern." },
  { schalter: "verschieben", titel: "Verschieben erlaubt", text: "Verschiebt Dateien nur auf deinen Klick." },
];

const SCHALTER_EN: readonly { schalter: Schalter; titel: string; text: string }[] = [
  { schalter: "cortex", titel: "Is a Cortex", text: "Off: stays visible, but is not studied. On creates whiteboards, applets, and lessons." },
  { schalter: "lesen", titel: "Tutor may read here", text: "Off: the tutor does not see these files." },
  { schalter: "ablegen", titel: "Tutor may save here", text: "Save notes, whiteboards, and applets here." },
  { schalter: "verschieben", titel: "Allow moving files", text: "Only moves files when you click to confirm." },
];

export function schalterFuer(
  sprache: AppSprache = leseAppSprache(),
): readonly { schalter: Schalter; titel: string; text: string }[] {
  return sprache === "en" ? SCHALTER_EN : SCHALTER;
}
