import { useSyncExternalStore } from "react";
import { emit } from "@tauri-apps/api/event";
import { arbeitsort } from "../arbeitsort/arbeitsort";

/** `laeuft`: the app should quit any moment. `haengt`: it did not, the user has to act. */
export type NeustartStand = "laeuft" | "haengt" | null;

/** Quitting is a matter of seconds; a window still here after this will not go by itself. */
export const NEUSTART_FRIST_MS = 15_000;

// Module level: every update button and the hint show the same restart, across view changes.
let stand: NeustartStand = null;
let frist: ReturnType<typeof setTimeout> | undefined;
const hoerer = new Set<() => void>();

function setze(neu: NeustartStand) {
  clearTimeout(frist);
  stand = neu;
  for (const h of hoerer) h();
}

/** The new version is installed and the shell restarts the app. */
export function neustartErwarten() {
  setze("laeuft");
  frist = setTimeout(() => setze("haengt"), NEUSTART_FRIST_MS);
}

/** Asks the shell to restart into the installed version (`NEUSTART_EREIGNIS` in update.rs). */
export async function neuStarten(): Promise<void> {
  arbeitsort.sofortSpeichern();
  neustartErwarten();
  try {
    await emit("update-neustart");
  } catch {
    setze("haengt");
  }
}

export function useNeustart(): NeustartStand {
  return useSyncExternalStore(
    (h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    },
    () => stand,
  );
}

/** Test helper. */
export function resetNeustart() {
  setze(null);
}
