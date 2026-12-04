import { invoke } from "@tauri-apps/api/core";

// The shell commands of the news line. Every change answers with the new state, so the view and
// the settings never compute anything themselves.
import type { NachrichtenMeldung } from "../../../typen/NachrichtenMeldung";
import type { NachrichtenQuelle } from "../../../typen/NachrichtenQuelle";
import type { NachrichtenStand } from "../../../typen/NachrichtenStand";
import type { NachrichtenThema } from "../../../typen/NachrichtenThema";

export type { NachrichtenMeldung, NachrichtenQuelle, NachrichtenStand, NachrichtenThema };

/** The last known state from local files, without the network. */
export function nachrichtenStand(): Promise<NachrichtenStand> {
  return invoke<NachrichtenStand>("nachrichten_stand");
}

/** Fetches what is due. While the news are off nothing is, so no request goes out. */
export function nachrichtenAktualisieren(): Promise<NachrichtenStand> {
  return invoke<NachrichtenStand>("nachrichten_aktualisieren");
}

/** The learner's yes or no. */
export function nachrichtenAnSetzen(an: boolean): Promise<NachrichtenStand> {
  return invoke<NachrichtenStand>("nachrichten_an_setzen", { an });
}

/** Takes the offer away for good; the news stay off. */
export function nachrichtenAngebotWeg(): Promise<NachrichtenStand> {
  return invoke<NachrichtenStand>("nachrichten_angebot_weg");
}

export function nachrichtenThemaSetzen(thema: string, an: boolean): Promise<NachrichtenStand> {
  return invoke<NachrichtenStand>("nachrichten_thema_setzen", { thema, an });
}

export function nachrichtenQuelleHinzufuegen(name: string, adresse: string, thema: string): Promise<NachrichtenStand> {
  return invoke<NachrichtenStand>("nachrichten_quelle_hinzufuegen", { name, adresse, thema });
}

export function nachrichtenQuelleEntfernen(adresse: string): Promise<NachrichtenStand> {
  return invoke<NachrichtenStand>("nachrichten_quelle_entfernen", { adresse });
}

/** Opens a line in the default browser. The shell only accepts addresses from the feeds. */
export function nachrichtOeffnen(link: string): Promise<void> {
  return invoke<void>("nachricht_oeffnen", { link });
}
