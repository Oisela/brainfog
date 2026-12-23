import { Channel, invoke } from "@tauri-apps/api/core";
import type { DateiVault } from "../../../typen/DateiVault";
import type { Eingerichtet } from "../../../typen/Eingerichtet";
import type { Einlesen } from "../../../typen/Einlesen";
import type { VerbindungenStand } from "../tutor/verbindungen";

export type { DateiVault, Eingerichtet };

/** Commands of `app/src-tauri/src/dateien.rs`; rules live in `lern_core::dateien`. */
export const dateienApi = {
  vaults: () => invoke<DateiVault[]>("dateien_vaults"),
  einrichten: (pfad: string) => invoke<Eingerichtet>("dateien_einrichten", { pfad }),
  entfernen: (vault: string) => invoke<void>("dateien_entfernen", { vault }),
  ordner: (vault: string) => invoke<string[]>("dateien_ordner", { vault }),
  cortex: (vault: string, ordner: string) =>
    invoke<void>("dateien_schalter_setzen", { vault, ordner, schalter: "cortex", an: true }),
  einlesen: (vault: string, stand?: (fertig: number, gesamt: number) => void) => {
    const kanal = new Channel<{ fertig: number; gesamt: number }>();
    if (stand) kanal.onmessage = (m) => stand(m.fertig, m.gesamt);
    return invoke<Einlesen>("dateien_einlesen", { vault, kanal });
  },
};

/** Set while "Claude verbinden" was skipped; the hint at the top stays until a connection is ready. */
export const CLAUDE_OFFEN_KEY = "lern.claudeOffen";

/** Set from the settings to run the first start once more although vaults are set up; finishing it clears it. */
export const ONBOARDING_NEU_KEY = "lern.onboardingNeu";

/**
 * A connection the tutor can use now: this build knows its kind, and its key (if it needs one) is there,
 * or `claude` is signed in for the subscription.
 */
export function claudeBereit(stand: VerbindungenStand, art?: string): boolean {
  return (
    !stand.kaputt &&
    stand.daten.verbindungen.some(
      (v) =>
        (!art || v.art === art) &&
        (v.art !== "claude-abo" || stand.abo_angemeldet === true) &&
        stand.arten.some((a) => a.art === v.art) &&
        (!v.schluessel || stand.schluessel_da[v.id] === true),
    )
  );
}

/** Second device: every folder chosen was already set up elsewhere, so its Cortex choice exists. */
export function nurClaude(gewaehlt: Eingerichtet[]): boolean {
  return gewaehlt.length > 0 && gewaehlt.every((e) => e.schon_bekannt);
}

/** Files read of files listed so far, over all vaults; a vault not listed yet does not count. */
export interface EinleseStand {
  fertig: number;
  gesamt: number;
  laeuft: boolean;
  fehler: string[];
}

/** Reads the vaults in one after the other; a failing one is reported and the rest still runs. */
export async function liesAlleEin(
  ids: string[],
  einlesen: (id: string, stand: (fertig: number, gesamt: number) => void) => Promise<unknown>,
  melde: (s: EinleseStand) => void,
): Promise<void> {
  const fertig = ids.map(() => 0);
  const gesamt = ids.map(() => 0);
  const fehler: string[] = [];
  const summe = (z: number[]) => z.reduce((a, b) => a + b, 0);
  const sende = (laeuft: boolean) =>
    melde({ fertig: summe(fertig), gesamt: summe(gesamt), laeuft, fehler: [...fehler] });
  sende(true);
  for (const [i, id] of ids.entries()) {
    try {
      await einlesen(id, (f, g) => {
        fertig[i] = f;
        gesamt[i] = g;
        sende(true);
      });
    } catch (e) {
      fehler.push(String(e));
    }
  }
  sende(false);
}
