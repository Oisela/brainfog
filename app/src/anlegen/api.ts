import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { hilfsmittelSetzen, pruefungsdatumSetzen, prueferSetzen } from "../api";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
import type { DateiAufgenommen } from "../../../typen/DateiAufgenommen";
import type { DateiRolle } from "../../../typen/DateiRolle";
import type { FachBestand } from "../../../typen/FachBestand";
import type { Abdeckung } from "../../../typen/Abdeckung";

export type { Abdeckung, DateiAufgenommen, DateiRolle, FachBestand };

/** What the learning paths of a subject cover of its script and past exams. */
export function abdeckung(fachId: string): Promise<Abdeckung> {
  return invoke<Abdeckung>("fach_abdeckung", { fachId });
}

/** What setting up a subject needs from the core; tests pass their own. */
export interface AnlegenApi {
  /** `pruefung`: this is an exam, even if no question gets an answer. */
  fachAnlegen(titel: string, pruefung: boolean): Promise<string>;
  /** Only an empty subject can be taken back. */
  fachZuruecknehmen(fach: string): Promise<void>;
  /** An empty value removes the line. */
  terminSetzen(fach: string, datum: string): Promise<void>;
  prueferSetzen(fach: string, name: string): Promise<void>;
  hilfsmittelSetzen(fach: string, modus: string | null, text: string | null): Promise<void>;
  lernbeginnSetzen(fach: string, datum: string): Promise<void>;
  /** The paths chosen in the dialog; empty when it was closed. */
  dateienWaehlen(): Promise<string[]>;
  dateiAufnehmen(fach: string, rolle: DateiRolle, pfad: string): Promise<DateiAufgenommen>;
  dateiZuruecknehmen(quelle: string, kopie: boolean): Promise<void>;
  bestand(fach: string, pruefung: boolean): Promise<FachBestand>;
}

async function dateienWaehlen(): Promise<string[]> {
  const wahl = await open({
    multiple: true,
    title: uebersetze(leseAppSprache(), "PDFs wählen", "Choose PDFs"),
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  return wahl ?? [];
}

export const tauriAnlegenApi: AnlegenApi = {
  fachAnlegen: (titel, pruefung) => invoke<string>("fach_anlegen", { titel, pruefung }),
  fachZuruecknehmen: (fachId) => invoke<void>("fach_zuruecknehmen", { fachId }),
  terminSetzen: pruefungsdatumSetzen,
  prueferSetzen,
  hilfsmittelSetzen,
  lernbeginnSetzen: (fachId, datum) => invoke<void>("lernbeginn_setzen", { fachId, datum }),
  dateienWaehlen,
  dateiAufnehmen: (fachId, rolle, pfad) => invoke<DateiAufgenommen>("datei_aufnehmen", { fachId, rolle, pfad }),
  dateiZuruecknehmen: (quelle, kopie) => invoke<void>("datei_zuruecknehmen", { quelle, kopie }),
  bestand: (fachId, pruefung) => invoke<FachBestand>("fach_bestand", { fachId, pruefung }),
};
