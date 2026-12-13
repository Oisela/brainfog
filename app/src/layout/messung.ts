import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * Times of the page itself, into the app log of this device (TE4, `.lern/app.log`, never synced):
 * from the start of the program to the first view on screen, and per change of view until it is
 * drawn. They answer "where does the start and the jank go" without a console, which a release
 * build does not have. Nothing leaves the device.
 */
type Senden = (was: string, text: string) => Promise<void>;
type Takt = (f: () => void) => void;

const standard: Senden = async (was, text) => {
  if (!isTauri()) return;
  await invoke("messung_schreiben", { was, text });
};

/** Lines the app could not write yet (no vault open at the start): sent with the next one. */
const offen: Array<[string, string]> = [];
let kette: Promise<void> = Promise.resolve();

function schreibe(senden: Senden, was: string, text: string): Promise<void> {
  offen.push([was, text]);
  const lauf = kette.then(async () => {
    while (offen.length) {
      const [w, t] = offen[0];
      try {
        await senden(w, t);
      } catch {
        // Not written (still no vault): the line waits, and the log must never cost the page.
        if (offen.length > 20) offen.shift();
        return;
      }
      offen.shift();
    }
  });
  kette = lauf;
  return lauf;
}

/** One line into the app log under `was` (`Brett-Probe`, ...); waits and retries like the others. */
export function schreibeMessung(was: string, text: string, senden: Senden = standard): Promise<void> {
  return schreibe(senden, was, text);
}

/** After the browser drew the next frame: two frames, the first only promises one. */
const nachDemZeichnen: Takt = (f) => requestAnimationFrame(() => requestAnimationFrame(f));

let letzte: string | null = null;

/**
 * A view stands (or changes): the first one logs the time since the program began
 * (`performance.now()` counts from there), each following one how long until it was drawn.
 */
export function meldeAnsicht(
  ansicht: string,
  opt: { jetzt?: () => number; takt?: Takt; senden?: Senden } = {},
): void {
  const { jetzt = () => performance.now(), takt = nachDemZeichnen, senden = standard } = opt;
  const von = letzte;
  letzte = ansicht;
  const t0 = jetzt();
  takt(() => {
    const t1 = jetzt();
    const text =
      von === null
        ? `erste Ansicht „${ansicht}“ nach ${Math.round(t1)} ms`
        : `${von} → ${ansicht}: ${Math.round(t1 - t0)} ms bis gezeichnet`;
    void schreibe(senden, von === null ? "Start" : "Ansicht", text);
  });
}

/** For tests only. */
export function vergissMessung() {
  letzte = null;
  offen.length = 0;
  kette = Promise.resolve();
}
